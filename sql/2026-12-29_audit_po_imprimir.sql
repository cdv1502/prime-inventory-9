-- Para imprimir la P.O. original con las marcas: audit_po_recibo('ver') dice también el número interno de Zoho (po_id).
-- Es la misma función de 2026-12-29_audit_po_recibo.sql con ese dato más. No cambia tablas ni datos.
create or replace function public.audit_po_recibo(op text, p jsonb default '{}'::jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'audit', 'pg_temp'
as $function$
declare s po_status%rowtype; c po_lineas%rowtype; m po_recibo%rowtype; h record; d jsonb; v_l jsonb; v_id bigint;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;
  if op not in ('ver', 'leer', 'guardar') then raise exception 'op'; end if;
  select * into s from po_status where upper(po_number) = upper(trim(p->>'po')) order by zoho_modified desc nulls last limit 1;
  if not found then
    if op = 'ver' then return null; end if;
    raise exception 'No encuentro esa P.O. en Audit.';
  end if;
  perform pg_advisory_xact_lock(hashtext('audit_po_recibo:' || s.po_id));
  select * into c from po_lineas where po_id = s.po_id;

  -- ¿Ya contestó Zoho?
  if c.req_id is not null then
    select r.status_code, r.content, r.error_msg, r.timed_out into h from net._http_response r where r.id = c.req_id;
    if found then
      begin d := h.content::jsonb; exception when others then d := null; end;
      if h.status_code = 200 and jsonb_typeof(d->'purchaseorder'->'line_items') = 'array' and d->'purchaseorder'->>'purchaseorder_id' = s.po_id then
        select coalesce(jsonb_agg(jsonb_build_object('k', y.b || '#' || y.n, 'item_id', y.item_id, 'name', y.name, 'pedido', y.q) order by y.o), '[]') into v_l
        from (select x.*, row_number() over (partition by x.b order by x.o) n from (
          select l->>'item_id' item_id, coalesce(nullif(l->>'name', ''), l->>'description', 'Sin nombre') name, coalesce((l->>'quantity')::numeric, 0) q, o,
                 coalesce(nullif(l->>'item_id', ''), l->>'name', '') b
          from jsonb_array_elements(d->'purchaseorder'->'line_items') with ordinality t(l, o)) x) y;
        update po_lineas set lineas = v_l, leida_at = now(), req_id = null, error = null where po_id = s.po_id;
      else
        update po_lineas set req_id = null, zoho_modified = null, error = 'Zoho no contestó bien. Prueba otra vez.' where po_id = s.po_id;
      end if;
    elsif c.pedido_at < now() - interval '90 seconds' then
      update po_lineas set req_id = null, zoho_modified = null, error = 'Zoho tardó demasiado. Prueba otra vez.' where po_id = s.po_id;
    end if;
    select * into c from po_lineas where po_id = s.po_id;
  end if;

  if op = 'leer' and c.req_id is null and (c.lineas is null or c.zoho_modified is distinct from s.zoho_modified) then
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_url') || '/functions/v1/audit-sync',
      headers := jsonb_build_object('Content-Type','application/json',
        'Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_anon'),
        'x-pwc-key', (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_key')),
      body := jsonb_build_object('read', 'purchaseorders/' || s.po_id), timeout_milliseconds := 60000) into v_id;
    insert into po_lineas(po_id, req_id, pedido_at, zoho_modified) values (s.po_id, v_id, now(), s.zoho_modified)
      on conflict (po_id) do update set req_id = excluded.req_id, pedido_at = now(), zoho_modified = excluded.zoho_modified, error = null;
    select * into c from po_lineas where po_id = s.po_id;
  end if;

  select * into m from po_recibo where po_id = s.po_id order by id desc limit 1;
  if op = 'guardar' then
    if exists (select 1 from po_recibo where req = (p->>'req')::uuid) then
      return jsonb_build_object('ok', true, 'id', (select id from po_recibo where req = (p->>'req')::uuid), 'repetido', true); end if;
    if c.lineas is null then raise exception 'Todavía no tengo los productos de esta P.O.'; end if;
    if coalesce((p->>'base')::bigint, 0) <> coalesce(m.id, 0) then
      raise exception 'Esta P.O. ya se guardó en otro teléfono. Ábrela otra vez.'; end if;
    if exists (select 1 from jsonb_array_elements(coalesce(p->'lineas', '[]')) y
               where not exists (select 1 from jsonb_array_elements(c.lineas) l where l->>'k' = y->>'k')) then
      raise exception 'El jefe cambió esta P.O. en Zoho. Ábrela otra vez.'; end if;
    if exists (select 1 from jsonb_array_elements(coalesce(p->'lineas', '[]')) y where (y->>'llego')::numeric < 0 or (y->>'llego')::numeric > 100000) then
      raise exception 'Revisa las cantidades.'; end if;
    -- Nombre y pedido salen de Zoho, no del teléfono.
    select jsonb_agg(l || jsonb_build_object('llego', (select (y->>'llego')::numeric from jsonb_array_elements(coalesce(p->'lineas', '[]')) y where y->>'k' = l->>'k' limit 1)) order by o)
      into v_l from jsonb_array_elements(c.lineas) with ordinality t(l, o);
    insert into po_recibo(req, po_id, po_number, lineas, nota)
      values ((p->>'req')::uuid, s.po_id, s.po_number, coalesce(v_l, '[]'), left(nullif(trim(coalesce(p->>'nota', '')), ''), 1000)) returning id into v_id;
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;

  return jsonb_build_object('po', s.po_number, 'po_id', s.po_id, 'vendor', s.vendor, 'date', s.po_date, 'lineas', c.lineas, 'leyendo', c.req_id is not null, 'error', c.error,
    'vieja', c.lineas is not null and c.zoho_modified is distinct from s.zoho_modified,
    'marca', case when m.id is not null then jsonb_build_object('id', m.id, 'at', m.at, 'nota', m.nota, 'lineas', m.lineas) end);
end $function$;
revoke all on function public.audit_po_recibo(text, jsonb) from public, anon;
grant execute on function public.audit_po_recibo(text, jsonb) to authenticated;
