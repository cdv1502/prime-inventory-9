-- «Se trajo de Bayonne» contra el conteo oficial, en una COPIA LOCAL (nunca en Supabase). Datos inventados.
-- Regla de oro: Zoho de hoy + ajuste del conteo (lo que PI9 le da al jefe) = lo que de verdad queda en el estante.
\set ON_ERROR_STOP 0
\set QUIET 1
set client_min_messages=warning; set search_path=public;
create or replace function public.lab(n text, got text, want text) returns text language sql as $$select case when got is not distinct from want then 'PASS ' else 'FAIL ' end||n||'  -> '||coalesce(got,'null')||case when got is not distinct from want then '' else '  (correcto: '||want||')' end$$;
create or replace function auth.role() returns text language sql as $$select ''::text$$;
set lab.uid='00000000-0000-0000-0000-000000000001';
insert into pi9.members(user_id,display_name,role) values ('00000000-0000-0000-0000-000000000001','Titular','owner');
insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status) select '20'||g,'S'||g,'ITEM '||g,'MC',case when g=10 then 58 else 10 end,now()-interval '3 days','active' from generate_series(10,40) g;
insert into pi9.items(item_ref,zoho_id,sku,name,kind,count_unit,source) select 'I'||g,'20'||g,'S'||g,'ITEM '||g,'eligible','MC','x' from generate_series(10,40) g;
select pi9('open','{"name":"Of","mode":"official"}') \g /dev/null
create or replace function public.cuenta(r text,q int,t timestamptz) returns void language sql as $$insert into pi9.entries(id,campaign_id,item_ref,user_id,device,op,qty,unit,client_at,server_at) select gen_random_uuid(),id,r,'00000000-0000-0000-0000-000000000001','LAB',case when q=0 then 'zero' else 'count' end,q,'MC',t,t from pi9.campaigns where status='open' $$;
create or replace function public.fact(id text,num text,creado timestamptz,lin jsonb,st text default 'sent',modi timestamptz default null) returns void language sql as $$
 select audit_sync('ingest',jsonb_build_object('kind','inv','doc',jsonb_build_object('id',id,'number',num,'status',st,'party','X','date',(creado at time zone 'America/New_York')::date,'refs','','created',creado,'modified',coalesce(modi,creado)),'lines',lin));
 select audit_sync('run','{"fetched":1}');$$;
create or replace function public.l1(r int,q int) returns jsonb language sql as $$select jsonb_build_array(jsonb_build_object('item_id','20'||r,'name','ITEM '||r,'qty',q))$$;
create or replace function public.x(r text) returns jsonb language sql as $$select x from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'item_ref'=r$$;
-- Lo que PI9 escribe en «Quantity Adjusted», y cómo queda Zoho después de aplicarlo.
create or replace function public.aj(r text) returns numeric language sql as $$select tt.total-(c.zoho_stock+coalesce((public.x(r)->>'ajuste_antes')::numeric,0)) from pi9.totals tt join pi9.cut c using(campaign_id,item_ref) where item_ref=r$$;
create or replace function public.queda(r text) returns text language sql as $$select trim_scale(c.zoho_stock+coalesce((select sum(delta) from audit.doc_events e where e.item_id=c.zoho_id and e.zoho_modified>k.cut_synced_at),0)+public.aj(r))||' dudas '||coalesce(public.x(r)->>'sin_decidir','0') from pi9.cut c join pi9.campaigns k on k.id=c.campaign_id where c.item_ref=r$$;
create or replace function public.guarda(op text,num text,extra jsonb) returns jsonb language sql as $$select audit_simple(op, jsonb_build_object('req',gen_random_uuid(),'doc_id',d.doc_id,'base',(select max(id) from audit.dispatch where kind='inv' and doc_id=d.doc_id),'zoho_modified',d.zoho_modified,
 'productos',(select count(*) from audit.doc_lines l where l.kind='inv' and l.doc_id=d.doc_id),'en_espera',exists(select 1 from audit.prep p where p.number=num and p.estado='esperando'),
 'lineas',(select jsonb_agg(jsonb_build_object('item_id',l.item_id,'salio',l.qty)) from audit.doc_lines l where l.kind='inv' and l.doc_id=d.doc_id))||extra) from audit.docs d where d.kind='inv' and d.doc_id=audit.num_live(num)$$;
create or replace function public.bay(r int,q numeric) returns jsonb language sql as $$select jsonb_build_object('bayonne',jsonb_build_array(jsonb_build_object('item_id','20'||r,'qty',q)))$$;
\pset tuples_only on
\pset format unaligned

