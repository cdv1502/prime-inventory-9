-- Envío directo del proveedor al cliente. El jefe a veces compra (P.O. + Bill) y el proveedor lo manda directo al cliente:
-- la factura resta y el Bill suma lo mismo, pero nada pasa por el almacén y el papel queda sin check.
-- Audit lo detecta en "Revisar cambios" y Christian lo confirma. Confirmado: no es error del jefe ni faltante,
-- no se pide recibir esa P.O., y en el conteo oficial los dos movimientos se anulan. No cambia Zoho ni PI9.
-- Caso real: INV-18846 (King Outlet) con PO-01387 (Coconara 80/80/80) y PO-01388 (Three King 60/60), 18 dic.

create table if not exists audit.directo (
  id bigserial primary key,
  inv_number text not null,
  inv_doc_id text not null,
  item_id text not null,
  name text,
  qty numeric,
  bill_doc_id text,
  bill_number text,
  po text,
  vendor text,
  estado text not null check (estado in ('si','no')),
  decided_at timestamptz not null default now(),
  decided_by uuid default auth.uid(),
  unique (inv_number, item_id)
);
alter table audit.directo enable row level security;
revoke all on audit.directo from anon, authenticated;
alter table audit.rev_diffs add column if not exists directo_po text;

-- Candidatos: para cada producto de la factura, un Bill de ±7 días con el mismo producto y las mismas cajas,
-- cuya P.O. no se recibió en el almacén. {item_id: {po, bill, bill_doc_id, vendor, qty, estado}}
create or replace function audit.directo_cand(p_doc text) returns jsonb
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select coalesce(jsonb_object_agg(z.item_id, z.j), '{}') from (
    select distinct on (l.item_id) l.item_id,
      jsonb_build_object('po', br.po, 'bill', b.number, 'bill_doc_id', b.doc_id, 'vendor', b.party, 'qty', l.qty,
                         'estado', (select x.estado from directo x where x.inv_number = d.number and x.item_id = l.item_id)) j
    from docs d
    join (select item_id, sum(qty) qty from doc_lines where kind = 'inv' and doc_id = p_doc group by item_id) l on true
    join docs b on b.kind = 'bill' and coalesce(b.status,'') not in ('draft','void','deleted')
      and b.doc_date between d.doc_date - 7 and d.doc_date + 7
    join v_bill_recibo br on br.doc_id = b.doc_id and coalesce(br.zoho_rec,'') <> 'completo'
    where d.kind = 'inv' and d.doc_id = p_doc and l.qty > 0
      and (select sum(bl.qty) from doc_lines bl where bl.kind = 'bill' and bl.doc_id = b.doc_id and bl.item_id = l.item_id) = l.qty
    order by l.item_id, abs(b.doc_date - d.doc_date), b.doc_date desc) z
$$;

-- La P.O. de un envío directo confirmado ya no queda "sin recibir" ni "sin marcar".
create or replace view audit.v_bill_recibo as
 WITH b AS (
         SELECT d.doc_id, d.number, (regexp_match(COALESCE(d.refs, ''::text), '(PO-\d+)'::text, 'i'::text))[1] AS po
           FROM audit.docs d WHERE d.kind = 'bill'::text
        ), pr AS (
         SELECT upper(m.m[1]) AS po, string_agg(DISTINCT r.number, ' · '::text) AS prs
           FROM audit.docs r CROSS JOIN LATERAL regexp_matches(COALESCE(r.refs, ''::text), '(PO-\d+)'::text, 'gi'::text) m(m)
          WHERE r.kind = 'pr'::text AND r.status <> 'void'::text
          GROUP BY (upper(m.m[1]))
        )
 SELECT b.doc_id, b.po, s.received_status, s.qty_total, s.qty_yet, pr.prs,
        CASE
            WHEN s.received_status = 'received'::text THEN 'completo'::text
            WHEN exists (select 1 from audit.directo x where x.bill_doc_id = b.doc_id and x.estado = 'si') THEN 'directo'::text
            WHEN s.received_status = 'partially_received'::text THEN 'parcial'::text
            WHEN s.received_status = 'to_be_received'::text THEN 'pendiente'::text
            WHEN pr.prs IS NOT NULL THEN 'completo'::text
            ELSE NULL::text
        END AS zoho_rec
   FROM b LEFT JOIN audit.po_status s ON upper(s.po_number) = upper(b.po)
     LEFT JOIN pr ON pr.po = upper(b.po);

