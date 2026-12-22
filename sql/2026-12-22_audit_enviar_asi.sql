-- «Enviar así» por producto: una orden en espera (hold) se libera con parte pendiente.
-- Por producto: «Ya no se manda» (no_va: queda en 0 definitivo y va al informe) o «Se manda después» (despues: esa
-- cantidad sigue pendiente; lo demás cuenta como salido a la hora de liberar).
-- No crea marcas de despacho, no cambia Zoho ni PI9. Todas las llamadas aguantan doble toque.
--
-- Conteo oficial (por producto y por NÚMERO de factura, para que una factura borrada y rehecha cuente como una sola):
--  * Mientras la orden está en hold o por preparar, nada salió: todas las restas de Zoho de ese número después del
--    corte cuentan como "después de contar", y lo que Zoho restó antes del corte se suma a lo esperado (conteo_pend).
--  * Al liberarla, sale a esa hora. Lo «despues» pendiente y lo «no_va» se suman a lo esperado mientras sigan en el
--    almacén cuando se cuenta (menos lo que el jefe ya quitó de la factura antes de contar).

alter table audit.prep add column if not exists preparado jsonb;
alter table audit.prep add column if not exists hold_lineas jsonb;
alter table audit.prep add column if not exists liberado_at timestamptz;
alter table audit.conteo_resp add column if not exists fuente text;
alter table audit.rev_diffs add column if not exists origen text;
alter table audit.conteo_pend add column if not exists desde timestamptz;

create table if not exists audit.prep_lineas (
  number text not null,
  item_id text not null,
  name text,
  qty_factura numeric,
  qty_pendiente numeric not null check (qty_pendiente >= 0),
  modo text not null check (modo in ('espera', 'despues', 'no_va')),
  salio_at timestamptz,
  at timestamptz not null default now(),
  by_user uuid default auth.uid(),
  primary key (number, item_id)
);
alter table audit.prep_lineas enable row level security;
revoke all on audit.prep_lineas from anon, authenticated;

-- La versión viva de una factura (el jefe a veces la borra y la hace de nuevo con el mismo número).
create or replace function audit.num_live(p_number text) returns text
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select d.doc_id from docs d where d.kind = 'inv' and d.number = p_number
  order by (coalesce(d.status, '') in ('void', 'deleted')), d.zoho_created desc nulls last limit 1
$$;

-- Toda la factura sigue en el almacén: solo cuando Christian lo dijo (hold o «todavía no se ha hecho»).
-- El «por preparar» automático (factura nueva sin papel) NO responde el conteo: si salió antes de contar
-- sin marcarla, Audit tiene que preguntar (prueba 1b de tests/lab/sql/estricta.sql).
create or replace function audit.num_pend(p_number text) returns boolean
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select exists (select 1 from prep p where p.number = p_number and p.estado in ('por_preparar', 'esperando'))
     and coalesce((select d.status from docs d where d.kind = 'inv' and d.doc_id = num_live(p_number)), '') not in ('void', 'deleted')
$$;

-- Hora en que salió la factura (la liberación cuenta como salida).
create or replace function audit.num_salio(p_number text) returns timestamptz
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select least((select p.liberado_at from prep p where p.number = p_number), salio_at(num_live(p_number)))
$$;

create or replace function audit.prep_conteo_ev2(p_camp uuid, p_cut timestamptz)
returns table (id bigint, number text, item_id text, delta numeric, t timestamptz, pend boolean, sal timestamptz, c1 timestamptz)
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select e.id, d.number, e.item_id, e.delta, e.zoho_modified, num_pend(d.number), num_salio(d.number),
    (select min(least(l.client_at, l.server_at)) from pi9.lines l join pi9.cut x on x.campaign_id = p_camp and x.item_ref = l.item_ref
       where l.campaign_id = p_camp and x.zoho_id = e.item_id and not l.voided)
  from doc_events e join docs d on d.kind = 'inv' and d.doc_id = e.doc_id
  where e.kind = 'inv' and e.zoho_modified > p_cut and coalesce(e.delta, 0) <> 0 and d.doc_date >= current_date - 60
