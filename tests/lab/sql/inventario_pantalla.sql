-- Datos para inventario_e2e.test.js: nombres reales, cantidades inventadas. COPIA LOCAL, nunca en Supabase.
-- Se corre después de la primera parte de simple.sql y el principio de stock.sql (hasta «== 1. Salidas»).
update public.pwc_items set stock_on_hand=20, synced_at=now() where zoho_id in (select '100'||g from generate_series(1,40) g);
update public.pwc_items set stock_on_hand=0, synced_at=now() where zoho_id in (select '100'||g from generate_series(41,60) g);
insert into audit.stock_base(item_id,qty,at,fuente) select '100'||g,0,now()-interval '2 days','fuera del conteo' from generate_series(41,60) g;
update public.pwc_items i set name=v.n from (values ('1001','AL 250G DOUBLE APPLE'),('1002','AL 250G MINT'),('1003','AL KILO GRAPE'),('1004','ADALYA 50G LOVE 66'),('1005','ADALYA 50G BLUE MOON'),('1006','ADALYA KILO LADY KILLER'),('1007','DUD RAQASA'),('1008','STARLIGHT COCONUT-72'),('1009','FUMARI 100G WHITE GUMMI BEAR'),('10010','AF EHEAD COOL MANGO'),('10011','AL 250G BLUEBERRY'),('10012','TANYA FOIL 100PC'),('10013','COCONARA LARGE CHARCOAL')) v(z,n) where i.zoho_id=v.z;
insert into pi9.item_photo(zoho_id,base) select '100'||g,'items/'||g from generate_series(1,40) g where g not in (9,11);
insert into audit.stock_base(item_id,qty,at) values('1002',3,now()-interval '1 day');
update public.pwc_items set stock_on_hand=2 where zoho_id='1002';
update public.pwc_items set stock_on_hand=18 where zoho_id='1008';
insert into audit.ajuste_archivo(ref,descripcion,lineas) values('PI9-AJUSTE-LAB-1','Lab','[{"item_id":"1008","name":"STARLIGHT COCONUT-72","qty":2}]');
insert into pi9.cut(campaign_id,item_ref,zoho_id,sku,name,kind,count_unit,zoho_stock,zoho_status) select id,'NEW-a',null,'','JARRA NUEVA','eligible','MC',0,'new_in_count' from pi9.campaigns where mode='official';
select cuenta('NEW-a',3,now()-interval '1 day') \g /dev/null
select fact('t1','INV-T1',null,now()-interval '1 hour',li('{"4":4}')) \g /dev/null
select fact('v1','INV-V1',null,now()-interval '3 hours',li('{"12":5}')) \g /dev/null
select audit_simple('guardar',pantalla('v1')) \g /dev/null
select bill('b9','B-9',null,li('{"12":6}'),now()-interval '4 hours') \g /dev/null
select audit_write('despacho','{"kind":"bill","doc_id":"b9","estado":"completo","lineas":[]}') \g /dev/null
update audit.dispatch set marked_at=now()-interval '2 hours' where doc_id='b9';
update public.pwc_items set stock_on_hand=16 where zoho_id='1004'; update public.pwc_items set stock_on_hand=21 where zoho_id='10012';
update public.pwc_items set synced_at=now()+interval '1 minute'; insert into audit.runs(fetched,finished_at) values(1,now()+interval '1 minute');
analyze;
