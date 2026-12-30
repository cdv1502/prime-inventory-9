-- Nada de lo que el jefe haga en Zoho mueve nuestro stock: se prueba cada cosa, una por una, sobre lo ya marcado. COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de la primera parte de simple.sql, stock.sql completo y sql/2026-12-30_audit_inventario.sql.
\echo == El jefe no mueve nuestro stock
select bill('b7','B-7',null,li('{"24":6}')) \g /dev/null
select audit_write('despacho','{"kind":"bill","doc_id":"b7","estado":"completo","lineas":[]}') \g /dev/null
select bill('b8','B-8','PO-00008',li('{"25":4,"26":2}')) \g /dev/null
select audit_write('despacho','{"kind":"bill","doc_id":"b8","estado":"falto","lineas":[{"item_id":"10026","salio":1}]}') \g /dev/null
-- Contado como nuevo, todavía sin producto en Zoho; y otro ya unido por su número.
insert into pi9.cut(campaign_id,item_ref,zoho_id,sku,name,kind,count_unit,zoho_stock,zoho_status) select id,'NEW-a',null,'','JARRA NUEVA','eligible','MC',0,'new_in_count' from pi9.campaigns where mode='official';
insert into pi9.cut(campaign_id,item_ref,zoho_id,sku,name,kind,count_unit,zoho_stock,zoho_status) select id,'NEW-b',null,'','JARRA UNIDA','eligible','MC',0,'new_in_count' from pi9.campaigns where mode='official';
select cuenta('NEW-a',3,now()-interval '1 day'), cuenta('NEW-b',4,now()-interval '1 day') \g /dev/null
insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status) values('7001','X','OTRO NOMBRE','MC',0,now(),'active');
insert into audit.nuevo_zoho(campaign_id,item_ref,zoho_id) select id,'NEW-b','7001' from pi9.campaigns where mode='official';
create or replace function public.st() returns jsonb language sql as $$select jsonb_object_agg(item_id,trim_scale(hay)) from audit.stock()$$;
create or replace function public.cambia(k text, d text, s text default null, r text default null, lin jsonb default null, n text default null, nid text default null) returns void language sql as $$
 select audit_sync('ingest',jsonb_build_object('kind',k,'doc',jsonb_build_object('id',coalesce(nid,d),'number',coalesce(n,x.number),'status',coalesce(s,x.status),'party',x.party,'date',x.doc_date,'refs',coalesce(r,x.refs),'created',case when nid is null then x.zoho_created else now()+interval '3 minutes' end,'modified',now()+interval '3 minutes'),
   'lines',coalesce(lin,(select jsonb_agg(jsonb_build_object('item_id',l.item_id,'name',l.name,'qty',l.qty) order by l.item_id) from audit.doc_lines l where l.kind=k and l.doc_id=d)))) from audit.docs x where x.kind=k and x.doc_id=d;
 select audit_sync('run','{"fetched":1}'); select audit.revisar_auto()$$;
