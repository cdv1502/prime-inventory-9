-- «Llegó sin P.O.». COPIA LOCAL, datos inventados. Después de la primera parte de simple.sql y del principio de stock.sql (hasta «== 1. Salidas»).
create or replace function public.lleg(l jsonb, q text default 'Rimon', x jsonb default '{}') returns bigint language sql as $$select (audit_llegada('guardar', jsonb_build_object('req',gen_random_uuid(),'quien',q,'lineas',li(l))||x)->'llegadas'->0->>'id')::bigint$$;
create or replace function public.hace(i bigint, h interval) returns void language sql as $$update audit.llegada set at=now()-h where id=i$$;
create or replace function public.dudas() returns text language sql as $$select coalesce(string_agg((x->>'quien')||'='||(x->>'titulo'),', ' order by x->>'titulo'),'nada') from jsonb_array_elements(audit_llegada('lista')->'dudas') x$$;
create or replace function public.es(i bigint, d text, o text default 'es') returns text language plpgsql as $$begin perform audit_llegada(o, jsonb_build_object('id',i,'destino',d)); return 'ok'; exception when others then return sqlerrm; end$$;
create or replace function public.marca(d text, l text default '[]') returns text language plpgsql as $$begin perform audit_write('despacho', jsonb_build_object('kind','bill','doc_id',d,'estado',case when l='[]' then 'completo' else 'falto' end,'lineas',l::jsonb)); update audit.dispatch set marked_at=clock_timestamp() where id=(select max(id) from audit.dispatch); return 'ok'; exception when others then return left(sqlerrm,40); end$$;
create or replace function public.po(n int, l jsonb) returns void language sql as $$
 insert into audit.po_status(po_id,po_number,vendor,po_date,order_status,billed_status,received_status,observed_at,zoho_modified) values('p'||n,'PO-0000'||n,'PROVEEDOR',current_date,'issued','to_be_billed','to_be_received',now(),now());
 insert into audit.po_lineas(po_id,lineas,leida_at,zoho_modified) select 'p'||n,jsonb_agg(jsonb_build_object('k','100'||key||'#1','item_id','100'||key,'name','ITEM '||key,'pedido',value)),now(),now() from jsonb_each(l)$$;
