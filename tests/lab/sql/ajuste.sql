-- Ajuste para Zoho desde el informe: qué entra, qué no, y que nada se corrija dos veces. COPIA LOCAL, datos inventados. Nunca en Supabase.
-- Se corre después de bayonne_informe.sql (misma sesión de psql) y de sql/2026-12-30_audit_ajuste.sql.
create or replace function public.fresca() returns void language sql as $$update public.pwc_items set synced_at=now()+interval '1 minute'; insert into audit.runs(fetched,finished_at) values(1,now())$$;
create or replace function public.ab() returns text language sql as $$select coalesce((select string_agg((a->>'ref')||' '||(a->>'estado')||' '||(select string_agg(substr(l->>'item_id',4)||':'||(l->>'qty'),',' order by l->>'item_id') from jsonb_array_elements(a->'lineas') l),' | ' order by a->>'ref') from jsonb_array_elements(audit_ajuste('ver')->'abiertos') a),'nada')$$;
create or replace function public.crea(j text) returns text language plpgsql as $$declare r jsonb; begin r:=audit_ajuste('crear',jsonb_build_object('items',j::jsonb)); return (select string_agg(substr(l->>'item_id',4)||':'||(l->>'qty'),',' order by l->>'item_id') from jsonb_array_elements(r->'lineas') l); exception when others then return sqlerrm; end$$;
create or replace function public.pide(o text, r text) returns text language plpgsql as $$begin perform audit_ajuste(o,jsonb_build_object('ref',r)); return 'ok'; exception when others then return sqlerrm; end$$;
create or replace function public.r1(n int) returns text language sql as $$select 'PI9-AJUSTE-'||to_char(now() at time zone 'America/New_York','YYYYMMDD')||'-'||n$$;
create temp table antes_a as select (select md5(string_agg(l::text,'' order by l::text)) from pi9.lines l) l,(select md5(string_agg(d::text,'' order by d::text)) from audit.docs d) d,(select count(*) from audit.dispatch) m;

\echo == 1. Quién y cuándo
set lab.uid='00000000-0000-0000-0000-0000000000c1';
select lab('solo el titular', pide('ver','')||' '||crea('["1006"]'),'Solo el titular puede ver la auditoría Solo el titular puede ver la auditoría');
set lab.uid='00000000-0000-0000-0000-000000000001';
update public.pwc_items set synced_at=now()-interval '3 hours';
select lab('stock viejo: no se hace', crea('["1006"]'),'El stock de Zoho no es de ahora. El archivo solo se hace con el stock al día.');
select z(22,-4); select fresca() \g /dev/null
delete from audit.runs; insert into audit.runs(fetched,finished_at) values(1,now()-interval '2 hours');
select lab('facturas sin leer: no se hace', crea('["1006"]'),'El stock de Zoho no es de ahora. El archivo solo se hace con el stock al día.');
select fresca() \g /dev/null

\echo == 2. Qué entra
select lab('punto de partida', stk()||' | '||rar(),'18:1 contado, 6:2 factura, 7:3 bayonne | nada');
select lab('nada escogido', crea('[]'),'No escogiste ningún producto.');
select lab('un producto que está bien no entra', crea('["1006","10030"]'),'ITEM 30 ya cambió. Abre el informe otra vez.');
select lab('falla uno: no se guarda nada', ab(),'nada');
select lab('lo que se arregla en el Bill no entra', crea('["10019"]'),'ITEM 19 ya cambió. Abre el informe otra vez.');
select lab('hace el archivo con lo que falta', crea('["1006","1007"]'),'6:2,7:3');
select lab('queda en camino', ab(),r1(1)||' bajado 6:2,7:3');
select lab('la descripción dice qué facturas', (select descripcion from audit.ajuste_archivo where ref=r1(1)),'INV-S4 (shipped different): ITEM 6 +2; INV-S5 (goods came from Bayonne): ITEM 7 +3');
select lab('no entra dos veces', crea('["1006","10018"]'),'ITEM 6 ya va en el ajuste '||r1(1)||'.');
select lab('otro producto va en otro archivo', crea('["10018"]')||' '||ab(),'18:1 '||r1(1)||' bajado 6:2,7:3 | '||r1(2)||' bajado 18:1');

