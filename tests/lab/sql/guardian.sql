-- Guardián de Zoho: qué es raro, qué no, resumen del día y foto de cada noche. COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de la primera parte de simple.sql (hasta «== A. Marcar»), el principio de stock.sql (hasta «== 1. Salidas») y sql/2026-12-30_audit_guardian.sql y sql/2026-12-31_audit_guardian_viejas.sql.
create or replace function audit.guardian_desde() returns timestamptz language sql stable as $$select now()-interval '1 day 12 hours'$$;
-- Zoho se lee otra vez: nada pendiente.
create or replace function public.pon(j jsonb) returns void language sql as $$update public.pwc_items i set stock_on_hand=(j->>substr(i.zoho_id,4))::numeric, synced_at=now()+interval '1 hour' where j ? substr(i.zoho_id,4)$$;
create or replace function public.casos(t text default null) returns text language sql as $$select coalesce(string_agg(c.tipo||' '||coalesce(c.number,'')||' '||(select string_agg(substr(y->>'item_id',4)||':'||coalesce(trim_scale((y->>'dif')::numeric)::text,'-'),',' order by (y->>'item_id')::bigint) from jsonb_array_elements(c.lineas) y),' | ' order by c.tipo,c.number,c.lineas::text),'nada') from audit.guardian_casos() c where t is null or c.tipo=t$$;
create or replace function public.caso(t text) returns jsonb language sql as $$select to_jsonb(c) from audit.guardian_casos() c where c.tipo=t limit 1$$;
-- En la página: raro, salvo que ya haya tocado «Ya lo sé» (igual que audit/guardian.js).
create or replace function public.v(n text) returns text language sql as $$with g as (select audit_guardian('ver') g) select coalesce((select case when x->>'v'='raro' and not exists(select 1 from jsonb_array_elements(g->'casos') c where c->>'doc_id'=x->>'doc_id') then 'sabido' else x->>'v' end from jsonb_array_elements(g->'movs') x where x->>'number'=n),'no sale') from g$$;
update public.pwc_items set stock_on_hand=case when substr(zoho_id,4)::int<=40 then 20 else 10 end, synced_at=now()+interval '1 hour';
insert into audit.runs(fetched,finished_at) values(1,now());
create table antes_g as select (select md5(string_agg(l::text,'' order by l::text)) from pi9.lines l) l,(select count(*) from audit.dispatch) d;

\echo == 1. Lo normal no sale
select lab('Zoho igual que nosotros: nada', casos(),'nada');
select fact('g1','INV-G1',null,now()-interval '3 hours',li('{"1":5,"2":3}')) \g /dev/null
select pon('{"1":15,"2":17}') \g /dev/null
select lab('factura sin preparar: nada raro', casos()||' '||v('INV-G1'),'nada falta');
select audit_simple('guardar',pantalla('g1')) \g /dev/null
select lab('marcada y completa: bien', casos()||' '||v('INV-G1'),'nada bien');
select bill('b0','B0','PO-1','[{"item_id":"1003","name":"ITEM 3","qty":7}]',now()-interval '2 hours') \g /dev/null
select pon('{"3":27}') \g /dev/null
select lab('compra normal: falta decir si llegó', casos()||' '||v('B0'),'nada falta');
select audit_write('despacho','{"kind":"bill","doc_id":"b0","estado":"completo","lineas":[{"item_id":"1003","salio":7}]}') \g /dev/null
select lab('dijo que llegó: bien', casos()||' '||v('B0'),'nada bien');

