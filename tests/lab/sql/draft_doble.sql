-- Una orden marcada y su factura todavía en Draft: marcar también la factura no puede restar dos veces. COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de la primera parte de simple.sql, el principio de stock.sql (hasta «== 1. Salidas») y sql/2026-12-30_audit_inventario.sql.
\echo == Factura en Draft de una orden marcada
create or replace function public.orden(n text, lin jsonb, sal jsonb default '{}') returns void language sql as $$
 insert into audit.so_orders(so_id,number,so_date,status,customer,lines,zoho_modified) values('o'||n,n,current_date,'open','X',lin,now());
 select audit_ordenes('marcar',jsonb_build_object('so_id','o'||n,'lineas',(select jsonb_agg(jsonb_build_object('item_id',y->>'item_id','salio',coalesce((sal->>substr(y->>'item_id',4))::numeric,(y->>'qty')::numeric))) from jsonb_array_elements(lin) y)))$$;
create or replace function public.marca(d text, sal jsonb default '{}') returns text language sql as $$select public.err('guardar',pantalla(d,sal))$$;
create or replace function public.h2(a int, b int) returns text language sql as $$select hay(a)||'/'||hay(b)$$;
create or replace function public.pasa() returns void language sql as $$update audit.so_marca set marked_at=marked_at-interval '3 hours'; update audit.dispatch set marked_at=marked_at-interval '3 hours'; update audit.docs set zoho_created=zoho_created-interval '3 hours' where kind='inv'$$;

-- D1: el caso real (SO-09035 / INV-18867): marcó 1, el jefe facturó 6 en Draft, y él marca la factura con 1.
select orden('SO-00951',li('{"1":1,"2":4}')) \g /dev/null
select pasa() \g /dev/null
select lab('D1 la orden resta una vez',h2(1,2),'19/16');
select fact('d1','INV-D1','SO-00951',now(),li('{"1":6,"2":4}'),'draft') \g /dev/null
select lab('D1 el Draft solo no cambia nada',h2(1,2),'19/16');
select lab('D1 marca la factura en Draft',marca('d1','{"1":1}'),'guardó');
select lab('D1 no resta dos veces',h2(1,2),'19/16');
select lab('D1 el papel del producto: una sola salida',(select jsonb_array_length(movs)::text from audit.stock() where item_id='1001'),'1');
select lab('D1 Zoho mal: el Draft no se cuenta doble',(select string_agg(substr(item_id,4)||':'||trim_scale(debe),' ' order by item_id) from audit.zoho_dif() where item_id in ('1001','1002')),'1:20 2:20');
select fact('d1','INV-D1','SO-00951',now(),li('{"1":6,"2":4}'),'sent',now()+interval '1 minute') \g /dev/null
select audit_ordenes('estado') \g /dev/null
select audit.so_marca_aplicar() \g /dev/null
select lab('D1 sale de Draft: igual',h2(1,2),'19/16');
select lab('D1 ya quedó unida a su factura',(select aplicado_inv from audit.so_marca where number='SO-00951' order by id desc limit 1),'INV-D1');

-- D2: al marcar la factura corrige: en verdad salieron 6. Manda la marca de la factura.
select orden('SO-00952',li('{"3":1}')) \g /dev/null
select fact('d2','INV-D2','SO-00952',now()+interval '1 minute',li('{"3":6}'),'draft') \g /dev/null
select marca('d2') \g /dev/null
select lab('D2 manda la marca de la factura',hay(3),'14');
-- Deshacer la marca de la factura: vuelve a contar la orden.
select desh('d2') \g /dev/null
select lab('D2 al deshacer vuelve la orden',hay(3),'19');
select marca('d2') \g /dev/null

-- D3: el jefe borra el Draft ya marcado, y lo rehace con otro número. Las cajas salieron una vez.
update audit.docs set status='deleted' where doc_id='d2';
select lab('D3 borra el Draft',hay(3),'14');
select fact('d3','INV-D3','SO-00952',now()+interval '2 minutes',li('{"3":6}'),'draft') \g /dev/null
select lab('D3 lo rehace en Draft',hay(3),'14');
select marca('d3') \g /dev/null
select lab('D3 marca el nuevo',hay(3),'14');
select fact('d3','INV-D3','SO-00952',now()+interval '2 minutes',li('{"3":6}'),'sent',now()+interval '3 minutes') \g /dev/null
select audit.so_marca_aplicar() \g /dev/null
select lab('D3 sale de Draft',hay(3),'14');

-- D4: cambia o quita la referencia del Draft ya marcado.
select orden('SO-00954',li('{"4":5}')) \g /dev/null
select fact('d4','INV-D4','SO-00954',now()+interval '1 minute',li('{"4":5}'),'draft') \g /dev/null
select marca('d4') \g /dev/null
select lab('D4 una vez',hay(4),'15');
select fact('d4','INV-D4','',now()+interval '1 minute',li('{"4":5}'),'draft',now()+interval '3 minutes') \g /dev/null
select lab('D4 sin referencia',hay(4),'15');

