-- Página de Bayonne (qué ve y qué NO puede leer) e informe semanal. COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de la primera parte de simple.sql, del principio de stock.sql (hasta «== 1. Salidas») y de sql/2026-12-29_bayonne_informe.sql.
update public.pwc_items set stock_on_hand=20, synced_at=now()+interval '1 minute' where zoho_id in (select '100'||g from generate_series(1,40) g);
update public.pwc_items set stock_on_hand=0 where zoho_id in (select '100'||g from generate_series(41,60) g);
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000c1','carlos@lab'),('00000000-0000-0000-0000-000000000001','titular@lab'),('00000000-0000-0000-0000-000000000002','contador@lab'),('00000000-0000-0000-0000-000000000009','extrano@lab');
insert into audit.bayonne_acceso(user_id,nombre) values ('00000000-0000-0000-0000-0000000000c1','Carlos');
create or replace function public.z(i int, d numeric) returns void language sql as $$update public.pwc_items set stock_on_hand=stock_on_hand+d where zoho_id='100'||i$$;
create or replace function public.bay(i int) returns text language sql as $$select coalesce((select trim_scale(hay)||'/'||trim_scale(camino) from audit.bayonne_lista() where name='ITEM '||i),'no sale')$$;
create or replace function public.rar() returns text language sql as $$select coalesce((select string_agg(substr(y->>'name',6)||':'||(y->>'cambio'),' ' order by y->>'name') from jsonb_array_elements(audit_informe()->'raras') y),'nada')$$;
create or replace function public.fac() returns text language sql as $$select coalesce((select string_agg((f->>'number')||case when (f->>'draft')::boolean then '*' else '' end||' '||substr(l->>'name',6)||':'||(l->>'ahora')||'>'||(l->>'debe')||coalesce(' por '||(l->>'en_lugar'),''),', ' order by f->>'number', l->>'name') from jsonb_array_elements(audit_informe()->'facturas') f, jsonb_array_elements(f->'lineas') l),'nada')$$;
create or replace function public.stk() returns text language sql as $$select coalesce((select string_agg(substr(y->>'name',6)||':'||(y->>'cambio')||' '||(y->>'motivo'),', ' order by y->>'name') from jsonb_array_elements(audit_informe()->'stock') y),'nada')$$;

\echo == 1. Lo que ve Carlos
select lab('contado y nada más', bay(1),'20/0');
select fact('s1','INV-S1',null,now()-interval '1 hour',li('{"1":5,"2":3}')) \g /dev/null
select z(1,-5),z(2,-3) \g /dev/null
select lab('facturado y por preparar: ya no se ofrece', bay(1)||' '||bay(2),'15/0 17/0');
select lab('por preparar: Zoho cuadra', rar(),'nada');
select audit_simple('guardar',pantalla('s1','{"1":4}')) \g /dev/null
select lab('salieron 4 de 5: queda 16', bay(1)||' '||bay(2),'16/0 17/0');
select fact('s7','INV-S7',null,now()-interval '1 hour',li('{"11":25,"12":2}')), z(11,-25), z(12,-2) \g /dev/null
select audit_simple('esperar',pantalla('s7','{"11":14}','{"faltan":[{"item_id":"10011","qty_pendiente":11}]}')) \g /dev/null
select lab('en espera: resta solo lo apartado', bay(11)||' '||bay(12),'6/0 18/0');
select bill('b1','B-1','PO-00001',li('{"14":5,"45":3}')), z(14,5), z(45,3) \g /dev/null
select lab('en camino: lo que Zoho sumó y no ha llegado', bay(14)||' '||bay(45),'20/5 0/3');
insert into audit.item_hidden(item_id,name,motivo) values ('10020','ITEM 20','administrativo'),('10021','ITEM 21','no_vuelve'),('10046','ITEM 46','no_vuelve');
insert into audit.stock_base(item_id,qty,fuente) values ('10046',0,'fuera del conteo'),('10047',0,'fuera del conteo');
select lab('administrativo no sale; el que no vuelve, solo si queda; en 0 sí sale', bay(20)||' '||bay(21)||' '||bay(46)||' '||bay(47),'no sale 20/0 no sale 0/0');
set lab.uid='00000000-0000-0000-0000-0000000000c1';
select lab('solo 4 datos por producto', (select string_agg(distinct k,',' order by k) from jsonb_array_elements(bayonne_stock()->'items') i, jsonb_object_keys(i) k),'c,f,h,n');

