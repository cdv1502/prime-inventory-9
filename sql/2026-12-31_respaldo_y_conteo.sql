-- Tres cosas encontradas en la revisión completa del 31 dic 2026. No cambia conteos, marcas, stock ni Zoho.
-- 1) El respaldo de cada noche (y el archivo que baja a Drive) solo traía PI9. Ahora trae también todo lo de Audit: marcas, compras recibidas, llegadas, créditos, recuentos…
--    Quedan fuera solo los permisos de Zoho y lo que se vuelve a calcular solo. Los movimientos de Zoho de más de 90 días tampoco van, salvo los que ya contestaste.
--    La copia por hora ahora también se hace si hubo marcas nuevas en Audit, no solo conteos.
-- 2) PI9 no deja abrir otro «Inventario oficial»: el stock de Audit arranca del último oficial, y uno nuevo lo dejaría vacío hasta volver a contar.
-- 3) «Conteo oficial» en Audit siempre mira el oficial, aunque después se abra una práctica en PI9.
-- Las versiones anteriores quedan en pi9.fn_versions. Se corre completo en una transacción. Correrlo dos veces no hace daño.
create or replace function audit.respaldo() returns jsonb language plpgsql security definer set search_path to 'audit', 'pg_temp' as $function$
declare t text; r jsonb := '{}'; v jsonb;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'audit'::regnamespace and c.relkind = 'r'
      and c.relname not in ('so_auth', 'pallet_scripts', 'ai_test', 'queue', 'runs', 'guardian_ultimo', 'tx_docs', 'tx_jobs') order by 1 loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from %I x %s', t,
      case when t = 'doc_events' then 'where x.observed_at > now() - interval ''90 days'' or x.id in (select event_id from conteo_resp)' else '' end) into v;
    r := r || jsonb_build_object(t, v);
  end loop;
  return r;
end $function$;
revoke all on function audit.respaldo() from public, anon, authenticated;

do $do$
declare d text; n text; f text;
begin
  -- 1) Respaldo
  d := pg_get_functiondef('pi9.take_backup(text)'::regprocedure);
  if strpos(d, 'audit.respaldo()') = 0 then
    n := replace(d, $v$from pi9.later_reads r))$v$, $n$from pi9.later_reads r),
    'audit', audit.respaldo())$n$);
    n := replace(n, $v$select 1 from pi9.entries e where e.server_at > coalesce((select max(taken_at) from pi9.backups), '-infinity'))$v$,
      $n$select 1 from (select coalesce(max(taken_at), '-infinity') t from pi9.backups) u where exists (select 1 from pi9.entries e where e.server_at > u.t)
         or exists (select 1 from audit.dispatch x where x.marked_at > u.t) or exists (select 1 from audit.so_marca x where x.marked_at > u.t) or exists (select 1 from audit.po_recibo x where x.at > u.t)
         or exists (select 1 from audit.llegada x where x.at > u.t) or exists (select 1 from audit.devolucion x where x.at > u.t) or exists (select 1 from audit.extras x where x.created_at > u.t) or exists (select 1 from audit.stock_base x where x.at > u.t))$n$);
    if strpos(n, 'audit.respaldo()') = 0 or strpos(n, 'audit.so_marca x') = 0 then raise exception 'pi9.take_backup no es la versión esperada'; end if;
    insert into pi9.fn_versions(fn, def, why) values ('pi9.take_backup(text)', d, 'antes de 2026-12-31_respaldo_y_conteo'); execute n;
  end if;
  -- 2) Un solo inventario oficial
  d := pg_get_functiondef('public.pi9(text,jsonb)'::regprocedure);
  if strpos(d, 'Ya hay un inventario oficial') = 0 then
    f := $v$raise exception 'MODO'; end if;$v$;
    if (length(d) - length(replace(d, f, ''))) / length(f) <> 1 then raise exception 'public.pi9 no es la versión esperada'; end if;
    insert into pi9.fn_versions(fn, def, why) values ('public.pi9(text,jsonb)', d, 'antes de 2026-12-31_respaldo_y_conteo');
    execute replace(d, f, f || $n$
    if p->>'mode' = 'official' and exists (select 1 from pi9.campaigns k where k.mode = 'official') then
      raise exception 'Ya hay un inventario oficial, y el stock de Audit sale de ahí. Antes de abrir otro hay que preparar Audit. Si es una práctica, elige Entrenamiento.'; end if;$n$);
  end if;
  -- 3) Audit mira el oficial
  d := pg_get_functiondef('public.audit_conteo(text,jsonb)'::regprocedure);
  if strpos(d, $v$order by (mode = 'official') desc$v$) = 0 then
    f := $v$from pi9.campaigns order by (status <> 'closed') desc, created_at desc limit 1$v$;
    if (length(d) - length(replace(d, f, ''))) / length(f) <> 1 then raise exception 'audit_conteo no es la versión esperada'; end if;
    insert into pi9.fn_versions(fn, def, why) values ('public.audit_conteo(text,jsonb)', d, 'antes de 2026-12-31_respaldo_y_conteo');
    execute replace(d, f, $n$from pi9.campaigns order by (mode = 'official') desc, (status <> 'closed') desc, created_at desc limit 1$n$);
  end if;
end $do$;
