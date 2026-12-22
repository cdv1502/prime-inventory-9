-- «Enviar así» y órdenes en espera vs conteo oficial, en una COPIA LOCAL (nunca en Supabase). Datos inventados.
-- createdb base && psql base -f 01_ddl.sql -f 02_fn.sql -f sql/2026-12-21_pruebas_estrictas.sql -f <sql de 2026-12-22 en orden> -f tests/lab/sql/enviar_asi.sql
\set ON_ERROR_STOP 0
\set QUIET 1
set client_min_messages=warning; set search_path=public;
create or replace function public.lab(n text, got text, want text) returns text language sql as $$select case when got is not distinct from want then 'PASS ' else 'FAIL ' end||n||'  -> '||coalesce(got,'null')||case when got is not distinct from want then '' else '  (correcto: '||want||')' end$$;
set lab.uid='00000000-0000-0000-0000-000000000001';
insert into pi9.members(user_id,display_name,role) values ('00000000-0000-0000-0000-000000000001','Titular','owner');
-- Zoho al corte: 10 de cada producto (el corte se toma hace 3 días).
insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status)
 select '20'||g,'S'||g,'ITEM '||g,'MC',10,now()-interval '3 days','active' from generate_series(10,40) g;
insert into pi9.items(item_ref,zoho_id,sku,name,kind,count_unit,source) select 'I'||g,'20'||g,'S'||g,'ITEM '||g,'eligible','MC','x' from generate_series(10,40) g;
select pi9('open','{"name":"Of","mode":"official"}') \g /dev/null
create or replace function public.cuenta(r text,q int,t timestamptz) returns void language sql as $$insert into pi9.entries(id,campaign_id,item_ref,user_id,device,op,qty,unit,client_at,server_at) select gen_random_uuid(),id,r,'00000000-0000-0000-0000-000000000001','LAB',case when q=0 then 'zero' else 'count' end,q,'MC',t,t from pi9.campaigns where status='open' $$;
create or replace function public.fact(id text,num text,creado timestamptz,lin jsonb,st text default 'sent') returns void language sql as $$
 select audit_sync('ingest',jsonb_build_object('kind','inv','doc',jsonb_build_object('id',id,'number',num,'status',st,'party','X','date',(creado at time zone 'America/New_York')::date,'refs','','created',creado,'modified',creado),'lines',lin));
 select audit_sync('run','{"fetched":1}');$$;
create or replace function public.dif(r text) returns text language sql as $$select x->>'diferencia' from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'item_ref'=r$$;
create or replace function public.prep(op text, p jsonb) returns jsonb language sql as $$select audit_prep(op,p)$$;
\pset tuples_only on
\pset format unaligned

-- A) Como INV-18837: Zoho la restó ANTES del corte (4 de ITEM 10) y espera mercancía. El estante tiene 10+4.
select fact('d37','INV-18837',now()-interval '4 days','[{"item_id":"2010","name":"ITEM 10","qty":4}]') \g /dev/null
select prep('marcar','{"number":"INV-18837","estado":"esperando"}') \g /dev/null
select cuenta('I10',14,now()-interval '2 hours') \g /dev/null
select lab('A1 restada antes del corte y en espera: cuadra', dif('I10'),'0');
select prep('liberar','{"number":"INV-18837","resto":[]}') \g /dev/null
select lab('A2 «Ya llegó» después de contar: sigue cuadrando', dif('I10'),'0');
-- A3 misma situación, pero sale ANTES de contar: el estante ya no la tiene
select fact('d37b','INV-18837B',now()-interval '4 days','[{"item_id":"2011","name":"ITEM 11","qty":4}]') \g /dev/null
select prep('marcar','{"number":"INV-18837B","estado":"esperando"}') \g /dev/null
select prep('liberar','{"number":"INV-18837B","resto":[]}') \g /dev/null
select cuenta('I11',10,now()+interval '1 hour') \g /dev/null
select lab('A3 sale antes de contar: cuadra (sin movimiento que explicar)', coalesce(dif('I11'),'0'),'0');