$$;

create or replace function audit.prep_conteo() returns void
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare camp record;
begin
  select * into camp from pi9.campaigns where status <> 'closed' order by created_at desc limit 1;
  if camp.id is null then return; end if;

  -- a) Movimientos de Zoho después del corte (respuestas automáticas, fuente 'prep'; nunca pisa una respuesta manual).
  --    Antes de esta versión las automáticas no tenían fuente: las de facturas de audit.prep se adoptan.
  update conteo_resp r set fuente = 'prep' from prep_conteo_ev2(camp.id, camp.cut_synced_at) v
    where r.campaign_id = camp.id and r.event_id = v.id and r.by_user is null and r.fuente is null
      and (v.pend or exists (select 1 from prep x where x.number = v.number));
  delete from conteo_resp r using prep_conteo_ev2(camp.id, camp.cut_synced_at) v
    where r.campaign_id = camp.id and r.event_id = v.id and r.by_user is null and r.fuente = 'prep'
      and not v.pend and (v.sal is null or v.delta > 0);
  insert into conteo_resp(campaign_id, event_id, cuando, by_user, fuente)
    select camp.id, v.id, case when v.pend then 'despues' when v.c1 is null or v.sal < v.c1 then 'antes' else 'despues' end, null, 'prep'
    from prep_conteo_ev2(camp.id, camp.cut_synced_at) v
    where v.pend or (v.delta < 0 and v.sal is not null
      and exists (select 1 from conteo_resp r where r.campaign_id = camp.id and r.event_id = v.id and r.fuente = 'prep'))
  on conflict (campaign_id, event_id) do update set cuando = excluded.cuando, at = now()
    where conteo_resp.by_user is null and conteo_resp.fuente = 'prep' and conteo_resp.cuando is distinct from excluded.cuando;

  -- b) Lo que Zoho restó ANTES del corte y sigue en el almacén (por número; suma todas las versiones).
  --    Filas viejas por doc_id (versión anterior de este archivo) pasan a 'num:<número>'.
  delete from conteo_pend cp where cp.campaign_id = camp.id and cp.doc_id not like 'num:%' and cp.doc_id not like 'parcial:%';
  insert into conteo_pend(campaign_id, doc_id, number, item_id, qty)
    select camp.id, 'num:' || z.number, z.number, z.item_id, z.q
    from (select n.number, k.item_id,
            -- cantidad restada al corte = lo restado hoy + lo que cambió después del corte
            coalesce((select sum(l.qty) from doc_lines l where l.kind = 'inv' and l.doc_id = num_live(n.number) and l.item_id = k.item_id
                        and coalesce((select d2.status from docs d2 where d2.kind = 'inv' and d2.doc_id = num_live(n.number)), '') not in ('draft','void','deleted','pending_approval','approved')), 0)
            + coalesce((select sum(e.delta) from doc_events e join docs o on o.kind = 'inv' and o.doc_id = e.doc_id
                        where e.kind = 'inv' and o.number = n.number and e.item_id = k.item_id and e.zoho_modified > camp.cut_synced_at), 0) q
          from (select distinct d.number from docs d where d.kind = 'inv' and d.doc_date >= current_date - 60 and num_pend(d.number)) n
          cross join lateral (select distinct l.item_id from doc_lines l join docs o on o.kind = 'inv' and o.doc_id = l.doc_id and o.number = n.number
                              where l.kind = 'inv' and l.item_id is not null
                              union select distinct e.item_id from doc_events e join docs o on o.kind = 'inv' and o.doc_id = e.doc_id and o.number = n.number
                              where e.kind = 'inv' and e.item_id is not null) k) z
    where z.q > 0
  on conflict (campaign_id, doc_id, item_id) do nothing;
  update conteo_pend cp set salio_at = case when num_pend(cp.number) then null else coalesce(cp.salio_at, num_salio(cp.number), now()) end
    where cp.campaign_id = camp.id and cp.doc_id like 'num:%'
      and cp.salio_at is distinct from case when num_pend(cp.number) then null else coalesce(cp.salio_at, num_salio(cp.number), now()) end;

  -- c) Liberada «así»: lo pendiente (despues sin salir, o no_va) se suma mientras siga en el almacén.
  --    Se descuenta lo que el jefe ya quitó de la factura después de liberar y antes de contar.
  delete from conteo_pend cp where cp.campaign_id = camp.id and cp.doc_id like 'parcial:%'
    and not exists (select 1 from prep_lineas pl join prep p on p.number = pl.number and p.liberado_at is not null
                    where 'parcial:' || pl.number = cp.doc_id and pl.item_id = cp.item_id and pl.modo in ('despues', 'no_va'));
  insert into conteo_pend(campaign_id, doc_id, number, item_id, qty, salio_at, desde)
    select camp.id, 'parcial:' || pl.number, pl.number, pl.item_id,
      greatest(0, pl.qty_pendiente - coalesce((select sum(e.delta) from doc_events e join docs o on o.kind = 'inv' and o.doc_id = e.doc_id
          where e.kind = 'inv' and o.number = pl.number and e.item_id = pl.item_id and e.delta > 0 and e.zoho_modified > p.liberado_at
            and e.zoho_modified < coalesce((select min(least(l.client_at, l.server_at)) from pi9.lines l join pi9.cut x on x.campaign_id = camp.id and x.item_ref = l.item_ref
                                            where l.campaign_id = camp.id and x.zoho_id = pl.item_id and not l.voided), 'infinity'::timestamptz)), 0)),
      case when pl.modo = 'despues' then pl.salio_at end, p.liberado_at
    from prep_lineas pl join prep p on p.number = pl.number and p.liberado_at is not null
    where pl.modo in ('despues', 'no_va')
  on conflict (campaign_id, doc_id, item_id) do update set qty = excluded.qty, salio_at = excluded.salio_at, desde = excluded.desde
    where (conteo_pend.qty, conteo_pend.salio_at, conteo_pend.desde) is distinct from (excluded.qty, excluded.salio_at, excluded.desde);
