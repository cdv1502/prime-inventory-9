-- Pruebas de las reglas SQL en una COPIA LOCAL (nunca en Supabase). Datos inventados. Ver tests/lab/README.md
\set ON_ERROR_STOP 0
\set QUIET 1
set client_min_messages=warning; set search_path=public;
create or replace function public.lab(n text, got text, want text) returns text language sql as $$select case when got is not distinct from want then 'PASS ' else 'FAIL ' end||n||'  -> '||coalesce(got,'null')||case when got is not distinct from want then '' else '  (correcto: '||want||')' end$$;
set lab.uid='00000000-0000-0000-0000-000000000001';
insert into pi9.members(user_id,display_name,role) values ('00000000-0000-0000-0000-000000000001','Titular','owner'),('00000000-0000-0000-0000-000000000002','Contador','counter');
insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status)
 select '100'||g,'S'||g,'ITEM '||g,'MC',10,now()-interval '3 days','active' from generate_series(1,20) g;
insert into pi9.items(item_ref,zoho_id,sku,name,kind,count_unit,source) select 'I'||g,'100'||g,'S'||g,'ITEM '||g,'eligible','MC','x' from generate_series(1,18) g;
select pi9('open','{"name":"Of","mode":"official"}') \g /dev/null
create or replace function public.cuenta(r text,q int,t timestamptz) returns void language sql as $$insert into pi9.entries(id,campaign_id,item_ref,user_id,device,op,qty,unit,client_at,server_at) select gen_random_uuid(),id,r,'00000000-0000-0000-0000-000000000001','LAB',case when q=0 then 'zero' else 'count' end,q,'MC',t,t from pi9.campaigns where status='open' $$;
create or replace function public.fact(id text,num text,so text,creado timestamptz,lin jsonb,st text default 'sent') returns void language sql as $$
 select audit_sync('ingest',jsonb_build_object('kind','inv','doc',jsonb_build_object('id',id,'number',num,'status',st,'party','X','date',current_date,'refs',so,'created',creado,'modified',creado),'lines',lin));
 select audit_sync('run','{"fetched":1}');$$;
create or replace function public.orden(id text,num text,lin jsonb,st text default 'draft',inv text default 'not_invoiced') returns void language sql as $$
 select audit_so('save',jsonb_build_object('sos',jsonb_build_array(jsonb_build_object('id',id,'number',num,'date',current_date,'status',st,'invoiced',inv,'customer','CLIENTE '||id,'created',now()-interval '2 days','modified',now()-interval '1 day'))));
 select audit_so('lines',jsonb_build_object('id',id,'lines',lin,'modified',now()-interval '1 day'));$$;
\pset tuples_only on
\pset format unaligned

