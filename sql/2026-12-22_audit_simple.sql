-- Audit simple, primera parte: guardar una factura de una sola vez, «Deshacer» y «Lo que Audit hizo solo».
-- Solo toca el esquema audit. No cambia Zoho, ni los conteos de PI9. Nada se borra: lo deshecho queda en audit.dispatch_deshecho.
-- Se aplica después de 2026-12-22_audit_espera_conteo.sql y 2026-12-22_audit_enviar_asi.sql.

-- Cada toque de «Terminar» o «Deshacer» trae un número único (req): si llega dos veces, se guarda una sola.
create table if not exists audit.guardados (
  req uuid primary key,
  op text not null,
  doc_id text not null,
  dispatch_id bigint,
  resultado jsonb not null default '{}',
  by_user uuid default auth.uid(),
  at timestamptz not null default now()
);
alter table audit.guardados enable row level security;
revoke all on audit.guardados from anon, authenticated;

create table if not exists audit.dispatch_deshecho (
  id bigint primary key,            -- el id que tenía en audit.dispatch
  doc_id text not null,
  number text,
  zoho_modified timestamptz,        -- versión de la factura cuando se deshizo
  fila jsonb not null,              -- la marca completa
  rev jsonb not null default '[]',  -- diferencias que había creado
  deshecho_por uuid default auth.uid(),
  deshecho_at timestamptz not null default now()
);
create index if not exists dispatch_deshecho_doc on audit.dispatch_deshecho(doc_id);
alter table audit.dispatch_deshecho enable row level security;
revoke all on audit.dispatch_deshecho from anon, authenticated;

CREATE OR REPLACE FUNCTION audit.revisar_auto()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
declare d record; r jsonb; n int := 0;
begin
  for d in select x.doc_id, x.number, x.zoho_modified from docs x
           where x.kind = 'inv' and coalesce(x.status,'') not in ('draft','void','deleted') and x.doc_date >= current_date - 21
             and not exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = x.doc_id
                             and (t.zoho_modified_al_marcar is null or t.zoho_modified_al_marcar >= x.zoho_modified))
             -- Si Christian tocó «Deshacer», Audit no la vuelve a marcar sola (hasta que el jefe la cambie en Zoho).
             and not exists (select 1 from dispatch_deshecho u where u.doc_id = x.doc_id and u.zoho_modified is not distinct from x.zoho_modified)
             and exists (select 1 from doc_lines l where l.kind = 'inv' and l.doc_id = x.doc_id) loop
    r := revisar(d.doc_id);
    continue when r is null;
    perform rev_guardar(r);
    continue when jsonb_array_length(r->'diffs') > 0 or (r->>'iguales')::int = 0;
    insert into dispatch(kind, doc_id, number, estado, nota, lineas, zoho_modified_al_marcar, marked_at)
      select 'inv', d.doc_id, d.number, 'completo', left('Cuadra con ' || array_to_string(array(select jsonb_array_elements_text(r->'fuentes')), ', ') || ' (Audit lo revisó solo)', 500),
        coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', l.name, 'facturado', l.qty, 'salio', l.qty) order by l.name), '[]'),
        d.zoho_modified, now()
      from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id;
    update rev_docs set auto_marcada_at = now() where number = d.number;
    n := n + 1;
  end loop;
  perform rev_actualizar();
  return n;
end $function$;

-- Lo que quedó «Se manda después» de una orden enviada así: todavía no es un error del jefe, así que no va al informe.
create or replace function audit.por_mandar(p_number text, p_item text) returns numeric
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select coalesce((select l.qty_pendiente from prep_lineas l join prep p on p.number = l.number and p.liberado_at is not null
                   where l.number = p_number and l.item_id = p_item and l.modo = 'despues' and l.salio_at is null), 0)
