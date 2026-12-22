-- Laboratorios exigentes 2 (2026-12-22): fallas encontradas en las apps de hoy. No cambia conteos, fotos, papeles ni marcas ya guardadas.
-- 1) Si el jefe cambiaba una factura ya marcada, Audit la comparaba con las cantidades VIEJAS y la daba por buena. Ahora espera a tener las nuevas.
-- 2) Marca en la orden (SO) → factura: si el jefe agregó, quitó o cambió productos, pasaba como «completa». Ahora sale en «Para revisar».
-- 3) Factura ya marcada que el jefe borra y rehace: volvía a «Por preparar». Ahora se compara con la marca de la anterior.
-- 4) Conteo: factura que llega, se cuenta el producto (todavía en el estante) y la orden se prepara después. La app creía que ya había salido.
--    Ahora mira lo contado: si las cajas todavía estaban, lo sabe; si no está claro, pregunta.
-- 5) Conteo: producto agregado a mano a una factura, y facturas en Draft que salieron antes de contar: al confirmarlas o corregirlas después, no se restan dos veces.
-- Se prueba con tests/lab/sql/jefe_cambia.sql, simulador.js y ensayo_conteo.js.

CREATE OR REPLACE FUNCTION public.audit_sync(op text, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
declare
  k text; d jsonb; n int := 0; known int := 0; r record; v_mod timestamptz; v_old_status text; v_new_status text; res jsonb;
begin
  if op = 'need' then
    k := p->>'kind';
    for d in select * from jsonb_array_elements(p->'docs') loop
      v_mod := (d->>'modified')::timestamptz;
      if exists(select 1 from docs where kind=k and doc_id=d->>'id' and zoho_modified=v_mod) then
        known := known + 1;
      else
        insert into queue(kind,doc_id,zoho_modified) values(k,d->>'id',v_mod)
        on conflict (kind,doc_id) do update set zoho_modified=excluded.zoho_modified, tries=0;
        n := n + 1;
      end if;
    end loop;
    return jsonb_build_object('queued',n,'known',known);

  elsif op = 'take' then
    select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'id',doc_id) order by zoho_modified),'[]'::jsonb) into res
    from (select * from queue where tries < 3 order by zoho_modified limit coalesce((p->>'limit')::int,10)) q;
    update queue set tries = tries + 1 where (kind,doc_id) in (select x->>'kind', x->>'id' from jsonb_array_elements(res) x);
    return res;

  elsif op = 'ingest' then
    k := p->>'kind'; d := p->'doc';
    v_mod := (d->>'modified')::timestamptz; v_new_status := d->>'status';
    select status into v_old_status from docs where kind=k and doc_id=d->>'id';
    -- Las revisiones automáticas esperan a que estén también las líneas nuevas (si no, comparan con las viejas).
    perform set_config('audit.ingest', '1', true);
    insert into docs(kind,doc_id,number,doc_date,status,party,zoho_modified,observed_at,zoho_created)
    values(k,d->>'id',d->>'number',nullif(d->>'date','')::date,v_new_status,d->>'party',v_mod,now(),nullif(d->>'created','')::timestamptz)
    on conflict (kind,doc_id) do update set number=excluded.number, doc_date=excluded.doc_date, status=excluded.status,
      party=excluded.party, zoho_modified=excluded.zoho_modified, observed_at=now();
    if d ? 'refs' then update docs set refs = nullif(btrim(d->>'refs'), '') where kind=k and doc_id=d->>'id'; end if;
    -- new state per item
    create temp table _new on commit drop as
      select x->>'item_id' item_id, max(x->>'name') name, max(x->>'sku') sku, sum((x->>'qty')::numeric) qty, min(o)::int pos
      from jsonb_array_elements(p->'lines') with ordinality as t(x,o) where coalesce(x->>'item_id','')<>'' group by 1;
    alter table _new add column effect numeric;
    update _new set effect = audit.effect(k, v_new_status, qty) where true;
    -- events: compare with previous state
    insert into doc_events(kind,doc_id,number,item_id,name,change,old_status,new_status,old_qty,new_qty,old_effect,new_effect,delta,zoho_modified)
    select k, d->>'id', d->>'number', coalesce(nw.item_id,ol.item_id), coalesce(nw.name,ol.name),
      case when v_old_status is null then 'nuevo'
           when ol.item_id is null then 'linea_agregada'
           when nw.item_id is null then 'linea_quitada'
           when coalesce(v_old_status,'')<>coalesce(v_new_status,'') and coalesce(ol.qty,0)=coalesce(nw.qty,0) then 'estado'
           else 'editado' end,
      v_old_status, v_new_status, ol.qty, nw.qty, ol.effect, nw.effect,
      coalesce(nw.effect,0)-coalesce(ol.effect,0), case when v_old_status is null then coalesce(nullif(d->>'created','')::timestamptz, v_mod) else v_mod end
    from _new nw full join (select * from doc_lines where kind=k and doc_id=d->>'id') ol on ol.item_id=nw.item_id
    where v_old_status is null or coalesce(nw.qty,0)<>coalesce(ol.qty,0) or coalesce(nw.effect,0)<>coalesce(ol.effect,0)
       or coalesce(v_old_status,'')<>coalesce(v_new_status,'');
    get diagnostics n = row_count;
    delete from doc_lines where kind=k and doc_id=d->>'id';
    perform set_config('audit.ingest', '', true);
    insert into doc_lines(kind,doc_id,item_id,name,sku,qty,effect,pos) select k,d->>'id',item_id,name,sku,qty,effect,pos from _new;
    delete from queue where kind=k and doc_id=d->>'id';
    return jsonb_build_object('events',n);

  elsif op = 'run' then
    insert into runs(calls,listed,fetched,pending,error,finished_at)
    values((p->>'calls')::int,(p->>'listed')::int,(p->>'fetched')::int,(select count(*) from queue where tries<3),p->>'error',now());
    return jsonb_build_object('ok',true,'pending',(select count(*) from queue where tries<3));
  end if;
  raise exception 'op';
