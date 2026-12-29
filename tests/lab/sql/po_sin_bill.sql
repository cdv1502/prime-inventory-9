-- P.O. sin Bill: 1) la lista «Por llegar»; 2) mercancía que llega durante el conteo oficial. COPIA LOCAL, datos inventados.
-- Se corre en una base nueva, después de sql/2026-12-29_audit_po_sin_bill.sql.
\set QUIET 1
set client_min_messages=warning; set search_path=public;
create or replace function public.lab(n text, got text, want text) returns text language sql as $$select case when got is not distinct from want then 'PASS ' else 'FAIL ' end||n||'  -> '||coalesce(got,'null')||case when got is not distinct from want then '' else '  (correcto: '||want||')' end$$;
set lab.uid='00000000-0000-0000-0000-000000000001';
insert into pi9.members(user_id,display_name,role) values ('00000000-0000-0000-0000-000000000001','Titular','owner'),('00000000-0000-0000-0000-000000000002','Contador','counter');
insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status)
 select '100'||g,'S'||g,'ITEM '||g,'MC',10,now()-interval '3 days','active' from generate_series(1,8) g;
insert into pi9.items(item_ref,zoho_id,sku,name,kind,count_unit,source) select 'I'||g,'100'||g,'S'||g,'ITEM '||g,'eligible','MC','x' from generate_series(1,8) g;
select pi9('open','{"name":"Of","mode":"official"}') \g /dev/null
create or replace function public.cuenta(r text,q int,t timestamptz) returns void language sql as $$insert into pi9.entries(id,campaign_id,item_ref,user_id,device,op,qty,unit,client_at,server_at) select gen_random_uuid(),id,r,'00000000-0000-0000-0000-000000000001','LAB',case when q=0 then 'zero' else 'count' end,q,'MC',t,t from pi9.campaigns$$;
create or replace function public.docu(k text,id text,num text,po text,t timestamptz,lin jsonb,st text default 'open') returns void language sql as $$
 select audit_sync('ingest',jsonb_build_object('kind',k,'doc',jsonb_build_object('id',id,'number',num,'status',st,'party','ADALYA INC','date',current_date,'refs',po,'created',t,'modified',t),'lines',lin));
 select audit_sync('run','{"fetched":1}');$$;
create or replace function public.dif(r text) returns text language sql as $$select coalesce((select (x->>'diferencia')||' pregunta '||(x->>'sin_decidir') from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'item_ref'=r),'sin mov')$$;
create or replace function public.cua(r text) returns text language sql as $$select estado||' '||trim_scale(dif) from audit.cuadre_items((select id from pi9.campaigns)) where item_ref=r$$;
\pset tuples_only on
\pset format unaligned

-- 1. Lista «Por llegar»
select audit_po('save','{"pos":[
 {"id":"p1","number":"PO-01392","vendor":"ADALYA INC","date":"2026-12-27","received":"to_be_received","billed":"to_be_billed","order":"issued","qty":153,"yet":153,"modified":"2026-12-27T22:00:00Z"},
 {"id":"p2","number":"PO-01393","vendor":"choice","date":"2026-12-28","received":"to_be_received","billed":"to_be_billed","order":"draft","qty":97,"yet":97,"modified":"2026-12-28T22:00:00Z"},
 {"id":"p3","number":"PO-01391","vendor":"choice","date":"2026-12-25","received":"to_be_received","billed":"billed","order":"closed","qty":8,"yet":7,"modified":"2026-12-25T22:00:00Z"},
 {"id":"p4","number":"PO-01380","vendor":"X","date":"2026-12-10","received":"received","billed":"billed","order":"closed","qty":5,"yet":0,"modified":"2026-12-10T22:00:00Z"},
 {"id":"p5","number":"PO-01381","vendor":"X","date":"2026-12-10","received":"to_be_received","billed":"billed","order":"issued","qty":5,"yet":5,"modified":"2026-12-11T22:00:00Z"},
 {"id":"p6","number":"PO-01382","vendor":"X","date":"2026-12-10","received":"to_be_received","billed":"to_be_billed","order":"cancelled","qty":5,"yet":5,"modified":"2026-12-11T22:00:00Z"},
 {"id":"p7","number":"PO-0138","vendor":"BORRADA","date":"2026-12-12","received":"to_be_received","billed":"to_be_billed","order":"issued","qty":5,"yet":5,"modified":"2026-12-12T22:00:00Z"},
 {"id":"p8","number":"PO-01300","vendor":"VIEJA","date":"2026-09-01","received":"to_be_received","billed":"to_be_billed","order":"issued","qty":5,"yet":5,"modified":"2026-09-01T22:00:00Z"}]}') \g /dev/null
