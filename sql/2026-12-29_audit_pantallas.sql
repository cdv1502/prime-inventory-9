-- Audit · Pantallas (Merge 2): fotos y charcoal al preparar una orden, y «Alertas de Zoho» con solo lo raro.
-- Todo es NUEVO: 1 tabla y 2 funciones, y las 2 solo leen. No cambia ninguna función, conteo, marca ni factura que ya existe, y no escribe en Zoho.
-- Se aplica después de 2026-12-29_audit_stock.sql y ANTES de publicar la página (sin esto la página funciona igual, pero sin fotos).
-- Para quitarlo: drop function public.audit_fotos(text[]), public.audit_alertas(jsonb); la tabla puede quedarse.

-- Qué productos son charcoal. Christian revisó la lista el 29 de diciembre de 2026. Lo que no está aquí se decide por el nombre (audit/fotos.js).
create table if not exists audit.carbon (item_id text primary key, name text, es boolean not null default true, at timestamptz not null default now());
alter table audit.carbon enable row level security;
revoke all on audit.carbon from anon, authenticated;
insert into audit.carbon(item_id, name)
  select i.zoho_id, i.name from public.pwc_items i
  where upper(regexp_replace(trim(i.name), '\s+', ' ', 'g')) = any(array[
    'ZEBRA COCONUTS CUBE 12KG CASE','ZEBRA COCONUTS LOOSE CUBE 10KG CASE','ZEBRA COCONUTS FLAT 120PC','ZEBRA RINGS','DUD COCONUTS CUBE',
    'TANYA 33MM CHARCOAL','TANYA 40MM CHARCOAL','TANYA COCONUT 120 CHARCOAL',
    'COCONARA SMALL CHARCOAL','COCONARA MEDIUM CHARCOAL','COCONARA LARGE CHARCOAL','COCONARA BIG CUBE CHARCOAL','COCONARA QUICK LIGHT 33MM CHARCOAL','COCONARA QUICK LIGHT 40MM CHARCOAL',
    'STARLIGHT SMALL CHARCOAL','STARLIGHT LARGE CHARCOAL','STARLIGHT RING COALS','STARLIGHT COCONUT-72',
    'THREE KING 33MM HALF CHARCOAL','THREE KING 40MM HALF CHARCOAL','THREE KING 40MM RING',
    'TITANIUM CUBE CHARCOAL','TITANIUM CUBETTES CHARCOAL','TITANIUM MEGA CUBE CHARCOAL','TITANIUM FLAT CHARCOAL','TITANIUM CUBE-3KG',
    'ALFAK COCONUT 36','ALFAK COCONUT 72','ALFAK COCONUT 144','ALFAK COCONUT 720','STARBUZZ 35MM','STARBUZZ 40MM','STARBUZZ 72PC',
    'AMY COCONUT 27MM','ADALYA COCONUTS','PARADISE COALS','ABUSHANAB'])
on conflict (item_id) do nothing;

-- Para la pantalla: { item_id: { f: foto o null, c: es charcoal o null si no está en la lista } }
create or replace function public.audit_fotos(items text[]) returns jsonb language plpgsql stable security definer set search_path = audit, public, pg_temp as $$
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;
  return (select coalesce(jsonb_object_agg(x.id, jsonb_build_object('f', f.base, 'c', c.es)), '{}')
    from (select distinct unnest(items[1:1000]) id) x left join pi9.item_photo f on f.zoho_id = x.id left join audit.carbon c on c.item_id = x.id
    where x.id is not null);
end $$;