end $function$;

CREATE OR REPLACE FUNCTION audit.so_marca_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
begin
  if current_setting('audit.ingest', true) = '1' then return null; end if; -- faltan las líneas: se hace al guardarlas
  if exists (select 1 from so_marca where aplicado_inv is null) then perform so_marca_aplicar(); end if;
  if exists (select 1 from evidence where kind = 'so') then perform so_evid_pasar(); end if;
  perform revisar_auto();
  perform revisar_auto_y_prep();
  return null;
end $function$;

create or replace function audit.so_no_cuadra(p_so text, p_lineas jsonb, p_doc text) returns boolean
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  with s as (select item_id, sum(q) q from (
      select y->>'item_id' item_id, (y->>'salio')::numeric q from jsonb_array_elements(p_lineas) y
      union all select e.item_id, e.qty from extras e where e.kind = 'so' and e.number = p_so and e.removed_at is null) z group by 1),
  l as (select item_id, sum(qty) q from doc_lines where kind = 'inv' and doc_id = p_doc group by 1)
  -- Una factura de varias órdenes trae productos de las otras: esos no cuentan como agregados.
  select exists (select 1 from s full join l using (item_id)
    where (s.item_id is null and (select count(*) from docs d, regexp_matches(coalesce(d.refs, ''), 'SO-?0*(\d+)', 'gi') where d.kind = 'inv' and d.doc_id = p_doc) = 1)
       or coalesce(s.q, 0) > coalesce(l.q, 0))
