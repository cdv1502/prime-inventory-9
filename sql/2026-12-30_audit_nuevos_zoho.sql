-- Productos nuevos del conteo que el jefe creó en Zoho con otro nombre (P.O. PO-01394, 29 de diciembre).
-- Se unen por el número interno de Zoho: si el jefe cambia un nombre, no se pierde nada. No cambia el conteo ni Zoho.
-- Se aplica DESPUÉS de 2026-12-29_audit_stock.sql y 2026-12-29_audit_fue_directo.sql.
create table if not exists audit.nuevo_zoho (
  campaign_id uuid not null, item_ref text not null, zoho_id text not null, at timestamptz not null default now(), primary key (campaign_id, item_ref)
);
alter table audit.nuevo_zoho enable row level security;
revoke all on audit.nuevo_zoho from anon, authenticated;

insert into audit.nuevo_zoho(campaign_id, item_ref, zoho_id)
  select c.id, v.r, v.z from (values
    ('NEW-8cc237ed1b', '173635000066759050'),
    ('NEW-70a6a3a199', '173635000067861409'),
    ('NEW-2275bec342', '173635000064367194'),
    ('NEW-9020039fb1', '173635000067861301'),
    ('NEW-bce1d87031', '173635000067861328'),
    ('NEW-24fc11ece7', '173635000067861348'),
    ('NEW-16d6642954', '173635000067861368'),
    ('NEW-35248dede2', '173635000067861388'),
    ('NEW-30b2de7374', '173635000053940426'),
    ('NEW-4874b652c9', '173635000053940376'),
    ('NEW-d56e3ed29f', '173635000053940351'),
    ('NEW-2efb745fbf', '173635000067861149'),
    ('NEW-4a5528925b', '173635000053940451'),
    ('NEW-aa4dc0a367', '173635000067861169'),
    ('NEW-d1a9fcd4fa', '173635000067861189'),
    ('NEW-5ede2f56b2', '173635000067861273'),
    ('NEW-0aedf39654', '173635000067861253'),
    ('NEW-5f8359de1f', '173635000066061973'),
    ('NEW-e4ff51b097', '173635000067861211'),
    ('NEW-18f8a8355e', '173635000067861233'),
    ('v9:100012', '173635000067861430')) v(r, z)
  join pi9.cut x on x.item_ref = v.r and x.zoho_id is null join pi9.campaigns c on c.id = x.campaign_id and c.mode = 'official'
on conflict do nothing;

-- Cuál es en Zoho cada producto nuevo del conteo: el anotado arriba; si no hay, el del mismo nombre.
create or replace function audit.conteo_liga(camp_id uuid)
 returns table(item_ref text, zoho_id text)
 language sql stable set search_path to 'audit', 'pg_temp'
as $function$
  select x.item_ref, coalesce(z.zoho_id, nn.zoho_id) from pi9.cut x
  left join nuevo_zoho z on z.campaign_id = x.campaign_id and z.item_ref = x.item_ref
  left join lateral (select i.zoho_id from public.pwc_items i
    where z.zoho_id is null and upper(btrim(regexp_replace(i.name, '\s+', ' ', 'g'))) = upper(btrim(regexp_replace(x.name, '\s+', ' ', 'g')))
    order by (i.zoho_status = 'active') desc limit 1) nn on true
  where x.campaign_id = camp_id and x.zoho_id is null and x.kind = 'eligible' and coalesce(z.zoho_id, nn.zoho_id) is not null