\echo == 2. La compra que vuelve a sumar lo que salió (caso PO-01395)
select fact('g2','INV-G2',null,now()-interval '3 hours',li('{"4":2,"5":1,"6":5,"7":10}')) \g /dev/null
select audit_simple('guardar',pantalla('g2')) \g /dev/null
select bill('b2','finshed','PO-2','[{"item_id":"1004","name":"ITEM 4","qty":2},{"item_id":"1005","name":"ITEM 5","qty":1},{"item_id":"1006","name":"ITEM 6","qty":5},{"item_id":"1007","name":"ITEM 7","qty":10},{"item_id":"1008","name":"ITEM 8","qty":8}]',now()-interval '1 hour') \g /dev/null
select pon('{"4":20,"5":20,"6":20,"7":20,"8":28}') \g /dev/null
select lab('sale, con sus productos', casos(),'repite finshed 4:2,5:1,6:5,7:10');
select lab('…con la factura, las cajas y lo demás del Bill', (caso('repite')->'extra'->>'inv')||' '||(caso('repite')->'extra'->>'cajas')||' '||(caso('repite')->'extra'->'otros'->0->>'item_id'),'INV-G2 18 1008');
select lab('en el resumen es raro', v('finshed')||' '||v('INV-G2'),'raro bien');
create temp table cl as select clave from audit.guardian_casos();
select audit_guardian('visto',jsonb_build_object('claves',(select jsonb_agg(clave) from cl))) \g /dev/null
select lab('«Ya lo sé»: ya no cuenta como raro', v('finshed')||' '||jsonb_array_length(audit_guardian('ver')->'casos')||' '||jsonb_array_length(audit_guardian('ver')->'vistos'),'sabido 0 1');
select bill('b2','finshed','PO-2','[{"item_id":"1004","name":"ITEM 4","qty":2},{"item_id":"1005","name":"ITEM 5","qty":1},{"item_id":"1006","name":"ITEM 6","qty":5},{"item_id":"1007","name":"ITEM 7","qty":11},{"item_id":"1008","name":"ITEM 8","qty":8}]',now()-interval '1 hour') \g /dev/null
select lab('con 3 de 4 productos (75%) no se acusa', casos('repite'),'nada');
select bill('b2','finshed','PO-2','[{"item_id":"1004","name":"ITEM 4","qty":2},{"item_id":"1005","name":"ITEM 5","qty":1},{"item_id":"1006","name":"ITEM 6","qty":5},{"item_id":"1007","name":"ITEM 7","qty":10}]',now()-interval '1 hour') \g /dev/null
select audit_guardian('visto',jsonb_build_object('quitar',true,'claves',(select jsonb_agg(clave) from cl))) \g /dev/null
select lab('«Volver a avisar»', v('finshed'),'raro');
select audit_write('despacho','{"kind":"bill","doc_id":"b2","estado":"completo","lineas":[{"item_id":"1004","salio":2},{"item_id":"1005","salio":1},{"item_id":"1006","salio":5},{"item_id":"1007","salio":10}]}') \g /dev/null
select pon('{"8":20}') \g /dev/null
select lab('si marca que sí llegó, era una compra de verdad', casos()||' '||v('finshed'),'nada bien');
select fact('g3','INV-G3',null,now()-interval '5 hours',li('{"9":10}')) \g /dev/null
select audit_simple('guardar',pantalla('g3')) \g /dev/null
select bill('b3','B3','PO-3','[{"item_id":"1009","name":"ITEM 9","qty":10}]',now()-interval '4 hours') \g /dev/null
select pon('{"9":20}') \g /dev/null
select lab('un solo producto, el mismo día: sale', casos(),'repite B3 9:10');
update audit.docs set zoho_created=now()+interval '3 days' where doc_id='b3';
select lab('un solo producto, 3 días después: es reponer', casos('repite'),'nada');
delete from audit.docs where doc_id='b3'; delete from audit.doc_lines where doc_id='b3'; delete from audit.doc_events where doc_id='b3'; select pon('{"9":10}') \g /dev/null

insert into audit.so_orders(so_id,number,so_date,status,customer,lines,zoho_modified) values('so9','SO-00950',current_date,'open','BAY','[{"item_id":"10030","name":"ITEM 30","qty":2},{"item_id":"10031","name":"ITEM 31","qty":3},{"item_id":"10032","name":"ITEM 32","qty":4}]',now());
select audit_ordenes('marcar','{"so_id":"so9","lineas":[{"item_id":"10030","salio":2},{"item_id":"10031","salio":3},{"item_id":"10032","salio":4}]}') \g /dev/null
select audit_extras('agregar','{"kind":"so","number":"SO-00950","item_id":"10033","qty":1}') \g /dev/null
select fact('s9','INV-S9','SO-00950',now(),li('{"30":2,"31":3,"32":5}'),'sent',now()) \g /dev/null
select bill('b9','B9','PO-9','[{"item_id":"10030","name":"ITEM 30","qty":2},{"item_id":"10031","name":"ITEM 31","qty":3},{"item_id":"10032","name":"ITEM 32","qty":4}]',now()) \g /dev/null
select pon('{"30":20,"31":20,"32":19}') \g /dev/null
select lab('marcada en la orden y la factura sigue «Para revisar» (caso 18864)', (select count(*) from audit.dispatch where doc_id='s9')||' '||casos(),'0 marca INV-S9 32:-1,33:1 | repite B9 30:2,31:3,32:4');
select lab('la factura del Bill repetido es la nueva', caso('repite')->'extra'->>'inv','INV-S9');
delete from audit.docs where doc_id in('b9','s9'); delete from audit.doc_lines where doc_id in('b9','s9'); delete from audit.doc_events where doc_id in('b9','s9'); delete from audit.so_marca; delete from audit.extras; select pon('{"30":20,"31":20,"32":20}') \g /dev/null

