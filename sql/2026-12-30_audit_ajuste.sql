-- Audit · Ajuste para Zoho desde el Informe semanal: hace el archivo, recuerda cuál ya se bajó y no deja corregir lo mismo dos veces.
-- Todo es NUEVO: 1 tabla y 2 funciones. No cambia ninguna función, conteo, marca ni factura que ya existe, y no escribe en Zoho.
-- Se aplica al final, y ANTES de publicar la página.
-- Para quitarlo: drop function public.audit_ajuste(text, jsonb), audit.ajuste_abiertos(); la tabla puede quedarse.

-- Cada archivo que salió de aquí. Sus productos no entran en otro archivo hasta que el jefe lo aplique, o Christian diga que no lo va a usar.
create table if not exists audit.ajuste_archivo (
  ref text primary key, at timestamptz not null default now(), by_user uuid default auth.uid(), descripcion text not null, lineas jsonb not null, descartado_at timestamptz
);
alter table audit.ajuste_archivo enable row level security;
revoke all on audit.ajuste_archivo from public, anon, authenticated;

-- Lo que ya está en camino: archivos bajados que Zoho todavía no aplicó, y cualquier ajuste en Draft dentro de Zoho.
create or replace function audit.ajuste_abiertos()
 returns table(ref text, estado text, at timestamptz, nuestro boolean, lineas jsonb)
 language sql stable set search_path to 'audit', 'pg_temp'
