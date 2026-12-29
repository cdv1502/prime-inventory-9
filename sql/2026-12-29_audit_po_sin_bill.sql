-- Audit > Compras (P.O.): las P.O. que el jefe ya hizo y todavía no tienen Bill (mercancía por llegar).
-- La lista sale de los Bills, así que estas no se veían (caso real: PO-01392 ADALYA, 29-dic-2026).
-- Solo lee audit.po_status y audit.docs. No cambia tablas, conteos, marcas ni Zoho. Para quitarla: drop function public.audit_po_por_llegar(text);
create or replace function public.audit_po_por_llegar(q text default null)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'audit', 'pg_temp'
as $function$
declare res jsonb; v_q text := nullif(trim(coalesce(q, '')), '');
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;
  with u as (select max(observed_at) - interval '1 day' desde from po_status),
  -- Cada lectura trae las 200 P.O. modificadas más recientes: si una cabía ahí y ya no viene, el jefe la borró.
  v as (select min(s.zoho_modified) m from po_status s, u where s.observed_at >= u.desde)
  select coalesce(jsonb_agg(jsonb_build_object('po', s.po_number, 'vendor', s.vendor, 'date', s.po_date, 'borrador', s.order_status = 'draft',
           'cajas', s.qty_total, 'faltan', s.qty_yet, 'leida', s.observed_at) order by s.po_date desc, s.po_number desc), '[]') into res
  from po_status s, u, v
  where coalesce(s.received_status, '') <> 'received' and coalesce(s.order_status, '') not in ('cancelled', 'void', 'closed', 'deleted')
    and not (s.observed_at < u.desde and s.zoho_modified > v.m)
    and not exists (select 1 from docs d where d.kind = 'bill' and coalesce(d.status, '') not in ('draft', 'void', 'deleted')
                      and upper(s.po_number) in (select upper(r[1]) from regexp_matches(coalesce(d.refs, ''), '(PO-\d+)', 'gi') r))
    and (v_q is null or s.po_number ilike '%' || v_q || '%' or s.vendor ilike '%' || v_q || '%');
  return res;
end $function$;
revoke all on function public.audit_po_por_llegar(text) from public, anon;
grant execute on function public.audit_po_por_llegar(text) to authenticated;
