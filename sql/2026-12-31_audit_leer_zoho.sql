-- Prime Audit · Botón «Leer Zoho ahora» (Christian, 30 y 31 dic 2026: la SO-09041 de Bayonne tardó en aparecer).
-- Dispara la MISMA lectura de cada 15 minutos (audit-sync, solo lectura en Zoho), sin esperar su turno. No cambia marcas, conteos ni stock.
-- Frenos: si ya hay una lectura en camino, otro toque (o el otro teléfono) espera esa misma; 90 segundos entre lecturas; 15 al día;
-- nunca a la vez que la lectura automática (espera a que termine); y respeta el límite diario de Zoho (audit_gone 'presupuesto').
-- Solo crea cosas nuevas: el orden con los demás archivos no importa. Va antes de publicar la página; sin este archivo el botón no sale y lo demás sigue igual.
-- Para quitarlo: drop function public.audit_leer_zoho(text, jsonb); drop function audit.lectura_ocupada(timestamptz); drop table audit.lectura;
create table if not exists audit.lectura (
  id bigint generated always as identity primary key,
  pedido_at timestamptz not null default now(),
  por uuid,
  estado text not null default 'espera' check (estado in ('espera','leyendo','lista','error')),
  req_id bigint, enviado_at timestamptz, fin_at timestamptz,
  so_antes timestamptz, po_antes timestamptz,
  novedades jsonb, pendientes int, error text);
alter table audit.lectura enable row level security;
revoke all on audit.lectura from public, anon, authenticated;

-- ¿La lectura automática está corriendo o por empezar? (tarea audit-zoho-docs: minutos 10, 25, 40 y 55; lun-vie 9:00-22:15 y todos los días 22:00-22:15)
create or replace function audit.lectura_ocupada(t timestamptz default now()) returns boolean
language plpgsql stable security definer set search_path to 'audit', 'pg_temp' as $function$
declare s int; turno timestamptz; l timestamp;
begin
  s := (extract(epoch from t)::bigint - 600) % 900;                     -- segundos desde el último turno
  turno := date_trunc('second', t) - make_interval(secs => s);
  if s >= 840 then turno := turno + interval '15 minutes';              -- falta un minuto o menos
  elsif s >= 90 or exists (select 1 from runs where finished_at >= turno and finished_at <= t) then return false; end if;
  l := turno at time zone 'America/New_York';
  return l::time between time '09:00' and time '22:15' and (extract(isodow from l) between 1 and 5 or l::time >= time '22:00');
end $function$;
revoke all on function audit.lectura_ocupada(timestamptz) from public, anon, authenticated;

create or replace function public.audit_leer_zoho(op text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $function$
declare x lectura; r record; j jsonb; hoy int; pausa text; falta int; v_id bigint;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  if op not in ('estado', 'pedir') then raise exception 'op'; end if;
  perform pg_advisory_xact_lock(hashtext('audit.lectura'));
  select * into x from lectura order by id desc limit 1;

  -- 1) Terminar la que estaba en camino.
  if x.estado = 'espera' then
    if x.pedido_at < now() - interval '5 minutes' then   -- cerró la página mientras esperaba
      update lectura set estado = 'error', fin_at = now(), error = 'caducada' where id = x.id returning * into x;
    end if;
  elsif x.estado = 'leyendo' then
    select h.status_code, h.content, h.timed_out, h.error_msg into r from net._http_response h where h.id = x.req_id;
    if found then
      begin j := r.content::jsonb; exception when others then j := null; end;
      if r.status_code = 200 and j ? 'listed' then
        update lectura set estado = 'lista', fin_at = now(), pendientes = (j->>'pending')::int,
          error = case when jsonb_array_length(coalesce(j->'skipped', '[]')) > 0 then left(j->>'skipped', 300) end,
          novedades = (select coalesce(jsonb_agg(jsonb_build_object('k', z.k, 'n', z.n, 'quien', z.quien, 'st', z.st) order by z.o, z.m desc), '[]') from (
            select 1 o, 'so' k, number n, customer quien, status st, zoho_modified m from so_orders
              where zoho_modified > x.so_antes and coalesce(invoiced_status, '') <> 'invoiced'
            union all select 2, kind, number, party, status, zoho_modified from docs where kind in ('inv', 'bill', 'cn', 'adj') and observed_at >= x.enviado_at
            union all select 3, 'po', po_number, vendor, order_status, zoho_modified from po_status
              where zoho_modified > x.po_antes and coalesce(billed_status, '') <> 'billed') z)
          where id = x.id returning * into x;
      else
        update lectura set estado = 'error', fin_at = now(), error = left(coalesce(j->>'pausa', j->>'error', r.error_msg, 'http_' || r.status_code, 'sin_respuesta'), 300) where id = x.id returning * into x;
      end if;
    elsif x.enviado_at < now() - interval '130 seconds' then
      update lectura set estado = 'error', fin_at = now(), error = 'sin_respuesta' where id = x.id returning * into x;
    end if;
  end if;

  -- 2) Pedir una nueva.
  if op = 'pedir' and coalesce(x.estado, '') not in ('espera', 'leyendo') then
    pausa := public.audit_gone('presupuesto', '{}')->>'motivo';
    select count(*) into hoy from lectura where req_id is not null and (pedido_at at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date;
    falta := ceil(90 - extract(epoch from now() - x.enviado_at));
    if pausa = 'limite' then return jsonb_build_object('no', 'Zoho no deja leer más por hoy. Mañana sigue solo.');
    elsif pausa is not null then return jsonb_build_object('no', 'Hoy ya se leyó mucho de Zoho. Por ahora Audit lee solo, una vez por hora.');
    elsif hoy >= 15 then return jsonb_build_object('no', 'Ya usaste el botón 15 veces hoy. Audit sigue leyendo solo, cada 15 minutos.');
    elsif falta > 0 then return jsonb_build_object('no', 'Zoho se acaba de leer. Prueba otra vez en ' || falta || ' segundos.'); end if;
    delete from lectura where pedido_at < now() - interval '30 days';
    insert into lectura(por) values (auth.uid()) returning * into x;
  end if;

  -- 3) Mandarla, si la automática no está en eso.
  if x.estado = 'espera' and not lectura_ocupada() then
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_url') || '/functions/v1/audit-sync',
      headers := jsonb_build_object('Content-Type','application/json',
        'Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_anon'),
        'x-pwc-key', (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_key')),
      body := '{"limit":12,"pages":2,"hist":0,"po":true}'::jsonb, timeout_milliseconds := 120000) into v_id;
    update lectura set estado = 'leyendo', req_id = v_id, enviado_at = now(),
      so_antes = coalesce((select max(zoho_modified) from so_orders), now()), po_antes = coalesce((select max(zoho_modified) from po_status), now())
      where id = x.id returning * into x;
  end if;

  -- 'ultima' = la última lectura que sí llegó hasta el final, automática o de este botón (las que fallan dejan un error sin «parte:»).
  return jsonb_build_object('id', x.id, 'estado', x.estado, 'novedades', x.novedades, 'pendientes', x.pendientes, 'error', x.error,
    'ultima', (select max(finished_at) from runs where fetched is not null and (error is null or error ~ '^[a-z_]+:')));
end $function$;
revoke all on function public.audit_leer_zoho(text, jsonb) from public, anon;
grant execute on function public.audit_leer_zoho(text, jsonb) to authenticated;
