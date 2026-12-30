-- Inventario (lista completa en Buscar) y lo que pasa cuando él marca después de que el jefe borró y rehízo algo. COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de jefe_no_mueve.sql, en la misma sesión de psql.
\echo == Rehacer y volver a marcar no suma dos veces
create or replace function public.inv1(i text) returns jsonb language sql as $$select x from jsonb_array_elements(audit_inventario('lista')->'items') x where x->>'i'=i$$;
create or replace function public.ver(i text) returns text language sql as $$select coalesce((select trim_scale((x->>'h')::numeric)||'/'||trim_scale(coalesce((x->>'r')::numeric,0))||'/'||coalesce(trim_scale((x->>'z')::numeric)::text,'-') from inv1(i) x where x is not null),'no sale')$$;
update audit.docs set status='deleted' where doc_id='b7';
select bill('b7z','B-7',null,li('{"24":6}'),now()+interval '3 minutes') \g /dev/null
select lab('Bill rehecho igual: no se espera otra vez', coalesce(lle('B-7'),'-')||' '||hay(24),'- 26');
select audit_write('despacho','{"kind":"bill","doc_id":"b7z","estado":"completo","lineas":[]}') \g /dev/null
select lab('…y si lo marca, no suma dos veces', hay(24),'26');
update audit.docs set status='deleted' where doc_id='b7z';
select lab('…y si lo vuelve a borrar, tampoco se mueve', hay(24),'26');
update audit.docs set status='deleted' where doc_id='b1';
select bill('b1z','B-1-NUEVO','PO-00001',li('{"14":8,"15":3}'),now()+interval '3 minutes') \g /dev/null
select lab('Bill rehecho con 3 más: solo falta lo nuevo', lle('B-1-NUEVO')||' | '||hay(14)||' '||hay(15),'14:3/8 | 25 23');
select audit_write('despacho','{"kind":"bill","doc_id":"b1z","estado":"completo","lineas":[]}') \g /dev/null
select lab('…llega: suma solo lo nuevo', hay(14)||' '||hay(15),'28 23');
select bill('b10','B-10','PO-00010',li('{"24":6}')) \g /dev/null
select lab('Compra nueva de verdad, de otra P.O.', coalesce(lle('B-10'),'-'),'24:6/6');
select audit_write('despacho','{"kind":"bill","doc_id":"b10","estado":"completo","lineas":[]}') \g /dev/null
select lab('…esa sí suma', hay(24),'32');
-- Factura rehecha con otro número y cantidades: vale la marca nueva.
update audit.docs set status='deleted' where doc_id='s1';
select fact('s1z','INV-S1Z','SO-00901',now()+interval '3 minutes',li('{"2":9}')) \g /dev/null
select lab('rehecha distinta y sin marcar: vale la de antes', hay(2),'17');
select audit_simple('guardar',pantalla('s1z')) \g /dev/null
select lab('…al marcarla, reemplaza a la vieja', hay(2),'11');
select fact('s9','INV-S9','SO-00902',now()+interval '3 minutes',li('{"8":11,"9":2}')) \g /dev/null
select audit.revisar_auto() \g /dev/null
select lab('factura doble de una orden: no se marca sola', (select count(*)::text from audit.dispatch where doc_id='s9')||' '||hay(8),'0 9');
\echo == La lista
select fact('t1','INV-T1',null,now(),li('{"30":4,"31":25}'),'sent',now()) \g /dev/null
select lab('hay / con dueño / Zoho', ver('10030')||' '||ver('10011')||' '||ver('10032'),'20/4/10 20/14/10 20/0/10');
select lab('libre = lo que ve Bayonne', (select count(*)::text from audit.bayonne_lista() b join jsonb_array_elements(audit_inventario('lista')->'items') x on x->>'n'=b.name where b.hay<>greatest((x->>'h')::numeric-coalesce((x->>'r')::numeric,0),0)),'0');
select lab('nadie de Bayonne falta en la lista', (select count(*)::text from audit.bayonne_lista() b where b.hay>0 and not exists(select 1 from jsonb_array_elements(audit_inventario('lista')->'items') x where x->>'n'=b.name)),'0');
select lab('contado como nuevo, sin producto en Zoho', ver('ref:NEW-a'),'3/0/-');
select lab('nuevo con otro nombre en Zoho: dice los dos', (inv1('7001')->>'n')||' | '||(inv1('7001')->>'c'),'OTRO NOMBRE | JARRA UNIDA');
insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status) values('7002','X','Jarra  Nueva','MC',0,now(),'active');
select lab('el jefe lo crea con el mismo nombre: se une', ver('7002')||' '||ver('ref:NEW-a'),'3/0/0 no sale');
update public.pwc_items set name='NOMBRE RARO' where zoho_id='7002';
select lab('…y si después le cambia el nombre, no se pierde', ver('7002')||' '||(inv1('7002')->>'c'),'3/0/0 JARRA NUEVA');
insert into audit.item_hidden(item_id,name,motivo) values('10033','ITEM 33','administrativo'),('10034','ITEM 34','no_vuelve'),('10050','ITEM 50','no_vuelve');
select lab('ocultos: administrativo nunca; no vuelve, solo si queda', ver('10033')||' '||ver('10034')||' '||ver('10050'),'no sale 20/0/10 no sale');
select lab('de dónde sale: el número es la suma', (select bool_and((x->>'hay')::numeric=(x->>'base')::numeric+coalesce((select sum((m->>'qty')::numeric) from jsonb_array_elements(x->'movs') m),0))::text from (select audit_inventario('producto',jsonb_build_object('item_id',s.item_id)) x from audit.stock() s limit 60) z),'true');
select lab('producto nuevo sin Zoho', audit_inventario('producto','{"item_id":"ref:NEW-b"}')->>'hay','4');
select lab('un producto que no existe', coalesce(audit_inventario('producto','{"item_id":"nada"}')::text,'nada'),'nada');
select lab('Zoho está mal: solo lo que no se explica', (select (audit_inventario('zoho')?'10032')::text||' '||trim_scale((audit_inventario('zoho')->'10032'->>'debe')::numeric)),'true 20');
set lab.uid='00000000-0000-0000-0000-000000000002';
select lab('el contador no entra', falla($$select audit_inventario('lista')$$),'Solo el titular puede ver la auditoría');
set lab.uid='00000000-0000-0000-0000-000000000001';
set role authenticated;
select lab('la tabla no se lee directo', falla($$select * from audit.marca_fija$$),'permission denied for schema audit');
reset role;
