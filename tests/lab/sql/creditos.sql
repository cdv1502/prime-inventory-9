-- Créditos de Zoho: «¿Regresó la mercancía?» (caso CN-1029). COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de la primera parte de simple.sql (hasta «== A. Marcar»), el principio de stock.sql (hasta «== 1. Salidas») y sql/2026-12-30_audit_creditos.sql.
create or replace function audit.guardian_desde() returns timestamptz language sql stable as $$select now()-interval '1 day 12 hours'$$;
create or replace function public.pon(j jsonb) returns void language sql as $$update public.pwc_items i set stock_on_hand=(j->>substr(i.zoho_id,4))::numeric, synced_at=now()+interval '1 hour' where j ? substr(i.zoho_id,4)$$;
create or replace function public.cn(id text,num text,lin jsonb,creado timestamptz default now()-interval '1 hour',st text default 'open',modif timestamptz default null,quien text default 'CLIENTE') returns void language plpgsql as $$begin drop table if exists _new;
 perform audit_sync('ingest',jsonb_build_object('kind','cn','doc',jsonb_build_object('id',id,'number',num,'status',st,'party',quien,'date',current_date,'created',creado,'modified',coalesce(modif,creado)),'lines',lin)); end$$;
create or replace function public.casos(t text default null) returns text language sql as $$select coalesce(string_agg(c.tipo||' '||coalesce(c.number,'')||coalesce(' '||(c.extra->>'estado'),'')||' '||(select string_agg(substr(y->>'item_id',4)||':'||coalesce(trim_scale((y->>'dif')::numeric)::text,'-'),',' order by (y->>'item_id')::bigint) from jsonb_array_elements(c.lineas) y),' | ' order by c.tipo,c.number,c.lineas::text),'nada') from audit.guardian_casos() c where t is null or c.tipo=t$$;
create or replace function public.difs() returns text language sql as $$select coalesce(string_agg(substr(item_id,4)||':'||trim_scale(dif),',' order by item_id::bigint),'nada') from audit.zoho_dif() where dif<>0$$;
-- dev(crédito, {"1":3} = lo que volvió): lo que manda la página.
create or replace function public.dev(d text, v jsonb default '{}', lle text default null) returns text language plpgsql as $$declare r jsonb; begin
 r:=audit_devolucion('responder',jsonb_build_object('doc_id',d,'llegada',lle,'lineas',(select jsonb_agg(jsonb_build_object('item_id',item_id,'qty',qty-cubre,'vuelve',coalesce((v->>substr(item_id,4))::numeric,0))) from audit.creditos() where doc_id=d and qty>cubre)));
 return coalesce('pregunta '||(r->'pregunta'->0->>'quien')||' '||(r->'pregunta'->0->'lineas'->0->>'qty'),'ok'); exception when others then return sqlerrm; end$$;
create or replace function public.deshaz(d text) returns text language plpgsql as $$begin perform audit_devolucion('deshacer',jsonb_build_object('doc_id',d)); return 'ok'; exception when others then return sqlerrm; end$$;
create or replace function public.lleg(l jsonb, q text default 'Rimon') returns bigint language sql as $$select (audit_llegada('guardar', jsonb_build_object('req',gen_random_uuid(),'quien',q,'lineas',li(l)))->'llegadas'->0->>'id')::bigint$$;
create or replace function public.lls() returns text language sql as $$select coalesce(string_agg(l.quien||' '||(select string_agg(substr(y->>'item_id',4)||':'||(y->>'qty'),',') from jsonb_array_elements(l.lineas) y),' | ' order by l.id),'nada') from audit.llegada l where borrada_at is null$$;
update public.pwc_items set stock_on_hand=case when substr(zoho_id,4)::int<=40 then 20 else 10 end, synced_at=now()+interval '1 hour';
insert into audit.runs(fetched,finished_at) values(1,now());
create temp table s0 as select (select md5(string_agg(l::text,'' order by l::text)) from pi9.lines l) l,(select md5(string_agg(d::text,'' order by d::text)) from audit.dispatch d) d;
create temp table c0 as select audit_conteo('estado')->'pendientes' p;
select lab('sin créditos: nada', casos()||' '||difs()||' '||audit_devolucion('lista')::text,'nada nada []');

