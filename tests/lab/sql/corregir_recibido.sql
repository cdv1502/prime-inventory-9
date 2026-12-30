-- Corregir lo que se marcó al recibir una P.O. COPIA LOCAL, datos inventados. Después de la primera parte de simple.sql y del principio de stock.sql (hasta «== 1. Salidas»).
insert into audit.po_status(po_id,po_number,vendor,order_status,billed_status) values('p7','PO-00007','PROVEEDOR','issued','billed');
insert into audit.po_lineas(po_id,lineas,leida_at) values('p7','[{"k":"10011#1","item_id":"10011","name":"ITEM 11","pedido":3},{"k":"10012#1","item_id":"10012","name":"ITEM 12","pedido":10},{"k":"10013#1","item_id":"10013","name":"ITEM 13","pedido":4}]',now());
create or replace function public.rec(a int,b int,c int,hace interval) returns void language sql as $$insert into audit.po_recibo(req,po_id,po_number,lineas,at) select gen_random_uuid(),'p7','PO-00007',jsonb_agg(l||jsonb_build_object('llego',case l->>'item_id' when '10011' then a when '10012' then b else c end)),now()-hace from audit.po_lineas x,jsonb_array_elements(x.lineas) l where x.po_id='p7'$$;
create or replace function public.ahora(i int) returns text language sql as $$select trim_scale((audit_po_recibo('ver','{"po":"PO-00007"}')->'ahora'->>('100'||i))::numeric)::text$$;
select rec(3,6,4,'10 hours') \g /dev/null
select lab('marcó 3 que no vinieron', hay(11)||' '||hay(12)||' '||hay(13),'23 26 24');
select bill('b7','B-7','PO-00007',li('{"12":10,"13":4}'),now()-interval '9 hours') \g /dev/null
select lab('sin marca del Bill: no hay «ahora»', coalesce(audit_po_recibo('ver','{"po":"PO-00007"}')->>'ahora','nada'),'nada');
begin;
select rec(0,6,4,'1 hour') \g /dev/null
select lab('la corrige: solo cambia ese producto', hay(11)||' '||hay(12)||' '||hay(13),'20 26 24');
rollback;
begin;
insert into audit.stock_base(item_id,qty,at,fuente) values('10011',20,now()-interval '5 hours','recuento');
select lab('la contó después de marcarla', hay(11),'20');
select rec(0,6,4,'1 hour') \g /dev/null
select lab('y luego la corrige: no se resta otra vez', hay(11),'20');
select rec(3,6,4,'30 minutes') \g /dev/null
select lab('si llega de verdad después de contar, sí suma', hay(11),'23');
rollback;
begin;
select audit_write('despacho','{"kind":"bill","doc_id":"b7","estado":"completo","lineas":[]}') \g /dev/null
select lab('Bill completo: llegaron los 4 que faltaban, y el que no está en el Bill sigue', hay(11)||' '||hay(12)||' '||hay(13),'23 30 24');
select lab('«ahora» dice lo del Bill, y no lo que el Bill no trae', ahora(12)||' '||ahora(13)||' '||coalesce(ahora(11),'nada'),'10 4 nada');
select audit_po_recibo('guardar',jsonb_build_object('po','PO-00007','req',gen_random_uuid(),'base',(select max(id) from audit.po_recibo),'lineas','[{"k":"10011#1","llego":0},{"k":"10012#1","llego":10},{"k":"10013#1","llego":4}]'::jsonb)) \g /dev/null
update audit.po_recibo set at=clock_timestamp() where id=(select max(id) from audit.po_recibo);
select lab('la corrige con el Bill ya marcado: no pierde los 4', hay(11)||' '||hay(12)||' '||hay(13),'20 30 24');
rollback;
begin;
select rec(5,6,4,'8 hours'), rec(2,6,4,'7 hours'), rec(4,6,4,'6 hours') \g /dev/null
select lab('sube y baja varias veces', hay(11),'24');
rollback;