-- P.O. sin marcar: tampoco cuenta la de envío directo.
do $$
declare s text := pg_get_functiondef('public.audit_read(text,jsonb)'::regprocedure);
begin
  s := replace(s, $a$coalesce(br.zoho_rec,'') <> 'completo'$a$, $b$coalesce(br.zoho_rec,'') not in ('completo','directo')$b$);
  if s not like '%''directo''%' then raise exception 'audit_read: patrón no encontrado'; end if;
  execute s;
end $$;

-- Conteo oficial: la factura y el Bill de un envío directo se anulan. Se responden los dos como "antes de contar"
-- (Zoho esperado = corte + compra − venta = corte), en la campaña abierta.
create or replace function audit.directo_conteo(p_inv text) returns void
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare camp record;
begin
  select * into camp from pi9.campaigns where status <> 'closed' order by created_at desc limit 1;
  if camp.id is null then return; end if;
  insert into conteo_resp(campaign_id, event_id, cuando, by_user)
    select camp.id, e.id, 'antes', auth.uid()
    from directo x join doc_events e on e.item_id = x.item_id
      and ((e.kind = 'inv' and e.number = x.inv_number) or (e.kind = 'bill' and e.doc_id = x.bill_doc_id))
    where x.inv_number = p_inv and x.estado = 'si' and e.zoho_modified > camp.cut_synced_at and coalesce(e.delta, 0) <> 0
  on conflict (campaign_id, event_id) do update set cuando = 'antes', by_user = excluded.by_user, at = now();
end $$;

-- Aceptar en la app: p {doc_id, items:[item_id], si:true|false}
create or replace function public.audit_directo(p jsonb) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare d docs; c jsonb; r jsonb; n int;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  select * into d from docs where kind = 'inv' and doc_id = p->>'doc_id';
  if not found then raise exception 'Factura no encontrada'; end if;
  r := revisar(d.doc_id);
  if r is not null then perform rev_guardar(r); end if;
  c := directo_cand(d.doc_id);
  insert into directo(inv_number, inv_doc_id, item_id, name, qty, bill_doc_id, bill_number, po, vendor, estado)
    select d.number, d.doc_id, i, (select max(name) from doc_lines where kind = 'inv' and doc_id = d.doc_id and item_id = i),
           (c->i->>'qty')::numeric, c->i->>'bill_doc_id', c->i->>'bill', c->i->>'po', c->i->>'vendor',
           case when coalesce((p->>'si')::boolean, false) then 'si' else 'no' end
    from jsonb_array_elements_text(coalesce(p->'items','[]')) i where c ? i
  on conflict (inv_number, item_id) do update set estado = excluded.estado, bill_doc_id = excluded.bill_doc_id,
    bill_number = excluded.bill_number, po = excluded.po, vendor = excluded.vendor, qty = excluded.qty, decided_at = now(), decided_by = auth.uid();
  get diagnostics n = row_count;
  if coalesce((p->>'si')::boolean, false) then
    -- Para el informe: no es error del jefe. Lo que dice Zoho es correcto.
    update rev_diffs f set directo_po = x.po, decision = 'aceptada', decided_at = now(), decided_qty = f.zoho_qty,
           zoho_ok_at = coalesce(f.zoho_ok_at, now()), updated_at = now()
      from directo x where x.inv_number = d.number and x.item_id = f.item_id and x.estado = 'si'
        and f.number = d.number and (f.decision is null or f.directo_po is not null);
    perform directo_conteo(d.number);
  end if;
  return jsonb_build_object('guardados', n);
end $$;
revoke all on function public.audit_directo(jsonb) from public, anon;
grant execute on function public.audit_directo(jsonb) to authenticated;

