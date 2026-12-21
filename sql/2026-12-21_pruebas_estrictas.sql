-- Prime Audit + PI9 · arreglos de las pruebas estrictas del 21 dic 2026.
-- Solo cambia funciones y una vista. No toca conteos, fotos, papeles, marcas ni Zoho. Se puede correr otra vez sin problema.
-- Prueba: tests/lab/sql/ (copia local de la central con datos inventados).
--  1. Orden que salió ANTES de contar y se factura DESPUÉS: ya no se resta dos veces (se usa la marca, o la app pregunta).
--  2. El informe, la plantilla de Zoho y el respaldo también salen con la campaña ya cerrada.
--  3. Buscar un producto en "Órdenes sin factura" muestra la orden completa (antes, al marcar, se perdían las otras líneas).
--  4. Producto repetido en dos líneas de la misma orden: se suma.
--  5. Extra (+N) que el jefe después factura: ya no sale "no cuadra".
--  6. Orden facturada en parte: la marca y el papel esperan a la factura nueva, no van a la vieja.
--  7. Producto que está en Zoho pero no en la lista del conteo: se puede agregar y contar, con su stock de Zoho.
begin;
-- Copia de las funciones de antes, por si hay que volver atrás.
insert into pi9.fn_versions(fn, def, why)
select p.oid::regprocedure::text, pg_get_functiondef(p.oid), 'antes de 2026-12-21_pruebas_estrictas'
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where (n.nspname, p.proname) in (('public','audit_conteo'),('audit','cuadre_items'),('public','audit_ordenes'),('audit','so_marca_aplicar'),('audit','so_evid_pasar'),('pi9','cut_guard'),('public','pi9'))
  and not exists (select 1 from pi9.fn_versions v where v.why = 'antes de 2026-12-21_pruebas_estrictas' and v.fn = p.oid::regprocedure::text);

