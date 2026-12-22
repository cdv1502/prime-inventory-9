-- Pruebas de Audit simple (guardar de una vez, espera, «Enviar así», Deshacer) en una COPIA LOCAL. Nunca en Supabase. Datos inventados.
\set ON_ERROR_STOP 0
\set QUIET 1
set client_min_messages=warning; set search_path=public;
create or replace function public.lab(n text, got text, want text) returns text language sql as $$select case when got is not distinct from want then 'PASS ' else 'FAIL ' end||n||'  -> '||coalesce(got,'null')||case when got is not distinct from want then '' else '  (correcto: '||want||')' end$$;
set lab.uid='00000000-0000-0000-0000-000000000001';
insert into pi9.members(user_id,display_name,role) values ('00000000-0000-0000-0000-000000000001','Titular','owner'),('00000000-0000-0000-0000-000000000002','Contador','counter');
insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status) select '100'||g,'S'||g,'ITEM '||g,'MC',10,now()-interval '3 days','active' from generate_series(1,60) g;
insert into pi9.items(item_ref,zoho_id,sku,name,kind,count_unit,source) select 'I'||g,'100'||g,'S'||g,'ITEM '||g,'eligible','MC','x' from generate_series(1,60) g;
create or replace function public.cuenta(r text,q int,t timestamptz) returns void language sql as $$insert into pi9.entries(id,campaign_id,item_ref,user_id,device,op,qty,unit,client_at,server_at) select gen_random_uuid(),id,r,'00000000-0000-0000-0000-000000000001','LAB',case when q=0 then 'zero' else 'count' end,q,'MC',t,t from pi9.campaigns where status='open' $$;
create or replace function public.fact(id text,num text,so text,creado timestamptz,lin jsonb,st text default 'sent',modif timestamptz default null) returns void language sql as $$
 select audit_sync('ingest',jsonb_build_object('kind','inv','doc',jsonb_build_object('id',id,'number',num,'status',st,'party','CLIENTE','date',current_date,'refs',so,'created',creado,'modified',coalesce(modif,creado)),'lines',lin));
 select audit_sync('run','{"fetched":1}');$$;
-- Líneas de prueba: li('{"21":5,"22":3}')
create or replace function public.li(j jsonb) returns jsonb language sql as $$select jsonb_agg(jsonb_build_object('item_id','100'||key,'name','ITEM '||key,'qty',value) order by key::int) from jsonb_each(j)$$;
-- Lo que manda la pantalla: solo cambios {"21":2}; lo demás sale completo.
create or replace function public.pantalla(d text, sal jsonb default '{}', mas jsonb default '{}') returns jsonb language sql as $$
 select jsonb_build_object('req',gen_random_uuid(),'doc_id',d,'base',(select max(id) from audit.dispatch where kind='inv' and doc_id=d),'zoho_modified',(select zoho_modified from audit.docs where kind='inv' and doc_id=d),
  'en_espera',exists(select 1 from audit.prep p join audit.docs x on x.number=p.number where x.doc_id=d and p.estado='esperando'),
  'productos',(select count(*) from audit.doc_lines where kind='inv' and doc_id=d),
  'lineas',(select jsonb_agg(jsonb_build_object('item_id',item_id,'salio',coalesce((sal->>substr(item_id,4))::numeric,qty))) from audit.doc_lines where kind='inv' and doc_id=d)) || mas $$;
create or replace function public.err(op text, p jsonb) returns text language plpgsql as $$begin perform audit_simple(op,p); return 'guardó'; exception when others then return sqlerrm; end$$;
create or replace function public.ult(d text) returns text language sql as $$select estado||' '||(select string_agg(substr(x->>'item_id',4)||'='||(x->>'salio')||coalesce('>'||(x->>'cambio_por')||'x'||(x->>'cambio_qty'),''),',' order by (x->>'item_id')::bigint) from jsonb_array_elements(lineas) x) from audit.dispatch where kind='inv' and doc_id=d order by id desc limit 1$$;
create or replace function public.inf(n text) returns text language sql as $$select coalesce(string_agg(substr(item_id,4)||':'||zoho_qty||'>'||decided_qty||coalesce('('||directo_po||')','')||case when zoho_ok_at is not null then ' ok' else '' end,', ' order by item_id::bigint),'nada') from audit.rev_diffs where number=n and decision is not null$$;
create or replace function public.dif(r text) returns text language sql as $$select coalesce((select (x->>'diferencia')||' / dudas '||(x->>'sin_decidir') from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'item_ref'=r),
  (select (tt.total-c.zoho_stock)||' / dudas 0' from pi9.totals tt join pi9.cut c using(campaign_id,item_ref) where item_ref=r))$$;