-- 1. salió antes de contar, factura después: 10 en Zoho, salieron 3, conté 7, factura -3
select orden('s1','SO-09001','[{"item_id":"1001","name":"ITEM 1","qty":3,"qty_inv":0}]') \g /dev/null
select audit_ordenes('marcar','{"so_id":"s1","lineas":[]}') \g /dev/null
update audit.so_marca set marked_at=now()-interval '5 hours' where number='SO-09001';
select cuenta('I1',7,now()-interval '3 hours') \g /dev/null
select fact('f1','INV-1','SO-09001',now()-interval '1 hour','[{"item_id":"1001","name":"ITEM 1","qty":3}]') \g /dev/null
update pwc_items set stock_on_hand=7,synced_at=now() where zoho_id='1001';
select lab('1a marcada ANTES de contar: ajuste a Zoho', x->>'diferencia','0') from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'item_ref'='I1';
-- 1b sin marca
select cuenta('I2',7,now()-interval '3 hours') \g /dev/null
select fact('f2','INV-2','SO-09002',now()-interval '1 hour','[{"item_id":"1002","name":"ITEM 2","qty":3}]') \g /dev/null
select lab('1b sin marca: debe preguntar', x->>'sin_decidir','1') from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'item_ref'='I2';
-- 1c salida real después: conté 10, factura -3 -> no preguntar
select cuenta('I3',10,now()-interval '3 hours') \g /dev/null
select fact('f3','INV-3','SO-09003',now()-interval '1 hour','[{"item_id":"1003","name":"ITEM 3","qty":3}]') \g /dev/null
select lab('1c conteo exacto: no pregunta', (x->>'sin_decidir')||'/'||(x->>'diferencia'),'0/0') from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'item_ref'='I3';
-- 3 busqueda recorta
select orden('s3','SO-09010','[{"item_id":"1004","name":"ITEM 4","qty":2,"qty_inv":0},{"item_id":"1005","name":"ITEM 5","qty":2,"qty_inv":0}]') \g /dev/null
select lab('3 buscar producto muestra orden completa', jsonb_array_length(audit_ordenes('lista','{"q":"ITEM 4"}')->0->'lineas')::text,'2');
-- 4 repetido
select orden('s4','SO-09011','[{"item_id":"1006","name":"ITEM 6","qty":2,"qty_inv":0},{"item_id":"1006","name":"ITEM 6","qty":3,"qty_inv":0}]') \g /dev/null
select audit_ordenes('marcar','{"so_id":"s4","lineas":[]}')->>'estado' \g /dev/null
select fact('f4','INV-4','SO-09011',now(),'[{"item_id":"1006","name":"ITEM 6","qty":2},{"item_id":"1006","name":"ITEM 6","qty":3}]') \g /dev/null
select lab('4 producto en dos lineas, salió completo', estado,'completo') from audit.dispatch where doc_id='f4';
-- 4b reparto de faltante
select orden('s4b','SO-09012','[{"item_id":"1006","name":"ITEM 6","qty":2,"qty_inv":0},{"item_id":"1006","name":"ITEM 6","qty":3,"qty_inv":0}]') \g /dev/null
select audit_ordenes('marcar','{"so_id":"s4b","lineas":[{"item_id":"1006","salio":4}]}') \g /dev/null
select fact('f4b','INV-4B','SO-09012',now(),'[{"item_id":"1006","name":"ITEM 6","qty":5}]') \g /dev/null
select lab('4b dos lineas, salieron 4 de 5', lineas->0->>'salio','4') from audit.dispatch where doc_id='f4b';
-- 5 extra
select orden('s5','SO-09013','[{"item_id":"1007","name":"ITEM 7","qty":2,"qty_inv":0}]') \g /dev/null
select audit_ordenes('marcar','{"so_id":"s5","lineas":[]}') \g /dev/null
select audit_extras('agregar','{"kind":"so","number":"SO-09013","item_id":"1007","qty":1}') \g /dev/null
select fact('f5','INV-5','SO-09013',now(),'[{"item_id":"1007","name":"ITEM 7","qty":3}]') \g /dev/null
select lab('5 extra +1 y el jefe lo factura', count(*)::text,'0') from audit.v_despacho_vs_zoho where doc_id='f5' and zoho_qty<>salio;
-- 6 parcial
select fact('f6','INV-6','SO-09014',now()-interval '2 days','[{"item_id":"1008","name":"ITEM 8","qty":4}]') \g /dev/null
select orden('s6','SO-09014','[{"item_id":"1008","name":"ITEM 8","qty":10,"qty_inv":4}]','confirmed','partially_invoiced') \g /dev/null
insert into audit.evidence(kind,doc_id,number,path) values('so','s6','SO-09014','so/6/1.jpg');
select audit_ordenes('marcar','{"so_id":"s6","lineas":[{"item_id":"1008","salio":0}]}') \g /dev/null
select lab('6 facturada en parte: la marca no va a la factura vieja', count(*)::text,'0') from audit.dispatch where doc_id='f6';
select fact('f6b','INV-6B','SO-09014',now()+interval '1 hour','[{"item_id":"1008","name":"ITEM 8","qty":6}]') \g /dev/null
select lab('6b llega a la factura nueva', (select lineas->0->>'salio' from audit.dispatch where doc_id='f6b')||'/'||(select doc_id from audit.evidence where path='so/6/1.jpg'),'0/f6b');