\echo == 3. La factura no dice lo que marcó
select fact('g4','INV-G4',null,now()-interval '3 hours',li('{"10":5,"11":2}')) \g /dev/null
select audit_simple('guardar',pantalla('g4','{"10":3}','{"extras":[{"item_id":"10012","name":"ITEM 12","qty":1}]}')) \g /dev/null
select pon('{"10":15,"11":18}') \g /dev/null
select lab('salieron menos, y lo agregado a mano no está', casos(),'marca INV-G4 10:-2,12:1');
select pon('{"10":17}') \g /dev/null
select lab('el jefe arregla el stock con un ajuste: ya no sale', casos(),'marca INV-G4 12:1');
select fact('g4','INV-G4',null,now()-interval '3 hours',li('{"10":3,"11":2,"12":1}'),'sent',now()) \g /dev/null
select pon('{"10":17,"12":19}') \g /dev/null
select lab('el jefe corrige la factura: todo bien', casos()||' '||v('INV-G4'),'nada bien');
select fact('g5','INV-G5',null,now()-interval '3 hours',li('{"13":4}')) \g /dev/null
select audit_simple('guardar',pantalla('g5','{}','{"bayonne":[{"item_id":"10013","qty":4}]}')) \g /dev/null
select pon('{"13":16}') \g /dev/null
select lab('se trajo de Bayonne y Zoho lo restó de aquí', casos(),'marca INV-G5 13:-4');
select pon('{"13":20}') \g /dev/null
select fact('g6','INV-G6',null,now()-interval '3 hours',li('{"14":6}')) \g /dev/null
select audit_simple('esperar',pantalla('g6','{"14":4}','{"faltan":[{"item_id":"10014","qty_pendiente":2}]}')) \g /dev/null
select pon('{"14":14}') \g /dev/null
select lab('en espera: no es raro', casos()||' '||v('INV-G6'),'nada falta');
select bill('b4','B4','PO-4','[{"item_id":"10015","name":"ITEM 15","qty":9}]',now()-interval '2 hours') \g /dev/null
select audit_write('despacho','{"kind":"bill","doc_id":"b4","estado":"cambio","lineas":[{"item_id":"10015","salio":12}]}') \g /dev/null
select pon('{"15":29}') \g /dev/null
select lab('el Bill trae menos de lo que recibió (caso 01969)', casos()||' '||v('B4'),'marca B4 15:-3 raro');
select pon('{"15":32}') \g /dev/null

