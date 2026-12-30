-- Audit · Más rápida: los mismos números, en menos tiempo. No cambia reglas, tablas, conteos, marcas ni facturas, y no escribe en Zoho.
-- Qué era lento (medido el 30 de diciembre): «En Zoho pero no ha llegado» 2.1 s (volvía a buscar los productos nuevos del conteo por cada línea de cada Bill)
-- y las preguntas del conteo 3.5 s (comparaba cada producto con cada movimiento). Las dos corren al abrir Hoy y frenaban a todo lo demás.
-- Se comprueba solo: calcula los números antes y después, y si uno solo cambia da error y no se instala nada.
-- Va completo en una sola transacción (apply_migration, o psql -1). Se aplica al final, después de 2026-12-30_audit_llegada_sin_po.sql. Si se vuelve a aplicar un archivo que tenga audit.llegadas, audit.salio_antes o audit.conteo_dudas, este va otra vez después: sin él los números son los mismos, pero más lentos.
-- Para quitarlo: las versiones viejas están en pi9.fn_versions (why = 'antes de 2026-12-30_audit_mas_rapida'); alter function audit.conteo_dudas(uuid) reset enable_nestloop; los índices pueden quedarse.
create or replace function pg_temp.foto() returns table(c text, h text) language sql volatile set search_path to 'audit', 'pi9', 'pg_temp' as $$
  with k as materialized (select id, cut_synced_at cut from pi9.campaigns where mode = 'official' order by created_at desc limit 1)
  select 'stock', md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from stock() x
  union all select 'llegadas', md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from llegadas() x
  union all select 'reservado', md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from reservado() x
  union all select 'zoho_dif', md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from zoho_dif() x
  union all select 'cuadre', md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from k, cuadre_items(k.id) x
  union all select 'dudas', md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from k, conteo_dudas(k.id) x
  union all select 'salio_antes', md5(coalesce(string_agg(e.id || ':' || salio_antes(e.kind, e.number, e.item_id, e.delta, now()), '|' order by e.id), '')) from k join doc_events e on e.zoho_modified > k.cut and e.delta <> 0
$$;
create temp table foto_antes on commit drop as select * from pg_temp.foto();

insert into pi9.fn_versions(fn, def, why)
  select p.oid::regprocedure::text, pg_get_functiondef(p.oid), 'antes de 2026-12-30_audit_mas_rapida' from pg_proc p where p.oid in ('audit.salio_antes(text,text,text,numeric,timestamptz)'::regprocedure, 'audit.llegadas()'::regprocedure, 'audit.conteo_dudas(uuid)'::regprocedure)
    and not exists (select 1 from pi9.fn_versions v where v.why = 'antes de 2026-12-30_audit_mas_rapida');

-- 1) Para encontrar los papeles, los movimientos y las facturas de un documento sin leer la tabla entera.
create index if not exists evidence_doc on audit.evidence(kind, doc_id);
create index if not exists doc_events_doc on audit.doc_events(kind, doc_id);
create index if not exists docs_number on audit.docs(kind, number);

-- 2) Si nadie marcó ni agregó ese producto en una orden, la respuesta ya se sabe.
create or replace function audit.salio_antes(k text, num text, it text, delta numeric, c1 timestamptz) returns boolean language sql stable set search_path to 'audit','pg_temp' as $function$
  select k = 'inv' and delta <> 0 and -- también lo que el jefe devuelve al corregir o borrar esa factura: es solo papel
    c1 is not null
    -- Lo normal: ninguna orden marcada ni agregado a mano trae este producto. La cuenta de abajo daría 0, así que se contesta sin hacerla.
    and (exists (select 1 from so_marca m, jsonb_array_elements(m.lineas) l where l->>'item_id' = it) or exists (select 1 from extras e where e.item_id = it and e.removed_at is null))
    and abs(delta) <= coalesce((
      select sum((l->>'pedido')::numeric) from so_marca m, jsonb_array_elements(m.lineas) l
      where m.id = (select max(z.id) from so_marca z where z.aplicado_inv = num
        -- La factura se borró y se rehízo con otro número, de la misma orden.
        or (exists (select 1 from docs v where v.kind = 'inv' and v.number = z.aplicado_inv and v.status = 'deleted')
          and exists (select 1 from docs v where v.kind = 'inv' and v.number = num and v.refs ~* ('(^|[^0-9])' || regexp_replace(z.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')))) and m.marked_at < c1 and l->>'item_id' = it), 0)
    + coalesce((select sum(e.qty) from extras e join docs d on d.kind = 'inv' and d.number = num
      where e.kind = 'so' and e.removed_at is null and e.item_id = it and e.created_at < c1
        and d.refs ~* ('(^|[^0-9])' || regexp_replace(e.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')), 0)
    -- Agregado a mano en una factura que ya había salido (en espera no cuenta: sigue en el almacén).
    + case when exists (select 1 from extras e where e.kind = 'inv' and e.number = num and e.removed_at is null and e.item_id = it and e.created_at < c1) then
      coalesce((select sum(e.qty) from extras e where e.kind = 'inv' and e.number = num and e.removed_at is null and e.item_id = it and e.created_at < c1
      and exists (select 1 from docs d where d.kind = 'inv' and d.number = num and salio_at(d.doc_id) < c1)), 0) else 0 end
$function$;

-- 3) Las preguntas del conteo: que busque por lista, no comparando todo con todo. Es solo la forma de buscar.
alter function audit.conteo_dudas(uuid) set enable_nestloop = off;

-- 4) «En Zoho pero no ha llegado»: los productos nuevos del conteo se buscan una sola vez.
CREATE OR REPLACE FUNCTION audit.llegadas()
 RETURNS TABLE(k text, doc_id text, number text, po text, vendor text, creada timestamp with time zone, bills integer, marca_at timestamp with time zone, puede boolean, contado_despues boolean, lineas jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'audit', 'pg_temp'
AS $function$
  with camp as (select cut_synced_at t from pi9.campaigns where mode = 'official' order by created_at desc limit 1),
  st as (select item_id, base_at from stock()),
  -- Productos nuevos del conteo: si el Bill trae justo lo contado, se pregunta si ya estaban.
  li as materialized (select c.id, n.item_ref, n.zoho_id from (select id from pi9.campaigns where mode = 'official' order by created_at desc limit 1) c, lateral conteo_liga(c.id) n),
  nu as materialized (select li.zoho_id item_id, sum(t.qty) qty from li join pi9.lines t on t.campaign_id = li.id and t.item_ref = li.item_ref and not t.voided group by 1),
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

do $$ declare v text; begin
  select string_agg(coalesce(a.c, d.c), ', ') into v from foto_antes a full join pg_temp.foto() d using (c) where a.h is distinct from d.h;
  if v is not null then raise exception 'No se instaló nada: cambió %', v; end if;
end $$;