create or replace function public.jefe(op text, k text, d text) returns void language plpgsql as $$
declare L jsonb; begin
 select jsonb_agg(jsonb_build_object('item_id',l.item_id,'name',l.name,'qty',l.qty) order by l.item_id) into L from audit.doc_lines l where l.kind=k and l.doc_id=d;
 case op
  when 'sube cantidades' then perform cambia(k,d,lin=>(select jsonb_agg(y||jsonb_build_object('qty',(y->>'qty')::numeric+3)) from jsonb_array_elements(L) y));
  when 'baja cantidades' then perform cambia(k,d,lin=>(select jsonb_agg(y||jsonb_build_object('qty',1)) from jsonb_array_elements(L) y));
  when 'quita un producto' then perform cambia(k,d,lin=>case when jsonb_array_length(L)>1 then L-0 else jsonb_build_array(L->0||'{"item_id":"10039","name":"ITEM 39"}') end);
  when 'agrega un producto' then perform cambia(k,d,lin=>L||'[{"item_id":"10038","name":"ITEM 38","qty":7}]');
  when 'anula' then perform cambia(k,d,s=>'void');
  when 'borra' then update audit.docs set status='deleted' where kind=k and doc_id=d; perform audit.revisar_auto();
  when 'borra y rehace igual' then update audit.docs set status='deleted' where kind=k and doc_id=d; perform cambia(k,d,s=>'sent',nid=>d||'z');
  when 'borra y rehace con otro número' then update audit.docs set status='deleted' where kind=k and doc_id=d; perform cambia(k,d,s=>'sent',nid=>d||'z',n=>'OTRO-1');
  when 'borra y rehace distinto' then update audit.docs set status='deleted' where kind=k and doc_id=d; perform cambia(k,d,s=>'sent',nid=>d||'z',lin=>(select jsonb_agg(y||jsonb_build_object('qty',(y->>'qty')::numeric+3)) from jsonb_array_elements(L) y));
  when 'pasa a Draft' then perform cambia(k,d,s=>'draft');
  when 'quita la referencia' then perform cambia(k,d,r=>'');
  when 'cambia la referencia' then perform cambia(k,d,r=>case k when 'inv' then 'SO-00999' else 'PO-00999' end);
  when 'la pone en otra orden marcada' then perform cambia(k,d,r=>case k when 'inv' then 'SO-00902' else 'PO-00003' end);
  when 'otro documento con la misma referencia' then perform cambia(k,d,nid=>d||'y',n=>'OTRO-2');
 end case; end $$;
-- Devuelve lo que se movió, y deja todo como estaba.
create or replace function public.prueba(op text, k text, d text) returns text language plpgsql as $$
declare a jsonb:=st(); m text; begin
 begin perform jefe(op,k,d); select string_agg(coalesce(x.key,y.key)||' '||coalesce(x.value#>>'{}','-')||'→'||coalesce(y.value#>>'{}','-'),', ' order by coalesce(x.key,y.key)) into m from jsonb_each(a) x full join jsonb_each(st()) y using(key) where x.value is distinct from y.value;
  raise exception using message='@'||coalesce(m,''); exception when others then if sqlerrm not like '@%' then return 'ERROR '||sqlerrm; end if; return nullif(substr(sqlerrm,2),''); end; end $$;
create temp table pr as select o.op, d.k, d.d, prueba(o.op,d.k,d.d) r from unnest(array['sube cantidades','baja cantidades','quita un producto','agrega un producto','anula','borra','borra y rehace igual','borra y rehace con otro número','borra y rehace distinto','pasa a Draft','quita la referencia','cambia la referencia','la pone en otra orden marcada','otro documento con la misma referencia']) o(op),
  (select kind k, doc_id d from audit.docs where kind in ('inv','bill')) d;
select lab(op||' ('||case k when 'inv' then 'facturas' else 'compras' end||')', coalesce(string_agg(d||': '||r,' | ' order by d) filter (where r is not null),'nada se movió'),'nada se movió') from pr group by op,k order by k desc,op;
select lab('se probaron muchas', (count(*)>200)::text,'true') from pr;
create or replace function public.item1(q text) returns text language plpgsql as $$declare a jsonb:=st(); m text; begin begin execute q; select string_agg(coalesce(x.key,y.key),',') into m from jsonb_each(a) x full join jsonb_each(st()) y using(key) where x.value is distinct from y.value; raise exception using message='@'||coalesce(m,''); exception when others then return case when sqlerrm='@' then 'nada se movió' else sqlerrm end; end; end$$;
select lab('cambia el stock de Zoho', item1($$update public.pwc_items set stock_on_hand=stock_on_hand+100$$),'nada se movió');
select lab('cambia los nombres', item1($$update public.pwc_items set name='X '||zoho_id$$),'nada se movió');
select lab('apaga productos', item1($$update public.pwc_items set zoho_status='inactive'$$),'nada se movió');
select lab('borra productos', item1($$delete from public.pwc_items$$),'nada se movió');
select lab('hace un ajuste', item1($$select audit_sync('ingest','{"kind":"adj","doc":{"id":"aj1","number":"AJ-1","status":"adjusted","party":"Stock","date":"2026-12-30","created":"2026-12-30T10:00:00Z","modified":"2026-12-30T10:00:00Z"},"lines":[{"item_id":"1002","name":"ITEM 2","qty":-9}]}')$$),'nada se movió');
