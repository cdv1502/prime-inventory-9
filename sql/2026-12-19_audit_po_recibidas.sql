-- Prime Audit: Purchase Orders (P.O.) recibidas en Zoho.
-- audit-sync v11 lee la lista de P.O. de Zoho (solo lectura) y guarda su estado aquí.
-- Un Bill cuya P.O. ya está "received" en Zoho cuenta como recibido y sale de "Sin marcar".
create table if not exists audit.po_status (
  po_id text primary key,
  po_number text not null,
  vendor text,
  po_date date,
  received_status text,      -- received | partially_received | to_be_received
  billed_status text,
  order_status text,
  qty_total numeric,
  qty_yet numeric,           -- cantidad que falta recibir
  zoho_modified timestamptz,
  observed_at timestamptz not null default now()
);
create index if not exists po_status_number on audit.po_status (upper(po_number));
alter table audit.po_status enable row level security;
revoke all on audit.po_status from anon, authenticated;

create or replace function public.audit_po(op text, p jsonb)
returns jsonb language plpgsql security definer set search_path = audit, pg_temp as $$
declare n int;
begin
  if op <> 'save' then raise exception 'op'; end if;
  insert into po_status(po_id, po_number, vendor, po_date, received_status, billed_status, order_status, qty_total, qty_yet, zoho_modified, observed_at)
  select x->>'id', x->>'number', x->>'vendor', nullif(x->>'date','')::date, nullif(x->>'received',''), nullif(x->>'billed',''), nullif(x->>'order',''),
         nullif(x->>'qty','')::numeric, nullif(x->>'yet','')::numeric, nullif(x->>'modified','')::timestamptz, now()
  from jsonb_array_elements(coalesce(p->'pos','[]')) x where coalesce(x->>'id','') <> '' and coalesce(x->>'number','') <> ''
  on conflict (po_id) do update set po_number=excluded.po_number, vendor=excluded.vendor, po_date=excluded.po_date,
    received_status=excluded.received_status, billed_status=excluded.billed_status, order_status=excluded.order_status,
    qty_total=excluded.qty_total, qty_yet=excluded.qty_yet, zoho_modified=excluded.zoho_modified, observed_at=now();
  get diagnostics n = row_count;
  return jsonb_build_object('saved', n);
end $$;
revoke all on function public.audit_po(text, jsonb) from public, anon, authenticated;
grant execute on function public.audit_po(text, jsonb) to service_role;

-- Cada Bill con su P.O. y si Zoho ya la recibió (por la lista de P.O. o por un Purchase Receive ligado).
create or replace view audit.v_bill_recibo as
with b as (
  select d.doc_id, d.number, (regexp_match(coalesce(d.refs,''), '(PO-\d+)', 'i'))[1] as po
  from audit.docs d where d.kind = 'bill'
), pr as (
  select upper(m[1]) as po, string_agg(distinct r.number, ' · ') as prs
  from audit.docs r cross join lateral regexp_matches(coalesce(r.refs,''), '(PO-\d+)', 'gi') m
  where r.kind = 'pr' and r.status <> 'void' group by 1
)
select b.doc_id, b.po, s.received_status, s.qty_total, s.qty_yet, pr.prs,
  case when s.received_status = 'received' then 'completo'
       when s.received_status = 'partially_received' then 'parcial'
       when s.received_status = 'to_be_received' then 'pendiente'
       when pr.prs is not null then 'completo' end as zoho_rec
from b left join audit.po_status s on upper(s.po_number) = upper(b.po)
       left join pr on pr.po = upper(b.po);
revoke all on audit.v_bill_recibo from anon, authenticated;