end $$;

-- Para la app (solo el titular).
create or replace function public.audit_prep(op text, p jsonb) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare v_num text; v_doc text; r prep%rowtype; x jsonb; n int;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  v_num := coalesce(nullif(p->>'number', ''), (select d.number from docs d where d.kind = 'inv' and d.doc_id = p->>'doc_id'));
  v_doc := coalesce(nullif(p->>'doc_id', ''), num_live(v_num));

  if op = 'lista' then
    return jsonb_build_object(
      'por_preparar', (select coalesce(jsonb_agg(jsonb_build_object('doc_id', d.doc_id, 'number', d.number, 'party', d.party, 'status', d.status,
           'refs', d.refs, 'creada', d.zoho_created, 'lineas', (select count(*) from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id),
           'cajas', (select sum(qty) from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id),
           'manual', exists (select 1 from prep x where x.number = d.number)) order by d.zoho_created desc), '[]')
         from docs d where d.kind = 'inv' and d.doc_date >= current_date - 30 and por_preparar('inv', d.doc_id)),
      'esperando', (select coalesce(jsonb_agg(jsonb_build_object('doc_id', d.doc_id, 'number', d.number, 'party', d.party, 'status', d.status,
           'refs', d.refs, 'desde', coalesce(x.espera_desde, x.at), 'nota', x.nota,
           'marca', (select v.estado from v_despacho_actual v where v.kind = 'inv' and v.doc_id = d.doc_id),
           'lineas', (select count(*) from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id),
           'parcial', x.estado <> 'esperando',
           'pendientes', (select coalesce(jsonb_agg(jsonb_build_object('item_id', pl.item_id, 'name', pl.name, 'qty', pl.qty_pendiente, 'modo', pl.modo)), '[]')
                          from prep_lineas pl where pl.number = x.number and pl.qty_pendiente > 0
                            and (pl.modo = 'espera' or (pl.modo = 'despues' and pl.salio_at is null)))) order by coalesce(x.espera_desde, x.at) desc), '[]')
         from prep x join docs d on d.kind = 'inv' and d.doc_id = num_live(x.number) and coalesce(d.status,'') not in ('void','deleted')
         where x.estado = 'esperando'
            or exists (select 1 from prep_lineas pl where pl.number = x.number and pl.modo = 'despues' and pl.salio_at is null)),
      'sin_papel', (select coalesce(jsonb_agg(jsonb_build_object('doc_id', d.doc_id, 'number', d.number, 'party', d.party, 'doc_date', d.doc_date)
           order by d.doc_date desc, d.number desc), '[]')
         from docs d where d.kind = 'inv' and coalesce(d.status,'') not in ('draft','void','deleted') and d.doc_date >= current_date - 14
           and not exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = d.doc_id)
           and not exists (select 1 from evidence e where e.kind = 'inv' and e.doc_id = d.doc_id)
           and pendiente_salir('inv', d.doc_id) is null));

  elsif op = 'ver' then
    select * into r from prep where number = v_num;
    return (select jsonb_build_object('pendiente', pendiente_salir('inv', d.doc_id),
      'manual', r.estado, 'nota', r.nota, 'espera_desde', r.espera_desde, 'liberado_at', r.liberado_at,
      'preparado', r.preparado,
      'lineas', (select coalesce(jsonb_agg(jsonb_build_object('item_id', pl.item_id, 'name', pl.name, 'qty_factura', pl.qty_factura,
                   'qty_pendiente', pl.qty_pendiente, 'modo', pl.modo, 'salio_at', pl.salio_at) order by pl.name), '[]')
                 from prep_lineas pl where pl.number = v_num))
      from docs d where d.kind = 'inv' and d.doc_id = v_doc);

  elsif op = 'marcar' then
    if p->>'estado' is null then
      delete from prep_lineas where number = v_num;
      delete from rev_diffs where number = v_num and origen = 'hold_no_va';
      delete from prep where number = v_num;
    elsif p->>'estado' in ('salio','por_preparar','esperando') then
      insert into prep(number, estado, nota, espera_desde) values (v_num, p->>'estado', nullif(trim(p->>'nota'), ''),
          case when p->>'estado' = 'esperando' then now() end)
        on conflict (number) do update set estado = excluded.estado, at = now(), by_user = auth.uid(),
          espera_desde = case when excluded.estado = 'esperando' then coalesce(prep.espera_desde, now()) else prep.espera_desde end,
          nota = case when p ? 'nota' then nullif(trim(p->>'nota'), '') else prep.nota end
        where prep.estado is distinct from excluded.estado or (p ? 'nota' and prep.nota is distinct from nullif(trim(p->>'nota'), ''));
    else raise exception 'Estado inválido'; end if;
    perform prep_conteo();
    return jsonb_build_object('ok', true);

  -- Poner en hold con lo que falta por producto y lo ya preparado. No crea marca de despacho.
  -- p: {number|doc_id, lineas:[{item_id, qty_pendiente}], preparado:[como dispatch.lineas], nota?}
  elsif op = 'esperar' then
    if v_doc is null then raise exception 'Factura no encontrada'; end if;
    select * into r from prep where number = v_num;
    if r.liberado_at is not null then raise exception 'Esta orden ya se liberó. Primero deshaz la liberación.'; end if;
    insert into prep(number, estado, nota, espera_desde, preparado, hold_lineas)
      values (v_num, 'esperando', nullif(trim(p->>'nota'), ''), now(), p->'preparado', coalesce(p->'lineas', '[]'))
    on conflict (number) do update set estado = 'esperando', espera_desde = coalesce(prep.espera_desde, now()),
      preparado = coalesce(excluded.preparado, prep.preparado), hold_lineas = excluded.hold_lineas,
      nota = case when p ? 'nota' then excluded.nota else prep.nota end,
      at = case when prep.estado = 'esperando' then prep.at else now() end, by_user = auth.uid();
    delete from prep_lineas pl where pl.number = v_num
      and not exists (select 1 from jsonb_array_elements(coalesce(p->'lineas', '[]')) y where y->>'item_id' = pl.item_id);
    insert into prep_lineas(number, item_id, name, qty_factura, qty_pendiente, modo)
      select v_num, y->>'item_id', (select max(l.name) from doc_lines l where l.kind = 'inv' and l.doc_id = v_doc and l.item_id = y->>'item_id'),
        (select sum(l.qty) from doc_lines l where l.kind = 'inv' and l.doc_id = v_doc and l.item_id = y->>'item_id'),
        (y->>'qty_pendiente')::numeric, 'espera'
      from jsonb_array_elements(coalesce(p->'lineas', '[]')) y
    on conflict (number, item_id) do update set qty_pendiente = excluded.qty_pendiente, modo = 'espera', salio_at = null
      where (prep_lineas.qty_pendiente, prep_lineas.modo) is distinct from (excluded.qty_pendiente, 'espera');
    perform prep_conteo();
    return jsonb_build_object('ok', true);

  -- Liberar: «Ya llegó» (resto vacío) o «Enviar así» (resto por producto). Lo demás sale a esta hora.
  -- p: {number|doc_id, resto:[{item_id, qty, modo:'no_va'|'despues'}]}
  elsif op = 'liberar' then
    select * into r from prep where number = v_num;
    if r.number is null or (r.estado <> 'esperando' and r.liberado_at is null) then raise exception 'Esta orden no está en espera.'; end if;
    for x in select * from jsonb_array_elements(coalesce(p->'resto', '[]')) loop
      if x->>'modo' not in ('no_va', 'despues') or coalesce((x->>'qty')::numeric, -1) < 0 then raise exception 'Resto inválido'; end if;
    end loop;
    -- Doble toque: misma liberación otra vez = nada cambia.
    if r.liberado_at is not null then
      if (select coalesce(jsonb_agg(jsonb_build_object('item_id', pl.item_id, 'qty', pl.qty_pendiente, 'modo', pl.modo) order by pl.item_id), '[]')
            from prep_lineas pl where pl.number = v_num and pl.modo in ('no_va', 'despues'))
         = (select coalesce(jsonb_agg(jsonb_build_object('item_id', y->>'item_id', 'qty', (y->>'qty')::numeric, 'modo', y->>'modo') order by y->>'item_id'), '[]')
            from jsonb_array_elements(coalesce(p->'resto', '[]')) y where (y->>'qty')::numeric > 0)
      then return jsonb_build_object('ok', true, 'ya', true); end if;
      raise exception 'Esta orden ya se liberó de otra forma. Primero deshaz la liberación.';
    end if;
    update prep set estado = 'salio', liberado_at = now(), at = now(), by_user = auth.uid() where number = v_num;
    delete from prep_lineas where number = v_num;
    insert into prep_lineas(number, item_id, name, qty_factura, qty_pendiente, modo)
      select v_num, y->>'item_id', (select max(l.name) from doc_lines l where l.kind = 'inv' and l.doc_id = v_doc and l.item_id = y->>'item_id'),
        (select sum(l.qty) from doc_lines l where l.kind = 'inv' and l.doc_id = v_doc and l.item_id = y->>'item_id'),
        (y->>'qty')::numeric, y->>'modo'
      from jsonb_array_elements(coalesce(p->'resto', '[]')) y where (y->>'qty')::numeric > 0;
    -- «Ya no se manda»: el jefe tiene que quitarlo de la factura. Va al informe.
    insert into rev_diffs(number, item_id, doc_id, so_refs, party, name, zoho_qty, salio_qty, nota, decision, decided_at, decided_qty, origen)
      select v_num, pl.item_id, v_doc, d.refs, d.party, pl.name, pl.qty_factura, greatest(0, pl.qty_factura - pl.qty_pendiente),
        '🕒 Orden en espera liberada «así»: ya no se manda', 'modificada', now(), greatest(0, pl.qty_factura - pl.qty_pendiente), 'hold_no_va'
      from prep_lineas pl join docs d on d.kind = 'inv' and d.doc_id = v_doc
      where pl.number = v_num and pl.modo = 'no_va'
    on conflict (number, item_id) do update set zoho_qty = excluded.zoho_qty, salio_qty = excluded.salio_qty, nota = excluded.nota,
      decision = excluded.decision, decided_at = excluded.decided_at, decided_qty = excluded.decided_qty, origen = excluded.origen, updated_at = now();
    perform prep_conteo();
    return jsonb_build_object('ok', true);

  -- Lo que quedó «para después» ya salió (un producto, o todos si no hay item_id).
  elsif op = 'salio_resto' then
    update prep_lineas set salio_at = now(), by_user = auth.uid()
      where number = v_num and modo = 'despues' and salio_at is null and (p->>'item_id' is null or item_id = p->>'item_id');
    perform prep_conteo();
    return jsonb_build_object('ok', true);

  -- Deshacer. p: {number|doc_id, que:'liberacion'|'hold'}
  elsif op = 'deshacer' then
    select * into r from prep where number = v_num;
    if p->>'que' = 'liberacion' then
      if r.liberado_at is not null then
        delete from rev_diffs where number = v_num and origen = 'hold_no_va';
        delete from prep_lineas where number = v_num;
        insert into prep_lineas(number, item_id, name, qty_factura, qty_pendiente, modo)
          select v_num, y->>'item_id', (select max(l.name) from doc_lines l where l.kind = 'inv' and l.doc_id = v_doc and l.item_id = y->>'item_id'),
            (select sum(l.qty) from doc_lines l where l.kind = 'inv' and l.doc_id = v_doc and l.item_id = y->>'item_id'),
            (y->>'qty_pendiente')::numeric, 'espera'
          from jsonb_array_elements(coalesce(r.hold_lineas, '[]')) y;
        update prep set estado = 'esperando', liberado_at = null, at = now(), by_user = auth.uid() where number = v_num;
      end if;
    elsif p->>'que' = 'hold' then
      if r.number is not null and r.liberado_at is null then
        delete from prep_lineas where number = v_num;
        delete from prep where number = v_num;
      elsif r.liberado_at is not null then raise exception 'Primero deshaz la liberación.'; end if;
    else raise exception 'Qué deshacer: liberacion u hold'; end if;
    perform prep_conteo();
    return jsonb_build_object('ok', true);
  end if;
  raise exception 'op';