$function$;
revoke all on function audit.conteo_liga(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION audit.stock()
 RETURNS TABLE(item_id text, hay numeric, base numeric, base_at timestamp with time zone, fuente text, movs jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'audit', 'pg_temp'
AS $function$
  with camp as (select * from pi9.campaigns where mode = 'official' order by created_at desc limit 1),
  -- 1) Punto de partida: lo contado en el conteo oficial, o un recuento más nuevo de ese producto.
  lg as materialized (select n.* from camp cross join lateral conteo_liga(camp.id) n),
  cu0 as (
    select x.item_ref, coalesce(x.zoho_id, nn.zoho_id) item_id, sum(l.qty)::numeric qty, min(least(l.client_at, l.server_at)) t
    from camp join pi9.lines l on l.campaign_id = camp.id and not l.voided join pi9.cut x on x.campaign_id = camp.id and x.item_ref = l.item_ref
    left join lg nn on x.zoho_id is null and nn.item_ref = x.item_ref
    where coalesce(x.zoho_id, nn.zoho_id) is not null group by 1, 2),
  -- Producto nuevo del conteo que el jefe puso en uno que ya se había contado: se suman.
  cu as (select item_id, sum(qty) qty, max(t) t from cu0 group by 1),
  -- El 0 de «fuera del conteo» no vale si después se supo que ese producto sí se contó.
  b0 as (select item_id, qty, t, 'conteo' f from cu union all select item_id, qty, at, fuente from stock_base b where not (b.fuente = 'fuera del conteo' and exists (select 1 from cu where cu.item_id = b.item_id))),
  ba0 as (select distinct on (item_id) * from b0 order by item_id, t desc),
  -- 2) Lo que salió. Una marca por número de factura: la de la factura viva, o la última si el jefe la borró.
  d1 as (select distinct on (t.number) t.number, t.doc_id, t.lineas, coalesce(salio_at(t.doc_id), t.marked_at) t, d.status, d.refs
         from v_despacho_actual t join docs d on d.kind = 'inv' and d.doc_id = t.doc_id where t.kind = 'inv'
         order by t.number, (t.doc_id = num_live(t.number)) desc, t.id desc),
  so_de as (select d1.number, 'SO-' || lpad(g[1], 5, '0') so from d1, regexp_matches(coalesce(d1.refs, ''), 'SO-?0*(\d+)', 'gi') g),
  -- Borrada y hecha de nuevo con otro número, que ya tiene su marca: no se resta dos veces.
  dv as (select d1.* from d1 where not (coalesce(d1.status, '') in ('deleted', 'void') and exists (select 1 from so_de a join so_de b using (so) join d1 o on o.number = b.number
         where a.number = d1.number and b.number <> d1.number and coalesce(o.status, '') not in ('deleted', 'void')))),
  dl as (select dv.number, dv.t, y->>'item_id' item_id, (y->>'salio')::numeric salio, (y->>'facturado')::numeric fac, y->>'cambio_item_id' ci, (y->>'cambio_qty')::numeric cq
         from dv, jsonb_array_elements(dv.lineas) y),
  -- Órdenes marcadas que todavía no tienen una factura marcada.
  so1 as (select distinct on (m.number) m.number, m.lineas, (select min(z.marked_at) from so_marca z where z.number = m.number and z.aplicado_inv is not distinct from m.aplicado_inv) t
          from so_marca m order by m.number, m.id desc),
  so2 as (select so1.* from so1 where not exists (select 1 from so_marca m join dv on dv.number = m.aplicado_inv where m.number = so1.number and m.id = (select max(id) from so_marca where number = so1.number))),
  sal as (
    select number, t, item_id, salio q from dl
    union all select number, t, ci, cq from dl where coalesce(ci, '') <> '' and cq > 0
    union all -- Agregado a mano, si la factura marcada todavía no lo trae.
    select dv.number, dv.t, e.item_id, e.qty from dv join extras e on e.removed_at is null and (e.number = dv.number or e.number in (select so from so_de where so_de.number = dv.number))
      where not exists (select 1 from dl where dl.number = dv.number and dl.item_id = e.item_id and (dl.fac > e.base_qty or dl.salio > dl.fac))
    union all select so2.number, so2.t, y->>'item_id', (y->>'salio')::numeric from so2, jsonb_array_elements(so2.lineas) y
    union all select so2.number, so2.t, e.item_id, e.qty from so2 join extras e on e.kind = 'so' and e.number = so2.number and e.removed_at is null
    -- No salió de este estante: se trajo de Bayonne, o el proveedor lo mandó directo (solo si esa marca ya lo cuenta como salido).
    union all select dv.number, dv.t, b.item_id, -b.qty from dv join bayonne b on b.number = dv.number
    union all select dv.number, dv.t, x.item_id, -least(x.qty, greatest(0, dl.salio + x.qty - coalesce(dl.fac, x.qty))) from dv join directo x on x.inv_number = dv.number and x.estado = 'si' join dl on dl.number = dv.number and dl.item_id = x.item_id),
  s1 as (select number, item_id, min(t) t, sum(q) q from sal group by 1, 2 having sum(q) <> 0),
  -- 3) Lo que llegó según sus marcas (nunca porque Zoho lo diga). Cada marca se compara con la anterior: solo cuenta lo nuevo.
  es3 as (select * from compras_estado()),
  -- Producto nuevo que nunca se contó: empieza en 0 el día que llega por primera vez.
  ba as (select * from ba0 union all select e.item_id, 0, min(e.t) - interval '1 second', 'llegada' from es3 e
         where e.t > '-infinity' and not exists (select 1 from ba0 where ba0.item_id = e.item_id) group by 1),
  l0 as (select k, number, t, item_id, q - coalesce(lag(q) over (partition by k, item_id order by t), 0) q from es3),
  l1 as (select number, item_id, t, q from l0 where q <> 0
         union all -- Envío directo del proveedor al cliente: nunca entró aquí. Lo que sí llegó de ese Bill se queda.
         select e.number, x.item_id, e.t, -least(x.qty, greatest(0, e.q + x.qty - (select sum(y.qty) from doc_lines y where y.kind = 'bill' and y.doc_id = x.bill_doc_id and y.item_id = x.item_id))) from directo x join (select distinct on (k, item_id) * from es3 order by k, item_id, t desc) e on e.k = 'bill:' || x.bill_doc_id and e.item_id = x.item_id where x.estado = 'si'),
  -- Lo que se respondió en «Movimientos durante el conteo» manda sobre la hora.
  re as (select e.number, e.item_id, min(r.cuando) c from conteo_resp r join camp on camp.id = r.campaign_id join doc_events e on e.id = r.event_id group by 1, 2 having count(distinct r.cuando) = 1),
  mv as (
    select s1.item_id, 'salio' tipo, s1.number, s1.t, -s1.q q from s1 union all select l1.item_id, 'llego', l1.number, l1.t, l1.q from l1),
  m2 as (select mv.* from mv join ba using (item_id) left join re on ba.f = 'conteo' and mv.tipo = 'salio' and re.number = mv.number and re.item_id = mv.item_id
         where case re.c when 'antes' then false when 'despues' then true else mv.t > ba.t end)
  select ba.item_id, ba.qty + coalesce(sum(m2.q), 0) hay, ba.qty base, ba.t base_at, ba.f fuente,
    coalesce(jsonb_agg(jsonb_build_object('tipo', m2.tipo, 'number', m2.number, 'qty', m2.q, 'at', m2.t) order by m2.t) filter (where m2.number is not null), '[]') movs
  from ba left join m2 using (item_id) group by 1, 3, 4, 5