\echo == 4. Ajustes, facturas borradas y cambios sin documento
create or replace function public.aju(id text,n text,j jsonb) returns void language sql as $$select audit_sync('ingest',jsonb_build_object('kind','adj','doc',jsonb_build_object('id',id,'number',n,'status','adjusted','party','Otro','date',current_date,'created',now()-interval '1 hour','modified',now()-interval '1 hour'),'lines',li(j)))$$;
select aju('a1','ARREGLO','{"16":5}') \g /dev/null
select pon('{"16":25}') \g /dev/null
select lab('ajuste que daña: raro', casos()||' '||v('ARREGLO'),'ajuste ARREGLO 16:5 raro');
select pon('{"16":20}') \g /dev/null
select lab('ajuste que deja el producto bien: bien', casos()||' '||v('ARREGLO'),'nada bien');
select aju('a2','3-PI9-X','{"17":2}') \g /dev/null
select pon('{"17":22}') \g /dev/null
select lab('ajuste de PI9: solo dice que no cuadra', casos()||' '||v('3-PI9-X'),'producto  17:2 bien');
select aju('a3','3-PI9-X','{"17":2}') \g /dev/null
select pon('{"17":24}') \g /dev/null
select lab('el mismo ajuste de PI9 dos veces: raro', casos(),'ajuste 3-PI9-X 17:2 | ajuste 3-PI9-X 17:2');
select pon('{"17":20}') \g /dev/null
select fact('g7','INV-G7',null,now()-interval '5 hours',li('{"18":6}')) \g /dev/null
select audit_simple('guardar',pantalla('g7')) \g /dev/null
select fact('g7','INV-G7',null,now()-interval '5 hours',li('{"18":6}'),'void',now()) \g /dev/null
select lab('borró una factura que sí salió', casos()||' '||v('INV-G7'),'borrada INV-G7 18:6 raro');
select fact('g7b','INV-G7',null,now()-interval '1 hour',li('{"18":6}')) \g /dev/null
select audit_simple('guardar',pantalla('g7b')) \g /dev/null
select pon('{"18":14}') \g /dev/null
select lab('la hizo de nuevo: bien', casos(),'nada');
insert into public.pwc_runs(id,started,finished,state) values('00000000-0000-0000-0000-0000000000a1',now()-interval '50 minutes',now()-interval '49 minutes','ok'),('00000000-0000-0000-0000-0000000000a2',now()-interval '20 minutes',now()-interval '19 minutes','ok');
create or replace function public.his(i int,a jsonb,d jsonb,t interval default '19 minutes') returns void language sql as $$insert into public.pwc_history(run_id,zoho_id,observed_at,event,before_row,after_row,new_negative,status_changed) values('00000000-0000-0000-0000-0000000000a2','100'||i,now()-t,'change',jsonb_build_object('name','ITEM '||i,'zoho_status','active')||a,jsonb_build_object('name','ITEM '||i,'zoho_status','active')||d,false,coalesce(d->>'zoho_status','active')<>'active')$$;
select his(19,'{"stock_on_hand":20}','{"stock_on_hand":13}'),pon('{"19":13}') \g /dev/null
select lab('Zoho cambió sin documento', casos(),'suelto  19:-7');
select his(20,'{"stock_on_hand":20}','{"stock_on_hand":11}','-1 minutes'),pon('{"20":11,"19":20}') \g /dev/null
select lab('recién cambió y falta leer el documento: espera', casos(),'nada');
delete from public.pwc_history where zoho_id='10020'; select pon('{"20":20}') \g /dev/null

\echo == 5. Nombres, apagados, dobles
select his(21,'{}','{"name":"item  21"}'),his(22,'{}','{"name":"OTRA COSA"}'),his(23,'{}','{"name":"ZEBRA"}') \g /dev/null
insert into audit.nuevo_zoho select id,'X23','10023' from pi9.campaigns where mode='official';
select lab('nombre: solo el que de verdad cambió', casos()||' '||(caso('nombre')->'lineas'->0->>'antes')||'>'||(caso('nombre')->'lineas'->0->>'name'),'nombre  22:- ITEM 22>OTRA COSA');
delete from public.pwc_history where zoho_id in('10022');
select his(24,'{}','{"zoho_status":"inactive"}') \g /dev/null
update public.pwc_items set zoho_status='inactive' where zoho_id='10024';
select lab('apagó un producto que tiene cajas', casos(),'apagado  24:-');
update public.pwc_items set zoho_status='active' where zoho_id='10024';
select fact('d1','INV-D1',null,now()-interval '3 hours',li('{"25":2,"26":3}')) \g /dev/null
select fact('d2','INV-D2',null,now()-interval '2 hours',li('{"25":2,"26":3}')) \g /dev/null
select pon('{"25":16,"26":14}') \g /dev/null
select lab('dos facturas iguales al mismo cliente', casos(),'doble INV-D2 25:-2,26:-3');
select audit_simple('guardar',pantalla('d1')) \g /dev/null
select audit_simple('guardar',pantalla('d2')) \g /dev/null
select lab('marcó que salieron las dos: son de verdad', casos(),'nada');

\echo == 6. No cuadra y no se sabe por qué
select pon('{"27":18}') \g /dev/null
select lab('sale el producto', casos(),'producto  27:-2');
select fact('g8','INV-G8',null,now()-interval '3 hours',li('{"27":5}')) \g /dev/null
select audit_simple('guardar',pantalla('g8','{"27":4}')) \g /dev/null
select pon('{"27":13}') \g /dev/null
select lab('una parte la explica la factura: solo sale el resto', casos(),'marca INV-G8 27:-1 | producto  27:-2');
update public.pwc_items set name='SERVICE X' where zoho_id='10028'; select pon('{"28":99}') \g /dev/null
select lab('los servicios nunca salen', casos('producto'),'producto  27:-2');