-- Factura que le toca a una orden. Si la orden ya estaba facturada en parte, solo vale una factura creada después de `desde`.
create or replace function audit.so_factura(n text, desde timestamptz) returns setof audit.docs
language sql stable set search_path to 'audit', 'pg_temp' as $function$
  select x.* from docs x
  where x.kind = 'inv' and coalesce(x.status,'') not in ('draft','void')
    and x.refs ~* ('(^|[^0-9])' || regexp_replace(n, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')
    and (x.zoho_created > desde or not exists (
      select 1 from so_orders o, jsonb_array_elements(coalesce(o.lines, '[]')) l
      where o.number = n and coalesce((l->>'qty_inv')::numeric, 0) > 0
        and exists (select 1 from jsonb_array_elements(o.lines) k where coalesce((k->>'qty')::numeric, 0) > coalesce((k->>'qty_inv')::numeric, 0))))
  order by (x.zoho_created > desde) desc nulls last, x.zoho_created desc nulls last limit 1
$function$;

-- ¿Christian marcó esta salida en la orden antes de contar el producto? Entonces el conteo ya no tenía esas cajas.
create or replace function audit.salio_antes(k text, num text, it text, delta numeric, c1 timestamptz) returns boolean
language sql stable set search_path to 'audit', 'pg_temp' as $function$
  select k = 'inv' and delta < 0 and c1 is not null and abs(delta) <= coalesce((
      select sum((l->>'pedido')::numeric) from so_marca m, jsonb_array_elements(m.lineas) l
      where m.id = (select max(z.id) from so_marca z where z.aplicado_inv = num) and m.marked_at < c1 and l->>'item_id' = it), 0)
    + coalesce((select sum(e.qty) from extras e join docs d on d.kind = 'inv' and d.number = num
      where e.kind = 'so' and e.removed_at is null and e.item_id = it and e.created_at < c1
        and d.refs ~* ('(^|[^0-9])' || regexp_replace(e.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')), 0)
$function$;
revoke all on function audit.so_factura(text, timestamptz), audit.salio_antes(text, text, text, numeric, timestamptz) from public;

CREATE OR REPLACE FUNCTION public.audit_conteo(op text, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pi9', 'pg_temp'
AS $function$
declare camp record; res jsonb;
begin
  if not public.audit_is_owner() then raise exception 'SIN_PERMISO'; end if;
  if nullif(p->>'campaign_id','') is not null then
    select * into camp from pi9.campaigns where id = (p->>'campaign_id')::uuid;
  else
    select * into camp from pi9.campaigns order by (status <> 'closed') desc, created_at desc limit 1;
  end if;
  if camp.id is null then return jsonb_build_object('campana', null); end if;

  if op = 'responder' then
    if p->>'cuando' is null then
      delete from conteo_resp where campaign_id = camp.id and event_id = (p->>'event_id')::bigint;
    else
      insert into conteo_resp(campaign_id, event_id, cuando, by_user) values (camp.id, (p->>'event_id')::bigint, p->>'cuando', auth.uid())
      on conflict (campaign_id, event_id) do update set cuando = excluded.cuando, by_user = excluded.by_user, at = now();
    end if;
    return jsonb_build_object('ok', true);
  end if;

  if op = 'estado' then
    with mv as (
      select e.id event_id, e.kind, e.number, d.party, e.item_id, x.item_ref, x.name, x.zoho_stock zoho_corte,
             e.delta, e.change, e.zoho_modified t,
             (select min(least(l.client_at, l.server_at)) from pi9.lines l where l.campaign_id = camp.id and l.item_ref = x.item_ref and not l.voided) c1,
             (select max(l.server_at) from pi9.lines l where l.campaign_id = camp.id and l.item_ref = x.item_ref and not l.voided) c2,
             r.cuando resp
      from doc_events e
      join pi9.cut x on x.campaign_id = camp.id and x.zoho_id = e.item_id
      left join docs d on d.kind = e.kind and d.doc_id = e.doc_id
      left join conteo_resp r on r.campaign_id = camp.id and r.event_id = e.id
      where e.zoho_modified > camp.cut_synced_at and coalesce(e.delta, 0) <> 0
        -- Con la campaña cerrada también se miran las facturas de los 10 días siguientes: pueden ser de algo que salió antes de contar.
        and (camp.closed_at is null or e.zoho_modified <= camp.closed_at
             or (e.kind <> 'adj' and e.zoho_modified <= camp.closed_at + interval '10 days'))),
    m0 as (select *, audit.salio_antes(kind, number, item_id, delta, c1) marcada,
             case when c1 is null or t < c1 then 'antes' when t > c2 then 'despues' else 'dudoso' end s0 from mv),
    -- Diferencia del conteo con lo que ya se sabe que fue antes.
    d0 as (select m.item_ref, (select tt.total from pi9.totals tt where tt.campaign_id = camp.id and tt.item_ref = m.item_ref)
             - (max(zoho_corte) + coalesce(sum(delta) filter (where coalesce(resp, case when marcada then 'antes' else s0 end) = 'antes'), 0)) dif0
           from m0 m group by m.item_ref),
    -- Registrado después de contar, pero al contar ya faltaban (o sobraban) esas cajas: se pregunta, no se adivina.
    mv2 as (select m0.*, case when marcada then 'antes'
              when s0 = 'despues' and kind <> 'adj' and d0.dif0 <> 0 and sign(delta) = sign(d0.dif0) and abs(delta) <= abs(d0.dif0)
                   and t < c2 + interval '10 days' then 'dudoso'
              else s0 end sugerido
            from m0 left join d0 using (item_ref)),
    mv3 as (select *, coalesce(resp, case when sugerido = 'dudoso' then null else sugerido end) final from mv2),
    it as (select item_ref, max(name) name, max(zoho_corte) zoho_corte,
             (select total from pi9.totals tt where tt.campaign_id = camp.id and tt.item_ref = m.item_ref) contado,
             sum(delta) filter (where final = 'antes') ajuste_antes, sum(delta) total_mov,
             count(*) filter (where final is null) sin_decidir,
             jsonb_agg(jsonb_build_object('event_id', event_id, 'kind', kind, 'number', number, 'party', party, 'delta', delta, 'change', change,
               't', t, 'contado_desde', c1, 'contado_hasta', c2, 'sugerido', sugerido, 'marcada', marcada, 'respuesta', resp, 'final', final) order by t) movs
           from mv3 m group by item_ref)
    select jsonb_build_object(
      'campana', jsonb_build_object('id', camp.id, 'name', camp.name, 'mode', camp.mode, 'status', camp.status, 'corte', camp.cut_synced_at, 'cerrada', camp.closed_at),
      'productos', coalesce(jsonb_agg(jsonb_build_object('item_ref', item_ref, 'name', name, 'zoho_corte', zoho_corte, 'contado', contado,
         'ajuste_antes', coalesce(ajuste_antes, 0), 'zoho_comparable', zoho_corte + coalesce(ajuste_antes, 0), 'total_mov', total_mov,
         'diferencia', case when contado is not null then contado - (zoho_corte + coalesce(ajuste_antes, 0)) end,
         'sin_decidir', sin_decidir, 'movs', movs) order by sin_decidir desc, name), '[]'),
      'pendientes', coalesce(sum(sin_decidir), 0))
    into res from it;
    -- Faltan en el conteo y están en una orden que todavía no tiene factura: si se ajusta ahora, la factura las resta otra vez.
    res := res || jsonb_build_object('por_facturar', (
      select coalesce(jsonb_agg(jsonb_build_object('item_ref', f.item_ref, 'name', f.name, 'diferencia', f.dif, 'pendiente', o.pend, 'ordenes', o.nums) order by f.name), '[]')
      from (select x.item_ref, x.name, x.zoho_id, tt.total - (x.zoho_stock + coalesce((select (y->>'ajuste_antes')::numeric
                     from jsonb_array_elements(res->'productos') y where y->>'item_ref' = x.item_ref), 0)) dif
            from pi9.cut x join pi9.totals tt on tt.campaign_id = x.campaign_id and tt.item_ref = x.item_ref
            where x.campaign_id = camp.id and x.kind = 'eligible' and x.zoho_id is not null) f
      join (select v.item_id, sum(v.pendiente) pend, string_agg(distinct v.number, ', ') nums from v_so_pendiente v group by 1) o on o.item_id = f.zoho_id
      where f.dif < 0));
    return res;
  end if;
  raise exception 'op';
end $function$;

CREATE OR REPLACE FUNCTION audit.cuadre_items(camp_id uuid)
 RETURNS TABLE(item_ref text, zoho_id text, sku text, name text, unit text, nuevo boolean, contado numeric, contado_at timestamp with time zone, dif_conteo numeric, ajustado numeric, ajustes text, movido numeric, debe_haber numeric, zoho numeric, dif numeric, estado text, corregido boolean, preguntas jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'audit', 'pi9', 'pg_temp'
AS $function$
  with camp as (select * from pi9.campaigns where id = camp_id),
  ln as (select l.item_ref, sum(l.qty)::numeric total, min(least(l.client_at, l.server_at)) c1, max(l.server_at) c2
         from pi9.lines l where l.campaign_id = camp_id and not l.voided group by 1),
  base as (
    select x.item_ref, x.sku, x.name, x.count_unit unit, x.zoho_status = 'new_in_count' nuevo, x.zoho_stock corte,
           ln.total, ln.c1, ln.c2, coalesce(x.zoho_id, nn.zoho_id) zoho_id
    from ln join pi9.cut x on x.campaign_id = camp_id and x.item_ref = ln.item_ref and x.kind = 'eligible'
    -- Producto nuevo del conteo: se busca si el jefe ya lo creó en Zoho con el mismo nombre.
    left join lateral (select i.zoho_id from public.pwc_items i
      where x.zoho_id is null and upper(btrim(regexp_replace(i.name, '\s+', ' ', 'g'))) = upper(btrim(regexp_replace(x.name, '\s+', ' ', 'g')))
      order by (i.zoho_status = 'active') desc limit 1) nn on true),
  ult as (select max(finished_at) t from runs where fetched is not null),
  mv as (
    select b.item_ref, e.id, e.kind, e.doc_id, e.number, e.delta, e.zoho_modified t, r.cuando resp, b.c1, b.c2,
           coalesce(r.cuando, case when audit.salio_antes(e.kind, e.number, e.item_id, e.delta, b.c1) then 'antes' when e.zoho_modified < b.c1 then 'antes' when e.zoho_modified > b.c2 then 'despues' end) final
    from base b cross join camp
    join doc_events e on e.item_id = b.zoho_id and coalesce(e.delta, 0) <> 0 and e.zoho_modified > camp.cut_synced_at
    left join public.pwc_items i on i.zoho_id = b.zoho_id
    left join conteo_resp r on r.campaign_id = camp_id and r.event_id = e.id
    where e.zoho_modified <= i.synced_at),   -- lo que Zoho movió después de la última lectura del stock todavía no se compara
  d0 as (
    select b.*, case when b.nuevo then null else b.total - (b.corte + coalesce((select sum(delta) from mv where mv.item_ref = b.item_ref and final = 'antes'), 0)) end dif0
    from base b),
  mv2 as (
    select mv.*, mv.kind <> 'adj' and mv.resp is null and (mv.final is null
        or (mv.final = 'despues' and d.dif0 <> 0 and sign(mv.delta) = sign(d.dif0) and abs(mv.delta) <= abs(d.dif0) and mv.t < mv.c2 + interval '10 days')) pregunta
    from mv join d0 d using (item_ref)),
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
           d.total + coalesce(ag.movido, 0) debe,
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

CREATE OR REPLACE FUNCTION public.audit_ordenes(op text, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
declare res jsonb; q text := nullif(trim(coalesce(p->>'q','')),'');
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;
  if op = 'codigo' then
    if coalesce(trim(p->>'code'),'') !~ '^[0-9a-zA-Z.]{20,200}$' then raise exception 'Ese código no se ve bien. Cópialo otra vez de Zoho.'; end if;
    insert into so_auth(id, code, code_at, error) values (1, trim(p->>'code'), now(), null)
      on conflict (id) do update set code = excluded.code, code_at = now(), error = null;
    perform net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_url') || '/functions/v1/audit-sync',
      headers := jsonb_build_object('Content-Type','application/json',
        'Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_anon'),
        'x-pwc-key', (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_key')),
      body := '{"so_only":true}'::jsonb, timeout_milliseconds := 60000);
    return jsonb_build_object('ok', true);
  elsif op = 'estado' then
    select jsonb_build_object(
      'conectado', exists (select 1 from vault.secrets where name = 'zoho_so_refresh'),
      'ok_at', (select ok_at from so_auth where id = 1), 'error', (select error from so_auth where id = 1),
      'esperando', exists (select 1 from so_auth where id = 1 and code is not null and code_at > now() - interval '15 minutes'),
      'ordenes', (select count(distinct so_id) from v_so_pendiente),
      'leidas', (select count(*) from so_orders),
      'sin_lineas', (select count(*) from so_orders where lines is null and coalesce(status,'') not in ('void','closed')
                       and coalesce(invoiced_status,'') <> 'invoiced' and so_date >= current_date - 45)) into res;
  elsif op = 'lista' then
    select coalesce(jsonb_agg(o order by o.so_date desc, o.number desc), '[]') into res from (
      select v.so_id, v.number, v.so_date, v.status, v.invoiced_status, v.customer, v.reference, v.zoho_created,
             -- Una fila por producto (hay órdenes con el mismo producto en dos líneas). qty = lo que falta por facturar.
             jsonb_agg(jsonb_build_object('item_id', v.item_id, 'name', v.name, 'sku', v.sku, 'qty', v.pendiente, 'qty_inv', v.qty_inv,
               'pendiente', v.pendiente, 'saldo', (select i.stock_on_hand from public.pwc_items i where i.zoho_id = v.item_id)) order by v.name) lineas,
             sum(v.pendiente) cajas,
             (select to_jsonb(m) from so_marca m where m.number = v.number and m.aplicado_inv is null order by m.id desc limit 1) marca,
             (select count(*) from evidence e where e.kind = 'so' and e.number = v.number) papeles,
             (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'path', e.path) order by e.id), '[]') from evidence e
               where e.kind = 'so' and e.number = v.number and e.drive_at is null) sin_drive
      from (select so_id, number, so_date, status, invoiced_status, customer, reference, zoho_created, item_id, max(name) name, max(sku) sku,
                   sum(qty_inv) qty_inv, sum(pendiente) pendiente
            from v_so_pendiente group by so_id, number, so_date, status, invoiced_status, customer, reference, zoho_created, item_id,
                 case when coalesce(item_id,'') = '' then name end) v
      -- La búsqueda elige órdenes, no líneas: la orden siempre sale completa.
      where q is null or v.so_id in (select w.so_id from v_so_pendiente w
        where w.number ilike '%'||q||'%' or w.customer ilike '%'||q||'%' or w.name ilike '%'||q||'%' or w.sku ilike q)
      group by v.so_id, v.number, v.so_date, v.status, v.invoiced_status, v.customer, v.reference, v.zoho_created
      limit 300) o;
  elsif op = 'producto' then
    select coalesce(jsonb_agg(x order by x.pendiente desc, x.name), '[]') into res from (
      select v.item_id, max(v.name) name, max(v.sku) sku, sum(v.pendiente) pendiente,
             (select i.stock_on_hand from public.pwc_items i where i.zoho_id = v.item_id) saldo,
             jsonb_agg(jsonb_build_object('number', v.number, 'customer', v.customer, 'so_date', v.so_date, 'status', v.status, 'pendiente', v.pendiente) order by v.so_date) ordenes
      from v_so_pendiente v
      where q is null or v.name ilike '%'||q||'%' or v.sku ilike q
      group by v.item_id limit 600) x;
  elsif op = 'marcar' then
    declare s record; v_l jsonb;
    begin
      select * into s from so_orders where so_id = p->>'so_id';
      if not found then raise exception 'Orden no encontrada'; end if;
      select coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', l.name, 'pedido', l.pedido,
               'salio', least(l.pedido, greatest(0, coalesce((x.y->>'salio')::numeric, l.pedido)))) order by l.pos), '[]') into v_l
        from (select z->>'item_id' item_id, max(z->>'name') name, min(o) pos,
                     sum(coalesce((z->>'qty')::numeric, 0) - coalesce((z->>'qty_inv')::numeric, 0)) pedido
              from jsonb_array_elements(coalesce(s.lines, '[]')) with ordinality as t(z, o)
              where coalesce(z->>'item_id','') <> '' and coalesce((z->>'qty')::numeric, 0) > coalesce((z->>'qty_inv')::numeric, 0)
              group by 1) l
        left join lateral (select y from jsonb_array_elements(coalesce(p->'lineas','[]')) y where y->>'item_id' = l.item_id limit 1) x on true;
      insert into so_marca(so_id, number, customer, estado, nota, lineas)
        values (s.so_id, s.number, s.customer,
          case when exists (select 1 from jsonb_array_elements(v_l) e where (e->>'salio')::numeric < (e->>'pedido')::numeric) then 'falto' else 'completo' end,
          left(nullif(trim(coalesce(p->>'nota','')),''), 500), v_l)
        returning to_jsonb(so_marca.*) into res;
      perform so_marca_aplicar();
    end;
  else raise exception 'op';
  end if;
  return coalesce(res, 'null'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION audit.so_marca_aplicar()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
declare m record; d record; v_lineas jsonb; n int := 0;
begin
  for m in select distinct on (number) * from so_marca order by number, id desc loop
    continue when m.aplicado_inv is not null;
    select * into d from so_factura(m.number, m.marked_at);
    continue when not found;
    continue when not exists (select 1 from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id);
    if not exists (select 1 from dispatch z where z.kind = 'inv' and z.doc_id = d.doc_id) then
      select coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', l.name, 'facturado', l.qty,
               'salio', least(l.qty, greatest(0, coalesce((x.y->>'salio')::numeric
                   -- Cajas que se agregaron a mano a la orden (+N) y el jefe ya puso en la factura.
                   + coalesce((select sum(e.qty) from extras e where e.kind = 'so' and e.number = m.number and e.item_id = l.item_id and e.removed_at is null), 0), l.qty)))) order by l.name), '[]') into v_lineas
        from doc_lines l
        left join lateral (select y from jsonb_array_elements(m.lineas) y where y->>'item_id' = l.item_id limit 1) x on true
        where l.kind = 'inv' and l.doc_id = d.doc_id;
      insert into dispatch(kind, doc_id, number, estado, nota, lineas, zoho_modified_al_marcar, marked_by, marked_at)
        values ('inv', d.doc_id, d.number,
          case when exists (select 1 from jsonb_array_elements(v_lineas) e where (e->>'salio')::numeric < (e->>'facturado')::numeric) then 'falto' else 'completo' end,
          left('Marcado en la orden ' || m.number || coalesce(' · ' || m.nota, ''), 500), v_lineas, d.zoho_modified, m.marked_by, m.marked_at);
    end if;
    update so_marca set aplicado_inv = d.number, aplicado_at = now() where number = m.number and aplicado_inv is null;
    n := n + 1;
  end loop;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION audit.so_evid_pasar()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
declare e record; d record; n int := 0;
begin
  for e in select number, min(created_at) desde from evidence where kind = 'so' and number is not null group by number loop
    select * into d from so_factura(e.number, e.desde);
    continue when not found;
    update evidence set kind = 'inv', doc_id = d.doc_id,
      nota = left(coalesce(nota || ' · ', '') || 'Subido en la orden ' || e.number, 500), number = d.number
      where kind = 'so' and number = e.number;
    n := n + 1;
  end loop;
  return n;
end $function$;

create or replace view audit.v_despacho_vs_zoho as
 WITH m AS (
         SELECT v_despacho_actual.id,
            v_despacho_actual.kind,
            v_despacho_actual.doc_id,
            v_despacho_actual.number,
            v_despacho_actual.estado,
            v_despacho_actual.nota,
            v_despacho_actual.lineas,
            v_despacho_actual.zoho_modified_al_marcar,
            v_despacho_actual.marked_by,
            v_despacho_actual.marked_at
           FROM audit.v_despacho_actual
        ), sl AS (
         SELECT m_1.kind,
            m_1.doc_id,
            x.value ->> 'item_id'::text AS item_id,
            x.value ->> 'name'::text AS name,
            (x.value ->> 'salio'::text)::numeric AS salio,
            NULLIF(x.value ->> 'cambio_por'::text, ''::text) AS cambio_por
           FROM m m_1,
            LATERAL jsonb_array_elements(m_1.lineas) x(value)
        ), zl AS (
         SELECT l.kind,
            l.doc_id,
            l.item_id,
            l.name,
            l.qty
           FROM audit.doc_lines l
             JOIN m m_1 USING (kind, doc_id)
        ), u AS (
         SELECT sl_1.kind,
            sl_1.doc_id,
            sl_1.item_id
           FROM sl sl_1
        UNION
         SELECT zl_1.kind,
            zl_1.doc_id,
            zl_1.item_id
           FROM zl zl_1
        )
 SELECT m.kind,
    m.doc_id,
    m.number,
    d.party,
    m.estado,
    m.marked_at,
    d.zoho_modified,
    d.zoho_modified > m.marked_at AS editada_despues,
    u.item_id,
    COALESCE(zl.name, sl.name) AS name,
    COALESCE(zl.qty, 0::numeric) AS zoho_qty,
    -- Extra (+N) puesto en la factura a mano y que el jefe agregó después en Zoho: también salió.
    CASE WHEN COALESCE(sl.salio, 0::numeric) < COALESCE(zl.qty, 0::numeric) AND d.zoho_modified > m.marked_at
      THEN LEAST(COALESCE(zl.qty, 0::numeric), COALESCE(sl.salio, 0::numeric) + COALESCE((SELECT sum(e.qty) FROM audit.extras e
        WHERE e.kind = 'inv' AND m.kind = 'inv' AND e.number = m.number AND e.item_id = u.item_id AND e.removed_at IS NULL), 0::numeric))
      ELSE COALESCE(sl.salio, 0::numeric) END AS salio,
    sl.cambio_por
   FROM u
     JOIN m USING (kind, doc_id)
     JOIN audit.docs d USING (kind, doc_id)
     LEFT JOIN zl USING (kind, doc_id, item_id)
     LEFT JOIN sl USING (kind, doc_id, item_id);

CREATE OR REPLACE FUNCTION pi9.cut_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' and old.zoho_status = 'new_in_count'
     and (to_jsonb(new) - 'photo') = (to_jsonb(old) - 'photo') then
    return new;
  end if;
  -- Producto que está en Zoho pero no en la lista del conteo: solo pasa a "se cuenta". Su nombre y su stock de Zoho no cambian.
  if tg_op = 'UPDATE' and old.kind in ('not_in_catalog','review','pending_arrival') and new.kind = 'eligible' and new.count_unit is not null
     and (to_jsonb(new) - array['kind','count_unit','added_by','added_at','note']) = (to_jsonb(old) - array['kind','count_unit','added_by','added_at','note']) then
    return new;
  end if;
  raise exception 'INMUTABLE';
end $function$;

CREATE OR REPLACE FUNCTION public.pi9(op text, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  u uuid := auth.uid();
  me pi9.members;
  camp pi9.campaigns;
  ans jsonb;
  e jsonb;
  ok jsonb := '[]';
  bad jsonb := '[]';
  c pi9.cut;
  t pi9.entries;
  prev pi9.entries;
  eid uuid;
  n int;
  nref text;
begin
  if u is null then raise exception 'ACCESO'; end if;
  select * into me from pi9.members where user_id = u and active;
  if me.user_id is null then raise exception 'ACCESO'; end if;
  select * into camp from pi9.campaigns where status = 'open';
  p := coalesce(p, '{}'::jsonb);

  if op = 'me' then
    return jsonb_build_object('user', u, 'name', me.display_name, 'role', me.role,
      'campaign', case when camp.id is null then null else jsonb_build_object(
        'id', camp.id, 'name', camp.name, 'mode', camp.mode, 'cut_synced_at', camp.cut_synced_at,
        'created_at', camp.created_at) end,
      'server_at', now());
  end if;

  if op = 'tasks' then
    if camp.id is null then return jsonb_build_object('campaign', null, 'items', '[]'::jsonb); end if;
    if me.role = 'owner' then
      select coalesce(jsonb_agg(jsonb_build_object(
          'ref', x.item_ref, 'sku', x.sku, 'name', x.name, 'unit', x.count_unit, 'kind', x.kind,
          'stock', x.zoho_stock, 'zunit', x.zoho_unit, 'cand', (select jsonb_build_object('url', pc.url, 'page', pc.page) from pi9.item_photo_cand pc where pc.zoho_id = x.zoho_id and pc.status = 'pending'), 'to', a.user_id, 'new', x.zoho_status = 'new_in_count', 'note', x.note, 'photo', x.photo, 'zoho', x.zoho_id, 'pic', (select ph.base from pi9.item_photo ph where ph.zoho_id = x.zoho_id)) order by x.name), '[]')
        into ans
      from pi9.cut x left join pi9.assignments a on a.campaign_id = x.campaign_id and a.item_ref = x.item_ref
      where x.campaign_id = camp.id and x.kind in ('eligible','review','pending_arrival');
    else
      select coalesce(jsonb_agg(jsonb_build_object(
          'ref', x.item_ref, 'sku', x.sku, 'name', x.name, 'unit', x.count_unit, 'kind', x.kind,
          'lim', case when x.zoho_stock >= 0 then ceil((x.zoho_stock * 2 + 5) / 10.0) * 10 end, 'new', x.zoho_status = 'new_in_count', 'note', x.note, 'photo', x.photo, 'zoho', x.zoho_id, 'pic', (select ph.base from pi9.item_photo ph where ph.zoho_id = x.zoho_id)) order by x.name), '[]')
        into ans
      from pi9.cut x
      where x.campaign_id = camp.id and x.kind = 'eligible';
    end if;
    return jsonb_build_object('campaign', camp.id, 'items', ans);
  end if;

  if op = 'push' then
    if camp.id is null then raise exception 'SIN_CAMPANA'; end if;
    if jsonb_typeof(p->'entries') is distinct from 'array' or jsonb_array_length(p->'entries') > 300 then
      raise exception 'LOTE';
    end if;
    for e in select * from jsonb_array_elements(p->'entries') loop
      begin
        eid := (e->>'id')::uuid;
        prev := null;
        select * into prev from pi9.entries where id = eid;
        if prev.id is not null then
          if prev.item_ref = e->>'ref' and prev.op = e->>'op' and prev.qty is not distinct from (e->>'qty')::int
             and prev.user_id = u then
            ok := ok || jsonb_build_object('id', eid, 'seq', prev.seq, 'dup', true);
          else
            bad := bad || jsonb_build_object('id', eid, 'error', 'ID_REPETIDO');
          end if;
          continue;
        end if;
        if (e->>'campaign')::uuid is distinct from camp.id then
          bad := bad || jsonb_build_object('id', eid, 'error', 'OTRA_CAMPANA'); continue;
        end if;
        c := null;
        select * into c from pi9.cut where campaign_id = camp.id and item_ref = e->>'ref';
        if c.item_ref is null then bad := bad || jsonb_build_object('id', eid, 'error', 'PRODUCTO'); continue; end if;
        if c.kind <> 'eligible' then bad := bad || jsonb_build_object('id', eid, 'error', 'NO_CONTABLE'); continue; end if;
        if e->>'op' in ('count','zero') and e->>'unit' is distinct from c.count_unit then
          bad := bad || jsonb_build_object('id', eid, 'error', 'UNIDAD'); continue;
        end if;
        if e->>'op' in ('correct','void') then
          t := null;
          select * into t from pi9.entries where id = (e->>'target')::uuid;
          if t.id is null or t.campaign_id <> camp.id or t.item_ref <> c.item_ref or t.op not in ('count','zero') then
            bad := bad || jsonb_build_object('id', eid, 'error', 'DESTINO'); continue;
          end if;
          if me.role <> 'owner' and t.user_id <> u then
            bad := bad || jsonb_build_object('id', eid, 'error', 'DESTINO_AJENO'); continue;
          end if;
          if exists (select 1 from pi9.entries v where v.target = t.id and v.op = 'void') then
            bad := bad || jsonb_build_object('id', eid, 'error', 'ANULADA'); continue;
          end if;
        end if;
        insert into pi9.entries (id, campaign_id, item_ref, user_id, device, op, qty, unit, target, reason, client_at)
        values (eid, camp.id, c.item_ref, u, left(coalesce(e->>'device','?'), 40), e->>'op', (e->>'qty')::int,
                case when e->>'op' in ('count','zero') then c.count_unit end,
                (e->>'target')::uuid, nullif(btrim(e->>'reason'), ''),
                least(coalesce((e->>'at')::timestamptz, now()), now() + interval '5 minutes'))
        returning * into t;
        ok := ok || jsonb_build_object('id', eid, 'seq', t.seq);
      exception when others then
        bad := bad || jsonb_build_object('id', e->>'id', 'error', left(sqlerrm, 80));
      end;
    end loop;
    return jsonb_build_object('ok', ok, 'rejected', bad, 'server_at', now());
  end if;

  if op = 'pull' then
    if camp.id is null then return jsonb_build_object('entries', '[]'::jsonb); end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'seq', x.seq, 'ref', x.item_ref, 'op', x.op,
        'qty', x.qty, 'unit', x.unit, 'target', x.target, 'reason', x.reason, 'device', x.device,
        'by', m.display_name, 'at', x.client_at, 'server_at', x.server_at) order by x.seq), '[]')
      into ans
    from (select * from pi9.entries x
          where x.campaign_id = camp.id and x.seq > coalesce((p->>'since')::bigint, 0)
          order by x.seq limit 2000) x
    join pi9.members m on m.user_id = x.user_id;
    return jsonb_build_object('campaign', camp.id, 'entries', ans);
  end if;

  if op = 'new_item' then
    if camp.id is null then raise exception 'SIN_CAMPANA'; end if;
    if length(coalesce(btrim(p->>'name'), '')) < 3 then raise exception 'NOMBRE'; end if;
    if coalesce(p->>'unit', '') not in ('MC','DISPLAY','SACK','CASE','OTHER') then raise exception 'UNIDAD'; end if;
    c := null;
    select * into c from pi9.cut where campaign_id = camp.id and upper(btrim(regexp_replace(name, '\s+', ' ', 'g'))) = upper(btrim(regexp_replace(p->>'name', '\s+', ' ', 'g')))
      order by (kind = 'eligible') desc, (kind in ('not_in_catalog','review','pending_arrival')) desc limit 1;
    if c.kind = 'eligible' then raise exception 'YA_EXISTE'; end if;
    if c.kind in ('excluded','service') then raise exception 'EXCLUIDO'; end if;
    -- Está en Zoho, pero no estaba en la lista del conteo: se agrega ese mismo, con su stock de Zoho.
    if c.item_ref is not null then
      update pi9.cut set kind = 'eligible', count_unit = p->>'unit', added_by = u, added_at = now(),
        note = nullif(left(btrim(coalesce(p->>'note', '')), 200), '') where campaign_id = camp.id and item_ref = c.item_ref;
      return jsonb_build_object('ref', c.item_ref, 'en_zoho', true);
    end if;
    nref := 'NEW-' || substr(md5(random()::text || clock_timestamp()::text), 1, 10);
    insert into pi9.cut (campaign_id, item_ref, name, kind, count_unit, zoho_status, added_by, added_at, note, photo)
    values (camp.id, nref, left(upper(btrim(p->>'name')), 120), 'eligible', p->>'unit', 'new_in_count', u, now(),
            nullif(left(btrim(coalesce(p->>'note', '')), 200), ''),
            case when p->>'photo' ~ '^new/[0-9a-f-]{36}\.jpg$' then p->>'photo' end);
    return jsonb_build_object('ref', nref);
  end if;

  if op = 'set_photo' then
    if camp.id is null then raise exception 'SIN_CAMPANA'; end if;
    if coalesce(p->>'photo', '') !~ '^new/[0-9a-f-]{36}\.jpg$' then raise exception 'FOTO'; end if;
    update pi9.cut set photo = p->>'photo' where campaign_id = camp.id and item_ref = p->>'ref' and zoho_status = 'new_in_count';
    get diagnostics n = row_count;
    if n = 0 then raise exception 'PRODUCTO'; end if;
    return jsonb_build_object('ok', true);
  end if;

  if me.role <> 'owner' then raise exception 'SOLO_TITULAR'; end if;

  if op = 'pic_decide' then
    update pi9.item_photo_cand set status = case when (p->>'ok')::boolean then 'approved' else 'rejected' end, decided_by = u, decided_at = now()
     where zoho_id = p->>'zoho' and status = 'pending';
    get diagnostics n = row_count;
    if n = 0 then raise exception 'PRODUCTO'; end if;
    return jsonb_build_object('ok', true);
  end if;

  if op = 'set_pic' then
    if coalesce(p->>'pic', '') !~ '^pic/[0-9]+-[0-9a-f]{8}$' then raise exception 'FOTO'; end if;
    if not exists (select 1 from pi9.items where zoho_id = p->>'zoho') then raise exception 'PRODUCTO'; end if;
    insert into pi9.item_photo(zoho_id, base, doc_id, source, updated_by, updated_at) values (p->>'zoho', p->>'pic', null, 'phone', u, now())
      on conflict (zoho_id) do update set base = excluded.base, doc_id = null, source = 'phone', updated_by = u, updated_at = now();
    return jsonb_build_object('ok', true);
  end if;

  if op = 'listo' then
    return jsonb_build_object(
      'campaign', case when camp.id is null then null else jsonb_build_object('id', camp.id, 'name', camp.name, 'mode', camp.mode, 'cut_synced_at', camp.cut_synced_at) end,
      'open_count', (select count(*) from pi9.campaigns where status = 'open'),
      'zoho_last_sync', (select max(synced_at) from public.pwc_items),
      'server_at', now(),
      'last_backup', (select max(taken_at) from pi9.backups),
      'drive_backup', (select max(last_used) from pi9.backup_keys where revoked_at is null),
      'members', (select coalesce(jsonb_agg(jsonb_build_object('name', m.display_name, 'role', m.role) order by m.role desc, m.display_name), '[]') from pi9.members m where m.active),
      'eligible', (select count(*) from pi9.cut where campaign_id = camp.id and kind = 'eligible'),
      'assigned', (select count(*) from pi9.assignments a join pi9.cut x on x.campaign_id = a.campaign_id and x.item_ref = a.item_ref where a.campaign_id = camp.id and x.kind = 'eligible'),
      'unresolved', (select count(*) from pi9.cut where campaign_id = camp.id and kind in ('review','pending_arrival')),
      'counted', (select count(*) from pi9.totals where campaign_id = camp.id),
      'multi_person', (select count(*) from (select item_ref from pi9.lines where campaign_id = camp.id and not voided group by item_ref having count(distinct user_id) > 1) z));
  end if;

  if op = 'open' then
    if camp.id is not null then raise exception 'YA_HAY_CAMPANA'; end if;
    if coalesce(p->>'mode','') not in ('training','official') then raise exception 'MODO'; end if;
    insert into pi9.campaigns (name, mode, created_by, cut_synced_at)
    values (left(btrim(p->>'name'), 80), p->>'mode', u, (select max(synced_at) from public.pwc_items))
    returning * into camp;
    insert into pi9.cut (campaign_id, item_ref, zoho_id, sku, name, kind, count_unit, zoho_unit, zoho_stock, zoho_status)
    select camp.id, i.item_ref, i.zoho_id, coalesce(z.sku, i.sku), coalesce(z.name, i.name),
           case when i.kind = 'eligible' and coalesce(z.zoho_status, '') <> 'active' then 'review' else i.kind end,
           i.count_unit, z.zoho_unit, z.stock_on_hand, z.zoho_status
    from pi9.items i left join public.pwc_items z on z.zoho_id = i.zoho_id;
    insert into pi9.cut (campaign_id, item_ref, zoho_id, sku, name, kind, zoho_unit, zoho_stock, zoho_status)
    select camp.id, z.zoho_id, z.zoho_id, z.sku, z.name, 'not_in_catalog', z.zoho_unit, z.stock_on_hand, z.zoho_status
    from public.pwc_items z
    where z.zoho_status = 'active' and not exists (select 1 from pi9.items i where i.zoho_id = z.zoho_id);
    get diagnostics n = row_count;
    return jsonb_build_object('campaign', camp.id, 'cut_synced_at', camp.cut_synced_at,
      'items', (select count(*) from pi9.cut where campaign_id = camp.id),
      'eligible', (select count(*) from pi9.cut where campaign_id = camp.id and kind = 'eligible'),
      'not_in_catalog', n);
  end if;

  -- Con la campaña cerrada, el informe y el respaldo salen de la última que se cerró.
  if camp.id is null and op in ('report','export') then
    select * into camp from pi9.campaigns where status = 'closed' order by closed_at desc nulls last limit 1;
  end if;
  if camp.id is null and op in ('assign','close','report','later_read','export') then raise exception 'SIN_CAMPANA'; end if;

  if op = 'assign' then
    if jsonb_typeof(p->'refs') is distinct from 'array' then raise exception 'REFS'; end if;
    if p->>'user' is null then
      delete from pi9.assignments a where a.campaign_id = camp.id
        and a.item_ref in (select jsonb_array_elements_text(p->'refs'));
    else
      if not exists (select 1 from pi9.members m where m.user_id = (p->>'user')::uuid and m.active) then
        raise exception 'USUARIO';
      end if;
      insert into pi9.assignments (campaign_id, item_ref, user_id, assigned_by)
      select camp.id, x.item_ref, (p->>'user')::uuid, u
      from pi9.cut x where x.campaign_id = camp.id and x.kind = 'eligible'
        and x.item_ref in (select jsonb_array_elements_text(p->'refs'))
      on conflict (campaign_id, item_ref) do update set user_id = excluded.user_id, assigned_by = u, assigned_at = now();
    end if;
    get diagnostics n = row_count;
    return jsonb_build_object('changed', n);
  end if;

  if op = 'members' then
    select coalesce(jsonb_agg(jsonb_build_object('user', m.user_id, 'name', m.display_name, 'role', m.role,
      'active', m.active) order by m.display_name), '[]') into ans from pi9.members m;
    return ans;
  end if;

  if op = 'add_member' then
    if coalesce(p->>'role','') not in ('owner','counter') then raise exception 'PAPEL'; end if;
    insert into pi9.members (user_id, display_name, role)
    select au.id, left(btrim(p->>'name'), 60), p->>'role' from auth.users au where lower(au.email) = lower(p->>'email')
    on conflict (user_id) do update set display_name = excluded.display_name, role = excluded.role, active = true;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'CUENTA_NO_EXISTE'; end if;
    return jsonb_build_object('ok', true);
  end if;

  if op = 'decide' then
    if coalesce(p->>'kind','') not in ('eligible','review','excluded','service','pending_arrival') then raise exception 'TIPO'; end if;
    if length(coalesce(btrim(p->>'reason'), '')) < 3 then raise exception 'MOTIVO'; end if;
    select to_jsonb(i) - 'updated_at' into ans from pi9.items i where i.item_ref = p->>'ref';
    if ans is null then raise exception 'PRODUCTO'; end if;
    update pi9.items set kind = p->>'kind', count_unit = nullif(p->>'unit', ''), rule = nullif(p->>'rule', ''),
      note = nullif(p->>'note', ''), source = 'Decision titular', updated_at = now(), updated_by = u
    where item_ref = p->>'ref';
    insert into pi9.item_history (item_ref, before, after, reason, by_user)
    select item_ref, ans, to_jsonb(i) - 'updated_at', btrim(p->>'reason'), u from pi9.items i where i.item_ref = p->>'ref';
    return jsonb_build_object('ok', true, 'note', 'Aplica a campanas nuevas. El corte abierto no cambia.');
  end if;

  if op = 'later_read' then
    insert into pi9.later_reads (campaign_id, synced_at, item_ref, zoho_stock)
    select camp.id, z.synced_at, x.item_ref, z.stock_on_hand
    from pi9.cut x join public.pwc_items z on z.zoho_id = x.zoho_id
    where x.campaign_id = camp.id and z.stock_on_hand is distinct from x.zoho_stock;
    get diagnostics n = row_count;
    return jsonb_build_object('changed_since_cut', n);
  end if;

  if op = 'report' then
    with tot as (select * from pi9.totals where campaign_id = camp.id),
    who as (select l.item_ref, string_agg(distinct m.display_name, ', ') names
            from pi9.lines l join pi9.members m on m.user_id = l.user_id
            where l.campaign_id = camp.id and not l.voided group by l.item_ref),
    lr as (select distinct on (item_ref) item_ref, zoho_stock, read_at from pi9.later_reads
           where campaign_id = camp.id order by item_ref, read_at desc)
    select coalesce(jsonb_agg(jsonb_build_object(
        'ref', x.item_ref, 'zoho_id', x.zoho_id, 'sku', x.sku, 'name', x.name, 'kind', x.kind,
        'unit', x.count_unit, 'zunit', x.zoho_unit, 'zoho', x.zoho_stock, 'zstatus', x.zoho_status,
        'counted', tt.total, 'lines', tt.lines, 'by', w.names,
        'diff', case when tt.total is not null and x.zoho_stock is not null then tt.total - x.zoho_stock end,
        'zoho_now', lr.zoho_stock, 'note', x.note, 'photo', x.photo, 'added_at', x.added_at,
        'added_by', (select ab.display_name from pi9.members ab where ab.user_id = x.added_by),
        'cat', case
          when x.kind in ('excluded','service') then 'EXCLUDED ITEMS'
          when x.zoho_status = 'new_in_count' then 'NEW ITEMS FOUND IN COUNT'
          when x.kind = 'not_in_catalog' then 'NEW ITEMS PENDING REVIEW'
          when x.kind in ('review','pending_arrival') then 'UNRESOLVED'
          when tt.total is null then 'UNCOUNTED'
          when x.zoho_stock is null then 'UNRESOLVED'
          when tt.total = x.zoho_stock then 'MATCH'
          when tt.total < x.zoho_stock then 'SHORTAGE'
          else 'SURPLUS' end) order by x.name), '[]')
      into ans
    from pi9.cut x left join tot tt on tt.item_ref = x.item_ref
      left join who w on w.item_ref = x.item_ref left join lr on lr.item_ref = x.item_ref
    where x.campaign_id = camp.id
      and (x.kind <> 'not_in_catalog' or coalesce(x.zoho_stock, 0) <> 0);
    return jsonb_build_object('campaign', jsonb_build_object('id', camp.id, 'name', camp.name, 'mode', camp.mode,
      'cut_synced_at', camp.cut_synced_at, 'created_at', camp.created_at, 'closed_at', camp.closed_at), 'generated_at', now(), 'rows', ans);
  end if;

  if op = 'export' then
    return jsonb_build_object('format', 'pi9-backup/1', 'exported_at', now(),
      'campaign', to_jsonb(camp),
      'members', (select jsonb_agg(to_jsonb(m)) from pi9.members m),
      'cut', (select jsonb_agg(to_jsonb(x)) from pi9.cut x where x.campaign_id = camp.id),
      'assignments', (select coalesce(jsonb_agg(to_jsonb(a)), '[]') from pi9.assignments a where a.campaign_id = camp.id),
      'entries', (select coalesce(jsonb_agg(to_jsonb(x) order by x.seq), '[]') from pi9.entries x where x.campaign_id = camp.id),
      'later_reads', (select coalesce(jsonb_agg(to_jsonb(r)), '[]') from pi9.later_reads r where r.campaign_id = camp.id));
  end if;

  if op = 'close' then
    if p->>'confirm' is distinct from camp.id::text then raise exception 'CONFIRMAR'; end if;
    update pi9.campaigns set status = 'closed', closed_at = now() where id = camp.id;
    return jsonb_build_object('closed', camp.id);
  end if;

  raise exception 'OPERACION';
end
$function$;

commit;
