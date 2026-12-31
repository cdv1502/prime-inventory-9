-- «Leer Zoho ahora»: frenos y resultado. COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de la primera parte de simple.sql (hasta «== A. Marcar») y de sql/2026-12-31_audit_leer_zoho.sql.
do $$ declare f record; begin for f in select oid::regprocedure x from pg_proc where proname='http_post' and pronamespace='net'::regnamespace loop execute 'drop function '||f.x; end loop; end $$;
create table if not exists net.pedidos(id bigint generated always as identity primary key, body jsonb);
create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$insert into net.pedidos(body) values (body) returning id$$;
drop table if exists net._http_response; create table net._http_response(id bigint, status_code int, content_type text, headers jsonb, content text, timed_out boolean, error_msg text, created timestamptz default now());
create or replace function public.lz(op text) returns text language plpgsql as $$declare j jsonb; begin j := audit_leer_zoho(op); return coalesce(j->>'no', j->>'estado', 'nada'); exception when others then return sqlerrm; end$$;
create or replace function public.contesta(s int, c text, e text default null) returns void language sql as $$insert into net._http_response(id,status_code,content,error_msg) select max(id),s,c,e from net.pedidos$$;
create or replace function public.pasan(t interval) returns void language sql as $$update audit.lectura set pedido_at=pedido_at-t, enviado_at=enviado_at-t, fin_at=fin_at-t$$;
create or replace function public.ny(t text) returns boolean language sql as $$select audit.lectura_ocupada((t::timestamp) at time zone 'America/New_York')$$;
create or replace function public.mandadas() returns text language sql as $$select count(*)::text from net.pedidos$$;
delete from audit.runs;

\echo == 1. Turno de la lectura automática (lunes 4 de enero)
select lab('a mitad de turno está libre', ny('2027-01-04 10:15:00')::text, 'false');
select lab('falta más de un minuto: libre', ny('2027-01-04 10:23:50')::text, 'false');
select lab('falta medio minuto: ocupada', ny('2027-01-04 10:24:30')::text, 'true');
select lab('acaba de empezar: ocupada', ny('2027-01-04 10:25:10')::text, 'true');
insert into audit.runs(calls,listed,fetched,finished_at) values(8,1,0,'2027-01-04 10:25:24-05');
select lab('ya terminó: libre', ny('2027-01-04 10:25:30')::text, 'false');
select lab('nunca avisó: a los 90 segundos, libre', ny('2027-01-04 10:41:31')::text, 'false');
select lab('antes de las 9 no hay turno', ny('2027-01-04 08:55:10')::text, 'false');
select lab('sábado al mediodía no hay turno', ny('2027-01-09 12:10:05')::text, 'false');
select lab('sábado 10:10 PM sí hay', ny('2027-01-09 22:10:05')::text, 'true');
delete from audit.runs;

\echo == 2. Pedir, y los toques repetidos
create or replace function audit.lectura_ocupada(t timestamptz default now()) returns boolean language sql as $$select coalesce(nullif(current_setting('lab.ocupada',true),'')::boolean,false)$$;
select lab('todavía nadie lo usó', lz('estado'), 'nada');
insert into audit.so_orders(so_id,number,so_date,status,customer,zoho_modified) values('s0','SO-09040',current_date,'confirmed','VIEJA',now()-interval '1 hour');
select lab('primer toque', lz('pedir'), 'leyendo');
select lab('pide lo mismo que el turno, y las P.O.', (select body::text from net.pedidos), '{"po": true, "hist": 0, "limit": 12, "pages": 2}');
select lab('tres toques más: la misma lectura', lz('pedir')||lz('pedir')||lz('pedir')||mandadas(), 'leyendoleyendoleyendo1');
-- Zoho trae la orden nueva de Bayonne y una factura
insert into audit.so_orders(so_id,number,so_date,status,customer,zoho_modified) values('s1','SO-09041',current_date,'draft','BAYONNE',now()-interval '1 minute');
select fact('f1','INV-18900',null,now()-interval '2 minutes',li('{"5":1}')) \g /dev/null
select contesta(200,'{"calls":9,"listed":424,"fetched":1,"pending":0,"skipped":[]}') \g /dev/null
select lab('termina', lz('estado'), 'lista');
select lab('dice qué entró, sin lo viejo', (select string_agg((x->>'k')||' '||(x->>'n')||' '||(x->>'quien'),', ') from audit.lectura l, jsonb_array_elements(l.novedades) x), 'so SO-09041 BAYONNE, inv INV-18900 CLIENTE');
select lab('otro toque enseguida: espera', (lz('pedir') ~ '^Zoho se acaba de leer\. Prueba otra vez en \d+ segundos')::text||mandadas(), 'true1');
select pasan('91 seconds') \g /dev/null
select lab('a los 90 segundos deja', lz('pedir')||mandadas(), 'leyendo2');

