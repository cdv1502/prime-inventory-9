-- Menos preguntas en «Conteo oficial» y en «¿Zoho quedó igual al conteo?». No cambia el conteo, las marcas, las respuestas guardadas ni Zoho.
-- 1) Si él marcó que la factura salió un día DESPUÉS de contar el producto, ya se sabe la respuesta: no se pregunta.
--    El mismo día sí se pregunta: la hora de la marca no siempre es la hora en que salió.
-- 2) El ajuste con el que el jefe aplica el conteo nunca es «antes de contar», aunque se haya tocado ese botón por error.
-- 3) La pantalla recibe también el número de la P.O. y el documento, para preguntar una sola vez por Bill.
-- Se aplica DESPUÉS de 2026-12-30_audit_nuevos_zoho.sql. Para volver atrás: las versiones anteriores quedan en pi9.fn_versions.
insert into pi9.fn_versions(fn, def, why)
  select p.oid::regprocedure::text, pg_get_functiondef(p.oid), 'antes de 2026-12-30_audit_menos_preguntas' from pg_proc p
  where p.oid in ('public.audit_conteo(text,jsonb)'::regprocedure, 'audit.cuadre_items(uuid)'::regprocedure)
    and not exists (select 1 from pi9.fn_versions v where v.why = 'antes de 2026-12-30_audit_menos_preguntas');

create or replace function audit.salio_otro_dia(k text, num text, contado timestamptz) returns boolean
language sql stable security definer cost 5000 set search_path to 'audit', 'pg_temp' as $$
  select k = 'inv' and coalesce((num_salio(num) at time zone 'America/New_York')::date > (contado at time zone 'America/New_York')::date, false)
$$;
revoke all on function audit.salio_otro_dia(text, text, timestamptz) from public, anon, authenticated;

create or replace function pg_temp.parche(f regprocedure, viejo text, nuevo text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(f); n int := (length(d) - length(replace(d, viejo, ''))) / length(viejo);
begin
  if position(nuevo in d) > 0 then return; end if;   -- ya estaba puesto
  if n <> 1 then raise exception '% : el texto sale % veces, no se cambió nada', f, n; end if;
  execute replace(d, viejo, nuevo);
end $$;

select pg_temp.parche('public.audit_conteo(text,jsonb)', $a$case when e.bay then 'antes' else r.cuando end resp, e.bay$a$,
  $b$case when e.bay then 'antes' when e.kind = 'adj' and e.zoho_modified > (select max(l.server_at) from pi9.lines l where l.campaign_id = camp.id and l.item_ref = x.item_ref and not l.voided) then null else r.cuando end resp, e.bay, e.doc_id$b$);
select pg_temp.parche('public.audit_conteo(text,jsonb)', $a$and t < c2 + interval '10 days' then 'dudoso'$a$,
  $b$and t < c2 + interval '10 days' and not audit.salio_otro_dia(kind, number, c2) then 'dudoso'$b$);
select pg_temp.parche('public.audit_conteo(text,jsonb)', $a$'final', final, 'bayonne', bay)$a$,
  $b$'final', final, 'bayonne', bay, 'doc_id', doc_id, 'po', case when final is null and kind = 'bill' then (select b.po from v_bill_recibo b where b.doc_id = m.doc_id limit 1) end)$b$);

select pg_temp.parche('audit.cuadre_items(uuid)', $a$e.delta, e.zoho_modified t, case when e.bay then 'antes' else r.cuando end resp$a$,
  $b$e.delta, e.zoho_modified t, case when e.bay then 'antes' when e.kind = 'adj' and e.zoho_modified > b.c2 then null else r.cuando end resp$b$);
select pg_temp.parche('audit.cuadre_items(uuid)', $a$coalesce(case when e.bay then 'antes' else r.cuando end, case$a$,
  $b$coalesce(case when e.bay then 'antes' when e.kind = 'adj' and e.zoho_modified > b.c2 then null else r.cuando end, case$b$);
select pg_temp.parche('audit.cuadre_items(uuid)', $a$and mv.t < mv.c2 + interval '10 days')) pregunta$a$,
  $b$and mv.t < mv.c2 + interval '10 days' and not audit.salio_otro_dia(mv.kind, mv.number, mv.c2))) pregunta$b$);
select pg_temp.parche('audit.cuadre_items(uuid)', $a$'number', m.number, 'party', d.party,$a$,
  $b$'number', m.number, 'po', case when m.kind = 'bill' then (select v.po from v_bill_recibo v where v.doc_id = m.doc_id limit 1) end, 'party', d.party,$b$);