\echo == 2. Lo que Carlos NO puede hacer (con su propio permiso en la base)
-- La copia local no trae estos permisos: en producción estas funciones son solo del servidor (comprobado el 29-dic-2026).
do $$ declare r record; begin for r in select p.oid::regprocedure f from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('audit_history','audit_numero','audit_po','audit_slip','audit_so','audit_sync','audit_tx','pi9_explain','pi9_photo_job') loop execute 'revoke all on function '||r.f||' from public, anon, authenticated'; end loop; end $$;
create or replace function auth.role() returns text language sql stable as $$select 'authenticated'$$;
insert into pi9.item_photo(zoho_id,base) values ('1001','zoho/1001-9');
insert into storage.objects(bucket_id,name) values ('pi9-fotos','zoho/1001-9-t.jpg'),('pi9-fotos','zoho/1001-9-m.jpg'),('pi9-fotos','new/papel.jpg'),('audit-evidence','inv/1/1.jpg'),('audit-evidence','zoho/1001-9-t.jpg');
grant usage on schema storage, auth to authenticated; grant select, insert, update, delete on storage.objects to authenticated;
create temp table prueba(que text, dijo text); grant all on prueba to authenticated;
set role authenticated;
select lab('entra a su página', (jsonb_array_length(bayonne_stock()->'items')>40)::text,'true');
select lab('fotos: solo las de productos', (select string_agg(bucket_id||':'||name,' ' order by name) from storage.objects),'pi9-fotos:zoho/1001-9-m.jpg pi9-fotos:zoho/1001-9-t.jpg');
do $$ declare r record; d text; begin
  -- Cada tabla y vista de las apps, una por una.
  reset role; create temp table rel as select n.nspname||'.'||quote_ident(c.relname) t from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','v','m','p') and n.nspname in ('audit','pi9','vault'); grant select on rel to authenticated; set role authenticated;
  for r in select t from rel loop begin execute 'select 1 from '||r.t||' limit 1'; d:='LEYÓ'; exception when insufficient_privilege then d:='no'; end; insert into prueba values(r.t,d); end loop; end $$;
select lab('tablas de Audit y PI9: ninguna', (select count(*) filter (where dijo<>'no')||' de '||(count(*)>40) from prueba),'0 de true');
truncate prueba;
do $$ declare r record; d text; a text; begin
  -- Cada función que un usuario con sesión puede llamar, con cada operación conocida.
  for r in select p.oid, p.proname f, p.pronargs n, p.proargtypes from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.prosecdef and has_function_privilege('authenticated',p.oid,'execute') and p.prorettype<>'trigger'::regtype and p.prorettype<>'event_trigger'::regtype loop
    select string_agg('null::'||format_type(t,null),',' order by o) into a from unnest(r.proargtypes::oid[]) with ordinality x(t,o);
    begin execute format('select %I(%s)',r.f,coalesce(a,'')) into d; d:='CONTESTÓ '||coalesce(left(d,30),'null'); exception when others then d:=sqlerrm; end; insert into prueba values(r.f,d);
  end loop; end $$;