-- A) El caso real de PA 15: Zoho 58, la factura quita 2, en el estante hay 0. En espera, y se cuenta ANTES de terminar la orden.
select fact('a','INV-1',now()-interval '1 day',l1(10,2)) \g /dev/null
select audit_prep('marcar','{"number":"INV-1","estado":"esperando"}') \g /dev/null
select cuenta('I10',0,now()-interval '1 hour') \g /dev/null
select audit_sync('run','{"fetched":1}') \g /dev/null
select lab('A1 sin anotar Bayonne el ajuste salía mal', aj('I10')::text||' '||queda('I10'),'-58 -2 dudas 0');
select guarda('guardar','INV-1',bay(10,2)) \g /dev/null
select lab('A2 anotado: ajuste -56 y Zoho queda en 0', aj('I10')::text||' '||queda('I10'),'-56 0 dudas 0');
select lab('A3 la orden sale completa y no va al informe', (select estado from audit.dispatch where number='INV-1' order by id desc limit 1)||' '||(select count(*) from audit.rev_diffs where number='INV-1'),'completo 0');
select lab('A4 el informe lo anota y dice que el conteo lo corrige', (select (z->>'qty')||' '||(z->>'conteo_corrige') from jsonb_array_elements(audit_rev_informe()->'bayonne') z),'2 true');
select lab('A5 sale en lo hecho', (select z->'bayonne'->0->>'qty' from jsonb_array_elements(audit_simple('hecho')->'hechas') z where z->>'number'='INV-1'),'2');
select audit_simple('deshacer',jsonb_build_object('req',gen_random_uuid(),'doc_id','a','id',(select max(id) from audit.dispatch where doc_id='a'))) \g /dev/null
select lab('A6 Deshacer quita también Bayonne', (select count(*) from audit.bayonne)::text||' '||(select estado from audit.prep where number='INV-1'),'0 esperando');