$$;
revoke all on function audit.so_no_cuadra(text, jsonb, text) from public, anon, authenticated;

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
    -- El jefe puso algo que no estaba en la orden, o facturó menos de lo que salió: no se adivina, va a «Para revisar».
    if not exists (select 1 from dispatch z where z.kind = 'inv' and z.doc_id = d.doc_id) and not so_no_cuadra(m.number, m.lineas, d.doc_id) then
      select coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', l.name, 'facturado', l.qty,
               'salio', least(l.qty, greatest(0, coalesce(coalesce((x.y->>'salio')::numeric, case when exists (select 1 from extras e where e.kind = 'so' and e.number = m.number and e.item_id = l.item_id and e.removed_at is null) then 0 end)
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

CREATE OR REPLACE FUNCTION audit.revisar(p_doc text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
declare
  d docs; sos text[]; vers text[]; base jsonb := '{}'; fuentes text[] := '{}';
  ai record; av record; z record; m record; l record; x jsonb; v jsonb; cubre boolean := false;
  cambiada boolean; diffs jsonb := '[]'; iguales int := 0; q numeric; ext numeric; dir jsonb; dv jsonb;
begin
  select * into d from docs where kind = 'inv' and doc_id = p_doc;
  if not found or coalesce(d.status,'') in ('draft','void','deleted') then return null; end if;
  if pendiente_salir('inv', d.doc_id) is not null then return null; end if;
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
        'dudoso', q is null or (v is not null and not coalesce((v->>'seguro')::boolean, false))
          or (v is null and x->>'estado' in ('cantidad_cambiada', 'no_se_ve'))));
    end loop;
  end if;

  select * into m from so_marca s where s.number = any(sos) order by s.id desc limit 1;
  if found then
    fuentes := fuentes || ('tu marca en la orden ' || m.number);
    cubre := cubre or cardinality(sos) = 1; -- la orden completa: lo que el jefe puso de más se pregunta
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
    elsif (l.bv->>'salio') is null or (l.bv->>'salio')::numeric <> l.zoho or coalesce((l.bv->>'dudoso')::boolean, false) then
      diffs := diffs || jsonb_build_object('item_id', l.item_id, 'name', l.name, 'pos', l.pos, 'zoho', l.zoho,
        'salio', (l.bv->>'salio')::numeric, 'nota', l.bv->>'nota', 'dudoso', coalesce((l.bv->>'dudoso')::boolean, false)
          or (l.bv->>'salio') is null, 'directo', case when (l.bv->>'salio')::numeric < l.zoho then dv end);
    else iguales := iguales + 1; end if;
  end loop;

  return jsonb_build_object('doc_id', d.doc_id, 'number', d.number, 'party', d.party, 'doc_date', d.doc_date,
    'zoho_modified', d.zoho_modified, 'refs', d.refs, 'fuentes', to_jsonb(fuentes), 'reemplaza', to_jsonb(vers),
    'diffs', diffs, 'iguales', iguales);
end $function$;

CREATE OR REPLACE FUNCTION audit.rev_seguir_marca(p_doc text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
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
                          and (e.number = t.number or e.number = any(sos))
                          -- Si el jefe ya lo puso en la factura, la marca ya lo trae: no se suma otra vez.
                          and e.base_qty >= coalesce((select sum((x->>'facturado')::numeric) from jsonb_array_elements(t.lineas) x where x->>'item_id' = f.item_id), 0)), 0) end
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
end $function$;

CREATE OR REPLACE FUNCTION audit.por_preparar(k text, p_doc text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
  select k = 'inv' and coalesce((
    select case
      when coalesce(d.status,'') in ('void','deleted') then false
      when exists (select 1 from prep p where p.number = d.number and p.estado in ('salio','esperando')) then false
      when salio_at(d.doc_id) is not null then false
      -- El jefe la borró y la hizo de nuevo: ya había salido con la anterior.
      when exists (select 1 from docs o where o.kind = 'inv' and o.doc_id <> d.doc_id and o.number = d.number and salio_at(o.doc_id) is not null) then false
      when exists (select 1 from prep p where p.number = d.number and p.estado = 'por_preparar') then true
      else (select min(coalesce(o.zoho_created, o.doc_date::timestamptz)) from docs o where o.kind = 'inv' and o.number = d.number) >= now() - interval '3 days'
           and d.doc_date >= current_date - 3
    end from docs d where d.kind = 'inv' and d.doc_id = p_doc), false)
$function$;

-- Movimientos del conteo que la hora de Zoho sola no resuelve. sug: 'despues' (seguían en el estante) o 'dudoso' (se pregunta).
create or replace function audit.conteo_dudas(p_camp uuid) returns table(event_id bigint, sug text)
language sql stable security definer set search_path to 'audit', 'pi9', 'pg_temp' as $$
  with camp as (select * from pi9.campaigns where id = p_camp),
  ln as (select l.item_ref, sum(l.qty)::numeric total, min(least(l.client_at, l.server_at)) c1, max(l.server_at) c2
         from pi9.lines l where l.campaign_id = p_camp and not l.voided group by 1),
  ev as materialized (select e.*, x.item_ref, x.zoho_stock, ln.total, ln.c1, ln.c2, case when e.bay then 'antes' else r.cuando end resp,
           salio_antes(e.kind, e.number, e.item_id, e.delta, ln.c1) marcada
         from camp cross join eventos_conteo((select cut_synced_at from pi9.campaigns where id = p_camp)) e
         join pi9.cut x on x.campaign_id = p_camp and x.zoho_id = e.item_id join ln on ln.item_ref = x.item_ref
         left join conteo_resp r on r.campaign_id = p_camp and r.event_id = e.id where coalesce(e.delta, 0) <> 0),
  d0 as (select item_ref, max(total) - max(zoho_stock) - coalesce((select pc.q from pend_conteo(p_camp) pc where pc.item_ref = ev.item_ref), 0)
           - coalesce(sum(delta) filter (where coalesce(resp, case when marcada or zoho_modified < c1 then 'antes' end) = 'antes'), 0) dif
         from ev group by item_ref),
  -- Por factura y producto (suma borradas y rehechas): lo que Zoho restó antes de contar.
  g as (select kind, number, item_ref, max(c1) c1, sum(delta) neto from ev
        where kind = 'inv' and not bay and resp is null and not marcada and zoho_modified < c1 group by 1, 2, 3 having sum(delta) < 0),
  n as materialized (select z.number, (select min(salio_at(d.doc_id)) from docs d where d.kind = 'inv' and d.number = z.number) sal, por_preparar('inv', num_live(z.number)) pp
        from (select distinct number from g) z),
  -- Cambios después de contar, sumados por factura y producto, de facturas que ya habían salido.
  k0 as (select ev.number, ev.item_ref, max(ev.c1) c1, sum(ev.delta) neto, d0.dif from ev join d0 using (item_ref)
         where ev.kind = 'inv' and not ev.bay and ev.resp is null and not ev.marcada and ev.zoho_modified > ev.c2 group by 1, 2, 5 having sum(ev.delta) <> 0),
  k as materialized (select k0.* from k0 where (neto < 0 or dif >= neto)
         and (exists (select 1 from ev z where z.kind = 'inv' and z.number = k0.number and z.item_ref = k0.item_ref and z.zoho_modified < k0.c1)
           -- o estaba en Draft cuando salió: Zoho la resta después, pero esas cajas ya no se contaron.
           or exists (select 1 from docs o join dispatch t on t.kind = 'inv' and t.doc_id = o.doc_id and t.marked_at < k0.c1, jsonb_array_elements(t.lineas) l
             join pi9.cut x on x.campaign_id = p_camp and x.zoho_id = l->>'item_id' where o.kind = 'inv' and o.number = k0.number and x.item_ref = k0.item_ref))
         and exists (select 1 from docs o where o.kind = 'inv' and o.number = k0.number and salio_at(o.doc_id) < k0.c1)),
  h as (select g.*, n.sal is not null or n.pp conocida, d0.dif, sum(g.neto) filter (where n.sal is not null or n.pp) over (partition by g.item_ref) tot
        from g join n using (number) join d0 using (item_ref) where n.sal is null or n.sal >= g.c1),
  s as (select h.*, case
          when dif = 0 then null                              -- lo contado dice que ya no estaban
          when conocida and dif >= -tot then 'despues'        -- lo contado dice que todavía estaban
          when conocida or dif >= -neto then 'dudoso' end sug from h)
  select ev.id, s.sug from s join ev on ev.kind = 'inv' and ev.number = s.number and ev.item_ref = s.item_ref and not ev.bay and ev.resp is null and not ev.marcada and ev.zoho_modified < ev.c1
  where s.sug is not null
  union all
  -- La orden salió antes de contar, pero el jefe facturó más de lo que salió: una parte ya no estaba y otra no se sabe.
  select ev.id, 'dudoso' from ev where kind = 'inv' and delta < 0 and not bay and resp is null and not marcada and zoho_modified > c2
    and salio_antes(kind, number, item_id, -0.0001, c1) and not exists (select 1 from k where k.number = ev.number and k.item_ref = ev.item_ref)
  union all
  -- Factura que ya había salido antes de contar y el jefe corrige después (también si la borra y la rehace): es solo papel.
  -- Si lo contado coincide justo con la corrección, se sabe; si no, se pregunta.
  select ev.id, case when k.neto = k.dif then 'antes' else 'dudoso' end from k join ev on ev.kind = 'inv' and ev.number = k.number and ev.item_ref = k.item_ref
    and not ev.bay and ev.resp is null and ev.zoho_modified > ev.c2
$$;
revoke all on function audit.conteo_dudas(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION audit.salio_antes(k text, num text, it text, delta numeric, c1 timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'audit', 'pg_temp'
AS $function$
  select k = 'inv' and delta <> 0 and -- también lo que el jefe devuelve al corregir o borrar esa factura: es solo papel
    c1 is not null and abs(delta) <= coalesce((
      select sum((l->>'pedido')::numeric) from so_marca m, jsonb_array_elements(m.lineas) l
      where m.id = (select max(z.id) from so_marca z where z.aplicado_inv = num
        -- La factura se borró y se rehízo con otro número, de la misma orden.
        or (exists (select 1 from docs v where v.kind = 'inv' and v.number = z.aplicado_inv and v.status = 'deleted')
          and exists (select 1 from docs v where v.kind = 'inv' and v.number = num and v.refs ~* ('(^|[^0-9])' || regexp_replace(z.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')))) and m.marked_at < c1 and l->>'item_id' = it), 0)
    + coalesce((select sum(e.qty) from extras e join docs d on d.kind = 'inv' and d.number = num
      where e.kind = 'so' and e.removed_at is null and e.item_id = it and e.created_at < c1
        and d.refs ~* ('(^|[^0-9])' || regexp_replace(e.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')), 0)
    -- Agregado a mano en una factura que ya había salido (en espera no cuenta: sigue en el almacén).
    + coalesce((select sum(e.qty) from extras e where e.kind = 'inv' and e.number = num and e.removed_at is null and e.item_id = it and e.created_at < c1
      and exists (select 1 from docs d where d.kind = 'inv' and d.number = num and salio_at(d.doc_id) < c1)), 0)
$function$;

CREATE OR REPLACE FUNCTION audit.prep_conteo()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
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
      and not v.pend and (v.sal is null or (v.delta > 0 and not coalesce(v.sal >= v.c1 and v.t < v.c1, false)));
  insert into conteo_resp(campaign_id, event_id, cuando, by_user, fuente)
    select camp.id, v.id, case when v.pend then 'despues' when v.c1 is null or v.sal < v.c1 then 'antes' else 'despues' end, null, 'prep'
    from prep_conteo_ev2(camp.id, camp.cut_synced_at) v
    where v.pend or ((v.delta < 0 or (v.sal >= v.c1 and v.t < v.c1)) and v.sal is not null -- borrada y rehecha mientras seguía aquí: también la que se devolvió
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
end $function$;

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
    with pend as (
      select pc.item_ref, pc.q, pc.docs from audit.pend_conteo(camp.id) pc),
    mv as (
      select e.id event_id, e.kind, e.number, d.party, e.item_id, x.item_ref, x.name, x.zoho_stock zoho_corte,
             e.delta, e.change, e.zoho_modified t,
             (select min(least(l.client_at, l.server_at)) from pi9.lines l where l.campaign_id = camp.id and l.item_ref = x.item_ref and not l.voided) c1,
             (select max(l.server_at) from pi9.lines l where l.campaign_id = camp.id and l.item_ref = x.item_ref and not l.voided) c2,
             case when e.bay then 'antes' else r.cuando end resp, e.bay
      from audit.eventos_conteo(camp.cut_synced_at) e
      join pi9.cut x on x.campaign_id = camp.id and x.zoho_id = e.item_id
      left join docs d on d.kind = e.kind and d.doc_id = e.doc_id
      left join conteo_resp r on r.campaign_id = camp.id and r.event_id = e.id
      where e.zoho_modified > camp.cut_synced_at and coalesce(e.delta, 0) <> 0
        -- Con la campaña cerrada también se miran las facturas de los 10 días siguientes: pueden ser de algo que salió antes de contar.
        and (camp.closed_at is null or e.zoho_modified <= camp.closed_at
             or (e.kind <> 'adj' and e.zoho_modified <= camp.closed_at + interval '10 days'))),
    m0 as (select mv.*, audit.salio_antes(kind, number, item_id, delta, c1) marcada,
             coalesce(du.sug, case when c1 is null or t < c1 then 'antes' when t > c2 then 'despues' else 'dudoso' end) s0,
             -- La borró y la rehízo igual después de contar: entre las dos no cambia nada, no se pregunta.
             coalesce(sum(delta) filter (where t > c2) over (partition by kind, number, mv.item_ref), 0) neto
           from mv left join audit.conteo_dudas(camp.id) du on du.event_id = mv.event_id),
    -- Diferencia del conteo con lo que ya se sabe que fue antes.
    d0 as (select m.item_ref, (select tt.total from pi9.totals tt where tt.campaign_id = camp.id and tt.item_ref = m.item_ref)
             - (max(zoho_corte) + coalesce((select pd.q from pend pd where pd.item_ref = m.item_ref), 0) + coalesce(sum(delta) filter (where coalesce(resp, case when marcada then 'antes' else s0 end) = 'antes'), 0)) dif0
           from m0 m group by m.item_ref),
    -- Registrado después de contar, pero al contar ya faltaban (o sobraban) esas cajas: se pregunta, no se adivina.
    mv2 as (select m0.*, case when marcada then 'antes'
              when s0 = 'despues' and kind <> 'adj' and sign(neto) = sign(delta) and d0.dif0 <> 0 and sign(delta) = sign(d0.dif0) and abs(delta) <= abs(d0.dif0)
                   and t < c2 + interval '10 days' then 'dudoso'
              else s0 end sugerido
            from m0 left join d0 using (item_ref)),
    mv3 as (select *, coalesce(resp, case when sugerido = 'dudoso' then null else sugerido end) final from mv2),
    it0 as (select item_ref, max(name) name, max(zoho_corte) zoho_corte,
             (select total from pi9.totals tt where tt.campaign_id = camp.id and tt.item_ref = m.item_ref) contado,
             sum(delta) filter (where final = 'antes') ajuste_antes, sum(delta) total_mov,
             count(*) filter (where final is null) sin_decidir,
             jsonb_agg(jsonb_build_object('event_id', event_id, 'kind', kind, 'number', number, 'party', party, 'delta', delta, 'change', change,
               't', t, 'contado_desde', c1, 'contado_hasta', c2, 'sugerido', sugerido, 'marcada', marcada, 'respuesta', resp, 'final', final, 'bayonne', bay) order by t) movs
           from mv3 m group by item_ref),
    it as (select coalesce(a.item_ref, b.item_ref) item_ref, coalesce(a.name, x.name) name, coalesce(a.zoho_corte, x.zoho_stock) zoho_corte,
             coalesce(a.contado, (select tt.total from pi9.totals tt where tt.campaign_id = camp.id and tt.item_ref = b.item_ref)) contado,
             case when a.ajuste_antes is null and b.q is null then null else coalesce(a.ajuste_antes, 0) + coalesce(b.q, 0) end ajuste_antes,
             coalesce(a.total_mov, 0) total_mov, coalesce(a.sin_decidir, 0) sin_decidir, coalesce(a.movs, '[]'::jsonb) movs,
             b.q en_espera, b.docs espera_docs
           from it0 a full join pend b on b.item_ref = a.item_ref
           left join pi9.cut x on x.campaign_id = camp.id and x.item_ref = b.item_ref)
    select jsonb_build_object(
      'campana', jsonb_build_object('id', camp.id, 'name', camp.name, 'mode', camp.mode, 'status', camp.status, 'corte', camp.cut_synced_at, 'cerrada', camp.closed_at),
      'productos', coalesce(jsonb_agg(jsonb_build_object('item_ref', item_ref, 'name', name, 'zoho_corte', zoho_corte, 'contado', contado,
         'ajuste_antes', coalesce(ajuste_antes, 0), 'zoho_comparable', zoho_corte + coalesce(ajuste_antes, 0), 'total_mov', total_mov,
         'diferencia', case when contado is not null then contado - (zoho_corte + coalesce(ajuste_antes, 0)) end,
         'sin_decidir', sin_decidir, 'movs', movs, 'en_espera', en_espera, 'espera_docs', espera_docs) order by sin_decidir desc, name), '[]'),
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
    select b.item_ref, e.id, e.kind, e.doc_id, e.number, e.delta, e.zoho_modified t, case when e.bay then 'antes' else r.cuando end resp, b.c1, b.c2,
           coalesce(case when e.bay then 'antes' else r.cuando end, case when audit.salio_antes(e.kind, e.number, e.item_id, e.delta, b.c1) then 'antes' when du.sug in ('antes', 'despues') then du.sug when du.sug = 'dudoso' then null when e.zoho_modified < b.c1 then 'antes' when e.zoho_modified > b.c2 then 'despues' end) final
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
