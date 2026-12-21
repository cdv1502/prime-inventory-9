-- Prime Audit: Sales Orders de Zoho (solo lectura).
-- Para ver órdenes que ya salieron (o van a salir) pero todavía no son factura (Draft / sin facturar).
-- Una Sales Order no baja el stock de Zoho. Solo la factura lo baja.
-- Entonces: lo que está en "órdenes sin factura" es stock que Zoho todavía cree que tenemos.

-- 1) Permiso de Zoho para leer Sales Orders.
--    Christian genera un código en api-console.zoho.com (Self Client) y lo pega en Audit.
--    audit-sync lo cambia por un refresh token y lo guarda en vault ('zoho_so_refresh').
create table if not exists audit.so_auth (
  id int primary key default 1 check (id = 1),
  code text,                 -- código de un solo uso (10 min). Se borra al usarlo.
  code_at timestamptz,
  ok_at timestamptz,         -- cuándo quedó conectado
  error text,
  client text                -- qué cliente de Zoho funcionó (docs | bills)
);
alter table audit.so_auth enable row level security;
revoke all on audit.so_auth from anon, authenticated;

-- 2) Sales Orders y sus líneas.
create table if not exists audit.so_orders (
  so_id text primary key,
  number text not null,
  so_date date,
  status text,               -- draft | confirmed | closed | void | onhold ...
  invoiced_status text,      -- invoiced | partially_invoiced | not_invoiced
  shipped_status text,
  customer text,
  reference text,
  zoho_created timestamptz,
  zoho_modified timestamptz,
  lines jsonb,               -- [{item_id,name,sku,qty,qty_inv}]
  lines_modified timestamptz,-- zoho_modified de cuando se leyeron las líneas
  observed_at timestamptz not null default now()
);
create index if not exists so_orders_number on audit.so_orders (upper(number));
alter table audit.so_orders enable row level security;
revoke all on audit.so_orders from anon, authenticated;

-- Lo que todavía no bajó el stock en Zoho, una línea por producto:
--   Sales Orders no anuladas con algo sin facturar + facturas en Draft (o esperando aprobación).
--   Si una SO ya tiene factura en Draft, se cuenta solo la factura.
create or replace view audit.v_so_pendiente as
select o.so_id, o.number, o.so_date, o.status, o.invoiced_status, o.customer, o.reference, o.zoho_created, o.zoho_modified,
       l->>'item_id' item_id, l->>'name' name, l->>'sku' sku,
       coalesce((l->>'qty')::numeric,0) qty, coalesce((l->>'qty_inv')::numeric,0) qty_inv,
       coalesce((l->>'qty')::numeric,0) - coalesce((l->>'qty_inv')::numeric,0) pendiente
from audit.so_orders o, jsonb_array_elements(coalesce(o.lines,'[]')) l
where coalesce(o.status,'') not in ('void','closed')
  and coalesce(o.invoiced_status,'') <> 'invoiced'
  and coalesce((l->>'qty')::numeric,0) - coalesce((l->>'qty_inv')::numeric,0) > 0
  and not exists (select 1 from audit.docs d where d.kind='inv' and d.status in ('draft','pending_approval','approved')
                  and d.refs ilike '%'||o.number||'%')
union all
select 'inv:'||d.doc_id, d.number, d.doc_date, 'factura_'||d.status, null, d.party, d.refs, d.zoho_created, d.zoho_modified,
       l.item_id, l.name, l.sku, l.qty, 0, l.qty
from audit.docs d join audit.doc_lines l on l.kind=d.kind and l.doc_id=d.doc_id
where d.kind='inv' and d.status in ('draft','pending_approval','approved') and l.qty > 0;
revoke all on audit.v_so_pendiente from anon, authenticated;

