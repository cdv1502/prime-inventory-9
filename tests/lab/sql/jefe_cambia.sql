-- El jefe cambia, agrega, quita o rehace facturas ya marcadas. En una COPIA LOCAL, nunca en Supabase. Datos inventados.
-- Necesita antes la primera parte de simple.sql (hasta «== A. Marcar») y sql/2026-12-22_pruebas_estrictas_2.sql.
create or replace function public.so(num text, lin jsonb, sal jsonb default '[]') returns void language sql as $$
 insert into audit.so_orders(so_id,number,so_date,status,customer,lines,lines_modified,zoho_modified,zoho_created) values ('9'||substr(num,4),num,current_date,'draft','X',(select jsonb_agg(z||'{"qty_inv":0}') from jsonb_array_elements(lin) z),now(),now(),now());
 select audit_ordenes('marcar',jsonb_build_object('so_id','9'||substr(num,4),'lineas',sal));$$;
-- Qué quedó: la marca (con lo que no cuadra) y lo que sale en «Para revisar» (Zoho > lo que salió).
create or replace function public.quedo(n text) returns text language sql as $$select coalesce((select t.estado||coalesce(' '||(select string_agg((x->>'name')||':'||(x->>'facturado')||'>'||(x->>'salio'),', ') from jsonb_array_elements(t.lineas) x where x->>'facturado' is distinct from x->>'salio'),'') from audit.dispatch t join audit.docs d on d.doc_id=t.doc_id and d.status<>'deleted' where t.number=n order by t.id desc limit 1),'sin marca')
 ||' | '||coalesce((select string_agg((z->>'name')||':'||(z->>'zoho')||'>'||coalesce(z->>'salio','?'),', ') from jsonb_array_elements(audit_revisar('lista','{}')) x, jsonb_array_elements(x->'diffs') z where x->>'number'=n),'no')
 ||case when audit.pendiente_salir('inv',audit.num_live(n)) is null then '' else ' | Por preparar' end$$;
select so('SO-00801',li('{"21":5,"22":3}')) \g /dev/null
select pg_sleep(0.02), fact('j1','INV-J1','SO-00801',clock_timestamp(),li('{"21":5,"22":3,"30":4}')) \g /dev/null
select lab('J1 orden 5+3; el jefe factura 5+3 y agrega ITEM 30 x4 que nunca salió', quedo('INV-J1'), 'sin marca | ITEM 30:4>?');
select so('SO-00802',li('{"21":5,"22":3}')) \g /dev/null
select pg_sleep(0.02), fact('j2','INV-J2','SO-00802',clock_timestamp(),li('{"21":5,"22":2}')) \g /dev/null
select lab('J2 orden 5+3 salió completa; el jefe factura 5+2', quedo('INV-J2'), 'sin marca | ITEM 22:2>3');
select so('SO-00803',li('{"21":5,"22":3}')) \g /dev/null
select pg_sleep(0.02), fact('j3','INV-J3','SO-00803',clock_timestamp(),li('{"21":5}')) \g /dev/null
select lab('J3 orden 5+3 salió completa; el jefe factura solo 5 (quitó ITEM 22)', quedo('INV-J3'), 'sin marca | ITEM 22:0>3');
select so('SO-00804',li('{"21":5,"22":3}')) \g /dev/null
select pg_sleep(0.02), fact('j4','INV-J4','SO-00804',clock_timestamp(),li('{"21":7,"22":3}')) \g /dev/null
select lab('J4 orden 5+3; el jefe factura 7+3', quedo('INV-J4'), 'falto ITEM 21:7>5 | no');
select so('SO-00805',li('{"21":5}')) \g /dev/null
select audit_extras('agregar','{"kind":"so","number":"SO-00805","item_id":"10025","qty":6}') \g /dev/null
select pg_sleep(0.02), fact('j5','INV-J5','SO-00805',clock_timestamp(),li('{"21":5,"25":9}')) \g /dev/null
select lab('J5 agregado a mano 6 de ITEM 25; el jefe pone 9', quedo('INV-J5'), 'falto ITEM 25:9>6 | no');
select fact('j6','INV-J6',null,now()-interval '1 hour',li('{"21":5,"22":3}')) \g /dev/null
select audit_simple('guardar',pantalla('j6')) \g /dev/null
select audit_gone('resultado','{"id":"j6","existe":false}') \g /dev/null
select fact('j6b','INV-J6',null,now(),li('{"21":5,"22":3}')) \g /dev/null
select lab('J6 factura marcada completa hoy; el jefe la borra y la hace igual con el mismo número', quedo('INV-J6'), 'completo | no');
select fact('j7','INV-J7',null,now()-interval '1 hour',li('{"21":5,"22":3}')) \g /dev/null
select audit_simple('guardar',pantalla('j7')) \g /dev/null
select audit_gone('resultado','{"id":"j7","existe":false}') \g /dev/null
select fact('j7b','INV-J7',null,now(),li('{"21":5,"22":8}')) \g /dev/null
select lab('J7 igual, pero rehecha con otra cantidad', quedo('INV-J7'), 'sin marca | ITEM 22:8>3');
select so('SO-00808',li('{"21":5,"22":3}'),'[{"item_id":"10022","salio":1}]') \g /dev/null
select pg_sleep(0.02), fact('j8','INV-J8','SO-00808',clock_timestamp(),li('{"21":5,"22":3}')) \g /dev/null
select audit_gone('resultado','{"id":"j8","existe":false}') \g /dev/null
select pg_sleep(0.02), fact('j8b','INV-J8B','SO-00808',clock_timestamp(),li('{"21":5,"22":3}')) \g /dev/null
select lab('J8 orden marcada, factura, borrada y rehecha con otro número', quedo('INV-J8B'), 'sin marca | ITEM 22:3>1');
select fact('j9','INV-J9',null,now()-interval '1 hour',li('{"21":5,"22":3}')) \g /dev/null
select audit_simple('guardar',pantalla('j9')) \g /dev/null
select fact('j9','INV-J9',null,now()-interval '1 hour',li('{"21":5,"22":9}'),'sent',now()) \g /dev/null
select lab('J9 factura marcada; el jefe le cambia una cantidad después', quedo('INV-J9'), 'completo | ITEM 22:9>3');
select so('SO-00810',li('{"21":5}')) \g /dev/null
select pg_sleep(0.02), fact('j10','INV-J10','SO-00810',clock_timestamp(),li('{"21":5,"30":2}'),'draft') \g /dev/null
select pg_sleep(0.02), fact('j10','INV-J10','SO-00810',clock_timestamp(),li('{"21":5,"30":2}'),'sent') \g /dev/null
select lab('J10 draft: el jefe agrega un producto en el draft, después de la marca', quedo('INV-J10'), 'sin marca | ITEM 30:2>?');
