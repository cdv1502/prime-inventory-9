-- Nuestro stock, avisos, «En Zoho pero no ha llegado» y cajas apartadas. COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de la primera parte de simple.sql (hasta «== A. Marcar») y de sql/2026-12-29_audit_stock.sql.
delete from audit.stock_base;
insert into pi9.campaigns(name,mode,status,cut_synced_at,created_by) values('Oficial','official','open',now()-interval '10 days','00000000-0000-0000-0000-000000000001');
insert into pi9.cut(campaign_id,item_ref,zoho_id,sku,name,kind,count_unit,zoho_stock,zoho_status) select c.id,'I'||g,'100'||g,'S'||g,'ITEM '||g,'eligible','MC',10,'active' from pi9.campaigns c, generate_series(1,60) g;
select count(cuenta('I'||g,20,now()-interval '2 days')) from generate_series(1,40) g \g /dev/null
create or replace function public.hay(i int) returns text language sql as $$select trim_scale(hay)::text from audit.stock() where item_id='100'||i$$;
create or replace function public.bill(id text,num text,po text,lin jsonb,creado timestamptz default now()-interval '1 day',st text default 'open') returns void language sql as $$
 select audit_sync('ingest',jsonb_build_object('kind','bill','doc',jsonb_build_object('id',id,'number',num,'status',st,'party','PROVEEDOR','date',current_date,'refs',po,'created',creado,'modified',creado),'lines',lin))$$;
create or replace function public.lle(n text) returns text language sql as $$select string_agg(substr(y->>'item_id',4)||':'||(y->>'falta')||'/'||(y->>'bill'),' ' order by y->>'item_id') from audit.llegadas() l, jsonb_array_elements(l.lineas) y where l.number=n$$;
create or replace function public.falla(q text) returns text language plpgsql as $$begin execute q; return 'pasó'; exception when others then return sqlerrm; end$$;

create or replace function public.desh(d text) returns jsonb language sql as $$select audit_simple('deshacer',jsonb_build_object('req',gen_random_uuid(),'doc_id',d,'id',(select max(id) from audit.dispatch where doc_id=d)))$$;

\echo == 1. Salidas
select lab('contado', hay(1),'20');
select fact('s1','INV-S1','SO-00901',now()-interval '1 hour',li('{"1":5,"2":3}')) \g /dev/null
select lab('factura sin marcar: no salió', hay(1),'20');
select audit_simple('guardar',pantalla('s1','{"1":4}')) \g /dev/null
select lab('marcada: resta lo que salió, no lo facturado', hay(1)||' '||hay(2),'16 17');
select audit_simple('guardar',pantalla('s1','{"1":2}')) \g /dev/null
select lab('corregir no resta dos veces', hay(1)||' '||hay(2),'18 17');
select lab('al corregir, el aviso devuelve lo de esa orden', trim_scale((audit_stock('aviso','{"number":"INV-S1","items":["1001"]}')->'1001'->>'hay')::numeric)::text,'20');
select desh('s1') \g /dev/null
select lab('deshacer: vuelve a valer la marca de antes', hay(1),'16');
select fact('s2','INV-S2',null,now()-interval '1 hour',li('{"3":5}')) \g /dev/null
select audit_simple('guardar',pantalla('s2')||'{"lineas":[{"item_id":"1003","salio":1,"cambio_item_id":"1004","cambio_por":"ITEM 4","cambio_qty":4}],"extras":[{"item_id":"1005","name":"ITEM 5","qty":2}]}') \g /dev/null
select lab('cambio y agregado a mano', hay(3)||' '||hay(4)||' '||hay(5),'19 16 18');
select fact('s2','INV-S2',null,now()-interval '1 hour',li('{"3":1,"4":4,"5":2}'),'sent',now()) \g /dev/null
select audit.revisar_auto() \g /dev/null
select lab('el jefe corrige la factura: sigue igual', hay(3)||' '||hay(4)||' '||hay(5),'19 16 18');
select fact('s3','INV-S3',null,now()-interval '1 hour',li('{"6":5}')) \g /dev/null
select audit_simple('guardar',pantalla('s3','{}','{"bayonne":[{"item_id":"1006","qty":3}]}')) \g /dev/null
select lab('de Bayonne no sale de aquí', hay(6),'18');
select fact('s4','INV-S4',null,now()-interval '3 days',li('{"7":5}'),'sent',now()-interval '3 days') \g /dev/null
insert into audit.dispatch(kind,doc_id,number,estado,lineas,marked_at) values('inv','s4','INV-S4','completo','[{"item_id":"1007","salio":5,"facturado":5}]',now()-interval '3 days');
select lab('salió antes de contar: no resta', hay(7),'20');
insert into audit.so_orders(so_id,number,so_date,status,customer,lines,zoho_modified) values('so1','SO-00902',current_date,'open','X','[{"item_id":"1008","name":"ITEM 8","qty":10}]',now());
select audit_ordenes('marcar','{"so_id":"so1","lineas":[{"item_id":"1008","salio":10}]}') \g /dev/null
select audit_extras('agregar','{"kind":"so","number":"SO-00902","item_id":"1008","qty":1}') \g /dev/null
select audit_extras('agregar','{"kind":"so","number":"SO-00902","item_id":"1009","qty":2}') \g /dev/null
select lab('orden sin factura, con agregados', hay(8)||' '||hay(9),'9 18');
select lab('al corregir la orden devuelve lo suyo', trim_scale((audit_stock('aviso','{"number":"SO-00902","items":["1008"]}')->'1008'->>'hay')::numeric)::text,'20');
select fact('s5','INV-S5','SO-00902',now(),li('{"8":10}'),'sent',now()) \g /dev/null
select lab('se factura sin lo agregado: no cambia', hay(8)||' '||hay(9),'9 18');
select fact('s5','INV-S5','SO-00902',now(),li('{"8":11,"9":2}'),'sent',now()+interval '1 minute') \g /dev/null
select audit.revisar_auto() \g /dev/null
select lab('el jefe lo agrega: no resta dos veces', hay(8)||' '||hay(9),'9 18');
select lab('factura de una orden marcada: también devuelve lo suyo', trim_scale((audit_stock('aviso','{"number":"INV-S5","items":["1008"]}')->'1008'->>'hay')::numeric)::text,'20');
select fact('s6','INV-S6','SO-00903',now()-interval '2 hours',li('{"10":5}')) \g /dev/null
select audit_simple('guardar',pantalla('s6')) \g /dev/null
update audit.docs set status='deleted' where doc_id='s6';
select lab('borrada en Zoho pero ya salió: sigue restada', hay(10),'15');
select fact('s6b','INV-S6B','SO-00903',now(),li('{"10":5}'),'sent',now()) \g /dev/null
select audit_simple('guardar',pantalla('s6b')) \g /dev/null
select lab('rehecha con otro número: una sola vez', hay(10),'15');