\pset tuples_only on
\pset format unaligned
create temp table g(k text primary key, p jsonb);

\echo == A. Marcar
select fact('9001','INV-A1',null,now()-interval '1 hour',li('{"21":5,"22":3}')) \g /dev/null
insert into g values('a1',pantalla('9001'));
select lab('A1 orden completa', audit_simple('guardar',(select p from g where k='a1'))->>'estado','completo');
select lab('A1 nada al informe', inf('INV-A1'),'nada');
select lab('A2 doble toque: misma respuesta', audit_simple('guardar',(select p from g where k='a1'))->>'repetido','true');
select lab('A2 una sola marca', count(*)::text,'1') from audit.dispatch where doc_id='9001';
select lab('A3 otro teléfono con la pantalla vieja', left(err('guardar',(select p||jsonb_build_object('req',gen_random_uuid()) from g where k='a1')),46),'Esta factura ya se marcó en otro teléfono. Ábr');
select fact('9002','INV-A4',null,now()-interval '1 hour',li('{"21":5,"22":3,"23":1}')) \g /dev/null
select audit_simple('guardar',pantalla('9002','{"21":2,"22":0}')) \g /dev/null
select lab('A4 otra cantidad y no salió', ult('9002'),'falto 21=2,22=0,23=1');
select lab('A4 informe', inf('INV-A4'),'21:5>2, 22:3>0');
select fact('9003','INV-A5',null,now()-interval '1 hour',li('{"21":2,"22":3}')) \g /dev/null
select audit_simple('guardar',pantalla('9003')||'{"lineas":[{"item_id":"10021","salio":0,"cambio_item_id":"10024","cambio_por":"ITEM 24","cambio_qty":2},{"item_id":"10022","salio":3}]}') \g /dev/null
select lab('A5 sustitución', ult('9003'),'cambio 21=0>ITEM 24x2,22=3');
select lab('A5 informe: quitar uno, poner otro', inf('INV-A5'),'21:2>0, 24:0>2');
select fact('9004','INV-A6',null,now()-interval '1 hour',li('{"21":2}')) \g /dev/null
insert into g values('a6',pantalla('9004','{}','{"extras":[{"item_id":"10025","name":"ITEM 25","qty":4}]}'));
select audit_simple('guardar',(select p from g where k='a6')), audit_simple('guardar',(select p from g where k='a6')) \g /dev/null
select lab('A6 producto agregado una sola vez', count(*)||' '||sum(qty),'1 4') from audit.extras where number='INV-A6' and removed_at is null;
select lab('A6 informe', inf('INV-A6'),'25:0>4');
select fact('9005','INV-A7',null,now()-interval '1 hour',li('{"21":2,"22":1}')) \g /dev/null
insert into g values('a7',pantalla('9005'));
select fact('9005','INV-A7',null,now()-interval '1 hour',li('{"21":2,"22":9}'),'sent',now()) \g /dev/null
select lab('A7 el jefe cambió la factura mientras marcaba', left(err('guardar',(select p from g where k='a7')),41),'El jefe cambió esta factura en Zoho mient');
select lab('A7 no se guardó nada', count(*)::text,'0') from audit.dispatch where doc_id='9005';
select lab('A8 cantidad negativa', err('guardar',pantalla('9005','{"21":-1}')),'Revisa las cantidades.');
select lab('A8 producto que no está', left(err('guardar',pantalla('9005')||'{"lineas":[{"item_id":"99","salio":1}]}'),30),'Un producto ya no está en la f');
set lab.uid='00000000-0000-0000-0000-000000000002';
select lab('A9 Anibal no puede marcar', err('guardar','{"doc_id":"9005"}'),'Solo el titular');
set lab.uid='00000000-0000-0000-0000-000000000001';