$$;
revoke all on function audit.por_mandar(text, text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION audit.rev_desde_marcas()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
begin
  -- Líneas de la marca que no cuadran con lo facturado.
  insert into rev_diffs(number, item_id, doc_id, so_refs, party, name, zoho_qty, salio_qty, nota, found_at, decision, decided_at, decided_qty)
    select t.number, x->>'item_id', t.doc_id, d.refs, d.party, x->>'name', (x->>'facturado')::numeric, (x->>'salio')::numeric,
           left('✍️ Tu marca' || coalesce(' · ' || nullif(t.nota,''), ''), 300), t.marked_at, 'modificada', t.marked_at, (x->>'salio')::numeric + por_mandar(t.number, x->>'item_id')
    from (select distinct on (doc_id) * from dispatch where kind = 'inv' order by doc_id, marked_at desc) t
    join docs d on d.kind = 'inv' and d.doc_id = t.doc_id and coalesce(d.status,'') not in ('void','deleted')
    cross join jsonb_array_elements(t.lineas) x
    where d.doc_date >= date '2026-12-01' and (x->>'salio')::numeric + por_mandar(t.number, x->>'item_id') is distinct from (x->>'facturado')::numeric
  on conflict (number, item_id) do nothing;
  -- Lo que se mandó en lugar de otro (Cambio).
  insert into rev_diffs(number, item_id, doc_id, so_refs, party, name, zoho_qty, salio_qty, nota, found_at, decision, decided_at, decided_qty)
    select t.number, x->>'cambio_item_id', t.doc_id, d.refs, d.party, x->>'cambio_por',
           coalesce((select sum(l.qty) from doc_lines l where l.kind = 'inv' and l.doc_id = t.doc_id and l.item_id = x->>'cambio_item_id'), 0),
           (x->>'cambio_qty')::numeric, left('✍️ Se mandó en lugar de ' || coalesce(x->>'name',''), 300), t.marked_at, 'modificada', t.marked_at,
           (x->>'cambio_qty')::numeric + coalesce((select sum(l.qty) from doc_lines l where l.kind = 'inv' and l.doc_id = t.doc_id and l.item_id = x->>'cambio_item_id'), 0)
    from (select distinct on (doc_id) * from dispatch where kind = 'inv' order by doc_id, marked_at desc) t
    join docs d on d.kind = 'inv' and d.doc_id = t.doc_id and coalesce(d.status,'') not in ('void','deleted')
    cross join jsonb_array_elements(t.lineas) x
    where d.doc_date >= date '2026-12-01' and coalesce(x->>'cambio_item_id','') <> '' and coalesce((x->>'cambio_qty')::numeric, 0) > 0
  on conflict (number, item_id) do nothing;
  -- Agregado a mano (de la orden o de la factura), anotado con el número de la factura.
  insert into rev_diffs(number, item_id, doc_id, so_refs, party, name, zoho_qty, salio_qty, nota, found_at, decision, decided_at, decided_qty)
    select v.factura, e.item_id, d.doc_id, d.refs, d.party, e.name, e.base_qty, e.base_qty + e.qty,
           left('➕ agregado a mano +' || e.qty || coalesce(' · ' || nullif(e.nota,''), ''), 300), e.created_at, 'modificada', e.created_at, e.base_qty + e.qty
    from extras e join v_extras v on v.id = e.id
    join lateral (select * from docs d where d.kind = 'inv' and d.number = v.factura and coalesce(d.status,'') not in ('void','deleted')
                  order by d.zoho_modified desc limit 1) d on true
    where e.removed_at is null and v.factura is not null
  on conflict (number, item_id) do nothing;
end $function$;

CREATE OR REPLACE FUNCTION audit.rev_actualizar()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
begin
  perform rev_desde_marcas();
  update rev_diffs f set decision = 'modificada', decided_at = t.marked_at, updated_at = now(),
         decided_qty = coalesce((select (x->>'salio')::numeric from jsonb_array_elements(t.lineas) x where x->>'item_id' = f.item_id limit 1), 0)
           + coalesce((select sum(e.qty) from extras e where e.removed_at is null and e.item_id = f.item_id and e.number = f.number), 0) + por_mandar(f.number, f.item_id)
    from (select distinct on (t.doc_id) t.* from dispatch t where t.kind = 'inv' order by t.doc_id, t.marked_at desc) t
    where f.decision is null and t.doc_id = f.doc_id and t.marked_at >= f.found_at;
  update rev_diffs f set zoho_ok_at = now(), updated_at = now()
    where f.decision in ('aceptada','modificada') and f.zoho_ok_at is null and f.decided_qty is not null
      and f.decided_qty = coalesce((select sum(l.qty) from docs d join doc_lines l on l.kind = d.kind and l.doc_id = d.doc_id
                                    where d.kind = 'inv' and d.number = f.number and coalesce(d.status,'') not in ('draft','void','deleted')
                                      and l.item_id = f.item_id), 0);
end $function$;

-- Las diferencias del informe siempre siguen a la última marca (antes, corregir una marca no corregía el informe).
create or replace function audit.rev_seguir_marca(p_doc text) returns void
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare t record; f record; q numeric; z numeric; sos text[];
begin
  select * into t from dispatch where kind = 'inv' and doc_id = p_doc order by id desc limit 1;
  if not found then return; end if;
  select coalesce(array_agg(distinct 'SO-' || lpad(g[1], 5, '0')), '{}') into sos
    from docs d, regexp_matches(coalesce(d.refs,''), 'SO-?0*(\d+)', 'gi') g where d.kind = 'inv' and d.doc_id = p_doc;
  for f in select * from rev_diffs where doc_id = p_doc and directo_po is null and coalesce(decision,'') <> ''
           and (decided_at is distinct from now() or por_mandar(number, item_id) > 0) loop  -- lo aceptado en este mismo toque ya trae su número
    select coalesce(sum((x->>'salio')::numeric), 0)
         + case when coalesce(sum((x->>'salio')::numeric), 0) > coalesce(sum((x->>'facturado')::numeric), 0) then 0  -- el «de más» ya está en la marca
           else coalesce((select sum(e.qty) from extras e where e.removed_at is null and e.item_id = f.item_id
                          and (e.number = t.number or e.number = any(sos))), 0) end
      into q from jsonb_array_elements(t.lineas) x where x->>'item_id' = f.item_id;
    q := q + coalesce((select sum((x->>'cambio_qty')::numeric) from jsonb_array_elements(t.lineas) x where x->>'cambio_item_id' = f.item_id), 0)
         + por_mandar(t.number, f.item_id);
    z := coalesce((select sum(l.qty) from doc_lines l where l.kind = 'inv' and l.doc_id = p_doc and l.item_id = f.item_id), 0);
    if q is not distinct from f.decided_qty then continue; end if;
    if q = z and f.zoho_ok_at is null then delete from rev_diffs where id = f.id;  -- ya no es diferencia
    else
      update rev_diffs set decision = 'modificada', salio_qty = q, decided_qty = q, zoho_qty = z, decided_at = t.marked_at, updated_at = now(),
             nota = '✍️ Tu marca', dudoso = false, zoho_ok_at = case when q = z then coalesce(zoho_ok_at, now()) end
        where id = f.id;
    end if;
  end loop;
  perform rev_actualizar();
  -- Envío directo del proveedor: nunca es un error del jefe.
  update rev_diffs fd set directo_po = coalesce(x.po, x.bill_number), decision = 'aceptada', decided_at = now(), decided_qty = fd.zoho_qty,
         zoho_ok_at = coalesce(fd.zoho_ok_at, now()), updated_at = now()
    from directo x where fd.doc_id = p_doc and fd.directo_po is null and x.inv_number = fd.number and x.item_id = fd.item_id and x.estado = 'si';
end $$;
revoke all on function audit.rev_seguir_marca(text) from public, anon, authenticated;

-- Vale para las pantallas nuevas y las de antes: cada marca nueva pone al día el informe.
create or replace function audit.dispatch_rev_trg() returns trigger
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  if new.kind = 'inv' then
    begin perform rev_seguir_marca(new.doc_id); exception when others then raise warning 'rev_seguir_marca %: %', new.number, sqlerrm; end;
  end if;
  return null;
end $$;
drop trigger if exists dispatch_rev on audit.dispatch;
create trigger dispatch_rev after insert on audit.dispatch for each row execute function audit.dispatch_rev_trg();

create or replace function public.audit_simple(op text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare d docs; u record; g record; x jsonb; r jsonb; v_req uuid; v_estado text; v_ex bigint[] := '{}'; v_prep prep%rowtype; v_antes jsonb; v_res jsonb; v_lin jsonb;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;

  if op = 'hecho' then
    return jsonb_build_object(
      'hechas', (select coalesce(jsonb_agg(z order by z.marked_at desc, z.id desc), '[]') from (
          select t.id, t.number, t.doc_id, t.estado, t.nota, t.marked_at, doc.party, doc.doc_date,
            (t.nota like '%(Audit lo revisó solo)%') sola, (t.nota like 'Marcado en la orden %') de_orden,
            t.id = (select max(y.id) from dispatch y where y.kind = 'inv' and y.doc_id = t.doc_id) ultima,
            jsonb_array_length(t.lineas) productos,
            (select count(*) from evidence e where e.kind = 'inv' and e.doc_id = t.doc_id) papeles,
            (select coalesce(jsonb_agg(jsonb_build_object('name', y->>'name', 'facturado', (y->>'facturado')::numeric, 'salio', (y->>'salio')::numeric,
                'cambio_por', y->>'cambio_por', 'cambio_qty', y->>'cambio_qty')), '[]') from jsonb_array_elements(t.lineas) y
              where (y->>'salio')::numeric is distinct from (y->>'facturado')::numeric or coalesce(y->>'cambio_item_id','') <> '') cambios
          from dispatch t left join docs doc on doc.kind = 'inv' and doc.doc_id = t.doc_id
          where t.kind = 'inv' and t.marked_at >= now() - make_interval(days => least(coalesce((p->>'dias')::int, 7), 60))) z),
      'deshechas', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'number', h.number, 'at', h.deshecho_at, 'estado', h.fila->>'estado',
            'sola', (h.fila->>'nota') like '%(Audit lo revisó solo)%') order by h.deshecho_at desc), '[]')
          from dispatch_deshecho h where h.deshecho_at >= now() - make_interval(days => least(coalesce((p->>'dias')::int, 7), 60))));
  end if;

  if op = 'ver' then
    select * into d from docs where kind = 'inv' and doc_id = p->>'doc_id';
    if not found then raise exception 'Factura no encontrada'; end if;
    return jsonb_build_object('directo', coalesce(directo_cand(d.doc_id), '{}'::jsonb),
      'directo_si', (select coalesce(jsonb_object_agg(x.item_id, coalesce(x.po, x.bill_number)), '{}') from directo x where x.inv_number = d.number and x.estado = 'si'),
      'extras', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'item_id', e.item_id, 'name', e.name, 'qty', e.qty, 'number', e.number) order by e.id), '[]')
        from extras e where e.removed_at is null and (e.number = d.number or e.number in (select 'SO-' || lpad(rm[1], 5, '0') from regexp_matches(coalesce(d.refs,''), 'SO-?0*(\d+)', 'gi') rm))),
      'pend', (select coalesce(jsonb_object_agg(z.item_id, z.qty_pendiente), '{}') from prep_lineas z join prep y on y.number = z.number and y.liberado_at is not null
        where z.number = d.number and z.modo = 'despues' and z.salio_at is null),
      'version', d.zoho_modified);
  end if;

  v_req := (p->>'req')::uuid;
  if v_req is null then raise exception 'Recarga la página y prueba otra vez.'; end if;
  -- Un toque a la vez por factura: dos teléfonos no se pisan.
  perform pg_advisory_xact_lock(hashtext('audit_simple:' || coalesce(p->>'doc_id', '')));
  select * into g from guardados where req = v_req;
  if found then return g.resultado || jsonb_build_object('repetido', true); end if;
  select * into d from docs where kind = 'inv' and doc_id = p->>'doc_id';
  if not found then raise exception 'Factura no encontrada'; end if;
  select * into u from dispatch where kind = 'inv' and doc_id = d.doc_id order by id desc limit 1;

  -- Foto de la espera antes de tocar nada: «Deshacer» la devuelve igual.
  select * into v_prep from prep z where z.number = d.number;
  v_antes := jsonb_build_object('prep', (select to_jsonb(z) from prep z where z.number = d.number),
    'prep_lineas', (select coalesce(jsonb_agg(to_jsonb(z)), '[]') from prep_lineas z where z.number = d.number));

  if op in ('guardar', 'esperar') then
    if coalesce(d.status, '') in ('void', 'deleted') then raise exception 'El jefe borró esta factura en Zoho. Abre la nueva.'; end if;
    if coalesce((p->>'base')::bigint, 0) <> coalesce(u.id, 0) then
      raise exception 'Esta factura ya se marcó en otro teléfono. Ábrela otra vez para ver cómo quedó.'; end if;
    if (p->>'zoho_modified')::timestamptz is distinct from d.zoho_modified
       or (p->>'productos')::int is distinct from (select count(*)::int from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id) then
      raise exception 'El jefe cambió esta factura en Zoho mientras la marcabas. Ábrela otra vez.'; end if;
    if coalesce((p->>'en_espera')::boolean, false) is distinct from (v_prep.estado is not distinct from 'esperando') then
      raise exception 'Esta orden se puso en espera, o salió de la espera, en otro teléfono. Ábrela otra vez.'; end if;
    for x in select * from jsonb_array_elements(coalesce(p->'lineas', '[]')) loop
      if not exists (select 1 from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id and l.item_id = x->>'item_id') then
        raise exception 'Un producto ya no está en la factura. Ábrela otra vez.'; end if;
      if (x->>'salio') is null or (x->>'salio')::numeric < 0 then raise exception 'Revisa las cantidades.'; end if;
      if coalesce(x->>'cambio_item_id', '') <> '' then
        if not exists (select 1 from public.pwc_items i where i.zoho_id = x->>'cambio_item_id') then raise exception 'No encontré el producto que se mandó en su lugar.'; end if;
        if coalesce(nullif(x->>'cambio_qty', '')::numeric, 0) <= 0 then raise exception 'Escribe cuántas cajas se mandaron en su lugar.'; end if;
      end if;
    end loop;

    -- Dejar en espera: no crea marca, nada cuenta como salido.
    if op = 'esperar' then
      if jsonb_array_length(coalesce(p->'faltan', '[]')) = 0 then raise exception 'Anota qué producto falta por llegar.'; end if;
      for x in select * from jsonb_array_elements(p->'faltan') loop
        if coalesce((x->>'qty_pendiente')::numeric, 0) <= 0 or (x->>'qty_pendiente')::numeric > coalesce(
             (select sum(l.qty) from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id and l.item_id = x->>'item_id'), 0) then
          raise exception 'Revisa cuántas cajas faltan por llegar.'; end if;
      end loop;
      -- Lo ya preparado, con cambios y productos agregados, para retomarlo cuando llegue la mercancía.
      select coalesce(p->'lineas', '[]') || coalesce(jsonb_agg(y || '{"extra":true}'), '[]') into v_lin from jsonb_array_elements(coalesce(p->'extras', '[]')) y;
      perform public.audit_prep('esperar', jsonb_build_object('doc_id', d.doc_id, 'number', d.number, 'lineas', p->'faltan', 'preparado', v_lin));
      v_res := jsonb_build_object('ok', true, 'number', d.number);
      insert into guardados(req, op, doc_id, resultado) values (v_req, 'esperar', d.doc_id, v_res || v_antes);
      return v_res;
    end if;

    if v_prep.estado = 'esperando' then
      -- «Ya llegó» (sin resto) o «Enviar así» (resto por producto): sale todo a esta hora, junto con la marca.
      for x in select * from jsonb_array_elements(coalesce(p->'resto', '[]')) loop
        if not exists (select 1 from doc_lines l join jsonb_array_elements(p->'lineas') y on y->>'item_id' = l.item_id
                       where l.kind = 'inv' and l.doc_id = d.doc_id and l.item_id = x->>'item_id' and (x->>'qty')::numeric > 0
                         and (y->>'salio')::numeric + (x->>'qty')::numeric <= l.qty) then
          raise exception 'Revisa las cantidades de lo que falta.'; end if;
      end loop;
      perform public.audit_prep('liberar', jsonb_build_object('doc_id', d.doc_id, 'number', d.number, 'resto', coalesce(p->'resto', '[]')));
    elsif jsonb_array_length(coalesce(p->'resto', '[]')) > 0 then
      raise exception 'Esta orden ya no está en espera. Ábrela otra vez.';
    elsif v_prep.liberado_at is not null then
      -- Corregir después de «Enviar así»: lo pendiente no puede ser más de lo que falta.
      update prep_lineas z set qty_pendiente = least(z.qty_pendiente, greatest(0, l.qty - (y->>'salio')::numeric))
        from doc_lines l, jsonb_array_elements(coalesce(p->'lineas', '[]')) y
        where z.number = d.number and l.kind = 'inv' and l.doc_id = d.doc_id and l.item_id = z.item_id and y->>'item_id' = z.item_id
          and (z.modo = 'no_va' or z.salio_at is null);
      delete from prep_lineas z where z.number = d.number and z.qty_pendiente = 0;
    elsif v_prep.estado = 'por_preparar' then
      perform public.audit_prep('marcar', jsonb_build_object('number', d.number, 'estado', 'salio'));
    end if;
    v_estado := case
      when exists (select 1 from jsonb_array_elements(coalesce(p->'lineas','[]')) y where coalesce(y->>'cambio_item_id','') <> '') then 'cambio'
      when exists (select 1 from jsonb_array_elements(coalesce(p->'lineas','[]')) y join doc_lines l on l.kind = 'inv' and l.doc_id = d.doc_id
                     and l.item_id = y->>'item_id' where (y->>'salio')::numeric <> l.qty) then 'falto' else 'completo' end;
    r := public.audit_write('despacho', jsonb_build_object('kind', 'inv', 'doc_id', d.doc_id, 'estado', v_estado, 'nota', p->>'nota', 'lineas', coalesce(p->'lineas', '[]')));
    for x in select * from jsonb_array_elements(coalesce(p->'extras', '[]')) loop
      v_ex := v_ex || (public.audit_extras('agregar', x || jsonb_build_object('kind', 'inv', 'number', d.number))->>'id')::bigint;
    end loop;
    if jsonb_array_length(coalesce(p->'directo', '[]')) > 0 then
      perform public.audit_directo(jsonb_build_object('doc_id', d.doc_id, 'si', true, 'items', p->'directo')); end if;
    if jsonb_array_length(coalesce(p->'no_directo', '[]')) > 0 then
      perform public.audit_directo(jsonb_build_object('doc_id', d.doc_id, 'si', false, 'items', p->'no_directo')); end if;
    perform rev_seguir_marca(d.doc_id);
    perform prep_conteo();
    v_res := jsonb_build_object('id', (r->>'id')::bigint, 'estado', v_estado, 'number', d.number, 'extras', to_jsonb(v_ex));
    insert into guardados(req, op, doc_id, dispatch_id, resultado) values (v_req, op, d.doc_id, (r->>'id')::bigint, v_res || v_antes);
    return v_res;

  -- Lo que quedó «Se manda después»: ya salió, o al final ya no se manda.
  elsif op = 'resto' then
    if u.id is null or not exists (select 1 from prep_lineas z where z.number = d.number and z.modo = 'despues' and z.salio_at is null and v_prep.liberado_at is not null) then
      raise exception 'Esta orden ya no tiene nada pendiente. Ábrela otra vez.'; end if;
    if p->>'modo' = 'salio' then
      select jsonb_agg(y || jsonb_build_object('salio', (y->>'salio')::numeric + por_mandar(d.number, y->>'item_id'))) into v_lin from jsonb_array_elements(u.lineas) y;
      v_estado := case when exists (select 1 from jsonb_array_elements(v_lin) y where coalesce(y->>'cambio_item_id','') <> '') then 'cambio'
        when exists (select 1 from doc_lines l left join jsonb_array_elements(v_lin) y on y->>'item_id' = l.item_id
                     where l.kind = 'inv' and l.doc_id = d.doc_id and coalesce((y->>'salio')::numeric, l.qty) <> l.qty) then 'falto' else 'completo' end;
      perform public.audit_prep('salio_resto', jsonb_build_object('doc_id', d.doc_id, 'number', d.number));
      r := public.audit_write('despacho', jsonb_build_object('kind', 'inv', 'doc_id', d.doc_id, 'estado', v_estado, 'nota', 'Ya salió lo que faltaba', 'lineas', v_lin));
    elsif p->>'modo' = 'no_va' then
      update prep_lineas set modo = 'no_va', by_user = auth.uid() where number = d.number and modo = 'despues' and salio_at is null;
      r := null;
    else raise exception 'modo'; end if;
    perform rev_seguir_marca(d.doc_id);
    perform prep_conteo();
    v_res := jsonb_build_object('ok', true, 'number', d.number);
    insert into guardados(req, op, doc_id, dispatch_id, resultado) values (v_req, 'resto', d.doc_id, (r->>'id')::bigint, v_res || v_antes);
    return v_res;

  elsif op = 'deshacer' then
    if u.id is null or u.id <> (p->>'id')::bigint then raise exception 'Esa marca ya no es la última. Abre la factura otra vez.'; end if;
    select * into g from guardados where dispatch_id = u.id and guardados.op in ('guardar', 'resto');
    insert into dispatch_deshecho(id, doc_id, number, zoho_modified, fila, rev)
      values (u.id, d.doc_id, d.number, d.zoho_modified, to_jsonb(u),
        (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from rev_diffs f where f.doc_id = d.doc_id));
    delete from dispatch where id = u.id;
    if g.req is not null then
      update extras set removed_at = now() where removed_at is null and id in (select e::bigint from jsonb_array_elements_text(g.resultado->'extras') e);
      -- La espera vuelve a como estaba. Si después de la marca la puso en espera otra vez, esa espera manda.
      if v_prep.estado is distinct from 'esperando' and (v_prep.number is not null or jsonb_typeof(g.resultado->'prep') = 'object') then
        delete from prep_lineas where number = d.number;
        delete from prep where number = d.number;
        insert into prep select * from jsonb_populate_record(null::prep, g.resultado->'prep') where jsonb_typeof(g.resultado->'prep') = 'object';
        insert into prep_lineas select * from jsonb_populate_recordset(null::prep_lineas, g.resultado->'prep_lineas');
        delete from rev_diffs f where f.number = d.number and f.origen = 'hold_no_va'
          and not exists (select 1 from prep_lineas z where z.number = f.number and z.item_id = f.item_id and z.modo = 'no_va');
      end if;
    end if;
    if exists (select 1 from dispatch where kind = 'inv' and doc_id = d.doc_id) then
      perform rev_seguir_marca(d.doc_id);   -- vuelve a valer la marca anterior
    else
      delete from rev_diffs where doc_id = d.doc_id and directo_po is null and zoho_ok_at is null
        and (nota like '✍️%' or nota like '➕%');
      update rev_diffs set decision = null, decided_at = null, decided_qty = null, updated_at = now()
        where doc_id = d.doc_id and directo_po is null and zoho_ok_at is null and decision in ('aceptada', 'modificada');
    end if;
    update rev_docs set auto_marcada_at = null where number = d.number;
    perform prep_conteo();
    v_res := jsonb_build_object('ok', true, 'number', d.number);
    insert into guardados(req, op, doc_id, dispatch_id, resultado) values (v_req, op, d.doc_id, u.id, v_res);
    return v_res;
  end if;
  raise exception 'op';
end $$;
revoke all on function public.audit_simple(text, jsonb) from public, anon;
grant execute on function public.audit_simple(text, jsonb) to authenticated;

-- Factura borrada y rehecha con el mismo número: abrir siempre la que vale, no la borrada.
do $$
declare s text := pg_get_functiondef('public.audit_read(text,jsonb)'::regprocedure);
  a text := $a$order by (upper(d.number) = upper(q)) desc, case d.kind when 'inv' then 1 when 'bill' then 2 else 3 end, d.doc_date desc limit 1$a$;
  b text := $b$order by (upper(d.number) = upper(q)) desc, case d.kind when 'inv' then 1 when 'bill' then 2 else 3 end, (coalesce(d.status,'') in ('void','deleted')), d.doc_date desc, d.zoho_created desc nulls last limit 1$b$;
begin
  if position(b in s) > 0 then return; end if;
  if position(a in s) = 0 then raise exception 'audit_read: patrón no encontrado'; end if;
  execute replace(s, a, b);
end $$;