select lab('…y si fue por conteo, lo dice', (select descripcion from audit.ajuste_archivo where ref=r1(2)),'Warehouse count: ITEM 18 +1');
\echo == 3. Del archivo a Zoho
select lab('bajarlo otra vez: el mismo', pide('bajar',r1(1)),'ok');
select z(6,1) \g /dev/null
select lab('Zoho cambió después: ya no sirve', pide('bajar',r1(1)),'Ya no sirve: ITEM 6 cambió en Zoho. Quítalo y haz uno nuevo.');
select z(6,-1) \g /dev/null
insert into audit.docs(kind,doc_id,number,doc_date,status,zoho_modified,zoho_created) values ('adj','aj1',r1(1),current_date,'draft',now(),now());
insert into audit.doc_lines(kind,doc_id,item_id,name,qty) values ('adj','aj1','1006','ITEM 6',2),('adj','aj1','1007','ITEM 7',3);
select lab('Zoho lo tiene en Draft: una sola vez en la lista', ab(),r1(1)||' draft 6:2,7:3 | '||r1(2)||' bajado 18:1');
select lab('en Draft no se baja ni se quita', pide('bajar',r1(1))||' '||pide('quitar',r1(1)),'Ese ajuste ya está en Zoho. Ese ajuste ya está en Zoho. Primero tu jefe lo borra allá.');
update audit.docs set status='adjusted', zoho_modified=now() where doc_id='aj1'; select z(6,2), z(7,3) \g /dev/null
select lab('el jefe lo aplica: ya no falta nada', ab()||' / '||stk()||' / '||rar(),r1(2)||' bajado 18:1 / 18:1 contado / nada');
select lab('no lo va a usar: vuelve a faltar', pide('quitar',r1(2))||' '||ab()||' '||stk(),'ok nada 18:1 contado');
select lab('se puede hacer uno nuevo, con otro número', crea('["10018"]')||' '||ab(),'18:1 '||r1(3)||' bajado 18:1');
insert into audit.docs(kind,doc_id,number,doc_date,status,zoho_modified,zoho_created) values ('adj','aj3',r1(3),current_date,'deleted',now(),now());
select lab('lo subió y lo borraron en Zoho: libre otra vez', ab(),'nada');

\echo == 4. Un Draft que no salió de aquí
insert into audit.docs(kind,doc_id,number,doc_date,status,zoho_modified,zoho_created) values ('adj','aj9','OTRO',current_date,'draft',now(),now());
insert into audit.doc_lines(kind,doc_id,item_id,name,qty) values ('adj','aj9','10018','ITEM 18',1);
select lab('también cuenta como en camino', ab()||' '||crea('["10018"]'),'OTRO draft 18:1 ITEM 18 ya va en el ajuste OTRO.');
delete from audit.docs where doc_id='aj9';

\echo == 5. Lo raro
select z(24,-2), z(25,-3), z(26,-1), z(27,2) \g /dev/null
select lab('sale en raras', rar(),'24:2 25:3 26:1 27:-2');
update public.pwc_items set zoho_status='inactive' where zoho_id='10024';
select lab('apagado en Zoho: no entra y se avisa', crea('["10024"]')||' '||(audit_ajuste('ver')->'apagados')::text,'ITEM 24 está apagado en Zoho. ["10024"]');
insert into audit.guardian_ultimo(id,at,res) values(1,now(),'{"casos":[{"tipo":"marca","kind":"inv","number":"INV-Z","lineas":[{"item_id":"10025","motivo":"agregado"}]},{"tipo":"repite","number":"finshed","extra":{"inv":"INV-S1","cajas":4}}]}') on conflict (id) do update set res=excluded.res;
select lab('lo explica una factura: no entra', crea('["10025"]'),'ITEM 25 se arregla en la factura INV-Z, no con un ajuste.');
select lab('la compra que repite lo que salió', audit_ajuste('ver')->>'repite','[{"inv": "INV-S1", "cajas": 4, "number": "finshed"}]');
insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status) select '99926',sku,name,zoho_unit,0,now(),'active' from public.pwc_items where zoho_id='10026';
select lab('dos productos iguales en Zoho: no se adivina', crea('["10026"]'),'Zoho tiene dos productos iguales: ITEM 26.');
select lab('si él lo escoge, entra; también para quitar', crea('["10027"]'),'27:-2');

update public.pwc_items set stock_on_hand=stock_on_hand-1, name='PRODUCT WITH A VERY LONG NAME 12BOX X CS NUMBER '||zoho_id where zoho_id in (select '100'||g from generate_series(28,40) g);
select crea((select jsonb_agg('100'||g)::text from generate_series(28,40) g)) \g /dev/null
select lab('muchos productos: descripción corta', (select jsonb_array_length(lineas)||' '||descripcion from audit.ajuste_archivo order by at desc limit 1),'13 Warehouse count');
\echo == 6. No toca nada más
select lab('conteo, facturas y marcas iguales', ((select l from antes_a)=(select md5(string_agg(l::text,'' order by l::text)) from pi9.lines l) and (select m from antes_a)=(select count(*) from audit.dispatch))::text,'true');
set role authenticated;
select lab('la tabla no se lee directo', falla($$select * from audit.ajuste_archivo$$),'permission denied for schema audit');
reset role;
