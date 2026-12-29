-- Reglas de 2026-12-29_audit_pantallas.sql en una COPIA LOCAL. Antes: la primera parte de simple.sql (hasta «== A. Marcar»). Datos inventados.
\pset tuples_only on
\pset format unaligned
set lab.uid='00000000-0000-0000-0000-000000000001';
create or replace function public.al(k text, antes boolean default false) returns text language sql as $$
  select coalesce(string_agg(coalesce(x->>'number', x->>'name', x->>'n1'), ',' order by coalesce(x->>'number', x->>'name', x->>'n1')), 'nada') from jsonb_array_elements(audit_alertas(jsonb_build_object('antes', antes))->k) x $$;
\echo == 1. Fotos y charcoal
insert into pi9.item_photo(zoho_id, base) values ('1001', 'items/1001-a');
insert into audit.carbon(item_id, name, es) values ('1001', 'ITEM 1', true), ('1002', 'ITEM 2', false);
select lab('foto y charcoal', audit_fotos(array['1001']) #>> '{1001,f}' || ' ' || (audit_fotos(array['1001']) #>> '{1001,c}'), 'items/1001-a true');
select lab('marcado como NO charcoal', audit_fotos(array['1002']) #>> '{1002,c}', 'false');
select lab('sin foto y sin lista: nulo, no falla', (audit_fotos(array['1003', 'no existe', null])->'1003')::text, '{"c": null, "f": null}');
select lab('lista vacía', audit_fotos('{}')::text, '{}');
\echo == 2. Lo normal no sale
select fact('a1', 'INV-A1', null, now() - interval '2 hours', li('{"1":5}'), 'draft');
select fact('a1', 'INV-A1', null, now() - interval '2 hours', li('{"1":5}'), 'sent', now() - interval '1 hour');
select fact('a1', 'INV-A1', null, now() - interval '2 hours', li('{"1":5}'), 'paid', now());
select lab('Draft → enviada → pagada con lo mismo: nada', al('docs') || ' ' || al('sabidas'), 'nada nada');
select fact('a2', 'INV-A2', null, now() - interval '2 hours', li('{"2":5}'));
select fact('a2', 'INV-A2', null, now() - interval '2 hours', li('{"2":4}'), 'sent', now());
select lab('El jefe corrigió una factura viva: no sale suelta', al('docs'), 'nada');
\echo == 3. Lo raro sí sale
select fact('a3', 'INV-A3', null, now() - interval '2 hours', li('{"3":6}'));
select fact('a3', 'INV-A3', null, now() - interval '2 hours', li('{"3":6}'), 'void', now());
select lab('El jefe anuló una factura', al('docs'), 'INV-A3');
select lab('…y dice lo que Zoho devolvió', (select x->'lineas'->0->>'zoho' from jsonb_array_elements(audit_alertas()->'docs') x), '6');
select fact('a4', 'INV-A4', null, now() - interval '2 hours', li('{"4":6}'));
select fact('a4', 'INV-A4', null, now() - interval '2 hours', li('{"4":6}'), 'void', now());
select fact('a4b', 'INV-A4', null, now() - interval '1 hours', li('{"4":5}'));
select lab('Borrada y hecha de nuevo con el mismo número: no se repite', al('docs'), 'INV-A3');
update audit.docs set doc_date = current_date - 3, status = 'draft' where doc_id = 'a1';
select lab('Lleva 3 días en Draft', al('draft'), 'INV-A1');
update audit.docs set doc_date = current_date where doc_id = 'a1';
select lab('En Draft desde hoy: normal', al('draft'), 'nada');
\echo == 4. Lo que ya marcó
select audit_simple('guardar', pantalla('a2', '{"2":3}'));
select lab('Marcó 3 y Zoho dice 4: «ya las sabes»', al('sabidas') || ' ' || al('docs'), 'INV-A2 INV-A3');
select lab('…con las dos cantidades', (select (x->'lineas'->0->>'zoho') || '/' || (x->'lineas'->0->>'real') from jsonb_array_elements(audit_alertas()->'sabidas') x), '4/3');
select fact('a2', 'INV-A2', null, now() - interval '2 hours', li('{"2":3}'), 'sent', now() + interval '1 minute');
select lab('El jefe la corrige: desaparece', al('sabidas'), 'nada');
\echo == 5. Desde el conteo y antes del conteo
update audit.doc_events set observed_at = '2026-12-20' where doc_id = 'a3';
select lab('Lo de antes del conteo no sale', al('docs'), 'nada');
select lab('…pero sigue en «antes del conteo»', al('docs', true), 'INV-A3');
\echo == 6. Productos ocultos y permisos
insert into audit.item_hidden(item_id, name, motivo) values ('1003', 'ITEM 3', 'administrativo');
select lab('Producto administrativo: no sale', al('docs', true), 'nada');
set lab.uid='00000000-0000-0000-0000-000000000002';
create or replace function public.negado(q text) returns text language plpgsql as $$begin execute q; return 'dejó'; exception when others then return 'no deja'; end$$;
select lab('El contador no puede ver las fotos por aquí', negado('select audit_fotos(array[''1001''])'), 'no deja');
select lab('El contador no puede ver las alertas', negado('select audit_alertas()'), 'no deja');
set lab.uid='00000000-0000-0000-0000-000000000001';
select lab('anon sin permiso', has_function_privilege('anon', 'public.audit_alertas(jsonb)', 'execute')::text || has_function_privilege('anon', 'public.audit_fotos(text[])', 'execute')::text || has_table_privilege('authenticated', 'audit.carbon', 'select')::text, 'falsefalsefalse');
\echo == 7. Instalar dos veces no cambia nada
\i sql/2026-12-29_audit_pantallas.sql
select lab('la lista sigue igual', (select count(*) from audit.carbon where item_id in ('1001', '1002'))::text, '2');