-- B) Sale antes de contar. Estante 10, todo de Bayonne.
select fact('b','INV-2',now()-interval '1 day',l1(11,2)) \g /dev/null
select guarda('guardar','INV-2',bay(11,2)) \g /dev/null
select cuenta('I11',10,now()+interval '1 minute') \g /dev/null
select lab('B sale y luego se cuenta', queda('I11'),'10 dudas 0');
-- C) Se cuenta antes y la factura llega después. Todo de Bayonne: el estante sigue en 10.
select cuenta('I12',10,now()-interval '5 hours') \g /dev/null
select fact('c','INV-3',now()-interval '4 hours',l1(12,2)) \g /dev/null
select guarda('guardar','INV-3',bay(12,2)) \g /dev/null
select lab('C se cuenta y luego sale', queda('I12'),'10 dudas 0');
-- D) Parte de Bayonne: pide 5, 2 de Bayonne, 3 del estante. Contado antes de salir: quedan 7.
select cuenta('I13',10,now()-interval '5 hours') \g /dev/null
select fact('d','INV-4',now()-interval '4 hours',l1(13,5)) \g /dev/null
select guarda('guardar','INV-4',bay(13,2)) \g /dev/null
select lab('D parte de Bayonne, contado antes de salir', queda('I13'),'7 dudas 0');
-- E) Igual, pero contado después de salir: contó 7, quedan 7.
select fact('e','INV-5',now()-interval '1 day',l1(14,5)) \g /dev/null
select guarda('guardar','INV-5',bay(14,2)) \g /dev/null
select cuenta('I14',7,now()+interval '1 minute') \g /dev/null
select lab('E parte de Bayonne, contado después de salir', queda('I14'),'7 dudas 0');
-- F) En espera por otro producto, con parte de Bayonne ya anotada, y se cuenta durante la espera. ITEM 15: 5 (2 de Bayonne); falta ITEM 16.
select fact('f','INV-6',now()-interval '1 day',l1(15,5)||l1(16,1)) \g /dev/null
select guarda('esperar','INV-6',bay(15,2)||'{"faltan":[{"item_id":"2016","qty_pendiente":1}]}') \g /dev/null
select cuenta('I15',10,now()-interval '1 hour') \g /dev/null
select lab('F1 contado en espera', queda('I15'),'7 dudas 0');
select guarda('guardar','INV-6',bay(15,2)) \g /dev/null
select lab('F2 sale después: igual', queda('I15'),'7 dudas 0');
-- G) Restada ANTES del corte y en espera: 4, 1 de Bayonne. El estante tiene 13 (10 + 3 por salir); al final quedan 10.
select fact('g','INV-7',now()-interval '5 days',l1(17,4)) \g /dev/null
select guarda('guardar','INV-7','{}') \g /dev/null
select audit_simple('deshacer',jsonb_build_object('req',gen_random_uuid(),'doc_id','g','id',(select max(id) from audit.dispatch where doc_id='g'))) \g /dev/null
select audit_prep('marcar','{"number":"INV-7","estado":"esperando"}') \g /dev/null
select cuenta('I17',13,now()-interval '1 hour') \g /dev/null
select guarda('guardar','INV-7',bay(17,1)) \g /dev/null
select lab('G de antes del corte y en espera', queda('I17'),'10 dudas 0');
-- H) El jefe la borra y la rehace después de contar: sigue valiendo una sola vez.
select cuenta('I18',10,now()-interval '5 hours') \g /dev/null
select fact('h1','INV-8',now()-interval '4 hours',l1(18,2)) \g /dev/null
select guarda('guardar','INV-8',bay(18,2)) \g /dev/null
select audit_gone('resultado','{"id":"h1","existe":false}') \g /dev/null
select lab('H0 borrada y todavía sin rehacer', queda('I18'),'10 dudas 0');
select fact('h2','INV-8',now()+interval '1 minute',l1(18,2)) \g /dev/null
select lab('H borrada y rehecha', queda('I18'),'10 dudas 0');
-- I) El jefe quita las 2 de la factura: ya no hay nada que corregir.
select cuenta('I19',10,now()-interval '5 hours') \g /dev/null
select fact('i','INV-9',now()-interval '4 hours',l1(19,2)||l1(20,1)) \g /dev/null
select guarda('guardar','INV-9',bay(19,2)) \g /dev/null
select fact('i','INV-9',now()-interval '4 hours',l1(20,1),'sent',now()+interval '1 minute') \g /dev/null
select lab('I el jefe las quita de la factura', queda('I19'),'10 dudas 0');
-- J) Reglas: ni más de lo que salió, ni un producto que no está. La página de antes (sin esa parte) no borra lo anotado.
do $$ begin perform guarda('guardar','INV-4',bay(13,6)); raise notice 'x'; exception when others then insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status) values ('J1','J1',sqlerrm,'MC',0,now(),'active'); end $$;
select lab('J1 no más de lo que salió', (select name from public.pwc_items where zoho_id='J1'),'Revisa cuántas cajas se trajeron de Bayonne.');
select guarda('guardar','INV-4','{}') \g /dev/null
select lab('J2 la página de antes no lo borra', (select qty::text from audit.bayonne where number='INV-4'),'2');
select guarda('guardar','INV-4','{"bayonne":[]}') \g /dev/null
select lab('J3 corregir lo quita', (select count(*)::text from audit.bayonne where number='INV-4'),'0');
select guarda('guardar','INV-4',bay(13,2)) \g /dev/null
-- K) El jefe aplica el conteo: Zoho = estante, y el aviso «¿Zoho cuadra?» lo confirma en todos.
select guarda('guardar','INV-1',bay(10,2)) \g /dev/null
update public.pwc_items i set stock_on_hand=split_part(queda(c.item_ref),' ',1)::numeric, synced_at=now()+interval '1 hour' from pi9.totals t join pi9.cut c using(campaign_id,item_ref) where c.zoho_id=i.zoho_id;
select lab('K después del ajuste todo cuadra', (select string_agg(item_ref||':'||estado,' ' order by item_ref) from audit.cuadre_items((select id from pi9.campaigns where status='open')) where estado<>'ok'),null);
-- L) Una orden normal en espera de antes del corte, contada durante la espera, tampoco sale como diferencia.
select fact('l','INV-12',now()-interval '5 days',l1(21,4)) \g /dev/null
select audit_prep('marcar','{"number":"INV-12","estado":"esperando"}') \g /dev/null
select cuenta('I21',14,now()-interval '1 hour') \g /dev/null
update public.pwc_items set synced_at=now()+interval '1 hour' where zoho_id='2021';
select lab('L en espera de antes del corte', aj('I21')||' '||(select estado from audit.cuadre_items((select id from pi9.campaigns where status='open')) where item_ref='I21'),'0 ok');
-- M) Conteo cerrado: lo nuevo de Bayonne ya no lo corrige el conteo, hay que pedírselo al jefe.
update pi9.campaigns set status='closed', closed_at=now()+interval '10 minutes';
select fact('m','INV-13',now()+interval '2 hours',l1(22,2)) \g /dev/null
select guarda('guardar','INV-13',bay(22,2)) \g /dev/null
select lab('M después del conteo: se pide al jefe', (select z->>'conteo_corrige' from jsonb_array_elements(audit_rev_informe()->'bayonne') z where z->>'number'='INV-13'),'false');