\echo == 1. Llega el crédito
insert into public.pwc_runs(id,started,finished,state) values('00000000-0000-0000-0000-0000000000b1',now()-interval '2 hours',now()-interval '119 minutes','ok'),('00000000-0000-0000-0000-0000000000b2',now()-interval '30 minutes',now()-interval '29 minutes','ok');
insert into public.pwc_history(run_id,zoho_id,observed_at,event,before_row,after_row,new_negative,status_changed) select '00000000-0000-0000-0000-0000000000b2','100'||i,now()-interval '29 minutes','change',jsonb_build_object('stock_on_hand',20),jsonb_build_object('stock_on_hand',20+q),false,false from (values(1,3),(2,1)) z(i,q);
select pon('{"1":23,"2":21}') \g /dev/null
select lab('antes de leerlo: el Guardián no sabe por qué', casos('suelto'),'suelto  2:1 | suelto  1:3');
select cn('c1','CN-1',li('{"1":3,"2":1}')) \g /dev/null
select lab('leído: pregunta, y ya no sale como «no sé por qué»', casos(),'credito CN-1 pend 1:3,2:1');
select lab('nuestro stock no se mueve solo', hay(1)||' '||hay(2),'20 20');
select lab('mientras no conteste no es un error de Zoho', difs(),'nada');
select lab('ni entra al informe', (audit_informe()->'stock')::text||(audit_informe()->'raras')::text,'[][]');
select lab('en el resumen es raro', (select x->>'v'||' '||(x->>'cajas') from jsonb_array_elements(audit_guardian('ver')->'movs') x where x->>'number'='CN-1'),'raro 4');
select lab('el conteo oficial no pregunta nada nuevo', (audit_conteo('estado')->'pendientes')::text,(select p::text from c0));

\echo == 2. No regresó
select lab('No', dev('c1'),'ok');
select lab('nuestro stock igual, Zoho tiene de más', hay(1)||' '||difs(),'20 1:3,2:1');
select lab('el Guardián dice por qué', casos(),'credito CN-1 no 1:3,2:1');
select lab('entra al informe y al ajuste, con el número', (select string_agg(concat_ws(' ',x->>'item_id',x->>'cambio',x->>'motivo',x->>'number'),', ' order by x->>'item_id') from jsonb_array_elements(audit_informe()->'stock') x)||' '||(audit_informe()->'raras')::text,'1001 -3 credito CN-1, 1002 -1 credito CN-1 []');
select lab('el archivo explica', audit_ajuste('crear','{"items":["1001","1002"]}')->>'descripcion','CN-1 (goods did not come back): ITEM 1 -3, ITEM 2 -1');
select lab('sin cantidades', falla($$select audit_devolucion('responder','{"doc_id":"c1"}')$$),'Faltan las cantidades.');
select lab('contestar dos veces no se puede', dev('c1','{"1":3}'),'Este crédito ya se contestó o ya no está en Zoho.');
begin; select pon('{"1":20,"2":20}') \g /dev/null
select lab('el jefe aplicó el ajuste: ya no sale', casos()||' '||difs(),'nada nada'); rollback;
select lab('deshacer', deshaz('c1')||' '||casos(),'ok credito CN-1 pend 1:3,2:1');
select lab('deshacer otra vez', deshaz('c1'),'Ya estaba deshecho.');

\echo == 3. Sí regresó, o solo una parte
select lab('Sí', dev('c1','{"1":3,"2":1}')||' '||hay(1)||' '||hay(2)||' '||difs()||' '||casos(),'ok 23 21 nada nada');
select lab('de dónde sale el número', (select movs->0->>'number'||' '||(movs->0->>'tipo') from audit.stock() where item_id='1001'),'CN-1 llego');
select lab('sale en lo contestado', (select x->>'number'||' '||(x->'lineas'->0->>'vuelve') from jsonb_array_elements(audit_devolucion('lista')) x),'CN-1 3');
select deshaz('c1') \g /dev/null
select lab('deshacer la quita', hay(1),'20');
select lab('volvieron 2 de 3 y 0 de 1', dev('c1','{"1":2}')||' '||hay(1)||' '||hay(2)||' '||difs()||' '||casos(),'ok 22 20 1:1,2:1 credito CN-1 no 1:1,2:1');
select deshaz('c1') \g /dev/null
select lab('más de las del crédito', dev('c1','{"1":4}'),'No pueden volver más cajas de las que dice el crédito.');
select lab('la pantalla tenía otras cantidades', falla($$select audit_devolucion('responder','{"doc_id":"c1","lineas":[{"item_id":"1001","qty":2,"vuelve":2},{"item_id":"1002","qty":1,"vuelve":1}]}')$$),'El jefe cambió este crédito. Ábrelo otra vez.');

