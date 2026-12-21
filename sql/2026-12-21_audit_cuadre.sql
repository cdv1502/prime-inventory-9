-- Prime Audit: ¿Zoho ya quedó igual al conteo oficial? (después de que el jefe aplica los ajustes)
-- Solo lee: no toca el conteo de PI9 ni Zoho. Lo único que guarda es la respuesta antes/después (audit.conteo_resp, la misma
-- tabla de "Movimientos durante el conteo").
--
-- Por producto contado:
--   debe_haber = contado + facturas y Bills que Zoho registró DESPUÉS de contarlo (los ajustes no cuentan: son la corrección).
--   dif        = debe_haber − Zoho ahora.   < 0 SHORTAGE (Zoho dice más) · > 0 SURPLUS (Zoho dice menos) · 0 cuadra.
-- "decidir": una factura llegó después de contar, pero al contar ya faltaba al menos esa cantidad. Puede ser una orden que
--   salió antes del conteo y se facturó tarde: ahí no se adivina, se pregunta.
create or replace function audit.cuadre_items(camp_id uuid)
returns table (item_ref text, zoho_id text, sku text, name text, unit text, nuevo boolean, contado numeric, contado_at timestamptz,
  dif_conteo numeric, ajustado numeric, ajustes text, movido numeric, debe_haber numeric, zoho numeric, dif numeric, estado text,
  corregido boolean, preguntas jsonb)
language sql stable set search_path to 'audit', 'pi9', 'pg_temp' as $$
  with camp as (select * from pi9.campaigns where id = camp_id),
  ln as (select l.item_ref, sum(l.qty)::numeric total, min(l.server_at) c1, max(l.server_at) c2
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
           coalesce(r.cuando, case when e.zoho_modified < b.c1 then 'antes' when e.zoho_modified > b.c2 then 'despues' end) final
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
$$;
revoke all on function audit.cuadre_items(uuid) from public;

create or replace function public.audit_cuadre(op text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to 'audit', 'pi9', 'pg_temp' as $$
declare camp record; res jsonb; n int;
begin
  if not public.audit_is_owner() then raise exception 'SIN_PERMISO'; end if;
  select * into camp from pi9.campaigns where mode = 'official' order by (status <> 'closed') desc, created_at desc limit 1;
  if camp.id is null then return jsonb_build_object('estado', 'sin_conteo'); end if;

  if op = 'responder' then
    if coalesce(p->>'cuando', 'x') not in ('antes', 'despues', 'x') then raise exception 'cuando'; end if;
    if p->>'cuando' is null then
      delete from conteo_resp where campaign_id = camp.id and event_id in (select value::bigint from jsonb_array_elements_text(p->'event_ids'));
    else
      insert into conteo_resp(campaign_id, event_id, cuando, by_user)
        select camp.id, e.id, p->>'cuando', auth.uid() from doc_events e
        where e.id in (select value::bigint from jsonb_array_elements_text(p->'event_ids'))
      on conflict (campaign_id, event_id) do update set cuando = excluded.cuando, by_user = excluded.by_user, at = now();
    end if;
    get diagnostics n = row_count;
    return jsonb_build_object('ok', true, 'n', n);
  elsif op not in ('resumen', 'detalle') then raise exception 'op';
  end if;

  with it as materialized (select * from cuadre_items(camp.id)),
  -- El jefe ya aplicó el conteo: ajustes de "conteo físico", o ajustes que corrigen 3 o más diferencias del conteo.
  adj as (select d.number, d.status, d.party, d.zoho_modified,
            (select count(*) from doc_lines l join it on it.zoho_id = l.item_id where l.kind = 'adj' and l.doc_id = d.doc_id
               and it.dif_conteo <> 0 and sign(l.qty) = sign(it.dif_conteo) and d.zoho_modified > it.contado_at) toca
          from docs d where d.kind = 'adj' and d.zoho_modified > camp.cut_synced_at),
  ap as (select max(zoho_modified) filter (where status = 'adjusted') t, string_agg(distinct number, ', ') filter (where status = 'adjusted') numeros,
            count(*) filter (where status <> 'adjusted') borradores
         from adj where toca >= 3 or (toca >= 1 and coalesce(party, '') ~* 'physical|count|conteo')),
  c as (select count(*) contados, count(*) filter (where estado = 'ok') ok, count(*) filter (where estado = 'shortage') shortage,
            count(*) filter (where estado = 'surplus') surplus, count(*) filter (where estado = 'decidir') decidir,
            count(*) filter (where estado = 'leyendo') leyendo, count(*) filter (where estado = 'sin_zoho') sin_zoho,
            count(*) filter (where dif_conteo <> 0) con_dif, count(*) filter (where corregido) corregidos,
            md5(coalesce(string_agg(item_ref || estado || coalesce(dif, 0)::numeric(14,2), ',' order by item_ref) filter (where estado <> 'ok'), '')) h
        from it)
  select jsonb_build_object(
    'estado', case when c.contados = 0 then 'sin_conteo'
                   when ap.t is null and not (c.con_dif > 0 and c.shortage + c.surplus + c.decidir + c.leyendo = 0) then 'esperando'
                   when c.shortage + c.surplus + c.decidir > 0 then 'faltan'
                   when c.leyendo > 0 then 'leyendo' else 'cuadra' end,
    'campana', jsonb_build_object('id', camp.id, 'name', camp.name, 'status', camp.status, 'cerrada', camp.closed_at),
    'aprobado_at', ap.t, 'ajustes', ap.numeros, 'borradores', ap.borradores,
    'zoho_at', (select max(synced_at) from public.pwc_items),
    'contados', c.contados, 'ok', c.ok, 'shortage', c.shortage, 'surplus', c.surplus, 'decidir', c.decidir, 'leyendo', c.leyendo,
    'sin_zoho', c.sin_zoho, 'con_dif', c.con_dif, 'corregidos', c.corregidos,
    'sin_contar', (select count(*) from pi9.cut x where x.campaign_id = camp.id and x.kind = 'eligible'
                     and not exists (select 1 from pi9.totals t where t.campaign_id = camp.id and t.item_ref = x.item_ref)),
    'firma', c.h || (ap.t is not null)::text)
    || case when op = 'detalle' then jsonb_build_object('productos', coalesce((select jsonb_agg(to_jsonb(it) order by it.name) from it where estado <> 'ok'), '[]')) else '{}'::jsonb end
  into res from c cross join ap;
  return res;
end $$;
revoke all on function public.audit_cuadre(text, jsonb) from public, anon;
grant execute on function public.audit_cuadre(text, jsonb) to authenticated;
