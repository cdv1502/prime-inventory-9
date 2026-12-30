-- Pallet: peso de cada pallet. COPIA LOCAL, nunca Supabase. Datos inventados. Después de sql/2026-12-30_pallet_pesos.sql.
\set QUIET 1
set client_min_messages=warning; set search_path=public;
\pset tuples_only on
\pset format unaligned
create or replace function public.lab(n text, got text, want text) returns text language sql as $$select case when got is not distinct from want then 'PASS ' else 'FAIL ' end||n||case when got is not distinct from want then '' else '  -> '||coalesce(got,'null')||'  (correcto: '||coalesce(want,'null')||')' end$$;
-- cada llamada en su propia hora, como en la vida real
create or replace function public.pes(cs jsonb) returns text language sql as $$select coalesce(string_agg((x->>'doc')||' '||(x->>'n')||case when (x->>'fin')::bool then ' fin' else '' end||case when (x->>'no')::bool then ' no' else '' end||' '||(x->>'pesos'), ' | ' order by x->>'doc'),'nada') from jsonb_array_elements(audit_numero('pallet_pesos',jsonb_build_object('cambios',cs))->'pesar') x$$;
create or replace function public.trk() returns text language sql as $$select coalesce(string_agg((x->>'number')||' '||coalesce(x->>'party','-')||case when (x->>'cambio')::bool then ' CAMBIO' else '' end||' '||(select string_agg((w->>'n')||'='||(w->>'lb'),',') from jsonb_array_elements(x->'pesos') w),' | ' order by x->>'number', x->>'doc' desc),'nada') from jsonb_array_elements(audit_pallet('trucks')) x$$;
create or replace function public.err2(op text, p jsonb) returns text language plpgsql as $$begin perform audit_pallet(op,p); return 'ok'; exception when others then return sqlerrm; end$$;
insert into pi9.members(user_id,display_name,role) values ('00000000-0000-0000-0000-000000000001','Titular','owner'),('00000000-0000-0000-0000-000000000002','Contador','counter') on conflict do nothing;
set session_replication_role=replica; -- sin las revisiones automáticas de facturas: aquí solo importan los pesos
insert into audit.docs(kind,doc_id,number,doc_date,status,party,zoho_created,refs) values
 ('inv','p1','INV-18901',current_date,'draft','A',now(),'SO-09101'),('inv','p2','INV-18902',current_date,'sent','B',now(),'VAN-55'),
 ('inv','p3v','INV-18903',current_date,'deleted','VIEJO',now(),'SO-09103'),('inv','p3','INV-18903',current_date,'sent','C',now()-interval '1 day','SO-09103');