$function$;

CREATE OR REPLACE FUNCTION audit.cuadre_items(camp_id uuid)
 RETURNS TABLE(item_ref text, zoho_id text, sku text, name text, unit text, nuevo boolean, contado numeric, contado_at timestamp with time zone, dif_conteo numeric, ajustado numeric, ajustes text, movido numeric, debe_haber numeric, zoho numeric, dif numeric, estado text, corregido boolean, preguntas jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'audit', 'pi9', 'pg_temp'
AS $function$
  with camp as (select * from pi9.campaigns where id = camp_id),
  ln as (select l.item_ref, sum(l.qty)::numeric total, min(least(l.client_at, l.server_at)) c1, max(l.server_at) c2
         from pi9.lines l where l.campaign_id = camp_id and not l.voided group by 1),
  b0 as (
    select x.item_ref, x.sku, x.name, x.count_unit unit, x.zoho_status = 'new_in_count' nuevo, x.zoho_stock corte,
           ln.total, ln.c1, ln.c2, coalesce(x.zoho_id, nn.zoho_id) zoho_id, x.zoho_id is null liga
    from ln join pi9.cut x on x.campaign_id = camp_id and x.item_ref = ln.item_ref and x.kind = 'eligible'
    -- Producto nuevo del conteo: cuál es en Zoho (ver conteo_liga).
    left join conteo_liga(camp_id) nn on x.zoho_id is null and nn.item_ref = x.item_ref),
  -- Si el jefe usó para el producto nuevo uno que ya estaba en el conteo, es un solo producto: se suman las dos filas.
  -- «entra» = lo contado como nuevo. El Bill con esa misma cantidad es el jefe metiendo el conteo en Zoho, no mercancía que llegó.
  base as (
    select a.item_ref, a.sku, a.name, a.unit, a.nuevo, a.corte, a.total + case when a.liga then 0 else coalesce(n.q, 0) end total, a.c1, a.c2, a.zoho_id, n.q entra
    from b0 a left join (select zoho_id, sum(total) q from b0 where liga and zoho_id is not null group by 1) n using (zoho_id)
    where not (a.liga and exists (select 1 from b0 v where not v.liga and v.zoho_id = a.zoho_id))),
  ult as (select max(finished_at) t from runs where fetched is not null),
  mv as (
    select b.item_ref, e.id, e.kind, e.doc_id, e.number, e.delta, e.zoho_modified t, case when e.bay then 'antes' else r.cuando end resp, b.c1, b.c2,
           coalesce(case when e.bay then 'antes' else r.cuando end, case when b.entra > 0 and e.id = (select w.id from doc_events w where w.kind = 'bill' and w.item_id = b.zoho_id and w.delta = b.entra and w.zoho_modified > camp.cut_synced_at order by w.zoho_modified, w.id limit 1) then 'antes' when audit.salio_antes(e.kind, e.number, e.item_id, e.delta, b.c1) then 'antes' when du.sug in ('antes', 'despues') then du.sug when du.sug = 'dudoso' then null when e.zoho_modified < b.c1 then 'antes' when e.zoho_modified > b.c2 then 'despues' end) final
    from base b cross join camp
    join audit.eventos_conteo((select k.cut_synced_at from pi9.campaigns k where k.id = camp_id)) e on e.item_id = b.zoho_id and coalesce(e.delta, 0) <> 0 and e.zoho_modified > camp.cut_synced_at
    left join public.pwc_items i on i.zoho_id = b.zoho_id
    left join conteo_resp r on r.campaign_id = camp_id and r.event_id = e.id
    left join audit.conteo_dudas(camp_id) du on du.event_id = e.id
    where e.zoho_modified <= i.synced_at),   -- lo que Zoho movió después de la última lectura del stock todavía no se compara
  d0 as (
    select b.*, case when b.nuevo then null else b.total - (b.corte + coalesce(pc.q, 0) + coalesce((select sum(delta) from mv where mv.item_ref = b.item_ref and final = 'antes'), 0)) end dif0, coalesce(pc.q, 0) en_espera
    from base b left join audit.pend_conteo(camp_id) pc on pc.item_ref = b.item_ref),
  mv2 as (
    select mv.*, mv.kind <> 'adj' and mv.resp is null and (mv.final is null
        or (mv.final = 'despues' and sign(mv.neto) = sign(mv.delta) and d.dif0 <> 0 and sign(mv.delta) = sign(d.dif0) and abs(mv.delta) <= abs(d.dif0) and mv.t < mv.c2 + interval '10 days')) pregunta
    from (select m.*, coalesce(sum(delta) filter (where t > c2) over (partition by kind, number, m.item_ref), 0) neto from mv m) mv join d0 d using (item_ref)),
  ag as (
    select m.item_ref,
      coalesce(sum(m.delta) filter (where m.kind <> 'adj' and coalesce(m.final, 'despues') = 'despues'), 0) movido,
      coalesce(sum(m.delta) filter (where m.kind = 'adj' and m.t > m.c1), 0) ajustado,
      string_agg(distinct m.number, ', ') filter (where m.kind = 'adj' and m.t > m.c1) ajustes,
      jsonb_agg(jsonb_build_object('event_id', m.id, 'kind', m.kind, 'doc_id', m.doc_id, 'number', m.number, 'party', d.party,
        'delta', m.delta, 't', m.t) order by m.t) filter (where m.pregunta) preguntas
    from mv2 m left join docs d on d.kind = m.kind and d.doc_id = m.doc_id group by 1),
  r as (
    select d.*, coalesce(ag.movido, 0) movido, coalesce(ag.ajustado, 0) ajustado, ag.ajustes, ag.preguntas, i.stock_on_hand z,
           d.total - d.en_espera + coalesce(ag.movido, 0) debe,
           exists (select 1 from public.pwc_history h where h.zoho_id = d.zoho_id and h.event = 'change' and h.observed_at > (select t from ult)) fresco
    from d0 d left join ag using (item_ref) left join public.pwc_items i on i.zoho_id = d.zoho_id)
  select r.item_ref, r.zoho_id, r.sku, r.name, r.unit, r.nuevo, r.total, r.c2, r.dif0, r.ajustado, r.ajustes, r.movido, r.debe, r.z, r.debe - r.z,
    case when r.z is null then case when r.nuevo and r.total = 0 then 'ok' else 'sin_zoho' end
         when r.preguntas is not null then 'decidir'
         when r.debe = r.z then 'ok'
         when r.fresco then 'leyendo'      -- el stock cambió y falta leer su factura: se confirma en la próxima lectura
         when r.debe < r.z then 'shortage' else 'surplus' end,
    r.dif0 <> 0 and r.ajustado <> 0 and sign(r.ajustado) = sign(r.dif0),
    r.preguntas
  from r;
$function$;

CREATE OR REPLACE FUNCTION audit.llegadas()
 RETURNS TABLE(k text, doc_id text, number text, po text, vendor text, creada timestamp with time zone, bills integer, marca_at timestamp with time zone, puede boolean, contado_despues boolean, lineas jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'audit', 'pg_temp'
AS $function$
  with camp as (select cut_synced_at t from pi9.campaigns where mode = 'official' order by created_at desc limit 1),
  st as (select item_id, base_at from stock()),
  -- Productos nuevos del conteo: si el Bill trae justo lo contado, se pregunta si ya estaban.
  nu as (select n.zoho_id item_id, sum(t.qty) qty from (select id from pi9.campaigns where mode = 'official' order by created_at desc limit 1) c, lateral conteo_liga(c.id) n
         join pi9.lines t on t.item_ref = n.item_ref and not t.voided where t.campaign_id = c.id group by 1),
  re as (select distinct upper(po_number) po from po_recibo),
  b as (select d.doc_id, d.number, d.party, coalesce(d.zoho_created, d.doc_date::timestamptz) creada, upper(r.po) po,
          case when re.po is null then 'bill:' || d.doc_id else 'po:' || re.po end k
        from docs d left join v_bill_recibo r on r.doc_id = d.doc_id left join re on re.po = upper(r.po)
        where d.kind = 'bill' and effect('bill', d.status, 1) = 1),
  g as (select b.k, min(b.doc_id) doc_id, string_agg(b.number, ' · ' order by b.number) number, max(b.po) po, max(b.party) vendor, min(b.creada) creada, count(*)::int bills
        from b cross join camp group by b.k having max(b.creada) > max(camp.t)),
  l as (select b.k, l.item_id, max(l.name) name, sum(l.qty - coalesce((select sum(x.qty) from directo x where x.estado = 'si' and x.bill_doc_id = b.doc_id and x.item_id = l.item_id), 0)) qty
        from b join doc_lines l on l.kind = 'bill' and l.doc_id = b.doc_id where coalesce(l.name, '') !~* '^(service|tax|eli)\M' group by 1, 2),
  e as (select distinct on (k, item_id) k, item_id, t, q from compras_estado() order by k, item_id, t desc),
  m as (select k, max(t) t from compras_estado() group by 1),
  f as (select g.*, m.t marca_at, l.item_id, l.name, l.qty, e.q llego, st.base_at
        from g join l using (k) left join m using (k) left join e on e.k = g.k and e.item_id = l.item_id left join st on st.item_id = l.item_id
        -- Marcada incompleta y contada después: el conteo ya arregló esa diferencia.
        where l.qty > coalesce(e.q, 0) and not (m.t is not null and coalesce(st.base_at > m.t, false)))
  -- Solo se abre la P.O. si Audit la conoce; si no, se abre el Bill.
  select f.k, f.doc_id, f.number, (select f.po where exists (select 1 from po_status s where upper(s.po_number) = f.po)), f.vendor, f.creada, f.bills, f.marca_at, f.bills = 1, bool_or(coalesce(f.base_at > f.creada, false) or exists (select 1 from nu where nu.item_id = f.item_id and nu.qty = f.qty)),
    jsonb_agg(jsonb_build_object('item_id', f.item_id, 'name', f.name, 'bill', f.qty, 'llego', coalesce(f.llego, 0), 'falta', f.qty - coalesce(f.llego, 0)) order by f.name)
  from f group by 1, 2, 3, 4, 5, 6, 7, 8
$function$;