create or replace function audit.revisar(p_doc text) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare
  d docs; sos text[]; vers text[]; base jsonb := '{}'; fuentes text[] := '{}';
  ai record; av record; z record; m record; l record; x jsonb; v jsonb; cubre boolean := false;
  cambiada boolean; diffs jsonb := '[]'; iguales int := 0; q numeric; ext numeric; dir jsonb; dv jsonb;
begin
  select * into d from docs where kind = 'inv' and doc_id = p_doc;
  if not found or coalesce(d.status,'') in ('draft','void','deleted') then return null; end if;
  if exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = d.doc_id
             and (t.zoho_modified_al_marcar is null or t.zoho_modified_al_marcar >= d.zoho_modified)) then return null; end if;
  select coalesce(array_agg(distinct 'SO-' || lpad(g[1], 5, '0')), '{}') into sos
    from regexp_matches(coalesce(d.refs,''), 'SO-?0*(\d+)', 'gi') g;
  select coalesce(array_agg(x.doc_id), '{}') into vers from docs x
    where x.kind = 'inv' and x.doc_id <> d.doc_id and x.status = 'deleted'
      and (x.number = d.number or exists (select 1 from unnest(sos) s
            where x.refs ~* ('(^|[^0-9])' || regexp_replace(s, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')));

  select * into ai from ai_runs a where a.kind = 'inv' and a.ok and a.model like '%haiku%' and a.resultado ? 'lineas'
    and (a.doc_id = d.doc_id or a.doc_id = any(vers)) order by a.created_at desc limit 1;
  if found then
    cambiada := ai.doc_id = d.doc_id and d.zoho_modified > ai.created_at;
    fuentes := fuentes || ('papel leído con IA ' || to_char(ai.created_at at time zone 'America/New_York', 'DD/MM HH12:MI am'));
    cubre := true;
    for l in select dl.item_id, dl.name, dl.qty, dl.pos from doc_lines dl where dl.kind = 'inv' and dl.doc_id = ai.doc_id and dl.pos is not null loop
      select y into x from jsonb_array_elements(ai.resultado->'lineas') y where (y->>'pos')::int = l.pos limit 1;
      continue when x is null;
      select y into v from ai_runs b, jsonb_array_elements(b.resultado->'lineas') y
        where b.kind = 'inv' and b.doc_id = ai.doc_id and b.ok and b.model like '%opus%'
          and b.created_at between ai.created_at and ai.created_at + interval '5 minutes' and (y->>'pos')::int = l.pos
        order by b.created_at desc limit 1;
      q := case x->>'estado' when 'check' then l.qty when 'sin_check' then 0
             when 'cantidad_cambiada' then nullif(x->>'cantidad_salio','')::numeric else null end;
      if v is not null and v->>'cantidad_salio' is not null then q := (v->>'cantidad_salio')::numeric; end if;
      base := base || jsonb_build_object(l.item_id, jsonb_build_object('salio', q, 'name', l.name,
        'nota', '🤖 ' || coalesce(v->>'nota', x->>'nota', '') || case when cambiada then ' (papel leído antes del último cambio en Zoho)' else '' end,
        'dudoso', q is null or (x->>'estado' = 'cantidad_cambiada' and (v is null or not coalesce((v->>'seguro')::boolean, false)))));
    end loop;
  end if;

  select * into m from so_marca s where s.number = any(sos) order by s.id desc limit 1;
  if found then
    fuentes := fuentes || ('tu marca en la orden ' || m.number);
    for x in select * from jsonb_array_elements(m.lineas) loop
      base := base || jsonb_build_object(x->>'item_id', jsonb_build_object('salio', (x->>'salio')::numeric, 'name', x->>'name',
        'nota', '✍️ Marcado en ' || m.number, 'dudoso', false));
    end loop;
  end if;

  select * into z from dispatch t where t.kind = 'inv' and (t.doc_id = d.doc_id or t.doc_id = any(vers)) order by t.marked_at desc limit 1;
  if found then
    fuentes := fuentes || ('tu marca del ' || to_char(z.marked_at at time zone 'America/New_York', 'DD/MM HH12:MI am'));
    cubre := true;
    for x in select * from jsonb_array_elements(z.lineas) loop
      base := base || jsonb_build_object(x->>'item_id', jsonb_build_object('salio', (x->>'salio')::numeric, 'name', x->>'name',
        'nota', '✍️ Tu marca', 'dudoso', false));
      if coalesce(x->>'cambio_item_id','') <> '' and coalesce((x->>'cambio_qty')::numeric, 0) > 0 then
        base := base || jsonb_build_object(x->>'cambio_item_id', jsonb_build_object(
          'salio', coalesce((base->(x->>'cambio_item_id')->>'salio')::numeric, 0) + (x->>'cambio_qty')::numeric,
          'name', coalesce(x->>'cambio_por', ''), 'nota', '✍️ Se mandó en lugar de ' || coalesce(x->>'name',''), 'dudoso', false));
      end if;
    end loop;
  end if;

  if not cardinality(fuentes) > 0 then return null; end if;
  dir := directo_cand(d.doc_id);

  for x in select jsonb_build_object('item_id', e.item_id, 'name', e.name, 'qty', sum(e.qty)) from extras e
           where e.removed_at is null and (e.number = d.number or e.number = any(sos)) group by e.item_id, e.name loop
    base := base || jsonb_build_object(x->>'item_id', jsonb_build_object(
      'salio', coalesce((base->(x->>'item_id')->>'salio')::numeric, 0) + (x->>'qty')::numeric, 'name', x->>'name',
      'nota', coalesce(nullif(base->(x->>'item_id')->>'nota','') || ' · ', '') || '➕ agregado a mano +' || (x->>'qty'),
      'dudoso', coalesce((base->(x->>'item_id')->>'dudoso')::boolean, false)));
  end loop;
  if exists (select 1 from extras e where e.removed_at is null and (e.number = d.number or e.number = any(sos))) then
    fuentes := fuentes || 'agregado a mano'::text; end if;

  for l in
    select coalesce(dl.item_id, b.key) item_id, coalesce(dl.name, b.value->>'name') name, dl.pos, coalesce(dl.qty, 0) zoho, b.value bv
    from (select item_id, max(name) name, min(pos) pos, sum(qty) qty from doc_lines where kind = 'inv' and doc_id = d.doc_id group by item_id) dl
    full join jsonb_each(base) b on b.key = dl.item_id
    order by dl.pos nulls last, 2
  loop
    dv := dir->l.item_id;
    if dv->>'estado' = 'si' then iguales := iguales + 1; continue; end if;
    if dv->>'estado' is not null then dv := null; end if;
    if l.bv is null then
      if cubre then
        diffs := diffs || jsonb_build_object('item_id', l.item_id, 'name', l.name, 'pos', l.pos, 'zoho', l.zoho, 'salio', null,
          'nota', 'No estaba en el papel ni en tu marca', 'dudoso', true, 'directo', dv);
      else iguales := iguales + 1; end if;
    elsif (l.bv->>'salio') is null or (l.bv->>'salio')::numeric <> l.zoho then
      diffs := diffs || jsonb_build_object('item_id', l.item_id, 'name', l.name, 'pos', l.pos, 'zoho', l.zoho,
        'salio', (l.bv->>'salio')::numeric, 'nota', l.bv->>'nota', 'dudoso', coalesce((l.bv->>'dudoso')::boolean, false)
          or (l.bv->>'salio') is null, 'directo', case when (l.bv->>'salio')::numeric < l.zoho then dv end);
    else iguales := iguales + 1; end if;
  end loop;

  return jsonb_build_object('doc_id', d.doc_id, 'number', d.number, 'party', d.party, 'doc_date', d.doc_date,
    'zoho_modified', d.zoho_modified, 'refs', d.refs, 'fuentes', to_jsonb(fuentes), 'reemplaza', to_jsonb(vers),
    'diffs', diffs, 'iguales', iguales);
end $$;
