-- Bills borrados en Zoho. Zoho no avisa cuando el jefe borra uno: Audit lo seguía contando como mercancía que Zoho sumó, y salían diferencias falsas.
-- En cada lectura audit-sync ya pide la lista de los Bills cambiados hace menos (1 consulta, la de siempre). Si uno que debería venir ahí no viene,
-- pregunta por él; solo si Zoho contesta «no existe» queda como 'deleted' y deja de contar, igual que una factura borrada.
-- Nada nuevo decide el stock: lo que él marcó como llegado sigue contando. No escribe en Zoho. Solo crea esta función: no cambia ninguna otra.
-- Va ANTES de publicar audit-sync v23. El orden con los demás archivos no importa. Para quitarla: quitar de audit-sync lo de faltanBills y drop function public.audit_gone_bill(text, jsonb).
create or replace function public.audit_gone_bill(op text, p jsonb) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare d record; res jsonb; t timestamptz; n int;
begin
  if op = 'lista' then
    -- ids: los que trajo Zoho. desde: la fecha del más viejo de esa lista (sin fecha = vinieron todos).
    if coalesce(jsonb_array_length(p->'ids'), 0) = 0 then return '[]'; end if;
    select coalesce(jsonb_agg(z.doc_id), '[]') into res from (
      select x.doc_id from docs x where x.kind = 'bill' and coalesce(x.status, '') not in ('void', 'deleted')
        and x.zoho_modified > coalesce((p->>'desde')::timestamptz, '-infinity') and not (p->'ids') ? x.doc_id
      order by x.gone_checked_at nulls first, x.zoho_modified desc limit 5) z;
    update docs x set gone_checked_at = now() where x.kind = 'bill' and (p->'ids') ? x.doc_id;
    return res;
  elsif op = 'resultado' then
    select * into d from docs where kind = 'bill' and doc_id = p->>'id' for update;
    if not found then return jsonb_build_object('ok', false); end if;
    if (p->>'existe')::boolean is distinct from false or d.status = 'deleted' then
      update docs set gone_checked_at = now() where kind = 'bill' and doc_id = d.doc_id;
      return jsonb_build_object('ok', true);
    end if;
    -- ¿El stock de Zoho que ya se leyó trae la bajada? Si al menos la mitad de sus productos bajó justo esa cantidad en una lectura, fue ahí.
    -- Si no, fue ahora y falta leer el stock. Sin esto la bajada se restaría dos veces hasta la próxima lectura.
    with l as (select item_id, sum(effect) q from doc_lines where kind = 'bill' and doc_id = d.doc_id group by 1 having sum(effect) > 0)
    select h.observed_at into t from public.pwc_history h join l on l.item_id = h.zoho_id
      where h.event = 'change' and h.observed_at > greatest(d.observed_at, d.gone_checked_at)
        and (h.before_row->>'stock_on_hand')::numeric - (h.after_row->>'stock_on_hand')::numeric = l.q
      group by 1 having count(*) * 2 >= (select count(*) from l) order by 1 desc limit 1;
    insert into doc_events(kind, doc_id, number, item_id, name, change, old_status, new_status, old_qty, new_qty, old_effect, new_effect, delta, zoho_modified)
      select 'bill', d.doc_id, d.number, l.item_id, l.name, 'borrada', d.status, 'deleted', l.qty, l.qty, l.effect, 0, -coalesce(l.effect, 0), coalesce(t, now())
      from doc_lines l where l.kind = 'bill' and l.doc_id = d.doc_id;
    get diagnostics n = row_count;
    update doc_lines set effect = 0 where kind = 'bill' and doc_id = d.doc_id;
    update docs set status = 'deleted', gone_checked_at = now() where kind = 'bill' and doc_id = d.doc_id;
    return jsonb_build_object('ok', true, 'borrada', d.number, 'eventos', n);
  end if;
  raise exception 'op';
end $$;
revoke all on function public.audit_gone_bill(text, jsonb) from public, anon, authenticated;
grant execute on function public.audit_gone_bill(text, jsonb) to service_role;