\echo == 4. El jefe cambia el crédito
select dev('c1','{"1":3,"2":1}') \g /dev/null
select cn('c1','CN-1',li('{"1":3,"2":1}'),now()-interval '1 hour','closed',now()-interval '5 minutes') \g /dev/null
select lab('lo aplicó a una factura (closed): no cambia nada', casos()||' '||hay(1)||' '||difs(),'nada 23 nada');
select cn('c1','CN-1',li('{"1":5,"2":1}'),now()-interval '1 hour','closed',now()-interval '4 minutes') \g /dev/null
select pon('{"1":25}') \g /dev/null
select lab('subió 2 cajas: vuelve a preguntar solo por ellas', casos()||' '||hay(1)||' '||difs(),'credito CN-1 pend 1:2 23 nada');
select lab('contesta otra vez, con el total', dev('c1','{"1":5,"2":1}')||' '||hay(1)||' '||casos(),'ok 25 nada');
select cn('c1','CN-1',li('{"1":5,"2":1}'),now()-interval '1 hour','void',now()-interval '3 minutes') \g /dev/null
select pon('{"1":20,"2":20}') \g /dev/null
select lab('lo anuló, pero la mercancía sí volvió', casos()||' '||hay(1)||' '||difs(),'credito CN-1 borrado 1:-5,2:-1 25 1:-5,2:-1');
select deshaz('c1') \g /dev/null
select lab('anulado y sin respuesta: no pregunta', casos()||' '||difs(),'nada nada');

\echo == 5. Lo que no se pregunta
select cn('c2','CN-2','[{"item_id":"","name":"","qty":2}]') \g /dev/null
select cn('c3','CN-3',li('{"3":2}'),now()-interval '1 hour','draft') \g /dev/null
select cn('c4','CN-4',li('{"3":2}'),now()-interval '5 days') \g /dev/null
select lab('solo dinero, en Draft, o de antes del conteo', casos()||' '||difs(),'nada nada');
select fact('f1','INV-F1',null,now()-interval '5 hours',li('{"5":10,"6":4}')) \g /dev/null
select audit_simple('guardar',pantalla('f1','{"5":7}')) \g /dev/null
select pon('{"5":10,"6":16}') \g /dev/null
select lab('la factura dice 10 y salieron 7', hay(5)||' '||difs(),'13 5:-3');
select cn('c5','CN-5',li('{"5":3}')) \g /dev/null
select pon('{"5":13}') \g /dev/null
select lab('el crédito corrige esa factura: no pregunta y todo cuadra', casos()||' '||hay(5)||' '||difs(),'nada 13 nada');
select lab('…y dice por qué', (select x->'lineas'->0->>'cubre' from jsonb_array_elements(audit_devolucion('lista')) x where x->>'number'='CN-5'),'3');
select cn('c6','CN-6',li('{"5":2}'),now()-interval '30 minutes') \g /dev/null
select pon('{"5":15}') \g /dev/null
select lab('otro crédito del mismo cliente: ese sí se pregunta', casos()||' '||difs(),'credito CN-6 pend 5:2 nada');
select cn('c7','CN-7',li('{"6":1}'),now()-interval '1 hour','open',null,'OTRO') \g /dev/null
select pon('{"6":17}') \g /dev/null
select lab('de otro cliente: se pregunta', casos(),'credito CN-6 pend 5:2 | credito CN-7 pend 6:1');
select dev('c6','{"5":2}'),dev('c7','{"6":1}') \g /dev/null
select lab('todo cuadra', casos()||' '||hay(5)||' '||hay(6)||' '||difs(),'nada 15 17 nada');

