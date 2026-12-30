-- Pallet: el nombre del cliente junto al número, para que Anibal no se confunda (pedido por Christian, 30 dic).
-- Solo el nombre: ni dirección, ni productos, ni precios. Va después de 2026-12-30_pallet_pesos.sql y antes que read-number.
-- Solo cambia lo que contestan estas dos listas. No toca datos.
insert into pi9.fn_versions(fn, def, why) select p.oid::regprocedure::text, pg_get_functiondef(p.oid), 'antes de 2026-12-30_pallet_nombres' from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'audit' and p.proname in ('pallet_ordenes', 'pallet_pesar');

create or replace function audit.pallet_ordenes() returns jsonb
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  with fin as (
    select d.number, max(t.marked_at) fin, d.refs, d.doc_id, d.status, coalesce(d.zoho_created, d.doc_date::timestamptz) creada
    from dispatch t join docs d on d.kind = 'inv' and d.doc_id = t.doc_id
    where t.kind = 'inv' and t.marked_at > now() - interval '3 days' group by d.number, d.refs, d.doc_id, d.status, d.zoho_created, d.doc_date
  ), x as (
    select i.number, i.at, f.fin, true ini, i.prueba from pallet_inicio i left join fin f on f.number = i.number
    where (f.fin is null and i.at > now() - interval '2 days') or f.fin > now() - interval '1 day'
    union all
    select f.number, f.fin, f.fin, false, false from fin f
    where f.fin > now() - interval '12 hours' and f.creada > now() - interval '7 days'
      and not exists (select 1 from pallet_inicio i where i.number = f.number)
  )
  select coalesce(jsonb_agg(jsonb_build_object('n', regexp_replace(x.number, '^INV-', ''), 'c', d.party, 'fin', x.fin is not null, 'ini', x.ini, 'prueba', x.prueba) order by x.at), '[]')
  from x left join docs d on d.kind = 'inv' and d.number = x.number
  left join doc_flags g on g.kind = 'inv' and g.doc_id = d.doc_id
  where (x.prueba or d.doc_id is not null)
    and coalesce(d.status, '') not in ('void', 'deleted')
    and not coalesce(g.delivery, coalesce(d.refs, '') ~* '(^|[^a-z])van-', false)
$$;

create or replace function audit.pallet_pesar() returns jsonb
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select coalesce(jsonb_agg(jsonb_build_object('doc', doc, 'c', party, 'n', pallets, 'fin', terminado_at is not null, 'no', no_at is not null, 'pesos', pesos) order by at), '[]')
  from audit.pallet_envios() where not delivery and at > now() - interval '14 days'
    and (at > now() - interval '1 day' or (no_at is null and (faltan > 0 or terminado_at is null)))
$$;