\echo == B. Corregir y Deshacer
select audit_simple('guardar',pantalla('9002','{"21":4}')) \g /dev/null
select lab('B1 corregir cambia también el informe', inf('INV-A4'),'21:5>4');
select audit_simple('guardar',pantalla('9002')) \g /dev/null
select lab('B2 corregir a completa: sale del informe', inf('INV-A4'),'nada');
create or replace function public.desh(d text) returns jsonb language sql as $$select audit_simple('deshacer',jsonb_build_object('req',gen_random_uuid(),'doc_id',d,'id',(select max(id) from audit.dispatch where doc_id=d)))$$;
select desh('9002') \g /dev/null
select lab('B3 Deshacer vuelve a la marca anterior', ult('9002')||' | '||inf('INV-A4'),'falto 21=4,22=3,23=1 | 21:5>4');
select desh('9004') \g /dev/null
select lab('B4 Deshacer quita también lo agregado', (select count(*) from audit.extras where number='INV-A6' and removed_at is null)||' '||inf('INV-A6')||' '||coalesce(ult('9004'),'sin marca'),'0 nada sin marca');
select lab('B5 Nada se borra: queda guardado', count(*)::text,'2') from audit.dispatch_deshecho;
select desh('9001') \g /dev/null
insert into audit.evidence(kind,doc_id,number,path) values('inv','9001','INV-A1','inv/9001/1.jpg');
select audit.revisar_auto() \g /dev/null
select lab('B6 Audit no vuelve a marcar sola lo que deshice', coalesce(ult('9001'),'sin marca'),'sin marca');
select lab('B7 pantalla vieja no puede deshacer', left(err('deshacer','{"req":"00000000-0000-4000-8000-000000000001","doc_id":"9002","id":1}'),30),'Esa marca ya no es la última. ');

\echo == C. En espera
select fact('9010','INV-C1',null,now()-interval '1 hour',li('{"31":5,"32":3}')) \g /dev/null
insert into g values('c1',pantalla('9010','{"31":2}','{"faltan":[{"item_id":"10031","qty_pendiente":3}],"extras":[{"item_id":"10033","name":"ITEM 33","qty":1}]}'));
select audit_simple('esperar',(select p from g where k='c1')), audit_simple('esperar',(select p from g where k='c1')) \g /dev/null
select lab('C1 en espera sin marca', (audit_prep('ver','{"doc_id":"9010"}')->>'pendiente')||' '||coalesce(ult('9010'),'sin marca'),'esperando sin marca');
select lab('C1 lista dice qué falta', x->'pendientes'->0->>'qty','3') from jsonb_array_elements(audit_prep('lista','{}')->'esperando') x where x->>'number'='INV-C1';
select lab('C1 lo agregado se guarda para después', count(*)::text,'1') from jsonb_array_elements(audit_prep('ver','{"doc_id":"9010"}')->'preparado') x where (x->>'extra')::boolean;
select lab('C1 lo agregado aún no cuenta', count(*)::text,'0') from audit.extras where number='INV-C1';
select lab('C2 otro teléfono que no sabía de la espera', left(err('guardar',pantalla('9010')||'{"en_espera":false}'),35),'Esta orden se puso en espera, o sal');
select lab('C3 falta más de lo que pide', err('esperar',pantalla('9010','{}','{"faltan":[{"item_id":"10031","qty_pendiente":6}]}')),'Revisa cuántas cajas faltan por llegar.');
insert into g values('c4',pantalla('9010'));
select audit_simple('guardar',(select p from g where k='c4')), audit_simple('guardar',(select p from g where k='c4')) \g /dev/null
select lab('C4 Ya llegó: completa, una marca', ult('9010')||' '||(select count(*) from audit.dispatch where doc_id='9010')||' '||coalesce(audit_prep('ver','{"doc_id":"9010"}')->>'pendiente','salió'),'completo 31=5,32=3 1 salió');
select desh('9010') \g /dev/null
select lab('C5 Deshacer: vuelve a la espera con lo que faltaba', (audit_prep('ver','{"doc_id":"9010"}')->>'pendiente')||' '||(audit_prep('ver','{"doc_id":"9010"}')->'lineas'->0->>'qty_pendiente'),'esperando 3');
insert into g values('c6',pantalla('9010','{"31":2}','{"resto":[{"item_id":"10031","qty":3,"modo":"no_va"}]}'));
select audit_simple('guardar',(select p from g where k='c6')), audit_simple('guardar',(select p from g where k='c6')) \g /dev/null
select lab('C6 Enviar así, ya no se manda', ult('9010')||' | '||inf('INV-C1'),'falto 31=2,32=3 | 31:5>2');
select desh('9010') \g /dev/null
select lab('C7 Deshacer: en espera y fuera del informe', (audit_prep('ver','{"doc_id":"9010"}')->>'pendiente')||' '||inf('INV-C1'),'esperando nada');
select audit_simple('guardar',pantalla('9010','{"31":2}','{"resto":[{"item_id":"10031","qty":3,"modo":"despues"}]}')) \g /dev/null
select audit.rev_actualizar() \g /dev/null
select lab('C8 Enviar así, se manda después: no es error del jefe', ult('9010')||' | '||inf('INV-C1'),'falto 31=2,32=3 | nada');
select lab('C8 sigue en la lista', x->>'parcial','true') from jsonb_array_elements(audit_prep('lista','{}')->'esperando') x where x->>'number'='INV-C1';
select lab('C8 para imprimir', audit_simple('ver','{"doc_id":"9010"}')->>'pend','{"10031": 3}');
insert into g values('c9',jsonb_build_object('req',gen_random_uuid(),'doc_id','9010','modo','salio'));
select audit_simple('resto',(select p from g where k='c9')), audit_simple('resto',(select p from g where k='c9')) \g /dev/null
select lab('C9 ya salió lo que faltaba', ult('9010')||' | '||inf('INV-C1'),'completo 31=5,32=3 | nada');
select lab('C9 segundo teléfono', left(err('resto','{"req":"00000000-0000-4000-8000-000000000002","doc_id":"9010","modo":"no_va"}'),35),'Esta orden ya no tiene nada pendien');
select desh('9010') \g /dev/null
select lab('C10 Deshacer: sigue pendiente', ult('9010')||' '||(audit_simple('ver','{"doc_id":"9010"}')->>'pend'),'falto 31=2,32=3 {"10031": 3}');
select audit_simple('resto','{"req":"00000000-0000-4000-8000-000000000003","doc_id":"9010","modo":"no_va"}') \g /dev/null
select lab('C11 al final no se manda: va al informe', inf('INV-C1'),'31:5>2');
select fact('9010','INV-C1',null,now()-interval '1 hour',li('{"31":2,"32":3}'),'sent',now()) \g /dev/null
select audit.rev_actualizar() \g /dev/null
select lab('C12 el jefe lo corrige', inf('INV-C1'),'31:5>2 ok');
select fact('9011','INV-C13',null,now()-interval '1 hour',li('{"34":5}')) \g /dev/null
select audit_simple('esperar',pantalla('9011','{"34":2}','{"faltan":[{"item_id":"10034","qty_pendiente":3}]}')) \g /dev/null
select audit_simple('guardar',pantalla('9011','{"34":2}','{"resto":[{"item_id":"10034","qty":3,"modo":"despues"}]}')) \g /dev/null
select audit_simple('guardar',pantalla('9011','{"34":4}')) \g /dev/null
select lab('C13 corregir después: pendiente baja a 1', (audit_simple('ver','{"doc_id":"9011"}')->>'pend')||' '||inf('INV-C13'),'{"10034": 1} nada');
select fact('9012','INV-C14',null,now()-interval '2 hours',li('{"35":2,"36":1}')) \g /dev/null
select audit_prep('marcar','{"number":"INV-C14","estado":"esperando"}') \g /dev/null
select audit_simple('guardar',pantalla('9012')) \g /dev/null
select lab('C14 espera puesta con la pantalla de antes', ult('9012')||' '||coalesce(audit_prep('ver','{"doc_id":"9012"}')->>'pendiente','salió'),'completo 35=2,36=1 salió');
select desh('9012') \g /dev/null
select lab('C14 y Deshacer', audit_prep('ver','{"doc_id":"9012"}')->>'pendiente','esperando');

