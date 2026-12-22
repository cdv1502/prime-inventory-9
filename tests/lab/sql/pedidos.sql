-- Pedidos tomados en el warehouse, en una COPIA LOCAL (nunca en Supabase). Datos inventados.
\set QUIET 1
\pset tuples_only on
\pset format unaligned
set client_min_messages=warning;
create or replace function public.lab(n text, got text, want text) returns text language sql as $$select case when got is not distinct from want then 'PASS ' else 'FAIL ' end||n||'  -> '||coalesce(got,'null')$$;
create or replace function public.perr(op text, p jsonb) returns text language plpgsql as $$begin perform audit_pedidos(op,p); return 'guardó'; exception when others then return sqlerrm; end$$;
insert into pi9.members(user_id,display_name,role) values ('00000000-0000-0000-0000-000000000001','Titular','owner'),('00000000-0000-0000-0000-000000000002','Contador','counter');
insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status) values ('1','A','MAZ KILO GRAPE MINT','MC',0,now(),'active'),('2','B','MAZ VAPE GRAPE MINT','MC',10,now(),'active'),('3','C','GRAPE 50% MINT','MC',1,now(),'active'),('4','D','VIEJO GRAPE MINT','MC',5,now(),'inactive');
set lab.uid='00000000-0000-0000-0000-000000000001';
select audit_sync('ingest','{"kind":"inv","doc":{"id":"9","number":"INV-9","status":"sent","party":"Rimon","date":"2026-12-01","created":"2026-12-01T12:00:00Z","modified":"2026-12-01T12:00:00Z"},"lines":[]}') \g /dev/null
create temp table z as select (select count(*) from audit.docs) docs, (select count(*) from audit.dispatch) marcas, (select count(*) from pi9.entries) conteos, (select sum(stock_on_hand) from public.pwc_items) stock;
\set A '\'{"id":"11111111-1111-1111-1111-111111111111","rev":0,"cliente":" RIMON  X ","lineas":[{"item_id":"2","name":"MAZ VAPE GRAPE MINT","pidio":10,"salio":10},{"item_id":null,"name":"Lychee ice","pidio":10,"salio":0}]}\'::jsonb'
\set I '\'{"id":"11111111-1111-1111-1111-111111111111"}\'::jsonb'
select lab('buscar: primero lo que hay, sin inactivos', (select string_agg(x->>'item_id',',') from jsonb_array_elements(audit_pedidos('buscar','{"q":"grape mint"}')) x),'3,2,1');
select lab('buscar: % no es comodín', (select string_agg(x->>'item_id',',') from jsonb_array_elements(audit_pedidos('buscar','{"q":"50%"}')) x),'3');
select lab('clientes de Zoho', audit_pedidos('clientes','{"q":"rim"}')::text,'["RIMON"]');
select lab('guardar', (select (r->>'rev')||(r->>'cliente') from audit_pedidos('guardar',:A) r),'1RIMON X');
select lab('doble toque', audit_pedidos('guardar',:A)->>'rev','1'); select lab('doble toque no duplica', count(*)::text,'1') from audit.pedidos;
select lab('pantalla vieja no pisa', perr('guardar',:A||'{"cliente":"OTRO"}'),'Este pedido cambió en otro teléfono. Ábrelo otra vez.');
select lab('enviado', jsonb_array_length(audit_pedidos('enviado',:I||'{"rev":1,"req":"r1"}')->'envios')::text,'1');
select lab('enviado repetido', jsonb_array_length(audit_pedidos('enviado',:I||'{"rev":1,"req":"r1"}')->'envios')::text,'1');
select lab('ya tiene factura', audit_pedidos('estado',:I||'{"estado":"facturado"}')->>'estado','facturado');
select lab('agregar más lo vuelve a abrir y guarda lo mandado', (select (r->>'rev')||(r->>'estado')||jsonb_array_length(r->'envios')||jsonb_array_length(r->'lineas') from audit_pedidos('guardar',:A||'{"rev":1,"lineas":[{"item_id":"2","name":"MAZ VAPE GRAPE MINT","pidio":12,"salio":12}]}') r),'2abierto11');
select lab('enviado de una versión vieja', perr('enviado',:I||'{"rev":1,"req":"r2"}'),'Este pedido cambió en otro teléfono. Ábrelo otra vez.');
select lab('no lo mandé: otro número no quita nada', jsonb_array_length(audit_pedidos('no_enviado',:I||'{"req":"zz"}')->'envios')::text,'1');
select lab('no lo mandé', jsonb_array_length(audit_pedidos('no_enviado',:I||'{"req":"r1"}')->'envios')::text,'0');
select lab('sin cliente', perr('guardar',:A||'{"id":"11111111-1111-1111-1111-111111111112","cliente":" "}'),'Escribe el nombre del cliente.');
select lab('sin productos', perr('guardar',:A||'{"id":"11111111-1111-1111-1111-111111111112","lineas":[]}'),'Agrega al menos un producto.');
select lab('cantidad negativa', perr('guardar',:A||'{"id":"11111111-1111-1111-1111-111111111112","lineas":[{"name":"X","pidio":-1,"salio":1}]}'),'Revisa las cantidades.');
select lab('repetido', perr('guardar',:A||'{"id":"11111111-1111-1111-1111-111111111112","lineas":[{"name":"X","pidio":1,"salio":1},{"name":"x ","pidio":1,"salio":1}]}'),'Hay un producto repetido.');
select lab('fecha del teléfono en el futuro: vale la del servidor', (audit_pedidos('guardar',:A||'{"id":"11111111-1111-1111-1111-111111111113","creado":"2099-01-01T00:00:00Z"}')->>'creado')::timestamptz::date::text, now()::date::text);
select lab('borrar', audit_pedidos('estado',:I||'{"estado":"borrado"}')->>'estado','borrado');
select lab('borrado no se guarda', perr('guardar',:A||'{"rev":2}'),'Este pedido se borró.');
select lab('borrado sale de la lista', jsonb_array_length(audit_pedidos('lista'))::text,'1');
select lab('facturas, marcas, conteos y existencias sin tocar', (select count(*) from z where docs=(select count(*) from audit.docs) and marcas=(select count(*) from audit.dispatch) and conteos=(select count(*) from pi9.entries) and stock=(select sum(stock_on_hand) from public.pwc_items))::text,'1');
set lab.uid='00000000-0000-0000-0000-000000000002'; select lab('Anibal no entra', perr('lista','{}'),'Solo el titular');
set role anon; select lab('sin sesión no entra', perr('lista','{}'),'permission denied for function audit_pedidos'); reset role;
