-- «El jefe ya lo corrigió» con facturas en draft. COPIA LOCAL, datos inventados.
\set ON_ERROR_STOP 0
\set QUIET 1
set client_min_messages=warning; set search_path=public;
create or replace function public.lab(n text, got text, want text) returns text language sql as $$select case when got is not distinct from want then 'PASS ' else 'FAIL ' end||n||'  -> '||coalesce(got,'null')||case when got is not distinct from want then '' else '  (correcto: '||want||')' end$$;
set lab.uid='00000000-0000-0000-0000-000000000001';
insert into pi9.members(user_id,display_name,role) values ('00000000-0000-0000-0000-000000000001','Titular','owner') on conflict do nothing;
create or replace function public.fact(id text,num text,lin jsonb,st text) returns void language sql as $$
 select audit_sync('ingest',jsonb_build_object('kind','inv','doc',jsonb_build_object('id',id,'number',num,'status',st,'party','X','date',current_date,'refs','','created',now()-interval '1 hour','modified',clock_timestamp()),'lines',lin));
 select audit_sync('run','{"fetched":1}');$$;
create or replace function public.ok(num text, it text) returns text language sql as $$select case when zoho_ok_at is null then 'no' else 'si' end from audit.rev_diffs where number=num and item_id=it$$;
create or replace function public.dif(num text, doc text, it text, z numeric, q numeric) returns void language sql as $$
 insert into audit.rev_diffs(number,item_id,doc_id,name,zoho_qty,salio_qty,decision,decided_at,decided_qty) values (num,it,doc,'P',z,q,'modificada',now(),q)
 on conflict (number,item_id) do update set decided_qty=excluded.decided_qty, zoho_ok_at=null; select audit.rev_actualizar();$$;
\pset tuples_only on
\pset format unaligned
-- 1 draft con la línea; Christian dijo «no salió» (0): NO está corregido
select fact('r1','INV-90001','[{"item_id":"1","name":"P","qty":1}]','draft') \g /dev/null
select dif('INV-90001','r1','1',1,0) \g /dev/null
select lab('1 draft con la línea, salió 0: no está corregido', ok('INV-90001','1'),'no');
-- 2 pasa a pagada sin cambiar la línea: sigue sin corregir
select fact('r1','INV-90001','[{"item_id":"1","name":"P","qty":1}]','paid') \g /dev/null
select audit.rev_actualizar() \g /dev/null
select lab('2 pagada con la línea: sigue sin corregir', ok('INV-90001','1'),'no');
-- 3 el jefe quita la línea: corregido
select fact('r1','INV-90001','[{"item_id":"9","name":"Q","qty":1}]','paid') \g /dev/null
select audit.rev_actualizar() \g /dev/null
select lab('3 el jefe quitó la línea: corregido', ok('INV-90001','1'),'si');
-- 4 vuelve a poner la línea: deja de estar corregido
select fact('r1','INV-90001','[{"item_id":"9","name":"Q","qty":1},{"item_id":"1","name":"P","qty":1}]','paid') \g /dev/null
select audit.rev_actualizar() \g /dev/null
select lab('4 la vuelve a poner: ya no está corregido', ok('INV-90001','1'),'no');
-- 5 el jefe corrige en el draft (lo baja a 0 antes de enviar): corregido
select fact('r5','INV-90005','[{"item_id":"1","name":"P","qty":3},{"item_id":"9","name":"Q","qty":1}]','draft') \g /dev/null
select dif('INV-90005','r5','1',3,0) \g /dev/null
select fact('r5','INV-90005','[{"item_id":"9","name":"Q","qty":1}]','draft') \g /dev/null
select audit.rev_actualizar() \g /dev/null
select lab('5 corregida en el draft: corregido', ok('INV-90005','1'),'si');
-- 6 borrada y rehecha: cuenta la nueva
select fact('r6a','INV-90006','[{"item_id":"1","name":"P","qty":10}]','sent') \g /dev/null
select dif('INV-90006','r6a','1',10,8) \g /dev/null
select audit_gone('resultado','{"id":"r6a","existe":false}') \g /dev/null
select fact('r6b','INV-90006','[{"item_id":"1","name":"P","qty":8}]','sent') \g /dev/null
select audit.rev_actualizar() \g /dev/null
select lab('6 borrada y rehecha con 8: corregido', ok('INV-90006','1'),'si');
-- 7 envío directo confirmado: queda como está
insert into audit.rev_diffs(number,item_id,doc_id,name,zoho_qty,salio_qty,decision,decided_at,decided_qty,zoho_ok_at,directo_po) values ('INV-90007','1','r7','P',80,80,'aceptada',now(),80,now(),'PO-1');
select audit.rev_actualizar() \g /dev/null
select lab('7 envío directo: no se toca', ok('INV-90007','1'),'si');
-- 8 sin cambios de conteo ni marcas
select lab('8 no crea marcas', (select count(*)::text from audit.dispatch where number like 'INV-900%'),'0');