-- B) Como INV-18849: restada DESPUÉS del corte, con una marca vieja (Cambio), en espera. Se cuenta durante el hold.
select fact('d49','INV-18849',now()-interval '1 day','[{"item_id":"2012","name":"ITEM 12","qty":5},{"item_id":"2013","name":"ITEM 13","qty":3}]') \g /dev/null
insert into audit.dispatch(kind,doc_id,number,estado,lineas,marked_at) values ('inv','d49','INV-18849','cambio','[]',now()-interval '20 hours');
select prep('esperar','{"number":"INV-18849","lineas":[{"item_id":"2012","qty_pendiente":2}],"preparado":[{"item_id":"2013","salio":3}]}') \g /dev/null
select prep('esperar','{"number":"INV-18849","lineas":[{"item_id":"2012","qty_pendiente":2}],"preparado":[{"item_id":"2013","salio":3}]}') \g /dev/null
select lab('B1 esperar dos veces = una línea', jsonb_array_length(prep('ver','{"number":"INV-18849"}')->'lineas')::text,'1');
select cuenta('I12',10,now()-interval '1 hour') \g /dev/null
select cuenta('I13',10,now()-interval '1 hour') \g /dev/null
select lab('B2 en espera con marca vieja, contada: ITEM 12 cuadra', dif('I12'),'0');
select lab('B3 ITEM 13 (preparado en el almacén) cuadra', dif('I13'),'0');
-- «Enviar así» DESPUÉS de contar: 2 de ITEM 12 para después, ITEM 13 ya no va.
select prep('liberar','{"number":"INV-18849","resto":[{"item_id":"2012","qty":2,"modo":"despues"},{"item_id":"2013","qty":3,"modo":"no_va"}]}') \g /dev/null
select lab('B4 liberar dos veces = ya', prep('liberar','{"number":"INV-18849","resto":[{"item_id":"2012","qty":2,"modo":"despues"},{"item_id":"2013","qty":3,"modo":"no_va"}]}')->>'ya','true');
select lab('B5 liberada después de contar: ITEM 12 cuadra', dif('I12'),'0');
select lab('B6 liberada después de contar: ITEM 13 cuadra', dif('I13'),'0');
select lab('B7 «Ya no se manda» va al informe', (select decision||' '||salio_qty from audit.rev_diffs where number='INV-18849' and item_id='2013' and origen='hold_no_va'),'modificada 0');
select lab('B8 «Se manda después» NO va al informe', (select count(*)::text from audit.rev_diffs where number='INV-18849' and item_id='2012'),'0');
select lab('B9 sigue en la lista de espera como parcial', (select (x->>'parcial')||' '||jsonb_array_length(x->'pendientes') from jsonb_array_elements(prep('lista','{}')->'esperando') x where x->>'number'='INV-18849'),'true 1');
select lab('B10 la marca vieja sigue igual y no hay marca nueva', (select count(*)::text from audit.dispatch where doc_id='d49'),'1');
select prep('deshacer','{"number":"INV-18849","que":"liberacion"}') \g /dev/null
select prep('deshacer','{"number":"INV-18849","que":"liberacion"}') \g /dev/null
select lab('B11 deshacer (dos veces): vuelve a espera y sale del informe', (select estado from audit.prep where number='INV-18849')||' '||(select count(*) from audit.rev_diffs where number='INV-18849'),'esperando 0');
select lab('B12 después de deshacer: ITEM 12 cuadra', dif('I12'),'0');

-- C) «Enviar así» ANTES de contar: salen 3 de 5 (ITEM 14) y nada de ITEM 15 (ya no va). Estante: 7 y 10.
select fact('d50','INV-18850',now()-interval '1 day','[{"item_id":"2014","name":"ITEM 14","qty":5},{"item_id":"2015","name":"ITEM 15","qty":3}]') \g /dev/null
select prep('marcar','{"number":"INV-18850","estado":"esperando"}') \g /dev/null
select prep('liberar','{"number":"INV-18850","resto":[{"item_id":"2014","qty":2,"modo":"despues"},{"item_id":"2015","qty":3,"modo":"no_va"}]}') \g /dev/null
select cuenta('I14',7,now()+interval '1 hour') \g /dev/null
select cuenta('I15',10,now()+interval '1 hour') \g /dev/null
select lab('C1 liberada antes de contar: ITEM 14 cuadra', dif('I14'),'0');
select lab('C2 liberada antes de contar: ITEM 15 (no va) cuadra', dif('I15'),'0');
select prep('salio_resto','{"number":"INV-18850"}') \g /dev/null
update audit.prep_lineas set salio_at = now() + interval '2 hours' where number = 'INV-18850';  -- salió 1 hora después de contar
select audit.prep_conteo() \g /dev/null
select lab('C3 el resto sale después de contar: sigue cuadrando', dif('I14'),'0');
-- C4 el resto sale ANTES de contar: estante 5
select fact('d51','INV-18851',now()-interval '1 day','[{"item_id":"2016","name":"ITEM 16","qty":5}]') \g /dev/null
select prep('marcar','{"number":"INV-18851","estado":"esperando"}') \g /dev/null
select prep('liberar','{"number":"INV-18851","resto":[{"item_id":"2016","qty":2,"modo":"despues"}]}') \g /dev/null
select prep('salio_resto','{"number":"INV-18851","item_id":"2016"}') \g /dev/null
select cuenta('I16',5,now()+interval '1 hour') \g /dev/null
select lab('C4 el resto sale antes de contar: cuadra', dif('I16'),'0');
-- C5 el jefe quita de la factura lo que ya no va, antes de contar: no se suma dos veces
select fact('d52','INV-18852',now()-interval '1 day','[{"item_id":"2017","name":"ITEM 17","qty":4},{"item_id":"2018","name":"ITEM 18","qty":1}]') \g /dev/null
select prep('marcar','{"number":"INV-18852","estado":"esperando"}') \g /dev/null
select prep('liberar','{"number":"INV-18852","resto":[{"item_id":"2017","qty":4,"modo":"no_va"}]}') \g /dev/null
select audit_sync('ingest',jsonb_build_object('kind','inv','doc',jsonb_build_object('id','d52','number','INV-18852','status','sent','party','X','date',current_date-1,'refs','','created',now()-interval '1 day','modified',now()+interval '10 minutes'),'lines','[{"item_id":"2018","name":"ITEM 18","qty":1}]'::jsonb)) \g /dev/null
select audit_sync('run','{"fetched":1}') \g /dev/null
select audit.prep_conteo() \g /dev/null
select cuenta('I17',10,now()+interval '1 hour') \g /dev/null
select lab('C5 el jefe quitó lo que no va antes de contar: cuadra', dif('I17'),'0');

