-- Datos inventados para tests/lab/guardian_e2e.test.js, parecidos a la noche del 29 de diciembre. COPIA LOCAL. Se corre igual que guardian.sql.
create or replace function audit.guardian_desde() returns timestamptz language sql stable as $$select now()-interval '3 days'$$;
update public.pwc_items i set name=n from (values('1001','ADAL 250 LEMON MINT'),('1002','AFZAL 250 COMMISSIONER'),('1003','CLASSIC KILO DOUBLE APPLE'),('1004','AL KILO TWO APPLE'),('1005','TANYA FANCY HOSE'),('1006','HAZE 250G PURPLE KRUSH'),('1007','SB 250G CACTUS CHILL'),('1008','THREE KING 33MM HALF CHARCOAL'),('1009','THREE KING 40MM HALF CHARCOAL'),('10010','AF EHEAD COOL MANGO'),('10011','ADAL 50 LEMON MINT'),('10012','STARLIGHT RING COALS'),('10013','DUD RAQASA'),('10014','COCONARA LARGE CHARCOAL')) v(z,n) where i.zoho_id=z;
create or replace function public.pon(j jsonb) returns void language sql as $$update public.pwc_items i set stock_on_hand=(j->>substr(i.zoho_id,4))::numeric, synced_at=now()+interval '1 hour' where j ? substr(i.zoho_id,4)$$;
create or replace function public.renglones(j jsonb) returns jsonb language sql as $$select jsonb_agg(jsonb_build_object('item_id','100'||key,'name',(select name from public.pwc_items where zoho_id='100'||key),'qty',value) order by key::int) from jsonb_each(j)$$;
update public.pwc_items set stock_on_hand=case when substr(zoho_id,4)::int<=40 then 20 else 10 end, synced_at=now()+interval '1 hour';
select audit.guardian_foto() \g /dev/null
update audit.foto_noche set dia=dia-1; update audit.foto_stock set dia=dia-1;
select fact('e1','INV-501',null,now()-interval '26 hours',renglones('{"1":2,"2":2,"3":2,"4":10,"5":5,"6":1,"7":1}')) \g /dev/null
select audit_simple('guardar',pantalla('e1','{}','{"extras":[{"item_id":"10010","name":"AF EHEAD COOL MANGO","qty":1}]}')) \g /dev/null
select bill('e2','finshed','PO-0501',renglones('{"1":2,"2":2,"3":2,"4":10,"5":5,"6":1,"7":1,"8":8,"9":10}'),now()-interval '25 hours') \g /dev/null
select bill('e3','01969','PO-0502',renglones('{"11":10,"14":9}'),now()-interval '25 hours') \g /dev/null
select audit_write('despacho','{"kind":"bill","doc_id":"e3","estado":"cambio","lineas":[{"item_id":"10014","salio":9},{"item_id":"10011","salio":13}]}') \g /dev/null
select fact('e4','INV-502',null,now()-interval '25 hours',renglones('{"14":3}')) \g /dev/null
select audit_simple('guardar',pantalla('e4')) \g /dev/null
select fact('e5','INV-503',null,now()-interval '24 hours',renglones('{"14":1}')) \g /dev/null
select pon('{"8":28,"9":30,"11":30,"14":25,"13":18}') \g /dev/null
insert into public.pwc_runs(id,started,finished,state) values('00000000-0000-0000-0000-0000000000a2',now()-interval '20 minutes',now()-interval '19 minutes','ok');
insert into public.pwc_history(run_id,zoho_id,observed_at,event,before_row,after_row,new_negative,status_changed) values('00000000-0000-0000-0000-0000000000a2','10012',now()-interval '19 minutes','change','{"name":"STARLIGHT COCONUT-72","zoho_status":"active","stock_on_hand":20}','{"name":"STARLIGHT RING COALS","zoho_status":"active","stock_on_hand":20}',false,false);
insert into audit.runs(fetched,finished_at) values(1,now());
select audit.guardian_foto() \g /dev/null
select audit.guardian_revisa() \g /dev/null
analyze;