-- audit_read: Purchase Orders recibidas en Zoho salen de "Sin marcar"; nuevo filtro 'por_recibir'; muestra P.O. y PR.
CREATE OR REPLACE FUNCTION public.audit_read(op text, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
declare res jsonb; q text := nullif(trim(coalesce(p->>'q','')),''); k text := coalesce(nullif(p->>'kind',''),'inv');
begin
  if not exists (select 1 from pi9.members m where m.user_id = auth.uid() and m.role = 'owner' and m.active) then
    raise exception 'Solo el titular puede ver la auditoría';
  end if;
  if op = 'estado' then
    select jsonb_build_object(
      'ultima', (select jsonb_build_object('fin',finished_at,'leidos',fetched,'pendientes',pending,'error',error) from runs order by id desc limit 1),
      'documentos', (select count(*) from docs), 'eventos', (select count(*) from doc_events),
      'alertas', (select count(*) from v_alertas_visibles where tipo <> 'negativo'), 'ocultos', (select count(*) from v_ocultos),
      'alertas_7d', (select count(*) from v_alertas_visibles where tipo <> 'negativo' and cuando >= now() - interval '7 days'),
      'sin_marcar', (select count(*) from docs d where d.kind='inv' and d.status not in ('draft','void') and d.doc_date >= current_date - 14
                       and not exists (select 1 from dispatch x where x.kind='inv' and x.doc_id=d.doc_id)),
      'llegadas_sin_marcar', (select count(*) from docs d left join v_bill_recibo br on br.doc_id=d.doc_id
                       where d.kind='bill' and d.status not in ('draft','void') and d.doc_date >= current_date - 30
                       and coalesce(br.zoho_rec,'') <> 'completo'
                       and not exists (select 1 from dispatch x where x.kind='bill' and x.doc_id=d.doc_id)),
      'po_por_recibir', (select count(*) from docs d join v_bill_recibo br on br.doc_id=d.doc_id
                       where d.kind='bill' and d.status not in ('draft','void') and d.doc_date >= current_date - 30 and br.zoho_rec in ('pendiente','parcial')),
      'no_cuadra', (select count(distinct (kind,doc_id)) from v_despacho_vs_zoho where zoho_qty <> salio),
      'casos_abiertos', (select count(*) from cases where estado <> 'cerrado'),
      'casos_corregidos_zoho', (select count(*) from v_casos where estado in ('abierto','avisado') and zoho_ok)) into res;
  elsif op = 'despachos' then
    select coalesce(jsonb_agg(x order by x.doc_date desc, x.number desc),'[]') into res from (
      select d.kind, d.doc_id, d.number, d.party, d.doc_date, d.status, d.refs,
        (select sum(qty) from doc_lines l where l.kind=d.kind and l.doc_id=d.doc_id) cajas,
        m.estado, m.marked_at, br.po, br.prs, br.zoho_rec, br.qty_yet,
        (select count(*) from v_despacho_vs_zoho v where v.kind=d.kind and v.doc_id=d.doc_id and v.zoho_qty<>v.salio) no_cuadra,
        (select count(*) from evidence e where e.kind=d.kind and e.doc_id=d.doc_id) fotos
      from docs d left join v_despacho_actual m on m.kind=d.kind and m.doc_id=d.doc_id
        left join v_bill_recibo br on d.kind='bill' and br.doc_id=d.doc_id
      where d.kind=k and d.status not in ('draft','void') and d.doc_date >= current_date - coalesce((p->>'dias')::int, case when k='bill' then 30 else 14 end)
        and (q is null or d.number ilike '%'||q||'%' or d.party ilike '%'||q||'%' or (length(q) >= 4 and d.refs ilike '%'||q||'%'))
        and (coalesce(p->>'filtro','') = ''
             or (p->>'filtro'='sin_marcar' and m.estado is null and coalesce(br.zoho_rec,'') <> 'completo')
             or (p->>'filtro'='por_recibir' and br.zoho_rec in ('pendiente','parcial'))
             or (p->>'filtro'='no_cuadra' and exists (select 1 from v_despacho_vs_zoho v where v.kind=d.kind and v.doc_id=d.doc_id and v.zoho_qty<>v.salio)))
      limit 300) x;
  elsif op = 'casos' then
    select coalesce(jsonb_agg(c order by (c.estado='cerrado'), c.updated_at desc),'[]') into res from (
      select * from v_casos where (coalesce(p->>'filtro','') = '' and estado <> 'cerrado') or estado = p->>'filtro' or p->>'filtro' = 'todos'
      limit 300) c;
  elsif op = 'reporte' then
    select jsonb_build_object('generado', now(),
      'casos', (select coalesce(jsonb_agg(c order by c.created_at),'[]') from v_casos c where c.estado <> 'cerrado'),
      'sin_caso', (select coalesce(jsonb_agg(v order by v.number, v.name),'[]') from v_despacho_vs_zoho v
                    where v.zoho_qty<>v.salio and not exists (select 1 from cases c where c.kind=v.kind and c.doc_id=v.doc_id and c.estado<>'cerrado')),
      'cerrados_7d', (select count(*) from cases where estado='cerrado' and updated_at >= now() - interval '7 days')) into res;
  elsif op = 'alertas' then
    select coalesce(jsonb_agg(a order by a.cuando desc nulls last),'[]') into res from (
      select tipo, cuando, producto, item_id, detalle, cantidad from v_alertas_visibles
      where (q is null or producto ilike '%'||q||'%' or detalle ilike '%'||q||'%')
        and (p->>'tipo' is null or tipo = p->>'tipo')
      order by cuando desc nulls last limit 400) a;
  elsif op = 'movimientos' then
    select coalesce(jsonb_agg(m order by m.observed_at desc),'[]') into res from (
      select * from v_movimientos where q is not null and (name ilike '%'||q||'%' or sku = q)
      order by observed_at desc limit 300) m;
  elsif op = 'documento' then
    select jsonb_build_object('doc', to_jsonb(d), 'lineas',
        (select coalesce(jsonb_agg(l order by l.pos nulls last, l.name),'[]') from doc_lines l where l.kind=d.kind and l.doc_id=d.doc_id),
      'eventos', (select coalesce(jsonb_agg(e order by e.id),'[]') from doc_events e where e.kind=d.kind and e.doc_id=d.doc_id),
      'historia', (select coalesce(jsonb_agg(h order by h.seq desc),'[]') from doc_history h where h.kind=d.kind and h.doc_id=d.doc_id),
      'evidencias', (select coalesce(jsonb_agg(v order by v.id desc),'[]') from evidence v where v.kind=d.kind and v.doc_id=d.doc_id),
      'despacho', (select to_jsonb(m) from v_despacho_actual m where m.kind=d.kind and m.doc_id=d.doc_id),
      'recibo', (select to_jsonb(br) from v_bill_recibo br where d.kind='bill' and br.doc_id=d.doc_id),
      'no_cuadra', (select coalesce(jsonb_agg(v order by v.name),'[]') from v_despacho_vs_zoho v where v.kind=d.kind and v.doc_id=d.doc_id and v.zoho_qty<>v.salio),
      'caso', (select to_jsonb(c) from v_casos c where c.kind=d.kind and c.doc_id=d.doc_id order by (c.estado='cerrado'), c.id desc limit 1))
      into res from docs d where (upper(d.number) = upper(q) or (length(q) >= 4 and d.kind in ('inv','bill') and d.refs ilike '%'||q||'%')) and (p->>'kind' is null or d.kind = p->>'kind')
      order by (upper(d.number) = upper(q)) desc, case d.kind when 'inv' then 1 when 'bill' then 2 else 3 end, d.doc_date desc limit 1;
  elsif op = 'depurar' then
    select coalesce(jsonb_agg(x order by x.name),'[]') into res from (
      select a.item_id, max(a.producto) as name, count(*) as alertas, array_agg(distinct a.tipo) as tipos,
        (select i.stock_on_hand from public.pwc_items i where i.zoho_id = a.item_id) as saldo,
        (select p.kind from pi9.items p where p.zoho_id = a.item_id limit 1) as pi9,
        (select max(d.doc_date) from doc_lines l join docs d on d.kind=l.kind and d.doc_id=l.doc_id where l.item_id = a.item_id and d.kind='inv') as ultima_venta
      from v_alertas_visibles a
      where a.item_id is not null and (q is null or a.producto ilike '%'||q||'%')
      group by a.item_id limit 600) x;
  elsif op = 'ocultos' then
    select coalesce(jsonb_agg(o order by o.desde_pi9, o.hidden_at desc nulls last, o.name),'[]') into res from (
      select * from v_ocultos where q is null or name ilike '%'||q||'%' limit 600) o;
  else raise exception 'op';
  end if;
  return coalesce(res, 'null'::jsonb);
end $function$;