select lab('funciones que le contestan', (select string_agg(que||'='||replace(dijo,'CONTESTÓ ',''),' ' order by que) from prueba where dijo like 'CONTESTÓ%' and que !~ '^bayonne_stock$' and que in (select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where nspname='public' and proname ~ '^(audit|pi9|pwc|bayonne)')),'audit_is_owner=false bayonne_entra=true bayonne_foto=false pi9_is_member=false');
\echo -- lo que le dijo cada una:
select '   '||que||': '||dijo from prueba where que ~ '^(audit|pi9|pwc|bayonne)' order by 1;
select lab('ciudad de entrega: ni leer ni escribir', falla($$select audit_entrega('lista')$$)||' '||falla($$select audit_entrega('guardar','{"kind":"inv","docs":[]}')$$)||' '||falla($$select audit_entrega('faltan')$$),'SIN_PERMISO SIN_PERMISO SIN_PERMISO');
select lab('informe semanal', falla($$select audit_informe()$$),'Solo el titular puede ver la auditoría');
select lab('no puede darse acceso ni cambiarlo', falla($$update audit.bayonne_acceso set activo=true$$),'permission denied for schema audit');
insert into prueba select 'borradas', count(*)::text from storage.objects;
do $$ begin delete from storage.objects; exception when others then null; end $$;
do $$ begin insert into storage.objects values('pi9-fotos','x.jpg'); insert into prueba values('subió','sí'); exception when others then insert into prueba values('subió','no'); end $$;
reset role;
select lab('no borra ni sube fotos', (select count(*) from storage.objects)||' '||(select dijo from prueba where que='subió'),'5 no');
set lab.uid='00000000-0000-0000-0000-000000000009'; set role authenticated;
select lab('un extraño: nada', falla($$select bayonne_stock()$$)||' '||(select count(*) from storage.objects),'SIN_ACCESO 0');
reset role; set lab.uid='00000000-0000-0000-0000-000000000002';
select lab('el contador de PI9 tampoco entra', falla($$select bayonne_stock()$$),'SIN_ACCESO');
set lab.uid=''; set role anon;
select lab('sin sesión: nada', falla($$select bayonne_stock()$$),'permission denied for function bayonne_stock');
reset role; update audit.bayonne_acceso set activo=false; set lab.uid='00000000-0000-0000-0000-0000000000c1'; set role authenticated;
select lab('acceso apagado: se corta al momento', falla($$select bayonne_stock()$$)||' '||(select count(*) from storage.objects),'SIN_ACCESO 0');
reset role; update audit.bayonne_acceso set activo=true; set lab.uid='00000000-0000-0000-0000-000000000001';
select lab('el titular también puede verla', (jsonb_array_length(bayonne_stock()->'items')>40)::text,'true');