end $$;
revoke all on function public.audit_prep(text, jsonb) from public, anon;
grant execute on function public.audit_prep(text, jsonb) to authenticated;

-- audit.salio_at: la liberación cuenta como salida (ya lo hace con prep 'salio' y prep.at = hora de liberar).
-- audit_conteo: lo pendiente de una liberación solo se suma si se liberó antes de contar ese producto
-- (si se contó antes de liberar, la resta entera ya cuenta como "después de contar").
do $$
declare s text := pg_get_functiondef('public.audit_conteo(text,jsonb)'::regprocedure);
  a text := $a$      from audit.conteo_pend cp join pi9.cut x on x.campaign_id = camp.id and x.zoho_id = cp.item_id
      where cp.campaign_id = camp.id$a$;
  b text := $b$      from audit.conteo_pend cp join pi9.cut x on x.campaign_id = camp.id and x.zoho_id = cp.item_id
      where cp.campaign_id = camp.id
        and (cp.desde is null or cp.desde < coalesce((select min(least(l.client_at, l.server_at)) from pi9.lines l
               where l.campaign_id = camp.id and l.item_ref = x.item_ref and not l.voided), 'infinity'::timestamptz))$b$;
begin
  if s like '%cp.desde is null%' then return; end if;
  if position(a in s) = 0 then raise exception 'audit_conteo: patrón no encontrado'; end if;
  execute replace(s, a, b);
end $$;

select audit.prep_conteo();
