-- Menos preguntas del conteo. COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de la primera parte de simple.sql, el principio de stock.sql (hasta «== 1. Salidas») y sql/2026-12-30_audit_menos_preguntas.sql.
-- Todos los productos: Zoho 10 en la foto, contados 20 hace 2 días (sobran 10). Los I4x: contados 4 (faltan 6).
select count(cuenta('I'||g,4,now()-interval '2 days')) from generate_series(41,50) g \g /dev/null
create or replace function public.que(r text) returns text language sql as $$select coalesce((select string_agg((m->>'number')||' '||coalesce(m->>'final','?'),', ' order by m->>'t', m->>'number') from jsonb_array_elements(audit_conteo('estado')->'productos') x, jsonb_array_elements(x->'movs') m where x->>'item_ref'=r),'nada')$$;
create or replace function public.cuq(r text) returns text language sql as $$select coalesce((select string_agg((p->>'number')||coalesce(' '||(p->>'po'),''),', ') from audit.cuadre_items((select id from pi9.campaigns where status='open')) c, jsonb_array_elements(c.preguntas) p where c.item_ref=r),'no pregunta')$$;
create or replace function public.marca(d text, i int, q int, t timestamptz) returns void language sql as $$
 select audit_write('despacho',jsonb_build_object('kind','inv','doc_id',d,'estado','completo','lineas',jsonb_build_array(jsonb_build_object('item_id','100'||i,'facturado',q,'salio',q))));
 update audit.dispatch set marked_at=t where kind='inv' and doc_id=d$$;
update public.pwc_items set synced_at=now() \g /dev/null

\echo == Factura registrada después de contar, y al contar ya faltaban
select fact('a1','INV-A1',null,now()-interval '3 hours',li('{"41":5}')) \g /dev/null
select lab('sin marca: se pregunta', que('I41')||' | '||cuq('I41'),'INV-A1 ? | INV-A1');
select marca('a1',41,5,now()-interval '5 hours') \g /dev/null
select lab('marcada otro día, después de contar: no se pregunta', que('I41')||' | '||cuq('I41'),'INV-A1 despues | no pregunta');
select fact('a2','INV-A2',null,now()-interval '3 hours',li('{"42":5}')) \g /dev/null
select marca('a2',42,5,now()-interval '2 days'+interval '1 minute') \g /dev/null
-- Mismo día en Nueva York (si la prueba corre justo a medianoche, este caso puede cambiar).
select lab('marcada el mismo día que contó: se sigue preguntando', que('I42')||' | '||cuq('I42'),'INV-A2 ? | INV-A2');
select fact('a3','INV-A3',null,now()-interval '3 hours',li('{"43":5}')) \g /dev/null
select marca('a3',43,5,now()-interval '3 days') \g /dev/null
select lab('marcada antes de contar: nunca «después»', (que('I43')<>'INV-A3 despues')::text,'true');
select audit_conteo('responder',jsonb_build_object('event_id',(select id from audit.doc_events where doc_id='a1'),'cuando','antes')) \g /dev/null
select lab('su respuesta manda sobre la marca', que('I41'),'INV-A1 antes');

\echo == Bill después de contar, y al contar ya sobraban
select bill('b1','BB-1','PO-01395','[{"item_id":"1001","name":"ITEM 1","qty":2},{"item_id":"1002","name":"ITEM 2","qty":1}]',now()-interval '2 hours') \g /dev/null
select lab('se pregunta y dice la P.O.', que('I1')||' | '||cuq('I1')||' | '||(select m->>'po' from jsonb_array_elements(audit_conteo('estado')->'productos') x, jsonb_array_elements(x->'movs') m where x->>'item_ref'='I1'),'BB-1 ? | BB-1 PO-01395 | PO-01395');

\echo == El ajuste del jefe
insert into audit.docs(kind,doc_id,number,status,zoho_modified,zoho_created) values('adj','aj','AJ-1','adjusted',now()-interval '1 hour',now()-interval '1 hour');
insert into audit.doc_events(kind,doc_id,number,item_id,change,delta,zoho_modified) select 'adj','aj','AJ-1','100'||g,'new',10,now()-interval '1 hour' from generate_series(3,6) g;
update public.pwc_items set stock_on_hand=20 where zoho_id in ('1003','1004') \g /dev/null
create temp table antes as select que('I3') q, dif('I3') d, (select to_jsonb(c) from audit.cuadre_items((select id from pi9.campaigns where status='open')) c where item_ref='I3') c;
select lab('no se pregunta', (select q||' | '||d from antes),'AJ-1 despues | 10 / dudas 0');
select audit_conteo('responder',jsonb_build_object('event_id',(select id from audit.doc_events where doc_id='aj' and item_id='1003'),'cuando','antes')) \g /dev/null
select lab('tocar «ya había entrado» por error no cambia nada', (select (que('I3')=q and dif('I3')=d and c=(select to_jsonb(x) from audit.cuadre_items((select id from pi9.campaigns where status='open')) x where item_ref='I3'))::text from antes),'true');
select lab('Zoho cuadra', (select estado from audit.cuadre_items((select id from pi9.campaigns where status='open')) where item_ref='I3'),'ok');