-- D) Como INV-18842: hecha antes del corte (6 de ITEM 20), borrada y hecha de nuevo después del corte. Sigue en el almacén.
select fact('d42a','INV-18842',now()-interval '5 days','[{"item_id":"2020","name":"ITEM 20","qty":6}]') \g /dev/null
select audit_gone('resultado','{"id":"d42a","existe":false}') \g /dev/null
select fact('d42b','INV-18842',now()-interval '2 hours','[{"item_id":"2020","name":"ITEM 20","qty":6}]') \g /dev/null
select lab('D1 rehecha no cuenta como nueva (por preparar)', coalesce(audit.pendiente_salir('inv','d42b'),'null'),'null');
select prep('marcar','{"number":"INV-18842","estado":"esperando"}') \g /dev/null
select cuenta('I20',16,now()-interval '30 minutes') \g /dev/null
select lab('D2 borrada y rehecha, en espera: cuenta una sola vez y cuadra', dif('I20'),'0');
select prep('marcar','{"number":"INV-18842","estado":"salio"}') \g /dev/null
select lab('D3 sale después de contar: sigue cuadrando', dif('I20'),'0');

-- E) Respuestas que no son de esta función no se tocan
select fact('d60','INV-18860',now()-interval '5 days','[{"item_id":"2030","name":"ITEM 30","qty":2}]') \g /dev/null
update audit.doc_events set zoho_modified = now()-interval '1 day' where doc_id='d60';
insert into audit.dispatch(kind,doc_id,number,estado,lineas) values ('inv','d60','INV-18860','completo','[]');
insert into audit.conteo_resp(campaign_id,event_id,cuando,by_user) select c.id, e.id, 'antes', null from pi9.campaigns c, audit.doc_events e where c.status='open' and e.doc_id='d60';
select audit.prep_conteo() \g /dev/null
select lab('E1 respuesta automática de otra función (ej. envío directo) intacta', (select cuando||' '||coalesce(fuente,'-') from audit.conteo_resp r join audit.doc_events e on e.id=r.event_id where e.doc_id='d60'),'antes -');
update audit.conteo_resp r set by_user='00000000-0000-0000-0000-000000000001', cuando='antes' from audit.doc_events e where e.id=r.event_id and e.doc_id='d49' and e.item_id='2012';
select prep('marcar','{"number":"INV-18849","estado":"esperando"}') \g /dev/null
select lab('E2 respuesta manual nunca se pisa', (select cuando from audit.conteo_resp r join audit.doc_events e on e.id=r.event_id where e.doc_id='d49' and e.item_id='2012'),'antes');
select lab('E3 «hold» no se puede quitar si está liberada', (select prep('liberar','{"number":"INV-18849","resto":[]}')->>'ok'),'true');
\set ON_ERROR_STOP 0
select prep('deshacer','{"number":"INV-18849","que":"hold"}');
select lab('E4 sigue liberada tras el intento', (select estado from audit.prep where number='INV-18849'),'salio');