-- D5: orden en dos partes. La primera ya facturada y marcada; después marca lo que faltaba en la orden: cuentan las dos.
insert into audit.so_orders(so_id,number,so_date,status,customer,lines,zoho_modified) values('oSO-00955','SO-00955',current_date,'open','X','[{"item_id":"1005","name":"ITEM 5","qty":10,"qty_inv":4}]',now());
select fact('d5','INV-D5','SO-00955',now()-interval '5 hours',li('{"5":4}'),'sent') \g /dev/null
select marca('d5') \g /dev/null
update audit.dispatch set marked_at=now()-interval '4 hours' where doc_id='d5';
select audit_ordenes('marcar','{"so_id":"oSO-00955","lineas":[{"item_id":"1005","salio":6}]}') \g /dev/null
select lab('D5 las dos partes cuentan',hay(5),'10');
select fact('d5b','INV-D5B','SO-00955',now()+interval '1 minute',li('{"5":6}'),'draft') \g /dev/null
select marca('d5b') \g /dev/null
select lab('D5 la segunda factura en Draft no resta doble',hay(5),'10');

-- D6: agregado a mano en la orden.
select orden('SO-00956',li('{"6":3}')) \g /dev/null
select audit_extras('agregar','{"kind":"so","number":"SO-00956","item_id":"1007","qty":2}') \g /dev/null
select lab('D6 orden con agregado',h2(6,7),'17/18');
select fact('d6','INV-D6','SO-00956',now()+interval '1 minute',li('{"6":3}'),'draft') \g /dev/null
select marca('d6') \g /dev/null
select lab('D6 agregado, Draft sin él',h2(6,7),'17/18');
select fact('d6','INV-D6','SO-00956',now()+interval '1 minute',li('{"6":3,"7":2}'),'draft',now()+interval '2 minutes') \g /dev/null
select marca('d6') \g /dev/null
select lab('D6 agregado, Draft con él',h2(6,7),'17/18');

-- D7: una factura en Draft con dos órdenes, las dos marcadas.
select orden('SO-00957',li('{"8":2}')), orden('SO-00958',li('{"9":3}')) \g /dev/null
select fact('d7','INV-D7','SO-00957 SO-00958',now()+interval '1 minute',li('{"8":2,"9":3}'),'draft') \g /dev/null
select marca('d7') \g /dev/null
select lab('D7 dos órdenes, una factura',h2(8,9),'18/17');

-- D8: corrige la orden después de marcar el Draft: no resta otra vez.
select orden('SO-00959',li('{"10":5}')) \g /dev/null
select fact('d8','INV-D8','SO-00959',now()+interval '1 second',li('{"10":5}'),'draft') \g /dev/null
select marca('d8') \g /dev/null
select audit_ordenes('marcar','{"so_id":"oSO-00959","lineas":[{"item_id":"10010","salio":5}]}') \g /dev/null
select lab('D8 vuelve a marcar la orden',hay(10),'15');

-- D9: la factura ya salió de Draft; después marca otra parte de la misma orden: esa sí cuenta.
insert into audit.so_orders(so_id,number,so_date,status,customer,lines,zoho_modified) values('oSO-00960','SO-00960',current_date,'open','X','[{"item_id":"10011","name":"ITEM 11","qty":10}]',now());
select audit_ordenes('marcar','{"so_id":"oSO-00960","lineas":[{"item_id":"10011","salio":4}]}') \g /dev/null
select fact('d9','INV-D9','SO-00960',now()+interval '1 second',li('{"11":4}'),'draft') \g /dev/null
select marca('d9') \g /dev/null
select fact('d9','INV-D9','SO-00960',now()+interval '1 second',li('{"11":4}'),'sent',now()+interval '1 minute') \g /dev/null
select audit.so_marca_aplicar() \g /dev/null
select lab('D9 primera parte',hay(11),'16');
update audit.docs set zoho_created=now()-interval '1 day' where doc_id='d9'; update audit.so_marca set marked_at=marked_at-interval '1 hour' where number='SO-00960';
update audit.so_orders set lines='[{"item_id":"10011","name":"ITEM 11","qty":10,"qty_inv":4}]' where number='SO-00960';
insert into audit.so_marca(so_id,number,estado,lineas) values('oSO-00960','SO-00960','completo','[{"item_id":"10011","salio":6}]');
select lab('D9 las dos partes',hay(11),'10');

-- D10: le quitan la referencia al Draft y después él vuelve a marcar la factura.
select orden('SO-00961',li('{"12":5}')) \g /dev/null
select fact('d10','INV-D10','SO-00961',now()+interval '1 minute',li('{"12":5}'),'draft') \g /dev/null
select marca('d10') \g /dev/null
select fact('d10','INV-D10','',now()+interval '1 minute',li('{"12":5}'),'draft',now()+interval '2 minutes') \g /dev/null
select marca('d10','{"12":4}') \g /dev/null
select lab('D10 sin referencia y marcada otra vez',hay(12),'16');
