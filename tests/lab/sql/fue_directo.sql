-- «Fue directo al cliente» desde «En Zoho pero no ha llegado». COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de la primera parte de simple.sql, el principio de stock.sql (hasta «== 1. Salidas») y sql/2026-12-29_audit_fue_directo.sql.
create or replace function public.fd(op text, b text, i text default null, r uuid default gen_random_uuid()) returns jsonb language sql as $$select audit_fue_directo(op, jsonb_build_object('doc_id',b,'inv_doc_id',i,'req',r))$$;
create or replace function public.ops(b text) returns text language sql as $$select coalesce(string_agg(x->>'number',' '),'-') from jsonb_array_elements(fd('opciones',b)) x$$;

\echo == Caso 18856: una parte salió de aquí y la otra fue directo
select fact('f1','INV-F1',null,now()-interval '5 hours',li('{"1":10,"2":1,"3":4}')) \g /dev/null
select audit_simple('guardar',pantalla('f1','{"1":4,"2":0,"3":3}')) \g /dev/null
select fact('f2','INV-F2',null,now()-interval '5 hours',li('{"1":10,"2":1}')) \g /dev/null
select audit_simple('guardar',pantalla('f2','{"1":5,"2":0}')) \g /dev/null
insert into audit.directo(inv_number,inv_doc_id,item_id,name,qty,bill_doc_id,bill_number,estado) values('INV-F1','f1','1002','ITEM 2',1,'d1','B-D1','no');
select bill('d1','B-D1','PO-00001',li('{"1":6,"2":1}'),now()-interval '3 hours') \g /dev/null
select lab('antes', lle('B-D1')||' | '||hay(1)||' '||hay(2)||' '||hay(3)||' | '||inf('INV-F1'),'1:6/6 2:1/1 | 11 20 17 | 1:10>4, 2:1>0, 3:4>3');
select lab('propone solo la factura que cuadra', ops('d1'),'INV-F1');
select lab('otra factura: no deja', falla($$select fd('guardar','d1','f2')$$),'Esa factura cambió. Prueba otra vez.');
create table foto as select (select jsonb_agg(to_jsonb(x) order by id) from audit.rev_diffs x) rev, (select jsonb_agg(to_jsonb(x) order by id) from audit.directo x) dir, (select jsonb_agg(to_jsonb(x) order by event_id) from audit.conteo_resp x) resp, (select max(id) from audit.dispatch) dis;
select fd('guardar','d1','f1','11111111-1111-1111-1111-111111111111') \g /dev/null
select lab('sale de la lista y nuestro stock no cambia', coalesce(lle('B-D1'),'-')||' | '||hay(1)||' '||hay(2)||' '||hay(3),'- | 11 20 17');
select lab('no es error del jefe; lo otro que faltó sí', inf('INV-F1'),'3:4>3');
select lab('la factura queda bien marcada', ult('f1'),'falto 1=10,2=1,3=3');
select lab('nada que revisar', coalesce(audit.revisar('f1')::text,'-'),'-');
select lab('doble toque: una sola vez', (fd('guardar','d1','f1','11111111-1111-1111-1111-111111111111')->>'repetido')||' '||(select count(*) from audit.dispatch where doc_id='f1'),'true 2');
select audit_fue_directo('deshacer','{"req":"11111111-1111-1111-1111-111111111111"}') \g /dev/null
select lab('deshacer: todo como antes', (select ((select jsonb_agg(to_jsonb(x) order by id) from audit.rev_diffs x)=rev)||' '||((select jsonb_agg(to_jsonb(x) order by id) from audit.directo x)=dir)||' '||((select jsonb_agg(to_jsonb(x) order by event_id) from audit.conteo_resp x) is not distinct from resp)||' '||((select max(id) from audit.dispatch)=dis) from foto),'true true true true');
select lab('deshacer: vuelve a la lista', lle('B-D1')||' | '||hay(1)||' '||hay(2),'1:6/6 2:1/1 | 11 20');
select fd('guardar','d1','f1','22222222-2222-2222-2222-222222222222') \g /dev/null
select fact('f1','INV-F1',null,now()-interval '5 hours',li('{"1":10,"2":1,"3":3}'),'sent',now()) \g /dev/null
select lab('el jefe corrige lo otro: nada por revisar ni para el informe', coalesce(audit.revisar('f1')::text,'-')||' | '||inf('INV-F1')||' | '||hay(1),'- | 3:4>3 ok | 11');
select desh('f1') \g /dev/null
select desh('f1') \g /dev/null
select lab('deshacer la marca desde la factura no inventa cajas', hay(1)||' '||hay(2),'11 20');

\echo == Sin factura
select bill('d2','B-D2',null,li('{"5":7}'),now()-interval '2 hours') \g /dev/null
select lab('sin facturas que cuadren', ops('d2'),'-');
select fd('guardar','d2',null,'33333333-3333-3333-3333-333333333333') \g /dev/null
select lab('sale de la lista y no suma', coalesce(lle('B-D2'),'-')||' '||hay(5),'- 20');
select fact('f3','INV-F3',null,now()-interval '1 hour',li('{"5":7}')) \g /dev/null
select audit_simple('guardar',pantalla('f3','{"5":7}','{"directo":["1005"]}')) \g /dev/null
select lab('la factura llega después y dice «fue directo»: una sola vez', (select string_agg(inv_number||':'||trim_scale(qty),' ') from audit.directo where bill_doc_id='d2')||' | '||hay(5),'INV-F3:7 | 20');
select bill('d3','B-D3',null,li('{"6":3}'),now()-interval '2 hours') \g /dev/null
select fd('guardar','d3',null,'44444444-4444-4444-4444-444444444444') \g /dev/null
select audit_fue_directo('deshacer','{"req":"44444444-4444-4444-4444-444444444444"}') \g /dev/null
select lab('deshacer sin factura', lle('B-D3'),'6:3/3');

\echo == Llegó una parte y el resto fue directo
select bill('d4','B-D4',null,li('{"7":10}'),now()-interval '2 hours') \g /dev/null
select audit_write('despacho','{"kind":"bill","doc_id":"d4","estado":"falto","lineas":[{"item_id":"1007","salio":4}]}') \g /dev/null
select fd('guardar','d4') \g /dev/null
select lab('solo suma lo que llegó aquí', coalesce(lle('B-D4'),'-')||' '||hay(7),'- 24');

\echo == Permisos y cuidado
select fact('f4','INV-F4',null,now()-interval '1 hour',li('{"8":5}')) \g /dev/null
select audit_simple('guardar',pantalla('f4','{"8":2}')) \g /dev/null
select bill('d5','B-D5',null,li('{"8":3}'),now()) \g /dev/null
select fact('f4','INV-F4',null,now()-interval '1 hour',li('{"8":4}'),'sent',now()+interval '1 minute') \g /dev/null
select lab('el jefe cambió la factura y no se ha revisado: no se propone', ops('d5'),'-');
set lab.uid='00000000-0000-0000-0000-000000000002';
select lab('el contador no entra', falla($$select fd('opciones','d5')$$),'Solo el titular puede ver la auditoría');
set lab.uid='00000000-0000-0000-0000-000000000001';
select lab('PI9 y Zoho no cambian', (select sum(qty) from pi9.lines where item_ref='I1')||' '||(select trim_scale(stock_on_hand) from public.pwc_items where zoho_id='1001'),'20 10');