\echo == 7. Foto de cada noche
select lab('toma la foto', (audit.guardian_foto()>30)::text,'true');
select lab('repetirla el mismo día no duplica', audit.guardian_foto()::text||' '||(select count(*) from audit.foto_noche),(select count(*) from audit.foto_stock)||' 1');
update audit.foto_noche set dia=dia-1; update audit.foto_stock set dia=dia-1;
select pon('{"29":19,"27":16}') \g /dev/null
select audit.guardian_foto() \g /dev/null
select lab('la segunda noche guarda solo lo que cambió', (select string_agg(substr(item_id,4),',' order by item_id) from audit.foto_stock where dia=(select max(dia) from audit.foto_noche)),'27,29');
select lab('dice hasta qué noche estuvo bien', (select y->>'bien' from audit.guardian_casos() c, jsonb_array_elements(c.lineas) y where c.tipo='producto' and y->>'item_id'='10029'),((now() at time zone 'America/New_York')::date-1)::text);
select lab('la foto de ayer sigue como era', (select string_agg(substr(x->>'item_id',4)||':'||trim_scale((x->>'zoho')::numeric)||'/'||trim_scale((x->>'debe')::numeric),',') from jsonb_array_elements(audit_guardian('foto',jsonb_build_object('dia',(now() at time zone 'America/New_York')::date-1))->'lineas') x),'27:13/16');
select lab('la de hoy', (select string_agg(substr(x->>'item_id',4)||':'||trim_scale((x->>'zoho')::numeric)||'/'||trim_scale((x->>'debe')::numeric),',') from jsonb_array_elements(audit_guardian('foto',jsonb_build_object('dia',(now() at time zone 'America/New_York')::date))->'lineas') x),'29:19/20');
select lab('buscar un producto en una noche', jsonb_array_length(audit_guardian('foto',jsonb_build_object('dia',current_date,'q','item 3'))->'lineas')::text,'13');
select lab('la lista de noches', jsonb_array_length(audit_guardian('fotos'))::text,'2');

select audit_guardian('ver') \g /dev/null
select lab('Hoy usa lo último que revisó', (audit_guardian('resumen')->'casos'=audit_guardian('ver')->'casos')::text,'true');
\echo == 8. Resumen, permisos y nada más cambió
update audit.doc_events set zoho_modified=zoho_modified-interval '30 hours' where doc_id='g1';
select lab('resumen: desde el último día con movimiento', ((audit_guardian('ver')->>'desde')=((select max(zoho_modified) from audit.doc_events where doc_id='g1') at time zone 'America/New_York')::date::text)::text,'true');
set lab.uid='00000000-0000-0000-0000-000000000002'; set role authenticated;
select lab('el contador no puede verlo', falla('select audit_guardian(''ver'')'),'Solo el titular puede ver la auditoría');
select lab('nadie entra directo', falla('select audit.guardian_foto()')||' / '||falla('select * from audit.foto_stock'),'permission denied for schema audit / permission denied for schema audit');
reset role; set lab.uid='00000000-0000-0000-0000-000000000001';
\echo == Dos facturas del mismo producto: la vieja ya la arregló el conteo (caso 18856 y 18872)
update public.pwc_items set stock_on_hand=20, synced_at=now()+interval '1 hour' where zoho_id='10036';
select fact('w1','INV-W1',null,now()-interval '9 hours',li('{"36":3}')) \g /dev/null
select audit_simple('guardar',pantalla('w1','{"36":2}')) \g /dev/null
update audit.dispatch set marked_at=now()-interval '8 hours' where doc_id='w1';
create table antes_w as select debe from audit.zoho_dif() where item_id='10036';
select pon(jsonb_build_object('36',debe-1)) from antes_w \g /dev/null
select lab('la vieja sola sí sale', (casos('marca') ~ 'INV-W1 36:-1')::text,'true');
select fact('w2','INV-W2',null,now()-interval '1 hour',li('{"36":1}')) \g /dev/null
select audit_simple('guardar',pantalla('w2','{"36":0}')) \g /dev/null
select pon(jsonb_build_object('36',debe-2)) from antes_w \g /dev/null
select lab('las dos sin arreglar: salen las dos y nada sobra', (casos() ~ 'INV-W1 36:-1' and casos() ~ 'INV-W2 36:-1' and casos('producto') !~ '36:')::text,'true');
select pon(jsonb_build_object('36',debe-1)) from antes_w \g /dev/null
select lab('la vieja ya arreglada: solo sale la nueva', (casos() ~ 'INV-W2 36:-1' and casos() !~ 'INV-W1' and casos('producto') !~ '36:')::text,'true');
select lab('el conteo no cambió', ((select l from antes_g)=(select md5(string_agg(l::text,'' order by l::text)) from pi9.lines l))::text,'true');