\echo == D. Factura en Draft, borrada y rehecha
select fact('9020','INV-D1',null,now()-interval '1 hour',li('{"37":5,"38":2}'),'draft') \g /dev/null
select audit_simple('esperar',pantalla('9020','{"37":4}','{"faltan":[{"item_id":"10037","qty_pendiente":1}]}')) \g /dev/null
select fact('9020','INV-D1',null,now()-interval '1 hour',li('{"37":5,"38":2}'),'sent',now()) \g /dev/null
select lab('D1 Draft pasa a factura: sigue en espera', audit_prep('ver','{"doc_id":"9020"}')->>'pendiente','esperando');
select fact('9020','INV-D1',null,now()-interval '1 hour',li('{"37":5,"38":2}'),'deleted',now()+interval '1 second') \g /dev/null
update audit.docs set status='deleted' where doc_id='9020';
select fact('9021','INV-D1',null,now(),li('{"37":5,"38":2}')) \g /dev/null
select lab('D2 borrada y rehecha: sigue en espera con lo que falta', (audit_prep('ver','{"doc_id":"9021"}')->>'pendiente')||' '||(audit_prep('ver','{"doc_id":"9021"}')->'lineas'->0->>'qty_pendiente'),'esperando 1');
select lab('D2 una sola vez en la lista', count(*)::text,'1') from jsonb_array_elements(audit_prep('lista','{}')->'esperando') x where x->>'number'='INV-D1';
select lab('D3 la borrada no se puede marcar', err('guardar',pantalla('9020')),'El jefe borró esta factura en Zoho. Abre la nueva.');
select audit_simple('guardar',pantalla('9021')) \g /dev/null
select lab('D3 la nueva sí', ult('9021'),'completo 37=5,38=2');