update audit.po_status set observed_at=now()-interval '5 days' where po_id in ('p7','p8');
select docu('bill','b5','900','PO-01381',now()-interval '9 days','[{"item_id":"1008","name":"ITEM 8","qty":1}]') \g /dev/null
create function public.pos(q text default null) returns text language sql as $$select coalesce(string_agg(x->>'po',',' order by o),'nada') from jsonb_array_elements(audit_po_por_llegar(q)) with ordinality t(x,o)$$;
select lab('salen las que no tienen Bill; no las cerradas, recibidas, anuladas, con Bill, ni la borrada', pos(), 'PO-01393,PO-01392,PO-01300');
select lab('buscar por proveedor', pos('adalya'), 'PO-01392');
select lab('buscar por número', pos('01392'), 'PO-01392');
select lab('borrador marcado', (select string_agg(x->>'borrador',',') from jsonb_array_elements(audit_po_por_llegar()) x), 'true,false,false');
select docu('bill','b1d','901','PO-01392',now(),'[{"item_id":"1008","name":"ITEM 8","qty":1}]','draft') \g /dev/null
select lab('Bill en Draft: sigue por llegar', pos('01392'), 'PO-01392');
select docu('bill','b1','902','PO-01392',now(),'[{"item_id":"1008","name":"ITEM 8","qty":1}]') \g /dev/null
select lab('ya con Bill: sale de «Por llegar» (pasa a la lista de Bills)', pos('01392'), 'nada');
set lab.uid='00000000-0000-0000-0000-000000000002';
do $$ begin perform audit_po_por_llegar(); raise notice 'x'; exception when others then perform set_config('lab.err', sqlerrm, false); end $$;
select lab('el contador no la puede leer', current_setting('lab.err', true), 'Solo el titular puede ver la auditoría');
set lab.uid='00000000-0000-0000-0000-000000000001';
select lab('anon no tiene permiso', has_function_privilege('anon','public.audit_po_por_llegar(text)','execute')::text, 'false');

-- 2. Conteo: contado hace 3 días; hoy llegan 5 cajas. El Bill suma en Zoho; la recepción (PR) suma 0.
select cuenta(r,q,now()-interval '3 days') from (values ('I1',10),('I2',8),('I3',11),('I4',13),('I6',8)) v(r,q) \g /dev/null
update pi9.campaigns set cut_synced_at=now()-interval '10 days';
select docu('pr','r0','PR-1','PO-01395',now()-interval '3 hours','[{"item_id":"1001","name":"ITEM 1","qty":5}]') \g /dev/null
select lab('2a recibida sin Bill: no mueve nada', cua('I1'), 'ok 0');
select docu('bill','b9','950','PO-01395',now()-interval '2 hours','[{"item_id":"1001","name":"ITEM 1","qty":5},{"item_id":"1002","name":"ITEM 2","qty":5},{"item_id":"1003","name":"ITEM 3","qty":5},{"item_id":"1004","name":"ITEM 4","qty":3},{"item_id":"1005","name":"ITEM 5","qty":5}]') \g /dev/null
update pwc_items set stock_on_hand=case zoho_id when '1004' then 13 else 15 end,synced_at=now() where zoho_id in ('1001','1002','1003','1004','1005');
select lab('2b cuadraba, llega el Bill, cajas aparte: diferencia', dif('I1')||' / '||cua('I1'), '0 pregunta 0 / ok 0');
select lab('2c faltaban 2, Bill ANTES del ajuste: el ajuste sigue siendo -2', dif('I2')||' / '||cua('I2'), '-2 pregunta 0 / shortage -2');
select lab('2d sobraba 1, llegan 5: +1 y no pregunta', dif('I3')||' / '||cua('I3'), '1 pregunta 0 / surplus 1');
select lab('2e sobraban 3 y llegan justo 3: pregunta', (select x->>'sin_decidir' from jsonb_array_elements(audit_conteo('estado')->'productos') x where x->>'item_ref'='I4'), '1');
select lab('2f sin contar: no entra al ajuste', coalesce(cua('I5'),'fuera'), 'fuera');
select docu('adj','a1','CONTEO','',now()-interval '1 hour','[{"item_id":"1002","name":"ITEM 2","qty":-2},{"item_id":"1006","name":"ITEM 6","qty":-2}]','adjusted') \g /dev/null
update pwc_items set stock_on_hand=13,synced_at=now() where zoho_id='1002'; update pwc_items set stock_on_hand=8,synced_at=now() where zoho_id='1006';
select lab('2g ajuste DESPUÉS del Bill: cuadra', cua('I2'), 'ok 0');
select docu('bill','b10','951','PO-01396',now()-interval '30 minutes','[{"item_id":"1006","name":"ITEM 6","qty":5}]') \g /dev/null
update pwc_items set stock_on_hand=13,synced_at=now() where zoho_id='1006';
select lab('2h ajuste ANTES del Bill: cuadra', cua('I6'), 'ok 0');
-- El error que se quiere evitar: sumar las 5 nuevas al conteo antes del Bill.
select cuenta('I7',10,now()-interval '3 days') \g /dev/null
select cuenta('I7',5,now()-interval '1 hour') \g /dev/null
select lab('2i cajas nuevas sumadas al conteo antes del Bill: el ajuste pediría +5 de más', cua('I7'), 'surplus 5');