\echo == 3. Informe semanal
select lab('salieron 4 de 5: se pide corregir la factura', fac()||' | '||rar(),'INV-S1 1:5>4 | nada');
select fact('s1','INV-S1',null,now()-interval '1 hour',li('{"1":4,"2":3}'),'sent',now()), z(1,1) \g /dev/null
select lab('el jefe la corrige: sale del informe', fac()||' | '||rar(),'nada | nada');
select fact('s2','INV-S2',null,now()-interval '1 hour',li('{"3":5}')), z(3,-5) \g /dev/null
select audit_simple('guardar',pantalla('s2')||'{"lineas":[{"item_id":"1003","salio":1,"cambio_item_id":"1004","cambio_por":"ITEM 4","cambio_qty":4}]}') \g /dev/null
select lab('cambio de producto', fac(),'INV-S2 3:5>1, INV-S2 4:0>4 por ITEM 3');
insert into audit.docs(kind,doc_id,number,doc_date,status,zoho_modified,zoho_created) values ('adj','a1','S2',current_date,'adjusted',now(),now()); select z(3,4), z(4,-4) \g /dev/null
select lab('lo arregló con un ajuste de stock: no se pide otra vez', fac()||' | '||rar(),'nada | nada');
select fact('s3','INV-S3',null,now()-interval '1 hour',li('{"5":5}'),'draft') \g /dev/null
select audit_simple('guardar',pantalla('s3','{"5":2}')) \g /dev/null
select lab('salió y sigue en Draft: se pide, y el stock no se culpa', fac()||' | '||rar(),'INV-S3* 5:5>2 | nada');
select fact('s4','INV-S4',null,now()-interval '1 hour',li('{"6":5}'),'paid'), z(6,-5) \g /dev/null
select audit_simple('guardar',pantalla('s4','{"6":3}')) \g /dev/null
select lab('factura cerrada: solo stock, y no nombra pagos', stk()||' | '||fac(),'6:2 factura | INV-S3* 5:5>2');
select lab('nada de dinero ni pagos', (audit_informe()::text !~* 'paid|overdue|price|rate|amount|\$')::text,'true');
select fact('s5','INV-S5',null,now()-interval '1 hour',li('{"7":5}')), z(7,-5) \g /dev/null
select audit_simple('guardar',pantalla('s5','{}','{"bayonne":[{"item_id":"1007","qty":3}]}')) \g /dev/null
select lab('vino de Bayonne: devolver a Irvington', stk(),'6:2 factura, 7:3 bayonne');
insert into audit.so_orders(so_id,number,so_date,status,customer,lines,zoho_modified) values('so1','SO-00902',current_date,'open','X','[{"item_id":"1008","name":"ITEM 8","qty":10}]',now());
select audit_ordenes('marcar','{"so_id":"so1","lineas":[{"item_id":"1008","salio":10}]}') \g /dev/null
select lab('orden enviada sin factura: no es error', rar(),'nada');
select lab('…y Carlos ya no la ve', bay(8),'10/0');
select fact('s8','INV-S8','SO-00902',now(),li('{"8":10}'),'sent',now()), z(8,-10) \g /dev/null
select lab('llega su factura: no resta dos veces', bay(8)||' '||rar(),'10/0 nada');
select lab('no ha llegado', (select string_agg((l->>'number')||' '||(l->>'dias')||' '||(select string_agg((y->>'name')||' '||(y->>'falta'),',' order by y->>'name') from jsonb_array_elements(l->'lineas') y),' ') from jsonb_array_elements(audit_informe()->'no_llego') l),'B-1 1 ITEM 14 5,ITEM 45 3');
insert into audit.po_recibo(req,po_id,po_number,lineas,at) values(gen_random_uuid(),'p3','PO-00003','[{"k":"a","item_id":"10017","name":"ITEM 17","pedido":10,"llego":6}]',now());
select lab('llegó y el jefe no ha hecho el Bill: no es error', rar()||' '||bay(17),'nada 26/0');
select z(18,-2) \g /dev/null
select lab('Zoho no cuadra sin motivo: aparte, solo para Christian', rar()||' | '||stk(),'18:2 | 6:2 factura, 7:3 bayonne');
insert into audit.por_contar(item_id,name,number,tipo,at) values('10018','ITEM 18','INV-S1','hay',now()); select audit_stock('contado','{"item_id":"10018","qty":19}') \g /dev/null
select lab('lo contó: va al informe con lo que falta', stk()||' | '||rar(),'18:1 contado, 6:2 factura, 7:3 bayonne | nada');
select bill('b2','B-2',null,li('{"19":2}')), z(19,2) \g /dev/null
select audit_write('despacho','{"kind":"bill","doc_id":"b2","estado":"cambio","lineas":[{"item_id":"10019","salio":3}]}') \g /dev/null
select lab('llegó de más en un Bill', (select string_agg((l->>'number')||' '||(y->>'name')||' '||(y->>'ahora')||'>'||(y->>'debe'),' ') from jsonb_array_elements(audit_informe()->'compras') l, jsonb_array_elements(l->'lineas') y),'B-2 ITEM 19 2>3');
update public.pwc_items set synced_at=now()-interval '1 hour' where zoho_id='10022'; select fact('s9','INV-S9',null,now(),li('{"22":4}'),'sent',now()) \g /dev/null
select lab('factura leída antes que el stock: no se culpa a nadie', rar(),'nada');
update audit.docs set doc_date='2026-12-18' where doc_id='s3';
select lab('facturas viejas ya revisadas: no vuelven', fac(),'nada');