as $function$
  select a.ref, case when exists (select 1 from docs d where d.kind = 'adj' and d.number = a.ref and d.status = 'draft') then 'draft' else 'bajado' end, a.at, true, a.lineas
  from ajuste_archivo a where a.descartado_at is null and not exists (select 1 from docs d where d.kind = 'adj' and d.number = a.ref and d.status = 'adjusted')
    -- Lo subieron y después lo borraron en Zoho: ya no está en camino.
    and not (exists (select 1 from docs d where d.kind = 'adj' and d.number = a.ref) and not exists (select 1 from docs d where d.kind = 'adj' and d.number = a.ref and d.status not in ('void', 'deleted')))
  union all
  select d.number, 'draft', d.zoho_modified, false, (select coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', l.name, 'qty', l.qty) order by l.name), '[]') from doc_lines l where l.kind = 'adj' and l.doc_id = d.doc_id)
  from docs d where d.kind = 'adj' and d.status = 'draft' and not exists (select 1 from ajuste_archivo a where a.ref = d.number and a.descartado_at is null)
$function$;

create or replace function public.audit_ajuste(op text, p jsonb default '{}'::jsonb)
 returns jsonb
 language plpgsql security definer set search_path to 'audit', 'pg_temp'
as $function$
declare v_stock timestamptz; v_docs timestamptz; fresco boolean; corto boolean := coalesce((p->>'corto')::boolean, false); hoy text := to_char(now() at time zone 'America/New_York', 'YYYYMMDD'); inf jsonb; ve jsonb; lin jsonb; malo text; v_ref text; v_desc text; a record; n int;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;
  select max(synced_at) into v_stock from public.pwc_items; select max(finished_at) into v_docs from runs where fetched is not null;
  -- El archivo lleva cuánto sumar o quitar: con un stock viejo saldría mal.
  fresco := coalesce(v_stock > now() - interval '60 minutes' and v_docs > now() - interval '35 minutes', false);

  if op = 'ver' then
    return jsonb_build_object('stock_at', v_stock, 'docs_at', v_docs, 'fresco', fresco,
      'abiertos', (select coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object('descripcion', (select f.descripcion from ajuste_archivo f where x.nuestro and f.ref = x.ref)) order by x.at), '[]') from ajuste_abiertos() x),
      'apagados', (select coalesce(jsonb_agg(i.zoho_id), '[]') from public.pwc_items i where not corto and i.zoho_status = 'inactive' and i.zoho_id in (select s.item_id from stock() s where s.hay <> 0)),
      -- Contados en el warehouse y todavía sin crear en Zoho.
      'nuevos', (select coalesce(jsonb_agg(jsonb_build_object('ref', c.item_ref, 'name', c.name, 'unit', c.unit, 'qty', c.debe_haber) order by c.name), '[]')
        from (select k.id from pi9.campaigns k where k.mode = 'official' order by (k.status <> 'closed') desc, k.created_at desc limit case when corto then 0 else 1 end) k, cuadre_items(k.id) c where c.zoho_id is null and c.debe_haber > 0 and not corto),
      -- Un Bill que trae menos de lo que él recibió: se arregla en el Bill, no con un ajuste.
      'bill_menos', (with re as (select distinct upper(po_number) po from po_recibo),
          bk as (select d.doc_id, d.number, d.party, case when re.po is null then 'bill:' || d.doc_id else 'po:' || re.po end k from docs d left join v_bill_recibo r on r.doc_id = d.doc_id left join re on re.po = upper(r.po) where d.kind = 'bill' and effect('bill', d.status, 1) = 1),
          ce as (select distinct on (c.k, c.item_id) c.k, c.item_id, c.q from compras_estado() c order by c.k, c.item_id, c.t desc),
          bl as (select bk.k, l.item_id, sum(l.qty) q from bk join doc_lines l on l.kind = 'bill' and l.doc_id = bk.doc_id group by 1, 2),
          u as (select k, (array_agg(number order by doc_id))[1] number, max(party) party from bk group by 1)
        select coalesce(jsonb_agg(jsonb_build_object('number', u.number, 'party', u.party, 'item_id', ce.item_id, 'ahora', coalesce(bl.q, 0), 'debe', ce.q)), '[]') from ce join u using (k) left join bl on bl.k = ce.k and bl.item_id = ce.item_id where ce.q > coalesce(bl.q, 0)),
      -- Lo que ya vio el guardián: facturas que explican una diferencia, y compras que repiten lo que salió.
      'marcas', (select coalesce(jsonb_agg(jsonb_build_object('item_id', y->>'item_id', 'number', c->>'number')), '[]') from guardian_ultimo g, jsonb_array_elements(g.res->'casos') c, jsonb_array_elements(c->'lineas') y where c->>'tipo' = 'marca' and c->>'kind' = 'inv' and y->>'motivo' <> 'bayonne'),
      'repite', (select coalesce(jsonb_agg(jsonb_build_object('number', c->>'number', 'inv', c->'extra'->>'inv', 'cajas', c->'extra'->'cajas')), '[]') from guardian_ultimo g, jsonb_array_elements(g.res->'casos') c where c->>'tipo' = 'repite'));

  -- Hace el archivo. Él manda solo qué productos; las cantidades las pone la central con lo de ahora.
  elsif op = 'crear' then
    if not fresco then raise exception 'El stock de Zoho no es de ahora. El archivo solo se hace con el stock al día.'; end if;
    perform pg_advisory_xact_lock(hashtext('audit_ajuste'));
    inf := public.audit_informe(jsonb_build_object('dias', 7)); ve := public.audit_ajuste('ver', '{"corto":true}');
    with q as (select distinct value id from jsonb_array_elements_text(p->'items')),
    s as (select y->>'item_id' id, sum((y->>'cambio')::numeric) c, false rara from jsonb_array_elements(inf->'stock') y group by 1
      union all select y->>'item_id', (y->>'cambio')::numeric, true from jsonb_array_elements(inf->'raras') y),
    l as (select q.id, i.name, i.sku, i.zoho_unit unit, i.zoho_status st, s.c, s.rara,
        (select x->>'ref' from jsonb_array_elements(ve->'abiertos') x, jsonb_array_elements(x->'lineas') y where y->>'item_id' = q.id limit 1) en,
        (select m->>'number' from jsonb_array_elements(ve->'marcas') m where m->>'item_id' = q.id limit 1) doc,
        (select count(*) from public.pwc_items o where o.name = i.name and coalesce(o.sku, '') = coalesce(i.sku, '') and o.zoho_status = 'active') iguales,
        exists (select 1 from jsonb_array_elements(ve->'bill_menos') m where m->>'item_id' = q.id) bill
      from q left join public.pwc_items i on i.zoho_id = q.id left join s on s.id = q.id)
    select jsonb_agg(jsonb_build_object('item_id', id, 'name', name, 'sku', sku, 'unit', unit, 'qty', c) order by name),
      min(case when c is null or c = 0 then coalesce(name, 'Un producto') || ' ya cambió. Abre el informe otra vez.' when en is not null then name || ' ya va en el ajuste ' || en || '.'
        when st is distinct from 'active' then name || ' está apagado en Zoho.' when rara and doc is not null then name || ' se arregla en la factura ' || doc || ', no con un ajuste.'
        when rara and bill then name || ' se arregla en el Bill, no con un ajuste.' when iguales > 1 then 'Zoho tiene dos productos iguales: ' || name || '.' end)
      into lin, malo from l;
    if lin is null then raise exception 'No escogiste ningún producto.'; end if; if malo is not null then raise exception '%', malo; end if;
    -- La descripción dice por qué factura es cada cambio, para que el jefe lo vea en Zoho. Zoho no publica cuántas letras acepta: si pasa de 250, van solo las facturas.
    with e as (select l->>'name' name, (l->>'qty')::numeric q, coalesce(y->>'motivo', 'contado') m, y->>'number' num, y->>'contado' ct from jsonb_array_elements(lin) l left join jsonb_array_elements(inf->'stock') y on y->>'item_id' = l->>'item_id'),
    g as (select case m when 'bayonne' then num || ' (goods came from Bayonne)' when 'factura' then num || ' (shipped different)' else 'Warehouse count' end t, m = 'contado' c, string_agg(distinct name || ' ' || case when q > 0 then '+' else '' end || trim_scale(q), ', ') prods from e group by 1, 2)
    select case when length(largo) <= 250 then largo when length(corta) <= 250 then corta else left(corta, 247) || '...' end into v_desc
    from (select string_agg(t || ': ' || prods, '; ' order by c, t) largo, string_agg(t, '; ' order by c, t) corta from g) z;
    select count(*) + 1 into n from ajuste_archivo where ref like 'PI9-AJUSTE-' || hoy || '-%'; v_ref := 'PI9-AJUSTE-' || hoy || '-' || n;
    insert into ajuste_archivo(ref, descripcion, lineas) values (v_ref, v_desc, lin);

  -- El mismo archivo otra vez, solo si todavía es lo que falta y no está en Zoho.
  elsif op = 'bajar' then
    if not fresco then raise exception 'El stock de Zoho no es de ahora. El archivo solo se baja con el stock al día.'; end if;
    v_ref := p->>'ref'; select * into a from ajuste_abiertos() x where x.ref = v_ref and x.nuestro;
    if a.ref is null or a.estado <> 'bajado' then raise exception 'Ese ajuste ya está en Zoho.'; end if;
    select min(y->>'name') into malo from jsonb_array_elements(a.lineas) y left join zoho_dif() z on z.item_id = y->>'item_id' where -coalesce(z.dif, 0) <> (y->>'qty')::numeric;
    if malo is not null then raise exception 'Ya no sirve: % cambió en Zoho. Quítalo y haz uno nuevo.', malo; end if;

  -- «Ya no lo voy a usar». Si ya está en Zoho, primero se borra allá.
  elsif op = 'quitar' then
    if exists (select 1 from ajuste_abiertos() x where x.ref = p->>'ref' and x.estado = 'draft') then raise exception 'Ese ajuste ya está en Zoho. Primero tu jefe lo borra allá.'; end if;
    update ajuste_archivo set descartado_at = now() where ref = p->>'ref' and descartado_at is null;
    return jsonb_build_object('ok', true);
  else raise exception 'op'; end if;

  return (select jsonb_build_object('ref', f.ref, 'fecha', to_char(f.at at time zone 'America/New_York', 'YYYY-MM-DD'), 'descripcion', f.descripcion, 'lineas', f.lineas) from ajuste_archivo f where f.ref = v_ref);
end $function$;

revoke all on function audit.ajuste_abiertos() from public, anon, authenticated;
revoke all on function public.audit_ajuste(text, jsonb) from public, anon;
grant execute on function public.audit_ajuste(text, jsonb) to authenticated;

-- El archivo de 3 líneas que ya se le dio el 29 de diciembre (cajas de la orden 18859 que se contaron en 0). Así no se corrige dos veces.
insert into audit.ajuste_archivo(ref, at, descripcion, lineas)
select '3-PI9-18859-20261229', '2026-12-29 20:00+00', 'Count correction: boxes set aside for order 18859 were counted as 0.', jsonb_agg(jsonb_build_object('item_id', i.zoho_id, 'name', i.name, 'sku', i.sku, 'unit', i.zoho_unit, 'qty', v.q) order by i.name)
from (values ('173635000062479788', 2), ('173635000036120481', 2), ('173635000031909910', 14)) v(id, q) join public.pwc_items i on i.zoho_id = v.id having count(*) = 3
on conflict (ref) do nothing;
