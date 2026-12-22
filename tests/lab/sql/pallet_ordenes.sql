-- Pallet: órdenes como botones (audit_pallet 'empezar' + audit_numero 'pallet_ordenes'). COPIA LOCAL, nunca Supabase. Datos inventados.
\set ON_ERROR_STOP 0
\set QUIET 1
set client_min_messages=warning; set search_path=public;
\pset tuples_only on
\pset format unaligned
create or replace function public.lab(n text, got text, want text) returns text language sql as $$select case when got is not distinct from want then 'PASS ' else 'FAIL ' end||n||'  -> '||coalesce(got,'null')||case when got is not distinct from want then '' else '  (correcto: '||want||')' end$$;
create or replace function public.ords() returns text language sql as $$select coalesce(string_agg((x->>'n')||case when (x->>'fin')::bool then ' fin' else '' end||case when (x->>'ini')::bool then '' else ' sin✓' end||case when (x->>'prueba')::bool then ' prueba' else '' end, ', ' order by x->>'n'),'nada') from jsonb_array_elements(audit_numero('pallet_ordenes')->'ordenes') x$$;
create or replace function public.err(op text, p jsonb) returns text language plpgsql as $$begin perform audit_pallet(op,p); return 'guardó'; exception when others then return sqlerrm; end$$;
create table if not exists audit.prep(number text primary key, estado text not null, at timestamptz default now(), by_user uuid); -- (está en 2026-12-22_audit_por_preparar.sql)
insert into pi9.members(user_id,display_name,role) values ('00000000-0000-0000-0000-000000000001','Titular','owner'),('00000000-0000-0000-0000-000000000002','Contador','counter');
insert into audit.docs(kind,doc_id,number,doc_date,status,party,zoho_created,refs) values
 ('inv','d1','INV-18901',current_date,'sent','A',now()-interval '1 day','SO-1'),
 ('inv','d2','INV-18902',current_date,'sent','B',now()-interval '1 day','SO-2 · VAN-55'),
 ('inv','d3','INV-18903',current_date,'sent','C',now()-interval '1 day','SO-3'),
 ('inv','d4','INV-18904',current_date,'sent','D',now()-interval '1 day','SO-4 · CENTRAL 1'),
 ('inv','d5','INV-18905',current_date,'void','E',now()-interval '1 day','SO-5'),
 ('inv','d6','INV-18780',current_date-20,'sent','F',now()-interval '20 days','SO-6 · CENTRAL 2'),
 ('inv','d7','INV-18907',current_date,'sent','G',now()-interval '1 day','SO-7'),
 ('inv','d8','INV-18908',current_date,'sent','H',now()-interval '1 day','SO-8');

set lab.uid='00000000-0000-0000-0000-000000000002';
select lab('1 el contador no puede', err('empezar','{"number":"INV-18901"}'), 'Solo el titular');
set lab.uid='00000000-0000-0000-0000-000000000001';
select lab('2 empezar (primer ✓)', err('empezar','{"number":"INV-18901"}'), 'guardó');
select lab('3 sale el botón 18901', ords(), '18901');
select lab('4 dos veces = una', (select err('empezar','{"number":"INV-18901"}')||' '||(select count(*) from audit.pallet_inicio)), 'guardó 1');
select err('empezar','{"number":"INV-18902"}');  -- delivery (VAN-)
select err('empezar','{"number":"INV-18905"}');  -- anulada
select err('empezar','{"number":"INV-99999"}');  -- no existe
select lab('5 delivery, anulada y desconocida no salen', ords(), '18901');
select err('empezar','{"number":"INV-18903"}');
insert into audit.doc_flags(kind,doc_id,delivery) values ('inv','d3',true);
select lab('6 marcada 🚚 en Audit tampoco sale', ords(), '18901');
update audit.doc_flags set delivery=false where doc_id='d3';
select lab('7 dos órdenes a la vez = dos botones', ords(), '18901, 18903');
-- termina 18901 → sigue (fin), 1 día
insert into audit.dispatch(kind,doc_id,number,estado,marked_at) values ('inv','d1','INV-18901','completo',now());
select lab('8 terminada sigue hasta que Anibal cierre', ords(), '18901 fin, 18903');
update audit.dispatch set marked_at=now()-interval '25 hours' where doc_id='d1';
select lab('9 terminada hace más de 1 día: se va', ords(), '18903');
-- nunca terminada: 2 días
update audit.pallet_inicio set at=now()-interval '49 hours' where number='INV-18903';
select lab('10 empezada y nunca terminada: se va a los 2 días', ords(), 'nada');
insert into audit.prep(number,estado) values ('INV-18903','esperando');
select lab('11 en espera vieja tampoco', ords(), 'nada');
insert into audit.dispatch(kind,doc_id,number,estado,marked_at) values ('inv','d3','INV-18903','falto',now());
select lab('12 cuando por fin se termina vuelve a salir', ords(), '18903 fin');
select err('empezar','{"number":"INV-18903"}');
select lab('13 volver a empezarla no la duplica', (select count(*)::text from audit.pallet_inicio where number='INV-18903'), '1');
-- terminadas sin ✓ verdes: 12 h, solo facturas nuevas
insert into audit.dispatch(kind,doc_id,number,estado,marked_at) values ('inv','d4','INV-18904','completo',now()-interval '1 hour'),('inv','d6','INV-18780','completo',now()-interval '1 hour'),('inv','d7','INV-18907','completo',now()-interval '13 hours'),('inv','d2','INV-18902','completo',now());
select lab('14 terminada sin ✓: sale (truck sí, delivery no, vieja no, de hace 13 h no)', ords(), '18903 fin, 18904 fin sin✓');
-- prueba
insert into audit.pallet_inicio(number,prueba) values ('999',true);
select lab('15 número de prueba 999', ords(), '18903 fin, 18904 fin sin✓, 999 prueba');
delete from audit.pallet_inicio where prueba;
select lab('16 borrar la prueba', ords(), '18903 fin, 18904 fin sin✓');
-- lo demás de audit_numero sigue igual
select lab('17 audit_numero verificar igual', audit_numero('verificar','{"factura":"18901"}')->'factura'->>'number', 'INV-18901');
-- Contar lo que hay en audit (para ver que no cambia nada más)
create temp table antes as select (select count(*) from audit.dispatch) dsp, (select count(*) from audit.prep) prep, (select count(*) from audit.doc_flags) fl, (select md5(string_agg(t::text,'' order by doc_id)) from audit.docs t) docs;
select ords(); select err('empezar','{"number":"INV-18907"}'); select err('empezar','{"number":"INV-18901"}');
select lab('19 no cambió marcas, espera, flags ni docs', (select (select count(*) from audit.dispatch)-dsp||' '||(select count(*) from audit.prep)-prep||' '||(select count(*) from audit.doc_flags)-fl||' '||((select md5(string_agg(t::text,'' order by doc_id)) from audit.docs t)=docs) from antes), '0 0 0 true');
select lab('20 anon no puede leer la tabla', (select has_table_privilege('anon','audit.pallet_inicio','select')::text), 'false');
select lab('21 anon no puede llamar audit_pallet', (select has_function_privilege('anon','public.audit_pallet(text,jsonb)','execute')::text), 'false');
