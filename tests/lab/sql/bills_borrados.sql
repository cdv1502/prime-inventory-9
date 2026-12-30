-- El jefe borra un Bill en Zoho (caso PO-01395). COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de la primera parte de simple.sql (hasta «== A. Marcar»), el principio de stock.sql (hasta «== 1. Salidas») y sql/2026-12-30_audit_bills_borrados.sql.
create or replace function audit.guardian_desde() returns timestamptz language sql stable as $$select now()-interval '1 day 12 hours'$$;
-- Lectura del stock de Zoho a una hora: guarda el cambio como lo hace la lectura de verdad.
create or replace function public.pon(j jsonb, t timestamptz default now()) returns void language sql as $$
 insert into public.pwc_history(run_id,zoho_id,observed_at,event,before_row,after_row,new_negative,status_changed)
  select gen_random_uuid(),i.zoho_id,t,'change',jsonb_build_object('stock_on_hand',i.stock_on_hand),jsonb_build_object('stock_on_hand',(j->>substr(i.zoho_id,4))::numeric),false,false from public.pwc_items i where j ? substr(i.zoho_id,4);
 update public.pwc_items i set stock_on_hand=coalesce((j->>substr(i.zoho_id,4))::numeric,i.stock_on_hand), synced_at=t;$$;
create or replace function public.difs() returns text language sql as $$select coalesce(string_agg(substr(item_id,4)||':'||trim_scale(dif),',' order by item_id::bigint),'nada') from audit.zoho_dif() where dif<>0$$;
create or replace function public.stk() returns text language sql as $$select md5(string_agg(item_id||hay,'|' order by item_id)) from audit.stock()$$;
create or replace function public.leida() returns void language sql as $$insert into audit.runs(fetched,finished_at) values(1,clock_timestamp())$$;
create or replace function public.ids(sin text default '') returns jsonb language sql as $$select jsonb_agg(doc_id) from audit.docs where kind='bill' and doc_id<>sin$$;
update public.pwc_items set stock_on_hand=case when substr(zoho_id,4)::int<=40 then 20 else 10 end, synced_at=now()-interval '5 hours';
select bill('v1','VIEJO','PO-1','[{"item_id":"1020","name":"ITEM 20","qty":1}]',now()-interval '30 days') \g /dev/null
select bill('b1','finshed','PO-2','[{"item_id":"1001","name":"ITEM 1","qty":10},{"item_id":"1002","name":"ITEM 2","qty":2},{"item_id":"1003","name":"ITEM 3","qty":1}]',now()-interval '4 hours') \g /dev/null
select bill('b2','OTRO','PO-3','[{"item_id":"1004","name":"ITEM 4","qty":5}]',now()-interval '4 hours') \g /dev/null
select bill('b3','B3','PO-4','[{"item_id":"1005","name":"ITEM 5","qty":7},{"item_id":"1006","name":"ITEM 6","qty":3}]',now()-interval '4 hours') \g /dev/null
update audit.docs set observed_at=now()-interval '4 hours' where kind='bill';
select pon('{"1":30,"2":22,"3":21,"4":25,"5":27,"6":23}',now()-interval '3 hours') \g /dev/null
select leida() \g /dev/null
create temp table s0 as select stk() s, (select md5(string_agg(l::text,'' order by l::text)) from pi9.lines l) l;
select lab('antes: todo cuadra', difs(),'nada');

\echo == 1. Qué Bills se preguntan
select lab('vinieron todos: ninguno', audit_gone_bill('lista',jsonb_build_object('ids',ids()))::text,'[]');
select lab('falta uno: ese', audit_gone_bill('lista',jsonb_build_object('ids',ids('b1'),'desde',now()-interval '10 days'))::text,'["b1"]');
select lab('el viejo no cabe en la lista: no se pregunta', audit_gone_bill('lista',jsonb_build_object('ids','["b1","b2","b3"]'::jsonb,'desde',now()-interval '10 days'))::text,'[]');
select lab('si la lista venía completa, el viejo sí', audit_gone_bill('lista','{"ids":["b1","b2","b3"]}')::text,'["v1"]');
select lab('lista vacía (Zoho falló): ninguno', audit_gone_bill('lista','{"ids":[]}')::text,'[]');
select lab('Zoho dice que existe: no cambia nada', (audit_gone_bill('resultado','{"id":"b1","existe":true}')->>'borrada')||difs(),null);
select lab('sin respuesta clara: tampoco', (audit_gone_bill('resultado','{"id":"b1"}')->>'ok')||' '||(select status from audit.docs where doc_id='b1'),'true open');
select lab('desconocido', audit_gone_bill('resultado','{"id":"zz","existe":false}')->>'ok','false');