\echo == 6. Ya estaba anotado en «Llegó sin P.O.»
select lleg('{"11":3,"12":2}') \g /dev/null
select cn('d1','CN-11',li('{"11":3}')) \g /dev/null
select pon('{"11":23}') \g /dev/null
select lab('avisa antes de sumar', dev('d1','{"11":3}')||' '||hay(11),'pregunta Rimon 3 23');
select lab('si dice No, no hay nada que juntar', dev('d1')||' '||deshaz('d1'),'ok ok');
select lab('es lo mismo: una sola vez', dev('d1','{"11":3}','misma')||' '||hay(11)||' '||hay(12)||' '||lls()||' '||coalesce(nullif(difs(),'nada'),'-'),'ok 23 22 Rimon 12:2 -');
select lab('deshacer la devuelve', deshaz('d1')||' '||lls()||' '||hay(11),'ok Rimon 11:3,12:2 23');
select lab('es otra cosa: suman las dos', dev('d1','{"11":3}','otra')||' '||hay(11),'ok 26');
select deshaz('d1') \g /dev/null
select dev('d1','{"11":3}','misma') \g /dev/null
select audit_llegada('guardar',(select jsonb_build_object('req',req,'id',id,'rev',rev,'quien',quien,'lineas',li('{"12":1}')) from audit.llegada)) \g /dev/null
select lab('si esa llegada cambió después, no se deshace a ciegas', deshaz('d1')||' '||hay(11)||' '||hay(12),'La llegada sin P.O. que juntaste con este crédito cambió después. Corrígela primero ahí. 23 21');
select lab('al revés: «Llegó sin P.O.» sabe que ya regresó', (audit_devolucion('choca','{"items":["10011","10030"]}')->0->>'number')||' '||jsonb_array_length(audit_devolucion('choca','{"items":["10030"]}')),'CN-11 0');
update audit.llegada set borrada_at=now();
select lleg('{"13":2}') \g /dev/null
select cn('d2','CN-12',li('{"13":2}')) \g /dev/null
select pon('{"13":22}') \g /dev/null
select lab('si trajo solo eso, la llegada desaparece', dev('d2','{"13":2}','misma')||' '||lls()||' '||hay(13)||' '||deshaz('d2')||' '||lls(),'ok nada 22 ok Rimon 13:2');

\echo == 7. La lectura
select audit_cn('lista',jsonb_build_object('docs',jsonb_build_array(jsonb_build_object('id','n1','modified',now(),'created',now()),jsonb_build_object('id','n2','modified',now(),'created',now()-interval '9 days'))||(select jsonb_agg(jsonb_build_object('id',doc_id,'modified',zoho_modified,'created',zoho_created)) from audit.docs where kind='cn'))) \g /dev/null
select lab('solo encola los de después del conteo', (select string_agg(doc_id,',') from audit.queue where kind='cn'),'n1');
select lab('lista vacía: nada', audit_cn('lista','{"docs":[]}')::text,'[]');
select lab('falta uno: ese se pregunta', audit_cn('lista',(select jsonb_build_object('docs',jsonb_agg(jsonb_build_object('id',doc_id,'modified',zoho_modified,'created',zoho_created))) from audit.docs where kind='cn' and doc_id<>'d2'))::text,'["d2"]');
select lab('existe: no cambia', (audit_cn('resultado','{"id":"d2","existe":true}')->>'borrado')||'',null);
select pon('{"13":20}') \g /dev/null
select lab('borrado: deja de contar', (audit_cn('resultado','{"id":"d2","existe":false}')->>'borrado')||' '||casos('credito'),'CN-12 nada');
set role authenticated;
select lab('la página no puede usar la de la lectura', falla('select audit_cn(''lista'',''{}'')'),'permission denied for function audit_cn');
select lab('ni leer la tabla', falla('select * from audit.devolucion'),'permission denied for schema audit');
reset role;
set lab.uid='00000000-0000-0000-0000-000000000002';
select lab('solo el titular', falla('select audit_devolucion(''lista'')'),'Solo el titular puede ver la auditoría');
set lab.uid='00000000-0000-0000-0000-000000000001';
select lab('conteo intacto', ((select l from s0)=(select md5(string_agg(l::text,'' order by l::text)) from pi9.lines l))::text,'true');
