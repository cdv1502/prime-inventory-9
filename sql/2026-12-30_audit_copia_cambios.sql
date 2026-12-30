-- Copia del invoice en Drive: ¿la hoja cambió DESPUÉS de la última marca? (agregó o quitó un producto, «fue directo», Bayonne, «ya no se manda», deshizo una marca)
-- Solo lee. Devuelve { "<id de la marca>": <segundo del último cambio> } y solo de las facturas que cambiaron. No toca marcas, stock ni conteos.
create or replace function public.audit_copia(dias int default 14) returns jsonb
language plpgsql stable security definer set search_path to 'audit', 'pg_temp' as $$
declare r jsonb;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  with u as (
    select distinct on (t.doc_id) t.id, t.doc_id, t.number, t.marked_at from dispatch t
      where t.kind = 'inv' order by t.doc_id, t.id desc
  ), n as (
    select u.*, array[u.number] || coalesce((select array_agg('SO-' || lpad(g[1], 5, '0')) from docs d, regexp_matches(coalesce(d.refs,''), 'SO-?0*(\d+)', 'gi') g
      where d.kind = 'inv' and d.doc_id = u.doc_id), '{}') nums
    from u where u.marked_at >= now() - make_interval(days => least(coalesce(dias, 14), 60))
  ), c as (
    select n.id, n.marked_at, greatest(
      (select max(greatest(e.created_at, e.removed_at)) from extras e where e.number = any(n.nums)),
      (select max(x.decided_at) from directo x where x.inv_number = n.number),
      (select max(greatest(f.at, f.deshecho_at)) from fue_directo f where f.inv_number = n.number),
      (select max(b.at) from bayonne b where b.number = n.number),
      (select max(g.at) from guardados g where g.doc_id = n.doc_id and g.op = 'resto'),
      (select max(h.deshecho_at) from dispatch_deshecho h where h.doc_id = n.doc_id)) cambio
    from n
  )
  -- Lo que se guarda junto con la marca tiene su misma hora: no es un cambio.
  select coalesce(jsonb_object_agg(id, ceil(extract(epoch from cambio))::bigint), '{}') into r from c where cambio > marked_at;
  return r;
end $$;
revoke all on function public.audit_copia(int) from public, anon;
grant execute on function public.audit_copia(int) to authenticated;