\echo == 2. En espera
select fact('s7','INV-S7',null,now()-interval '1 hour',li('{"11":25,"12":2}')) \g /dev/null
select audit_simple('esperar',pantalla('s7','{"11":14}','{"faltan":[{"item_id":"10011","qty_pendiente":11}],"extras":[{"item_id":"10013","name":"ITEM 13","qty":1}]}')) \g /dev/null
select lab('en espera no resta', hay(11)||' '||hay(12),'20 20');
select lab('apartado', (select string_agg(substr(item_id,4)||':'||trim_scale(qty),' ' order by item_id) from audit.apartado()),'11:14 12:2 13:1');
select lab('otra orden ve lo apartado', audit_stock('aviso','{"number":"INV-S1","items":["10011"]}')->'10011'->'apartado'->0->>'number','INV-S7');
select lab('la misma orden no se avisa a sí misma', (audit_stock('aviso','{"number":"INV-S7","items":["10011"]}')->'10011'->'apartado')::text,'[]');
set lab.uid='00000000-0000-0000-0000-000000000002';
select lab('PI9: el contador lo ve', trim_scale((pi9_apartado()->'10011'->0->>'qty')::numeric)||' '||(pi9_apartado()->'10011'->0->>'party'),'14 CLIENTE');
select lab('el contador no entra a Audit', falla($$select audit_stock('resumen')$$),'Solo el titular puede ver la auditoría');
set lab.uid='00000000-0000-0000-0000-000000000009';
select lab('un extraño no ve nada', falla($$select pi9_apartado()$$),'Sin acceso');
set lab.uid='00000000-0000-0000-0000-000000000001';

