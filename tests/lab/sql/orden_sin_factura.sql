-- Mercancía que sale por la tarde con una Sales Order y se factura al otro día (órdenes de Bayonne), contra el conteo oficial.
-- En una COPIA LOCAL. Nunca en Supabase. Datos inventados. Correr después de la primera parte de bayonne.sql (hasta «-- A)»).
-- Regla de oro: Zoho de hoy + ajuste del conteo = lo que de verdad queda en el estante. Todos los productos empiezan en 10.
create or replace function public.so(num text, lin jsonb, sal jsonb default '[]') returns void language sql as $$
 insert into audit.so_orders(so_id,number,so_date,status,customer,lines,lines_modified,zoho_modified,zoho_created) values ('9'||substr(num,4),num,current_date,'draft','X',(select jsonb_agg(z||'{"qty_inv":0}') from jsonb_array_elements(lin) z),now(),now(),now());
 select audit_ordenes('marcar',jsonb_build_object('so_id','9'||substr(num,4),'lineas',sal));$$;
create or replace function public.hora(num text, t timestamptz) returns void language sql as $$update audit.so_marca set marked_at=t where number=num; update audit.extras set created_at=t where number=num$$;
create or replace function public.fso(id text,num text,so text,creado timestamptz,lin jsonb) returns void language sql as $$
 select audit_sync('ingest',jsonb_build_object('kind','inv','doc',jsonb_build_object('id',id,'number',num,'status','sent','party','X','date',current_date,'refs',so,'created',creado,'modified',creado),'lines',lin)); select audit_sync('run','{"fetched":1}');$$;
create or replace function public.porf(r text) returns text language sql as $$select coalesce((select (z->>'diferencia')||' de '||(z->>'pendiente') from jsonb_array_elements(audit_conteo('estado')->'por_facturar') z where z->>'item_ref'=r),'no avisa')$$;

select so('SO-1',l1(20,5)) \g /dev/null
select hora('SO-1',now()-interval '5 hours') \g /dev/null
select cuenta('I20',5,now()-interval '3 hours') \g /dev/null
select lab('S1 salió, se contó y falta la factura: avisa', porf('I20'),'-5 de 5');
select fso('s1','INV-51','SO-1',now()-interval '1 hour',l1(20,5)) \g /dev/null
select lab('S1 llega la factura: queda bien sin preguntar', queda('I20'),'5 dudas 0');

select cuenta('I21',10,now()-interval '5 hours') \g /dev/null
select so('SO-2',l1(21,5)) \g /dev/null
select hora('SO-2',now()-interval '3 hours') \g /dev/null
select fso('s2','INV-52','SO-2',now()-interval '1 hour',l1(21,5)) \g /dev/null
select lab('S2 se contó, luego salió y luego la factura', queda('I21'),'5 dudas 0');

select so('SO-3',l1(22,1),'[{"item_id":"2022","salio":0}]') \g /dev/null
select hora('SO-3',now()-interval '5 hours') \g /dev/null
select cuenta('I22',10,now()-interval '3 hours') \g /dev/null
select fso('s3','INV-53','SO-3',now()-interval '1 hour',l1(22,1)) \g /dev/null
select lab('S3 no salió pero el jefe la facturó: sigue en el estante', queda('I22'),'10 dudas 0');

select so('SO-4',l1(23,5)) \g /dev/null
select hora('SO-4',now()-interval '5 hours') \g /dev/null
select cuenta('I23',5,now()-interval '3 hours') \g /dev/null
select fso('s4','INV-54','SO-4',now()-interval '1 hour',l1(23,4)) \g /dev/null
select lab('S4 salieron 5 y Bayonne confirmó 4: el estante queda en 5', queda('I23'),'5 dudas 0');

select so('SO-5',l1(24,1)) \g /dev/null
select audit_extras('agregar','{"kind":"so","number":"SO-5","item_id":"2025","qty":3}') \g /dev/null
select hora('SO-5',now()-interval '5 hours') \g /dev/null
select cuenta('I25',7,now()-interval '3 hours') \g /dev/null
select lab('S5 agregado a mano sin factura: avisa', porf('I25'),'-3 de 3');
select fso('s5','INV-55','SO-5',now()-interval '1 hour',l1(24,1)||l1(25,3)) \g /dev/null
select lab('S5 el jefe lo pone en la factura: queda bien', queda('I25'),'7 dudas 0');
select lab('S5 ya facturado: no avisa', porf('I25'),'no avisa');