-- Alertas de Zoho, solo lo raro y junto por documento. p.antes = true: las de antes del conteo (nada se borra).
-- Lo normal no sale: una factura que pasa de Draft a enviada o pagada con las mismas cajas, o un cambio del jefe que ya cuadra con lo que salió.
create or replace function public.audit_alertas(p jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path = audit, public, pg_temp as $$
declare
  corte constant timestamptz := '2026-12-29 19:11+00';  -- el jefe aplicó los dos ajustes del conteo 2026
  viejo boolean := coalesce((p->>'antes')::boolean, false);
  a timestamptz := case when viejo then '-infinity'::timestamptz else corte end;
  b timestamptz := case when viejo then corte else 'infinity'::timestamptz end;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;
  return jsonb_build_object('desde', corte,
    -- El jefe cambió, borró o ajustó algo.
    'docs', (select coalesce(jsonb_agg(x order by x.cuando desc), '[]') from (
      select g.kind, g.doc_id, g.number, max(g.party) party, max(g.t) cuando, bool_or(g.borrada) borrada,
        jsonb_agg(jsonb_build_object('item_id', g.item_id, 'name', g.name, 'antes', g.antes, 'ahora', g.ahora, 'zoho', g.delta) order by g.name) lineas
      from (
        select e.kind, e.doc_id, max(e.number) number, max(d.party) party, e.item_id, max(e.name) name, max(e.observed_at) t, sum(e.delta) delta,
          coalesce((array_agg(e.old_qty order by e.id))[1], 0) antes, coalesce((array_agg(e.new_qty order by e.id desc))[1], 0) ahora, bool_or(d.status in ('void', 'deleted')) borrada
        from doc_events e join docs d using (kind, doc_id)
        where e.delta <> 0 and e.observed_at > a and e.observed_at <= b
          and (e.old_qty is distinct from e.new_qty or e.new_status in ('void', 'deleted'))
          and (e.change <> 'nuevo' or (e.kind = 'adj' and not viejo))
          and not exists (select 1 from v_ocultos o where o.item_id = e.item_id and o.motivo = 'administrativo')
        group by e.kind, e.doc_id, e.item_id having sum(e.delta) <> 0) g
      -- Una factura viva que el jefe cambió no sale: si ya cuadra con tu marca es normal, y si no cuadra está en «sabidas».
      -- La que borró y volvió a hacer con el mismo número tampoco: Audit ya la compara en «Para revisar».
      where g.kind <> 'inv' or (g.borrada and not exists (select 1 from docs n where n.kind = 'inv' and n.number = g.number and n.doc_id <> g.doc_id and n.status not in ('void', 'deleted')))
      group by g.kind, g.doc_id, g.number order by 5 desc limit 60) x),
    -- Zoho cambió y no hay documento que lo explique. Lo que subió y volvió a bajar no sale.
    'sueltos', (select coalesce(jsonb_agg(x order by x.cuando desc, x.name), '[]') from (
      select v.item_id, max(v.producto) name, sum(v.cantidad) qty, max(v.cuando) cuando from v_alertas_visibles v
      where v.tipo = 'cambio_sin_documento' and v.cuando > a and v.cuando <= b group by 1 having sum(v.cantidad) <> 0 order by 4 desc limit 200) x),
    -- Mismo cliente, mismo producto y misma cantidad en dos facturas el mismo día: ¿doble?
    'dobles', (select coalesce(jsonb_agg(x order by x.cuando desc), '[]') from (
      select split_part(v.detalle, ' ', 1) n1, split_part(v.detalle, ' ', 3) n2, max(d.party) party, max(v.cuando) cuando,
        jsonb_agg(distinct jsonb_build_object('item_id', v.item_id, 'name', v.producto, 'qty', -v.cantidad)) lineas
      from v_alertas_visibles v left join docs d on d.kind = 'inv' and d.number = split_part(v.detalle, ' ', 1)
      where v.tipo = 'mismo_cliente_misma_cantidad_24h' and v.cuando > a and v.cuando <= b group by 1, 2 order by 4 desc limit 60) x),
    -- Lo que ya marcaste y Zoho todavía tiene distinto. Sale en el reporte para el jefe: aquí solo se recuerda.
    'sabidas', (select coalesce(jsonb_agg(x order by x.cuando desc), '[]') from (
      select v.kind, v.doc_id, v.number, max(v.party) party, max(greatest(v.marked_at, v.zoho_modified)) cuando,
        jsonb_agg(jsonb_build_object('item_id', v.item_id, 'name', v.name, 'zoho', v.zoho_qty, 'real', v.salio) order by v.name) lineas
      from v_despacho_vs_zoho v
      where v.zoho_qty <> v.salio and not exists (select 1 from docs d where d.kind = v.kind and d.doc_id = v.doc_id and d.status in ('void', 'deleted'))
      group by 1, 2, 3 having max(greatest(v.marked_at, v.zoho_modified)) > a and max(greatest(v.marked_at, v.zoho_modified)) <= b order by 5 desc limit 100) x),
    -- Lo de ahora mismo: no depende de la fecha.
    'draft', case when viejo then '[]' else (select coalesce(jsonb_agg(jsonb_build_object('number', d.number, 'party', d.party, 'dias', current_date - d.doc_date) order by d.doc_date), '[]')
      from docs d where d.kind = 'inv' and d.status = 'draft' and d.doc_date < current_date - 1) end,
    'negativos', case when viejo then '[]' else (select coalesce(jsonb_agg(jsonb_build_object('item_id', v.item_id, 'name', v.producto, 'qty', v.cantidad) order by v.cantidad), '[]')
      from v_alertas_visibles v where v.tipo = 'negativo') end);
end $$;
revoke all on function public.audit_fotos(text[]), public.audit_alertas(jsonb) from public, anon;
grant execute on function public.audit_fotos(text[]), public.audit_alertas(jsonb) to authenticated;
