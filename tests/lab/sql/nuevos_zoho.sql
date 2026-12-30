-- Productos nuevos del conteo que el jefe metió en Zoho con un Bill y otros nombres. COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de la primera parte de simple.sql, el principio de stock.sql, 2026-12-29_audit_fue_directo.sql y 2026-12-30_audit_nuevos_zoho.sql.
create or replace function public.camp() returns uuid language sql as $$select id from pi9.campaigns where mode='official' order by created_at desc limit 1$$;
create or replace function public.item(z text,n text,s numeric) returns void language sql as $$insert into public.pwc_items(zoho_id,name,stock_on_hand,zoho_status,synced_at) values(z,n,s,'active',now()) on conflict(zoho_id) do update set name=excluded.name,stock_on_hand=excluded.stock_on_hand,synced_at=now()$$;
create or replace function public.cua() returns text language sql as $$select coalesce(string_agg(name||':'||estado||' '||trim_scale(debe_haber)||'/'||coalesce(trim_scale(zoho)::text,'-'),', ' order by name),'todo bien') from audit.cuadre_items(camp()) where estado<>'ok' and (nuevo or item_ref in ('I50'))$$;
create or replace function public.h(z text) returns text language sql as $$select coalesce((select trim_scale(hay)::text from audit.stock() where item_id=z),'-')$$;
create or replace function public.todo() returns text language sql as $$select h('N1')||' '||h('N2')||' '||h('10050')||' '||h('N4')$$;
create or replace function public.pre(b text) returns text language sql as $$select coalesce((select contado_despues::text from audit.llegadas() where number=b),'fuera de la lista')$$;
-- N1 mismo nombre, N2 otro nombre, el 50 (contado 0) convertido en otro, N4 uno viejo en 0 fuera del conteo.
insert into pi9.cut(campaign_id,item_ref,zoho_id,sku,name,kind,count_unit,zoho_stock,zoho_status) select camp(),r,null,r,n,'eligible','MC',null,'new_in_count' from (values('NEW-1','JAR UNO'),('NEW-2','TONGS DOS X48'),('NEW-3','WHITE CAKE'),('NEW-4','MIRAGE 9')) v(r,n);
select cuenta('NEW-1',3,now()-interval '5 days'),cuenta('NEW-2',119,now()-interval '5 days'),cuenta('NEW-3',1,now()-interval '5 days'),cuenta('NEW-4',12,now()-interval '5 days'),cuenta('I50',0,now()-interval '2 days') \g /dev/null
insert into audit.stock_base(item_id,qty,at,fuente) values('N4',0,now()-interval '1 day','fuera del conteo');
insert into audit.docs(kind,doc_id,number,status,zoho_modified,zoho_created) values('adj','aj','AJ-1','adjusted',now()-interval '1 day',now()-interval '1 day');
insert into audit.doc_events(kind,doc_id,number,item_id,change,delta,zoho_modified) values('adj','aj','AJ-1','10050','new',-10,now()-interval '1 day');
select item('10050','VIEJO 50',0),item('N4','MIRAGE 9',0) \g /dev/null
create table foto as select (select md5(string_agg(l::text,'' order by l::text)) from pi9.lines l) l,(select md5(string_agg(x::text,'' order by x::text)) from pi9.cut x) c;
select lab('el 0 de fuera del conteo ya no le gana a lo contado', h('N4'),'12');
select bill('t1','testeting','PO-T',(select jsonb_agg(jsonb_build_object('item_id',i,'name',n,'qty',q)) from (values('N1','JAR UNO',3),('N2','ZEBRA FANCY TONGS',119),('10050','SB WHITE CAKE',1),('N4','MIRAGE 9',12)) v(i,n,q)),now()-interval '3 hours') \g /dev/null
select item('N1','JAR UNO',3),item('N2','ZEBRA FANCY TONGS',119),item('10050','SB WHITE CAKE',1),item('N4','MIRAGE 9',12) \g /dev/null
insert into audit.nuevo_zoho values(camp(),'NEW-2','N2'),(camp(),'NEW-3','10050');
select lab('nuestro stock = lo contado', todo(),'3 119 1 12');
select lab('Zoho cuadra, sin diferencias falsas', cua(),'todo bien');
select lab('el que se reusó sale una sola vez', (select string_agg(item_ref||':'||trim_scale(contado)||':'||trim_scale(dif_conteo),',') from audit.cuadre_items(camp()) where zoho_id='10050'),'I50:1:-10');
select lab('«Ya llegó» pregunta si ya estaban', pre('testeting'),'true');
select audit_write('despacho','{"kind":"bill","doc_id":"t1","estado":"completo","nota":"Llegó antes de contar","lineas":[{"item_id":"N1","salio":3},{"item_id":"N2","salio":119},{"item_id":"10050","salio":1},{"item_id":"N4","salio":12}]}') \g /dev/null
select lab('«Sí, ya estaban»: sale de la lista y no suma', pre('testeting')||' | '||todo(),'fuera de la lista | 3 119 1 12');
select item('N1','JAR OTRO NOMBRE',3),item('N2','TENAZAS',119) \g /dev/null
insert into audit.nuevo_zoho values(camp(),'NEW-1','N1');
select lab('el jefe vuelve a cambiar los nombres: nada cambia', todo()||' | '||cua(),'3 119 1 12 | todo bien');

\echo == Lo que viene después sí cuenta
select bill('t2','B-T2',null,'[{"item_id":"N1","name":"JAR","qty":3}]',now()-interval '1 hour') \g /dev/null
select item('N1','JAR OTRO NOMBRE',6) \g /dev/null
select lab('llega más, la misma cantidad: Zoho cuadra', cua(),'todo bien');
select audit_write('despacho','{"kind":"bill","doc_id":"t2","estado":"completo","lineas":[{"item_id":"N1","salio":3}]}') \g /dev/null
select lab('y se suma a nuestro stock', h('N1'),'6');
select fact('fz','INV-Z',null,now()-interval '30 minutes','[{"item_id":"N2","name":"T","qty":19}]') \g /dev/null
select audit_write('despacho','{"kind":"inv","doc_id":"fz","estado":"completo","lineas":[{"item_id":"N2","facturado":19,"salio":19}]}') \g /dev/null
select item('N2','TENAZAS',100) \g /dev/null
select lab('sale una parte', h('N2')||' | '||cua(),'100 | todo bien');
select item('N2','TENAZAS',95) \g /dev/null
select lab('una diferencia de verdad sí se ve', cua(),'TONGS DOS X48:surplus 100/95');
select lab('el conteo no se toca', (select (f.l=(select md5(string_agg(y::text,'' order by y::text)) from pi9.lines y))||' '||(f.c=(select md5(string_agg(x::text,'' order by x::text)) from pi9.cut x)) from foto f),'true true');