\echo == 3. Cuando algo falla
select contesta(200,'{"calls":9,"listed":424,"fetched":0,"pending":3,"skipped":["so:zoho_salesorders_500"]}') \g /dev/null
select lab('una parte falló', (select (j->>'estado')||' '||(j->>'pendientes')||' '||(j->>'error') from audit_leer_zoho('estado') j), 'lista 3 ["so:zoho_salesorders_500"]');
select pasan('2 minutes'), lz('pedir') \g /dev/null
select contesta(502,'{"error":"zoho_invoices_500__"}') \g /dev/null
select lab('Zoho no contestó', (select (j->>'estado')||' '||(j->>'error') from audit_leer_zoho('estado') j), 'error zoho_invoices_500__');
select pasan('2 minutes'), lz('pedir') \g /dev/null
select contesta(null,null,'Timeout of 120000 ms reached') \g /dev/null
select lab('se acabó el tiempo', lz('estado'), 'error');
select pasan('2 minutes'), lz('pedir') \g /dev/null
select contesta(200,'{"pausa":"presupuesto"}') \g /dev/null
select lab('la lectura estaba en pausa', (select (j->>'estado')||' '||(j->>'error') from audit_leer_zoho('estado') j), 'error presupuesto');
select pasan('2 minutes'), lz('pedir'), pasan('140 seconds') \g /dev/null
select lab('sin respuesta: no se queda pegado, y otro toque pide una nueva', lz('pedir')||mandadas(), 'leyendo7');
select contesta(200,'<html>') \g /dev/null
select lab('respuesta rara', lz('estado'), 'error');

\echo == 4. Mientras la automática lee
select pasan('2 minutes'), set_config('lab.ocupada','true',false) \g /dev/null
select lab('espera su turno, sin mandar otra', lz('pedir')||lz('estado')||mandadas(), 'esperaespera7');
select set_config('lab.ocupada','',false) \g /dev/null
select lab('apenas termina, se manda sola', lz('estado')||mandadas(), 'leyendo8');
select contesta(200,'{"listed":1,"pending":0,"skipped":[]}'), lz('estado'), pasan('2 minutes'), set_config('lab.ocupada','true',false) \g /dev/null
select lab('cerró la página esperando', lz('pedir'), 'espera');
select pasan('6 minutes'), set_config('lab.ocupada','',false) \g /dev/null
select lab('no se manda más tarde por sorpresa', lz('estado')||mandadas(), 'error8');

\echo == 5. Límites del día
insert into audit.lectura(pedido_at,enviado_at,estado,req_id) select now()-interval '2 minutes',now()-interval '2 minutes','lista',900+g from generate_series(1,7) g;
select lab('15 en el día y no más', (lz('pedir') ~ '15 veces hoy')::text||mandadas(), 'true8');
delete from audit.lectura; insert into audit.runs(calls,listed,fetched,error) values(3,0,0,'zoho_limite_You have exceeded');
select lab('Zoho dijo límite: no insiste', lz('pedir')||mandadas(), 'Zoho no deja leer más por hoy. Mañana sigue solo.8');
select lab('la lectura que falló no cuenta como leída', (select j->>'ultima' from audit_leer_zoho('estado') j), null);

\echo == 6. Permisos
set lab.uid='00000000-0000-0000-0000-000000000002';
select lab('el contador no puede', lz('pedir'), 'Solo el titular');
select lab('nadie entra sin sesión', has_function_privilege('anon','public.audit_leer_zoho(text,jsonb)','execute')::text||has_table_privilege('authenticated','audit.lectura','select')::text, 'falsefalse');