-- 7. SO-09024 (caso real, con números de prueba): salió antes de contar, el jefe la factura mañana.
select orden('k','SO-09024','[{"item_id":"1009","name":"ITEM 9","qty":1,"qty_inv":0},{"item_id":"10010","name":"ITEM 10","qty":2,"qty_inv":0},{"item_id":"10011","name":"ITEM 11","qty":3,"qty_inv":0}]') \g /dev/null
select audit_ordenes('marcar','{"so_id":"k","lineas":[{"item_id":"1009","salio":0},{"item_id":"10010","salio":1}]}') \g /dev/null
select audit_extras('agregar','{"kind":"so","number":"SO-09024","item_id":"10012","qty":1}') \g /dev/null
update audit.so_marca set marked_at=now()-interval '5 hours' where number='SO-09024'; update audit.extras set created_at=now()-interval '5 hours' where number='SO-09024';
select cuenta('I9',10,now()-interval '3 hours'), cuenta('I10',9,now()-interval '3 hours'), cuenta('I11',7,now()-interval '3 hours'), cuenta('I12',9,now()-interval '3 hours') \g /dev/null
select lab('7a antes de la factura avisa de lo que falta facturar', string_agg((x->>'name')||' '||(x->>'diferencia')||' de '||(x->>'pendiente'),', ' order by x->>'name'),'ITEM 10 -1 de 2, ITEM 11 -3 de 3') from jsonb_array_elements(audit_conteo('estado')->'por_facturar') x;
select fact('k1','INV-K','SO-09024',now()-interval '1 hour','[{"item_id":"1009","name":"ITEM 9","qty":1},{"item_id":"10010","name":"ITEM 10","qty":2},{"item_id":"10011","name":"ITEM 11","qty":3},{"item_id":"10012","name":"ITEM 12","qty":1}]') \g /dev/null
select lab('7b ajuste correcto por producto', string_agg((x->>'name')||' '||(x->>'diferencia')||'/'||(x->>'sin_decidir'),', ' order by x->>'name'),'ITEM 10 1/0, ITEM 11 0/0, ITEM 12 0/0, ITEM 9 1/0') from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'name' in ('ITEM 9','ITEM 10','ITEM 11','ITEM 12');
select lab('7c no cuadra solo lo que de verdad no salió', string_agg(name||' '||zoho_qty||'>'||salio,', ' order by name),'ITEM 10 2>1, ITEM 9 1>0') from audit.v_despacho_vs_zoho where doc_id='k1' and zoho_qty<>salio;
update pwc_items set stock_on_hand=case zoho_id when '1009' then 9 when '10010' then 8 when '10011' then 7 when '10012' then 9 end,synced_at=now() where zoho_id in('1009','10010','10011','10012');
select lab('7d aviso ¿Zoho cuadra? dice lo mismo', string_agg(name||' '||estado||' '||dif,', ' order by name),'ITEM 10 surplus 1, ITEM 11 ok 0, ITEM 12 ok 0, ITEM 9 surplus 1') from audit.cuadre_items((select id from pi9.campaigns where status='open')) where name in ('ITEM 9','ITEM 10','ITEM 11','ITEM 12');
-- 8. extra puesto en una factura ya marcada
select fact('f8','INV-8','x',now()-interval '1 day','[{"item_id":"10013","name":"ITEM 13","qty":2}]') \g /dev/null
insert into audit.dispatch(kind,doc_id,number,estado,lineas,marked_at) values('inv','f8','INV-8','completo','[{"item_id":"10013","name":"ITEM 13","facturado":2,"salio":2}]',now()-interval '2 hours');
select audit_extras('agregar','{"kind":"inv","number":"INV-8","item_id":"10013","qty":2}'), audit_extras('agregar','{"kind":"inv","number":"INV-8","item_id":"10014","qty":1}') \g /dev/null
select audit_sync('ingest','{"kind":"inv","doc":{"id":"f8","number":"INV-8","status":"sent","party":"X","refs":"x"},"lines":[{"item_id":"10013","name":"ITEM 13","qty":5},{"item_id":"10014","name":"ITEM 14","qty":1}]}'::jsonb||jsonb_build_object('doc',jsonb_build_object('id','f8','number','INV-8','status','sent','refs','x','modified',now(),'created',now()-interval '1 day'))) \g /dev/null
select lab('8 extras en factura: solo queda la caja que nadie marcó', string_agg(name||' '||zoho_qty||'>'||salio,', '),'ITEM 13 5>4') from audit.v_despacho_vs_zoho where doc_id='f8' and zoho_qty<>salio;
-- 10. sin internet: contó a las 10, subió a las 3, la factura entró en medio
insert into pi9.entries(id,campaign_id,item_ref,user_id,device,op,qty,unit,client_at,server_at) select gen_random_uuid(),id,'I15','00000000-0000-0000-0000-000000000002','S23','count',10,'MC',now()-interval '5 hours',now()-interval '1 minute' from pi9.campaigns where status='open';
select fact('f10','INV-10','x',now()-interval '2 hours','[{"item_id":"10015","name":"ITEM 15","qty":3}]') \g /dev/null
select lab('10 conteo sin internet: pregunta', x->>'sin_decidir','1') from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'name'='ITEM 15';
-- 11. varias facturas después de contar: solo pregunta por las que caben en lo que falta
select cuenta('I16',8,now()-interval '3 hours') \g /dev/null
select fact('f11','INV-11','x',now()-interval '2 hours','[{"item_id":"10016","name":"ITEM 16","qty":5}]') \g /dev/null
select fact('f12','INV-12','x',now()-interval '1 hours','[{"item_id":"10016","name":"ITEM 16","qty":2}]') \g /dev/null
select lab('11 pregunta solo por INV-12', (select string_agg(m->>'number',',') from jsonb_array_elements(x->'movs') m where m->>'sugerido'='dudoso'),'INV-12') from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'name'='ITEM 16';
-- 12. contador no ve cosas de titular
set lab.uid='00000000-0000-0000-0000-000000000002';
do $$ begin perform pi9('report','{}'); raise warning 'FAIL 12 el contador ve el informe'; exception when others then raise warning '% 12 contador sin informe -> %',case when sqlerrm='SOLO_TITULAR' then 'PASS' else 'FAIL' end,sqlerrm; end $$;
do $$ begin perform audit_conteo('estado','{}'); raise warning 'FAIL 12b'; exception when others then raise warning 'PASS 12b contador sin Audit -> %',sqlerrm; end $$;
set lab.uid='00000000-0000-0000-0000-000000000001';
-- 9 producto en Zoho fuera de la lista
do $$ begin perform pi9('new_item','{"name":"ITEM 19","unit":"MC"}'); raise warning 'PASS 9 item fuera de lista se puede agregar'; exception when others then raise warning 'FAIL 9 item en Zoho fuera de la lista no se puede contar -> %',sqlerrm; end $$;
select lab('9b queda contable con su stock de Zoho', x->>'cat'||'/'||(x->>'zoho')||'/'||(x->>'kind'),'UNCOUNTED/10/eligible') from jsonb_array_elements(pi9('report','{}')->'rows') x where x->>'name'='ITEM 19';
do $$ begin update pi9.cut set zoho_stock=99 where name='ITEM 20'; raise warning 'FAIL 9c se pudo cambiar el corte'; exception when others then raise warning 'PASS 9c el corte sigue protegido -> %',sqlerrm; end $$;
do $$ begin update pi9.cut set kind='eligible',count_unit='MC',zoho_stock=99 where name='ITEM 20'; raise warning 'FAIL 9d'; exception when others then raise warning 'PASS 9d -> %',sqlerrm; end $$;
-- 2 cierre
select pi9('close',jsonb_build_object('confirm',id)) from pi9.campaigns where status='open' \g /dev/null
do $$ begin perform pi9('report','{}'); raise warning 'PASS 2 informe despues de cerrar'; exception when others then raise warning 'FAIL 2 informe despues de cerrar -> %',sqlerrm; end $$;
do $$ begin perform pi9('export','{}'); raise warning 'PASS 2b respaldo despues de cerrar'; exception when others then raise warning 'FAIL 2b respaldo despues de cerrar -> %',sqlerrm; end $$;
select lab('2c el informe cerrado trae los conteos', (count(*) filter (where x->>'counted' is not null))::text,(select count(distinct item_ref)::text from pi9.entries)) from jsonb_array_elements(pi9('report','{}')->'rows') x;
select fact('f20','INV-20','x',now()+interval '1 hour','[{"item_id":"1003","name":"ITEM 3","qty":1}]') \g /dev/null
select lab('2d factura después de cerrar también se ve', jsonb_array_length(x->'movs')::text,'2') from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'item_ref'='I3';
do $$ begin perform pi9('push','{"entries":[]}'); raise warning 'FAIL 2e se puede contar cerrado'; exception when others then raise warning 'PASS 2e cerrada no acepta conteos -> %',sqlerrm; end $$;
