-- Ciudad y estado de entrega, en una COPIA LOCAL (nunca en Supabase). Datos inventados.
\set QUIET 1
\pset tuples_only on
\pset format unaligned
create or replace function auth.role() returns text language sql as $$select nullif(current_setting('lab.rol', true),'')$$;
create or replace function public.lab(n text, got text, want text) returns text language sql as $$select case when got is not distinct from want then 'PASS ' else 'FAIL ' end||n||'  -> '||coalesce(got,'null')$$;
insert into pi9.members(user_id,display_name,role) values ('00000000-0000-0000-0000-000000000001','Titular','owner');
set lab.uid='00000000-0000-0000-0000-000000000001';
select lab('texto '||e, audit.lugar_txt(c,s,d), e) from (values ('BRONX','New York',false,'Bronx, NY'),('Stone Mountain,',' georgia ',false,'Stone Mountain, GA'),('SouthPlainfield','NJ',false,'SouthPlainfield, NJ'),('ALLENTOWN ','pa',false,'Allentown, PA'),('','Texas',false,'TX'),('Toronto','Ontario',false,'Toronto, Ontario'),('','',true,'Drop ship'),(null,null,false,'')) v(c,s,d,e);
set lab.rol='service_role';
select lab('guardar', audit_entrega('guardar','{"kind":"inv","docs":[{"id":"100","number":"INV-1","city":"BRONX","state":"New York"},{"id":"99","number":"INV-1","city":"MEMPHIS","state":"TN"},{"id":"101","number":"INV-2","city":"","state":""}]}')->>'cambios','3');
select lab('igual otra vez no escribe', audit_entrega('guardar','{"kind":"inv","docs":[{"id":"100","number":"INV-1","city":"BRONX","state":"New York"}]}')->>'cambios','0');
select lab('rehecha: vale la más nueva', audit_entrega('lista')->>'INV-1','Bronx, NY'); select lab('sin ciudad', audit_entrega('lista')->>'INV-2','');
select lab('faltan', audit_entrega('faltan')::text,'[]');
set lab.rol=''; do $$ begin perform audit_entrega('guardar','{"kind":"inv","docs":[]}'); raise warning 'FAIL dejó guardar'; exception when others then raise warning 'PASS solo el robot guarda -> %', sqlerrm; end $$;
set lab.uid='00000000-0000-0000-0000-000000000009'; do $$ begin perform audit_entrega('lista'); raise warning 'FAIL dejó leer'; exception when others then raise warning 'PASS solo el dueño lee -> %', sqlerrm; end $$;