create or replace function public.guardapo(n int, l jsonb) returns text language plpgsql as $$begin perform audit_po_recibo('guardar',jsonb_build_object('po','PO-0000'||n,'req',gen_random_uuid(),'base',coalesce((select max(id) from audit.po_recibo where po_id='p'||n),0),'lineas',(select jsonb_agg(jsonb_build_object('k','100'||key||'#1','llego',value)) from jsonb_each(l)))); update audit.po_recibo set at=clock_timestamp() where id=(select max(id) from audit.po_recibo); return 'ok'; exception when others then return left(sqlerrm,40); end$$;
create or replace function public.zd(i int) returns text language sql as $$select trim_scale(debe)::text from audit.zoho_dif() where item_id='100'||i$$;
create or replace function public.billx(id text,num text,po text,lin jsonb,creado timestamptz,st text default 'open') returns void language plpgsql as $$begin drop table if exists _new; perform bill(id,num,po,lin,creado,st); end$$;
create temp table v(i bigint);
\echo == 1. Anotar
begin;
insert into v select lleg('{"11":3,"12":3}');
select lab('suma en ese momento', hay(11)||' '||hay(12)||' '||hay(13),'23 23 20');
select lab('Zoho no está mal: falta la P.O.', zd(11),'20');
select lab('sin P.O. todavía no hay pregunta', dudas(),'nada');
select lab('de dónde sale el número', (select movs->0->>'number' from audit.stock() where item_id='10011'),'Sin P.O. (Rimon)');
select audit_llegada('guardar',jsonb_build_object('req','00000000-0000-0000-0000-0000000000aa','quien','A','lineas',li('{"13":2}'))), audit_llegada('guardar',jsonb_build_object('req','00000000-0000-0000-0000-0000000000aa','quien','A','lineas',li('{"13":2}'))) \g /dev/null
select lab('doble toque: una sola vez', hay(13),'22');
select lab('producto que no está en Zoho: se anota y no suma', (audit_llegada('guardar','{"req":"00000000-0000-0000-0000-0000000000ab","quien":"B","lineas":[{"item_id":null,"name":"COSA NUEVA","qty":4}]}')->'llegadas'->0->'lineas'->0->>'name'),'COSA NUEVA');
select lab('sin nombre', falla($$select audit_llegada('guardar','{"req":"00000000-0000-0000-0000-0000000000ac","quien":" ","lineas":[{"item_id":"10011","name":"x","qty":4}]}')$$),'Escribe quién lo trajo.');
select lab('cantidad 0', falla($$select audit_llegada('guardar','{"req":"00000000-0000-0000-0000-0000000000ac","quien":"C","lineas":[{"item_id":"10011","name":"x","qty":0}]}')$$),'Revisa las cantidades.');
select lleg('{"11":1}','Rimon',jsonb_build_object('id',i,'rev',1)) from v \g /dev/null
select lab('corregir', hay(11)||' '||hay(12),'21 20');
select lab('corregir con la versión vieja', falla(format($$select lleg('{"11":9}','Rimon','{"id":%s,"rev":1}')$$,i)),'Esta llegada cambió en otro teléfono. Ábrela otra vez.') from v;
select es(i,null,'borrar') from v \g /dev/null
select lab('borrar', hay(11),'20');
set lab.uid='00000000-0000-0000-0000-000000000002';
select lab('Anibal no entra', falla($$select audit_llegada('lista')$$),'Solo el titular puede ver la auditoría');
rollback;
begin;
insert into v select lleg('{"11":3}'); select hace(i,'3 days') from v \g /dev/null
select lab('llegó antes de contar: ya está en el conteo', hay(11),'20');
rollback;
begin;
insert into v select lleg('{"55":3}');
select lab('producto que nunca se contó', hay(55),'3');
rollback;
\echo == 2. Aparece el Bill
begin;
insert into v select lleg('{"11":3,"12":3}'); select hace(i,'2 hours') from v \g /dev/null
select billx('b1','B-1','PO-00001',li('{"11":3,"12":3}'),now()-interval '1 hour') \g /dev/null
select lab('no se suma solo', hay(11)||' '||hay(12),'23 23');
select lab('Zoho está bien aunque no haya contestado', zd(11),'23');
select lab('pregunta', dudas(),'Rimon=PO-00001');
select lab('no deja marcarlo sin contestar', marca('b1'),'Primero dime si esto es lo que trajo Rim');
select lab('es esta', es(i,'po:PO-00001'),'ok') from v;
select lab('sigue igual', hay(11)||' '||hay(12)||' '||zd(11),'23 23 23');
select lab('ya no sale en «no ha llegado»', coalesce(lle('B-1'),'nada')||' '||dudas(),'nada nada');
select lab('lo marca también: no suma dos veces', marca('b1')||' '||hay(11)||' '||hay(12),'ok 23 23');
select billx('b1','B-1','PO-00001',li('{"11":3,"12":3}'),now()-interval '1 hour','deleted') \g /dev/null
select lab('el jefe borra el Bill: sigue igual', hay(11)||' '||hay(12),'23 23');
select billx('b2','B-2','PO-00001',li('{"11":3,"12":3}'),now()) \g /dev/null
select lab('lo rehace con la misma P.O.: sigue igual', hay(11)||' '||coalesce(lle('B-2'),'nada'),'23 nada');
select lab('y lo marca', marca('b2')||' '||hay(11)||' '||hay(12),'ok 23 23');
rollback;
begin;
insert into v select lleg('{"11":3}'); select hace(i,'2 hours') from v \g /dev/null
select billx('b1','B-1','PO-00001',li('{"11":5,"12":2}'),now()-interval '1 hour'), es(i,'po:PO-00001') from v \g /dev/null
select lab('el Bill trae más: solo falta lo demás', hay(11)||' / '||lle('B-1'),'23 / 11:2/5 12:2/2');
select lab('la diferencia', (audit_llegada('lista')->'llegadas'->0->>'dif')::jsonb::text,'[{"dice": 5, "name": "ITEM 11", "trajo": 3}, {"dice": 2, "name": "ITEM 12", "trajo": 0}]');
select lab('ya llegó lo demás', marca('b1')||' '||hay(11)||' '||hay(12),'ok 25 22');
rollback;
begin;
insert into v select lleg('{"11":3}'); select hace(i,'2 hours') from v \g /dev/null
select billx('b1','B-1','PO-00001',li('{"11":2}'),now()-interval '1 hour'), es(i,'po:PO-00001') from v \g /dev/null
select lab('el Bill trae menos: vale lo que contó, y Zoho debe decir 23', hay(11)||' '||zd(11),'23 23');
rollback;
begin;
insert into v select lleg('{"11":3}'); select hace(i,'2 hours') from v \g /dev/null
select billx('b1','B-1','PO-00001',li('{"11":3}'),now()-interval '1 hour') \g /dev/null
select lab('no es esta', es(i,'po:PO-00001','no')||' '||dudas()||' '||lle('B-1'),'ok nada 11:3/3') from v;
select lab('llega aparte: suma las dos', marca('b1')||' '||hay(11),'ok 26');
rollback;
begin;
insert into v select lleg('{"11":3}'); select hace(i,'2 hours') from v \g /dev/null
select billx('b1','B-1',null,li('{"11":3}'),now()-interval '1 hour') \g /dev/null
select lab('Bill sin P.O.', dudas()||' '||es(i,'bill:b1')||' '||marca('b1')||' '||hay(11),'Rimon=Bill B-1 ok ok 23') from v;
rollback;
begin;
insert into v select lleg('{"11":3,"12":4}'); select hace(i,'3 hours') from v \g /dev/null
select billx('b1','B-1','PO-00001',li('{"11":3}'),now()-interval '2 hour'), billx('b2','B-2','PO-00001',li('{"12":4}'),now()-interval '1 hour'), es(i,'po:PO-00001') from v \g /dev/null
select lab('P.O. en dos Bills', hay(11)||' '||hay(12)||' '||coalesce(lle('B-1'),'nada')||' '||coalesce(lle('B-2'),'nada'),'23 24 nada nada');
select lab('marca los dos', marca('b1')||' '||marca('b2')||' '||hay(11)||' '||hay(12),'ok ok 23 24');
rollback;
begin;
insert into v select lleg('{"11":3}'); select hace(i,'3 hours') from v \g /dev/null
insert into v select lleg('{"11":2}','Otro'); select hace((select max(i) from v),'1 hour') \g /dev/null
select billx('b1','B-1','PO-00001',li('{"11":5}'),now()-interval '2 hour') \g /dev/null
select es(i,'po:PO-00001') from v \g /dev/null
select lab('dos llegadas para una P.O.', hay(11)||' '||coalesce(lle('B-1'),'nada')||' '||marca('b1')||' '||hay(11),'25 nada ok 25');
rollback;
\echo == 3. Aparece la P.O. sin Bill
begin;
insert into v select lleg('{"11":3}'); select hace(i,'2 hours') from v \g /dev/null
select po(1,'{"11":5}') \g /dev/null
select lab('pregunta', dudas(),'Rimon=PO-00001');
select lab('no deja guardarla sin contestar', guardapo(1,'{"11":5}'),'Primero dime si esto es lo que trajo Rim');
select lab('la pantalla empieza con lo que trajo', es(i,'po:PO-00001')||' '||(audit_po_recibo('ver','{"po":"PO-00001"}')->'ahora')::text,'ok {"10011": 3}') from v;
select lab('después llegaron las otras 2', guardapo(1,'{"11":5}')||' '||hay(11),'ok 25');
select billx('b1','B-1','PO-00001',li('{"11":5}'),clock_timestamp()) \g /dev/null
select lab('hace el Bill', hay(11)||' '||coalesce(lle('B-1'),'nada')||' '||marca('b1')||' '||hay(11),'25 nada ok 25');
rollback;
begin;
insert into v select lleg('{"11":3}'); select hace(i,'2 hours') from v \g /dev/null
select po(1,'{"11":3}'), es(i,'po:PO-00001') from v \g /dev/null
select billx('b1','B-1','PO-00001',li('{"11":3}'),now()-interval '1 hour') \g /dev/null
select lab('P.O. y después Bill', hay(11)||' '||coalesce(lle('B-1'),'nada')||' '||marca('b1')||' '||hay(11),'23 nada ok 23');
select lab('corrige en la P.O. que eran 2', guardapo(1,'{"11":2}')||' '||hay(11),'ok 22');
rollback;
\echo == 4. El jefe borra y hace otra con otro número
begin;
insert into v select lleg('{"11":3}'); select hace(i,'3 hours') from v \g /dev/null
select billx('b1','B-1','PO-00001',li('{"11":3,"12":7}'),now()-interval '2 hour'), es(i,'po:PO-00001') from v \g /dev/null
select lab('marcada entera', marca('b1')||' '||hay(11)||' '||hay(12),'ok 23 27');
select billx('b1','B-1','PO-00001',li('{"11":3,"12":7}'),now()-interval '2 hour','void') \g /dev/null
select billx('b9','B-9','PO-00009',li('{"11":3,"12":7}'),clock_timestamp()) \g /dev/null
select lab('vuelve a preguntar', hay(11)||' '||dudas()||' '||marca('b9'),'23 Rimon=PO-00009 Primero dime si esto es lo que trajo Rim');
select lab('es esta', es(i,'po:PO-00009')||' '||hay(11)||' '||hay(12)||' '||coalesce(lle('B-9'),'nada'),'ok 23 27 nada') from v;
select lab('la marca: nada se suma dos veces', marca('b9')||' '||hay(11)||' '||hay(12),'ok 23 27');
rollback;
begin;
insert into v select lleg('{"11":3}'); select hace(i,'2 hours') from v \g /dev/null
select billx('b1','B-1','PO-00001',li('{"11":3}'),now()-interval '1 hour'), es(i,'po:PO-00001') from v \g /dev/null
select lab('se equivocó: no era esa', es(i,null,'soltar')||' '||hay(11)||' '||dudas(),'ok 23 Rimon=PO-00001') from v;
rollback;
\echo == 5. Una compra ya recibida no molesta
begin;
select billx('b1','B-1','PO-00001',li('{"11":3}'),now()-interval '5 hour') \g /dev/null
select lab('recibida antes', marca('b1')||' '||hay(11),'ok 23');
insert into v select lleg('{"11":3}');
select lab('otra llegada del mismo producto', dudas()||' '||hay(11),'nada 26');
rollback;