-- 3) Funciones para audit-sync (service_role).
create or replace function public.audit_so(op text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = audit, pg_temp as $$
declare n int; antes int; res jsonb; sid uuid;
begin
  if op = 'token' then
    -- refresh token guardado + código pendiente (si hay)
    return jsonb_build_object(
      'refresh', (select decrypted_secret from vault.decrypted_secrets where name = 'zoho_so_refresh' limit 1),
      'code', (select code from so_auth where id = 1 and code_at > now() - interval '15 minutes'));
  elsif op = 'conectado' then
    -- p: {refresh, client} o {error}
    if coalesce(p->>'refresh','') <> '' then
      select id into sid from vault.secrets where name = 'zoho_so_refresh';
      if sid is null then perform vault.create_secret(p->>'refresh', 'zoho_so_refresh', 'Prime Audit: leer Sales Orders (Zoho, solo lectura)');
      else perform vault.update_secret(sid, p->>'refresh'); end if;
      insert into so_auth(id, code, code_at, ok_at, error, client) values (1, null, null, now(), null, p->>'client')
        on conflict (id) do update set code = null, ok_at = now(), error = null, client = excluded.client;
    else
      insert into so_auth(id, error) values (1, left(p->>'error', 300))
        on conflict (id) do update set code = null, error = excluded.error;
    end if;
    return jsonb_build_object('ok', true);
  elsif op = 'save' then
    select count(*) into antes from so_orders;
    insert into so_orders(so_id, number, so_date, status, invoiced_status, shipped_status, customer, reference, zoho_created, zoho_modified, observed_at)
    select x->>'id', x->>'number', nullif(x->>'date','')::date, nullif(x->>'status',''), nullif(x->>'invoiced',''), nullif(x->>'shipped',''),
           nullif(x->>'customer',''), nullif(x->>'reference',''), nullif(x->>'created','')::timestamptz, nullif(x->>'modified','')::timestamptz, now()
    from jsonb_array_elements(coalesce(p->'sos','[]')) x where coalesce(x->>'id','') <> '' and coalesce(x->>'number','') <> ''
    on conflict (so_id) do update set number = excluded.number, so_date = excluded.so_date, status = excluded.status,
      invoiced_status = excluded.invoiced_status, shipped_status = excluded.shipped_status, customer = excluded.customer,
      reference = excluded.reference, zoho_created = coalesce(excluded.zoho_created, so_orders.zoho_created),
      zoho_modified = excluded.zoho_modified, observed_at = now();
    get diagnostics n = row_count;
    -- Cuáles necesitan leer sus líneas: no anuladas, no facturadas del todo, de los últimos 45 días, nuevas o cambiadas.
    select coalesce(jsonb_agg(so_id order by zoho_modified desc nulls last), '[]') into res from (
      select so_id, zoho_modified from so_orders
      where coalesce(status,'') not in ('void','closed') and coalesce(invoiced_status,'') <> 'invoiced'
        and so_date >= current_date - 45
        and (lines_modified is null or zoho_modified > lines_modified)
      order by zoho_modified desc nulls last limit greatest(coalesce((p->>'limit')::int, 15), 0)) t;
    return jsonb_build_object('saved', n, 'need', res, 'antes', antes);
  elsif op = 'lines' then
    update so_orders set lines = coalesce(p->'lines','[]'), lines_modified = coalesce(nullif(p->>'modified','')::timestamptz, zoho_modified),
      status = coalesce(nullif(p->>'status',''), status), invoiced_status = coalesce(nullif(p->>'invoiced',''), invoiced_status),
      zoho_created = coalesce(nullif(p->>'created','')::timestamptz, zoho_created)
    where so_id = p->>'id';
    return jsonb_build_object('ok', true);
  else raise exception 'op';
  end if;
end $$;
revoke all on function public.audit_so(text, jsonb) from public, anon, authenticated;
grant execute on function public.audit_so(text, jsonb) to service_role;

-- 4) Para la página (solo el dueño).
--    op 'codigo': guarda el código de Zoho y avisa a audit-sync para que lo use ya.
--    op 'estado': conectado o no.  op 'lista': órdenes sin factura (con líneas).  op 'producto': total pendiente de un producto.
create or replace function public.audit_ordenes(op text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = audit, pg_temp as $$
declare res jsonb; q text := nullif(trim(coalesce(p->>'q','')),'');
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;
  if op = 'codigo' then
    if coalesce(trim(p->>'code'),'') !~ '^[0-9a-zA-Z.]{20,200}$' then raise exception 'Ese código no se ve bien. Cópialo otra vez de Zoho.'; end if;
    insert into so_auth(id, code, code_at, error) values (1, trim(p->>'code'), now(), null)
      on conflict (id) do update set code = excluded.code, code_at = now(), error = null;
    perform net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_url') || '/functions/v1/audit-sync',
      headers := jsonb_build_object('Content-Type','application/json',
        'Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_anon'),
        'x-pwc-key', (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_key')),
      body := '{"so_only":true}'::jsonb, timeout_milliseconds := 60000);
    return jsonb_build_object('ok', true);
  elsif op = 'estado' then
    select jsonb_build_object(
      'conectado', exists (select 1 from vault.secrets where name = 'zoho_so_refresh'),
      'ok_at', (select ok_at from so_auth where id = 1), 'error', (select error from so_auth where id = 1),
      'esperando', exists (select 1 from so_auth where id = 1 and code is not null and code_at > now() - interval '15 minutes'),
      'ordenes', (select count(distinct so_id) from v_so_pendiente),
      'leidas', (select count(*) from so_orders),
      'sin_lineas', (select count(*) from so_orders where lines is null and coalesce(status,'') not in ('void','closed')
                       and coalesce(invoiced_status,'') <> 'invoiced' and so_date >= current_date - 45)) into res;
  elsif op = 'lista' then
    select coalesce(jsonb_agg(o order by o.so_date desc, o.number desc), '[]') into res from (
      select v.so_id, v.number, v.so_date, v.status, v.invoiced_status, v.customer, v.reference, v.zoho_created,
             jsonb_agg(jsonb_build_object('item_id', v.item_id, 'name', v.name, 'sku', v.sku, 'qty', v.qty, 'qty_inv', v.qty_inv,
               'pendiente', v.pendiente, 'saldo', (select i.stock_on_hand from public.pwc_items i where i.zoho_id = v.item_id)) order by v.name) lineas,
             sum(v.pendiente) cajas
      from v_so_pendiente v
      where q is null or v.number ilike '%'||q||'%' or v.customer ilike '%'||q||'%' or v.name ilike '%'||q||'%' or v.sku ilike q
      group by v.so_id, v.number, v.so_date, v.status, v.invoiced_status, v.customer, v.reference, v.zoho_created
      limit 300) o;
  elsif op = 'producto' then
    -- Por producto: cuánto está pedido en órdenes sin factura, y el saldo de Zoho.
    select coalesce(jsonb_agg(x order by x.pendiente desc, x.name), '[]') into res from (
      select v.item_id, max(v.name) name, max(v.sku) sku, sum(v.pendiente) pendiente,
             (select i.stock_on_hand from public.pwc_items i where i.zoho_id = v.item_id) saldo,
             jsonb_agg(jsonb_build_object('number', v.number, 'customer', v.customer, 'so_date', v.so_date, 'status', v.status, 'pendiente', v.pendiente) order by v.so_date) ordenes
      from v_so_pendiente v
      where q is null or v.name ilike '%'||q||'%' or v.sku ilike q
      group by v.item_id limit 600) x;
  else raise exception 'op';
  end if;
  return coalesce(res, 'null'::jsonb);
end $$;
revoke all on function public.audit_ordenes(text, jsonb) from public, anon;
grant execute on function public.audit_ordenes(text, jsonb) to authenticated;