\echo == 3. En Zoho pero no ha llegado
select bill('b1','B-1','PO-00001',li('{"14":5,"15":3}')) \g /dev/null
select lab('Bill nuevo sin marcar: sale entero y no suma', lle('B-1')||' '||hay(14),'14:5/5 15:3/3 20');
select bill('b0','B-0','PO-00000',li('{"14":5}'),now()-interval '20 days') \g /dev/null
select bill('b9','B-9','PO-00009',li('{"14":5}'),now(),'draft') \g /dev/null
select lab('de antes del conteo, o en Draft: no sale', coalesce(lle('B-0'),'-')||coalesce(lle('B-9'),'-'),'--');
select audit_po('save','{"pos":[{"id":"p1","number":"PO-00001","vendor":"PROVEEDOR","date":"2026-12-27","received":"received","billed":"billed","order":"closed","qty":8,"yet":0,"modified":"2026-12-27T22:00:00Z"}]}') \g /dev/null
select lab('Zoho dice recibida: sigue saliendo', lle('B-1'),'14:5/5 15:3/3');
select audit_write('despacho','{"kind":"bill","doc_id":"b1","estado":"falto","lineas":[{"item_id":"10014","salio":2}]}') \g /dev/null
select lab('llegó incompleto', lle('B-1')||' | '||hay(14)||' '||hay(15),'14:3/5 | 22 23');
select audit_write('despacho','{"kind":"bill","doc_id":"b1","estado":"completo","lineas":[]}') \g /dev/null
select lab('llegó lo que faltaba', coalesce(lle('B-1'),'-')||' | '||hay(14)||' '||hay(15),'- | 25 23');
select bill('b2','B-2',null,li('{"16":4}'),now()-interval '4 days') \g /dev/null
select lab('se contó después del Bill: la página pregunta', (select contado_despues::text from audit.llegadas() where number='B-2'),'true');
select audit_write('despacho','{"kind":"bill","doc_id":"b2","estado":"completo","nota":"Llegó antes de contar","lineas":[]}') \g /dev/null
select lab('ya estaba cuando contó: no suma', coalesce(lle('B-2'),'-')||' '||hay(16),'- 20');
insert into audit.po_status(po_id,po_number,vendor,order_status,billed_status) values('p3','PO-00003','PROVEEDOR','issued','to_be_billed');
insert into audit.po_recibo(req,po_id,po_number,lineas,at) values(gen_random_uuid(),'p3','PO-00003','[{"k":"a","item_id":"10017","name":"ITEM 17","pedido":10,"llego":6},{"k":"b","item_id":"10018","name":"ITEM 18","pedido":2,"llego":2},{"k":"c","item_id":"10045","name":"ITEM 45","pedido":3,"llego":3}]',now()-interval '3 hours');
select lab('P.O. sin Bill: suma al marcar', hay(17)||' '||hay(18)||' nuevo '||hay(45),'26 22 nuevo 3');
select bill('b3','B-3','PO-00003',li('{"17":10,"45":3}'),now()) \g /dev/null
select lab('llega el Bill entero: no suma otra vez, faltan 4', lle('B-3')||' | '||hay(17),'17:4/10 | 26');
select audit_write('despacho','{"kind":"bill","doc_id":"b3","estado":"completo","lineas":[]}') \g /dev/null
select lab('Ya llegó: suma solo lo que faltaba y no pierde lo que el Bill no trae', coalesce(lle('B-3'),'-')||' '||hay(17)||' '||hay(18)||' '||hay(45),'- 30 22 3');
select bill('b4','B-4','PO-00004',li('{"19":5}')) \g /dev/null
select audit_write('despacho','{"kind":"bill","doc_id":"b4","estado":"cambio","lineas":[{"item_id":"10019","salio":0,"cambio_item_id":"10020","cambio_qty":5}]}') \g /dev/null
select lab('llegó otro en su lugar', hay(19)||' '||hay(20),'20 25');
select audit_write('despacho','{"kind":"bill","doc_id":"b4","estado":"completo","lineas":[]}') \g /dev/null
select lab('y se corrige', hay(19)||' '||hay(20),'25 20');
insert into audit.directo(inv_number,inv_doc_id,item_id,name,qty,bill_doc_id,bill_number,estado) values('INV-X','x','10021','ITEM 21',5,'b5','B-5','si');
select bill('b5','B-5','PO-00005',li('{"21":5,"22":1}')) \g /dev/null
select lab('envío directo no se espera aquí', lle('B-5'),'22:1/1');
select audit_write('despacho','{"kind":"bill","doc_id":"b5","estado":"completo","lineas":[]}') \g /dev/null
select lab('ni suma', hay(21)||' '||hay(22),'20 21');

\echo == 4. Productos para contar
select audit_stock('anotar','{"number":"INV-S1","casos":[{"item_id":"1001","tipo":"hay","salio":0,"pedido":5,"nuestro":20}]}'), audit_stock('anotar','{"number":"INV-S1","casos":[{"item_id":"1001","tipo":"hay","salio":1,"pedido":5,"nuestro":20}]}') \g /dev/null
select lab('se anota una sola vez', (select count(*)||' '||max(salio) from audit.por_contar),'1 1');
select lab('resumen', (audit_stock('resumen')->>'por_contar')||' '||(audit_stock('resumen')->>'no_llego'),'1 0');
select lab('cantidad mala', falla($$select audit_stock('contado','{"item_id":"1001","qty":-1}')$$),'Escribe cuántas cajas hay.');
select audit_stock('contado','{"item_id":"1001","qty":7}') \g /dev/null
select lab('contado: ese es nuestro stock', hay(1)||' '||jsonb_array_length(audit_stock('por_contar')),'7 0');
select lab('doble toque no hace nada', audit_stock('contado','{"item_id":"1001","qty":9}')->>'ya','true');
select lab('no toca el conteo oficial ni Zoho', (select sum(qty) from pi9.lines where item_ref='I1')||' '||(select trim_scale(stock_on_hand) from public.pwc_items where zoho_id='1001'),'20 10');
select lab('va al informe', trim_scale((audit_stock('informe')->'contados'->0->>'nuestro_al_contar')::numeric)||'>'||trim_scale((audit_stock('informe')->'contados'->0->>'contado')::numeric),'16>7');
select fact('s8','INV-S8',null,now(),li('{"1":2}'),'sent',now()) \g /dev/null
select audit_simple('guardar',pantalla('s8')) \g /dev/null
select lab('lo que sale después del recuento se resta', hay(1),'5');