\echo == 2. Zoho ya había bajado el stock (así pasó hoy)
update audit.docs set gone_checked_at=now()-interval '2 hours' where kind='bill';
select pon('{"1":20,"2":20,"3":18}',now()-interval '1 hour') \g /dev/null
select leida() \g /dev/null
select lab('el error: diferencias falsas', difs(),'1:-10,2:-2,3:-3');
select lab('y preguntaba por 3 productos', (select sum((x->>'sin_decidir')::int)::text from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'item_ref' in ('I1','I2','I3')),'3');
select lab('se marca borrado', audit_gone_bill('resultado','{"id":"b1","existe":false}')::text,'{"ok": true, "borrada": "finshed", "eventos": 3}');
select lab('solo queda la diferencia de verdad (2 de ITEM 3)', difs(),'3:-2');
select lab('ya no sale en «En Zoho pero no ha llegado»', lle('finshed'),null);
select lab('el Guardián no lo acusa', (select count(*)::text from audit.guardian_casos() where doc_id='b1'),'0');
select lab('y en el resumen sale borrado, en 0', (select concat_ws(' ',x->>'borrada',x->>'v',x->>'cajas') from jsonb_array_elements(audit_guardian('ver')->'movs') x where x->>'doc_id'='b1'),'true bien 0');
select lab('ya no pregunta por esos productos', (select sum((x->>'sin_decidir')::int)::text from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'item_ref' in ('I1','I2','I3')),'0');
select lab('cuadre del conteo', (select string_agg(item_ref||' '||estado,',' order by item_ref) from audit.cuadre_items((select id from pi9.campaigns where mode='official')) where item_ref in ('I1','I2')),'I1 ok,I2 ok');
select lab('otra vez: no repite', audit_gone_bill('resultado','{"id":"b1","existe":false}')::text||(select count(*) from audit.doc_events where doc_id='b1' and change='borrada'),'{"ok": true}3');
select lab('ya no se vuelve a preguntar', audit_gone_bill('lista',jsonb_build_object('ids',ids('b1'),'desde',now()-interval '10 days'))::text,'[]');

\echo == 3. Se ve borrado antes de leer el stock
select audit_gone_bill('lista',jsonb_build_object('ids',ids())) \g /dev/null
select audit_gone_bill('resultado','{"id":"b2","existe":false}') \g /dev/null
select leida() \g /dev/null
select lab('sin diferencia falsa mientras tanto', difs(),'3:-2');
select pon('{"4":20}',now()+interval '10 minutes') \g /dev/null
select leida() \g /dev/null
select lab('ni después de leer', difs(),'3:-2');

\echo == 4. Él ya había dicho que llegó
select audit_write('despacho','{"kind":"bill","doc_id":"b3","estado":"completo","lineas":[{"item_id":"1005","salio":7},{"item_id":"1006","salio":3}]}') \g /dev/null
select lab('suma lo que llegó', hay(5)||' '||hay(6),'27 23');
create temp table s1 as select stk() s;
select audit_gone_bill('resultado','{"id":"b3","existe":false}') \g /dev/null
select lab('las cajas siguen aquí', hay(5)||' '||hay(6)||' '||(stk()=(select s from s1)),'27 23 true');

\echo == 5. Nada más cambia
delete from audit.dispatch where doc_id='b3';
select lab('nuestro stock y el conteo, iguales', (stk()=(select s from s0))||' '||((select l from s0)=(select md5(string_agg(l::text,'' order by l::text)) from pi9.lines l)),'true true');
set role authenticated;
select lab('desde la página no se puede llamar', falla('select audit_gone_bill(''lista'',''{}'')'),'permission denied for function audit_gone_bill');
reset role;
