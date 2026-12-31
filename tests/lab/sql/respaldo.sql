-- Respaldo completo, un solo inventario oficial y cerrar el Conteo oficial. COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de la primera parte de simple.sql (hasta «== A. Marcar»), stock.sql completo y sql/2026-12-31_respaldo_y_conteo.sql.
create or replace function public.foto() returns text language sql as $$select md5((select string_agg(x::text,'|' order by x::text) from audit.stock() x)||coalesce((select string_agg(x::text,'|' order by x::text) from audit.zoho_dif() x),'')||coalesce((select string_agg(x::text,'|' order by x::text) from audit.llegadas() x),'')||coalesce((select string_agg(x::text,'|' order by x::text) from audit.reservado() x),'')||coalesce((select string_agg(x::text,'|' order by x::text) from audit.bayonne_lista() x),''))$$;
\echo == 1. El respaldo trae Audit
delete from pi9.backups;
select pi9.take_backup('nightly') \g /dev/null
select lab('trae las marcas', (select (jsonb_array_length(payload->'audit'->'dispatch')=(select count(*) from audit.dispatch) and (select count(*) from audit.dispatch)>5)::text from pi9.backups),'true');
select lab('sigue trayendo PI9', (select (jsonb_array_length(payload->'entries')=(select count(*) from pi9.entries))::text from pi9.backups),'true');
select lab('sin permisos de Zoho', (select (payload->'audit' ?| array['so_auth','pallet_scripts'])::text from pi9.backups),'false');
select lab('nadie lo puede pedir desde la página', has_function_privilege('authenticated','audit.respaldo()','execute')::text||has_function_privilege('anon','audit.respaldo()','execute')::text,'falsefalse');
select lab('por hora: sin nada nuevo no guarda', coalesce(pi9.take_backup('hourly')::text,'nada'),'nada');
insert into audit.stock_base(item_id,qty,at,fuente) values('1040',20,clock_timestamp(),'recuento');
select lab('por hora: con un cambio en Audit sí', (pi9.take_backup('hourly') is not null)::text,'true');
\echo == 2. Se borra todo y se recupera del respaldo
create temp table antes as select foto() f;
create temp table b as select payload->'audit' a from pi9.backups order by id desc limit 1;
begin;
set local session_replication_role=replica;
do $$ declare t text; begin for t in select jsonb_object_keys(a) from b loop execute format('delete from audit.%I',t); end loop; end $$;
select lab('sin las marcas el stock es otro', (foto() is distinct from f)::text,'true') from antes;
do $$ declare t text; begin for t in select jsonb_object_keys(a) from b loop execute format('insert into audit.%1$I overriding system value select x.* from b, jsonb_populate_recordset(null::audit.%1$I, b.a->%1$L) x',t); end loop; end $$;
select lab('recuperado: stock, diferencias, llegadas y Bayonne iguales', (foto()=f)::text,'true') from antes;
rollback;
\echo == 3. Cerrar el Conteo oficial
select pi9('close',jsonb_build_object('confirm',(select id::text from pi9.campaigns where status='open'))) \g /dev/null
select lab('cerrarlo no cambia nada', (foto()=f)::text,'true') from antes;
select fact('z1','INV-Z1',null,now()-interval '1 hour',li('{"30":2}')) \g /dev/null
create temp table h30 as select hay(30)::numeric h;
select audit_simple('guardar',pantalla('z1')) \g /dev/null
select lab('cerrado: lo que se marca se sigue restando', (h-hay(30)::numeric)::text,'2') from h30;
create temp table f2 as select foto() f;
select lab('otro oficial: no deja', left(falla($$select pi9('open','{"name":"Otro","mode":"official"}')$$),28),'Ya hay un inventario oficial');
select lab('una práctica: sí', falla($$select pi9('open','{"name":"Practica","mode":"training"}')$$),'pasó');
select lab('la práctica no cambia el stock', (foto()=f)::text,'true') from f2;
select lab('Audit sigue mirando el oficial', audit_conteo('estado')->'campana'->>'name','Oficial');