\echo == E. Envío directo del proveedor
select audit_sync('ingest',jsonb_build_object('kind','bill','doc',jsonb_build_object('id','b1','number','B-1','status','open','party','PROVEEDOR','date',current_date,'refs','PO-01','created',now(),'modified',now()),'lines',li('{"39":80,"40":60}'))) \g /dev/null
select fact('9030','INV-E1',null,now()-interval '1 hour',li('{"39":80,"40":60,"41":2}')) \g /dev/null
select lab('E1 encuentra el P.O. igual sin recibir', audit_simple('ver','{"doc_id":"9030"}')->'directo'->'10039'->>'po','PO-01');
select audit_simple('guardar',pantalla('9030','{"40":0}','{"directo":["10039"],"no_directo":["10040"]}')) \g /dev/null
select lab('E2 directo no es error; el que faltó sí', ult('9030')||' | '||inf('INV-E1'),'falto 39=80,40=0,41=2 | 40:60>0');
select lab('E3 para imprimir', audit_simple('ver','{"doc_id":"9030"}')->>'directo_si','{"10039": "PO-01"}');

\echo == F. Con el conteo oficial abierto
select pi9('open','{"name":"Of","mode":"official"}') \g /dev/null
-- F1 en espera facturada después del corte: Zoho 10→5, todo sigue en el almacén: conté 10
select fact('9040','INV-F1',null,now(),li('{"51":5}'),'sent',now()+interval '1 second') \g /dev/null
select audit_simple('esperar',pantalla('9040','{"51":3}','{"faltan":[{"item_id":"10051","qty_pendiente":2}]}')) \g /dev/null
select cuenta('I51',10,now()+interval '2 seconds') \g /dev/null
select lab('F1 en espera, contado 10: cuadra', dif('I51'),'0 / dudas 0');
select pg_sleep(3) \g /dev/null
select audit_simple('guardar',pantalla('9040','{"51":3}','{"resto":[{"item_id":"10051","qty":2,"modo":"despues"}]}')) \g /dev/null
select lab('F2 sale después de contar, 2 para después: sigue cuadrando', dif('I51'),'0 / dudas 0');
select audit_simple('resto',jsonb_build_object('req',gen_random_uuid(),'doc_id','9040','modo','salio')) \g /dev/null
select lab('F3 sale el resto después de contar: igual', dif('I51'),'0 / dudas 0');
-- F4 sale así ANTES de contar: quedan 2 en el almacén; Zoho restó 5
select fact('9041','INV-F4',null,now(),li('{"52":5}'),'sent',now()+interval '1 second') \g /dev/null
select audit_simple('esperar',pantalla('9041','{"52":3}','{"faltan":[{"item_id":"10052","qty_pendiente":2}]}')) \g /dev/null
select audit_simple('guardar',pantalla('9041','{"52":3}','{"resto":[{"item_id":"10052","qty":2,"modo":"despues"}]}')) \g /dev/null
select cuenta('I52',7,clock_timestamp()+interval '2 seconds') \g /dev/null
select lab('F4 salieron 3 antes de contar 7: cuadra', dif('I52'),'0 / dudas 0');
-- F5 completa antes de contar
select fact('9042','INV-F5',null,now(),li('{"53":4}'),'sent',now()+interval '1 second') \g /dev/null
select audit_simple('guardar',pantalla('9042')) \g /dev/null
select cuenta('I53',6,clock_timestamp()+interval '3 seconds') \g /dev/null
select lab('F5 completa antes de contar 6: cuadra', dif('I53'),'0 / dudas 0');
-- F6 deshacer durante el conteo vuelve igual
select audit_simple('esperar',pantalla('9042','{"53":0}','{"faltan":[{"item_id":"10053","qty_pendiente":4}]}')) \g /dev/null
select desh('9042') \g /dev/null
select lab('F6 puesta en espera otra vez: Deshacer la marca no quita la espera', audit_prep('ver','{"doc_id":"9042"}')->>'pendiente','esperando');
select lab('F7 PI9: los conteos no cambiaron', string_agg(item_ref||'='||total,',' order by item_ref),'I51=10,I52=7,I53=6') from pi9.totals where total is not null and item_ref in ('I51','I52','I53');
select lab('Z sin marca de más', count(*)::text,'0') from (select req from audit.guardados group by 1 having count(*)>1) z;
