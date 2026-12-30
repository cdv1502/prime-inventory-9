-- Datos inventados para tests/lab/creditos_e2e.test.js, parecidos al 30 de diciembre. COPIA LOCAL. Se corre igual que creditos.sql.
create or replace function audit.guardian_desde() returns timestamptz language sql stable as $$select now()-interval '1 day 12 hours'$$;
update public.pwc_items i set name=n from (values('1001','DUD JELLY TIP'),('1002','ZEBRA FOAMY HOSE WD-13'),('1003','CLASSIC KILO DOUBLE APPLE'),('1004','AL KILO TWO APPLE')) v(z,n) where i.zoho_id=z;
create or replace function public.pon(j jsonb) returns void language sql as $$update public.pwc_items i set stock_on_hand=(j->>substr(i.zoho_id,4))::numeric, synced_at=now()+interval '1 hour' where j ? substr(i.zoho_id,4)$$;
create or replace function public.renglones(j jsonb) returns jsonb language sql as $$select jsonb_agg(jsonb_build_object('item_id','100'||key,'name',(select name from public.pwc_items where zoho_id='100'||key),'qty',value) order by key::int) from jsonb_each(j)$$;
create or replace function public.cn(id text,num text,lin jsonb,quien text,creado timestamptz default now()-interval '1 hour',st text default 'open') returns void language plpgsql as $$begin drop table if exists _new;
 perform audit_sync('ingest',jsonb_build_object('kind','cn','doc',jsonb_build_object('id',id,'number',num,'status',st,'party',quien,'date',current_date,'created',creado,'modified',creado),'lines',lin)); end$$;
update public.pwc_items set stock_on_hand=case when substr(zoho_id,4)::int<=40 then 20 else 10 end, synced_at=now()+interval '1 hour';
insert into audit.runs(fetched,finished_at) values(1,now());
select cn('c1','CN-1029',renglones('{"1":3,"2":1}'),'CLIENTE UNO',now()-interval '30 minutes') \g /dev/null
select cn('c2','CN-1030',renglones('{"3":6}'),'CLIENTE DOS',now()-interval '50 minutes') \g /dev/null
select cn('c3','CN-1031',renglones('{"4":2}'),'CLIENTE <b>TRES</b>',now()-interval '40 minutes') \g /dev/null
select pon('{"1":23,"2":21,"3":26,"4":22}') \g /dev/null
select audit_llegada('guardar',jsonb_build_object('req',gen_random_uuid(),'quien','Rimon','lineas',renglones('{"4":2}'))) \g /dev/null
select audit.guardian_revisa() \g /dev/null
analyze;