set session_replication_role=origin;
set lab.uid='00000000-0000-0000-0000-000000000002';
select lab('1 el contador no ve los trucks', err2('trucks','{}'), 'Solo el titular');
select lab('2 el contador no marca pedido', err2('pedido','{"doc":"18901"}'), 'Solo el titular');
set lab.uid='00000000-0000-0000-0000-000000000001';
select lab('3 grabó 2 pallets', pes('[{"doc":"18901","n":1},{"doc":"18901","n":2}]'), '18901 2 {}');
select lab('4 pesa la 2 primero', pes('[{"doc":"18901","p":2,"lb":920}]'), '18901 2 {"2": 920}');
select lab('5 falta una: no sale en Audit', trk(), 'nada');
select lab('6 pesa la 1', pes('[{"doc":"18901","p":1,"lb":850}]'), '18901 2 {"1": 850, "2": 920}');
select lab('7 sin terminar: todavía no sale', trk(), 'nada');
select lab('8 termina', pes('[{"doc":"18901","n":2,"fin":true}]'), '18901 2 fin {"1": 850, "2": 920}');
select lab('9 sale lista, aunque esté en Draft', trk(), 'INV-18901 A 1=850,2=920');
select lab('10 repetir lo mismo no cambia nada', pes('[{"doc":"18901","n":1},{"doc":"18901","n":2},{"doc":"18901","p":1,"lb":850},{"doc":"18901","n":2,"fin":true}]'), '18901 2 fin {"1": 850, "2": 920}');
select lab('11 pedido con números viejos: avisa', err2('pedido','{"doc":"18901","n":2,"lb":1700}'), 'Un peso cambió. Mira los números otra vez.');
select lab('12 pedido', err2('pedido','{"doc":"18901","n":2,"lb":1770}'), 'ok');
select lab('13 ya no sale', trk(), 'nada');
select lab('14 doble toque no da error', err2('pedido','{"doc":"18901","n":2,"lb":1770}'), 'ok');
select lab('15 repetir el mismo peso no avisa', pes('[{"doc":"18901","p":1,"lb":850}]')||' '||trk(), '18901 2 fin {"1": 850, "2": 920} nada');
select pes('[{"doc":"18901","p":1,"lb":880}]') is null;
select lab('16 corregido después: sale otra vez, completa', trk(), 'INV-18901 A CAMBIO 1=880,2=920');
select err2('pedido','{"doc":"18901","n":2,"lb":1800}');
select lab('17 segundo viaje: se abre otra vez', pes('[{"doc":"18901","n":3}]'), '18901 3 {"1": 880, "2": 920}');
select pes('[{"doc":"18901","p":3,"lb":500},{"doc":"18901","n":3,"fin":true}]') is null;
select lab('18 el segundo truck trae solo la nueva', trk(), 'INV-18901 A 3=500');
select lab('19 la factura enseña las 3', (select jsonb_array_length(audit_pallet('pesos','{"number":"INV-18901"}')->0->'pesos'))::text, '3');
select lab('20 delivery VAN-: no pide peso', pes('[{"doc":"18902","n":1}]') , '18901 3 fin {"1": 880, "2": 920, "3": 500}');
select lab('21 basura: se salta y lo demás entra', pes('[{"doc":"x; drop","n":1},{"doc":"18903","n":999},{"doc":"18903","n":"a"},{"doc":"18903","n":2},{"doc":"18903","p":9,"lb":5},{"doc":"18903","p":1,"lb":0},{"doc":"18903","p":1,"lb":99999},7,{"doc":"18903","p":1,"lb":700}]'), '18901 3 fin {"1": 880, "2": 920, "3": 500} | 18903 2 {"1": 700}');
select lab('22 la pallet 2 no existe', pes('[{"doc":"18903","n":1,"quita":true},{"doc":"18903","n":1,"fin":true}]'), '18901 3 fin {"1": 880, "2": 920, "3": 500} | 18903 1 fin {"1": 700}');
select lab('23 borrada y rehecha: usa la buena', trk(), 'INV-18901 A 3=500 | INV-18903 C 1=700');
select pes('[{"doc":"18903","no":true}]') is null;
select lab('24 no se pesa: se quita', trk(), 'INV-18901 A 3=500');
select pes('[{"doc":"18903","no":false}]') is null;
select lab('25 sí se pesa: vuelve', trk(), 'INV-18901 A 3=500 | INV-18903 C 1=700');
select pes('[{"doc":"so 09101","n":1},{"doc":"so 09101","p":1,"lb":300},{"doc":"so 09101","n":1,"fin":true},{"doc":"999","n":1},{"doc":"999","p":1,"lb":100},{"doc":"999","n":1,"fin":true}]') is null;
select lab('26 grabada con el SO: sale con su factura; 999 de prueba también', trk(), 'INV-18901 A 1=300 | INV-18901 A 3=500 | INV-18903 C 1=700 | INV-999 - 1=100');
update audit.pallet_envio set at=now()-interval '2 days';
insert into audit.pallet_envio(doc,pallets,at) values ('18904',2,now()-interval '5 days');
select lab('27 lo pesado se va de Pallet en 1 día; lo que falta se queda', pes('[]'), '18904 2 {}');
insert into audit.doc_flags(kind,doc_id,delivery) select 'inv','p3',true;
select lab('28 Christian marca delivery en Audit: se quita', (trk() like '%18903%')::text, 'false');
select lab('29 sin acceso directo', has_table_privilege('authenticated','audit.pallet_peso','select')::text||has_function_privilege('authenticated','audit.pallet_cambios(jsonb)','execute')::text||has_function_privilege('anon','public.audit_pallet(text,jsonb)','execute')::text, 'falsefalsefalse');
-- Con sql/2026-12-30_pallet_nombres.sql
\ir ../../../sql/2026-12-30_pallet_nombres.sql
insert into audit.pallet_inicio(number) values ('INV-18901') on conflict do nothing;
update audit.pallet_envio set at=now() where doc='18901';
select lab('30 pesos: nombre del cliente y nada más', (select string_agg(k,',' order by k)||' '||(x->>'c') from jsonb_array_elements(audit.pallet_pesar()) x, jsonb_object_keys(x) k where x->>'doc'='18901' group by x), 'c,doc,fin,n,no,pesos A');
select lab('31 botones: nombre del cliente y nada más', (select string_agg(k,',' order by k)||' '||(x->>'c') from jsonb_array_elements(audit.pallet_ordenes()) x, jsonb_object_keys(x) k where x->>'n'='18901' group by x), 'c,fin,ini,n,prueba A');
