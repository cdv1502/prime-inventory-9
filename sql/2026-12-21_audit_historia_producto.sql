-- Prime Audit: historia completa de un producto en Zoho (solo lectura).
-- Lo que llegó (P.O. / Bills), lo que se vendió (facturas), devoluciones (credit notes) y ajustes.
-- audit-sync {"item":"<item_id>"} lee de Zoho los documentos de ese producto y guarda cada uno aquí (una vez; se vuelve a leer solo si cambió).
create table if not exists audit.tx_docs (
  kind text not null,          -- po | bill | inv | cn | adj | to
  doc_id text not null,
  number text, doc_date date, status text, party text, refs text,
  zoho_modified timestamptz,
  lines jsonb,                 -- [{item_id,name,qty,rec}]  rec = recibido (solo P.O.)
  observed_at timestamptz not null default now(),
  primary key (kind, doc_id)
);
alter table audit.tx_docs enable row level security;
revoke all on audit.tx_docs from anon, authenticated;

create table if not exists audit.tx_jobs (
  item_id text primary key,
  started_at timestamptz, finished_at timestamptz, docs int, calls int, error text
);
alter table audit.tx_jobs enable row level security;
revoke all on audit.tx_jobs from anon, authenticated;

-- Para audit-sync (service_role).
create or replace function public.audit_tx(op text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = audit, pg_temp as $$
declare res jsonb;
begin
  if op = 'need' then
    -- p: {docs:[{kind,id,modified}]} → cuáles hay que leer (nuevos o cambiados)
    select coalesce(jsonb_agg(x), '[]') into res from jsonb_array_elements(coalesce(p->'docs','[]')) x
    where not exists (select 1 from tx_docs t where t.kind = x->>'kind' and t.doc_id = x->>'id'
                      and t.zoho_modified is not distinct from nullif(x->>'modified','')::timestamptz);
    return res;
  elsif op = 'save' then
    insert into tx_docs(kind, doc_id, number, doc_date, status, party, refs, zoho_modified, lines, observed_at)
    values (p->>'kind', p->>'id', p->>'number', nullif(p->>'date','')::date, p->>'status', p->>'party', nullif(p->>'refs',''),
            nullif(p->>'modified','')::timestamptz, coalesce(p->'lines','[]'), now())
    on conflict (kind, doc_id) do update set number=excluded.number, doc_date=excluded.doc_date, status=excluded.status, party=excluded.party,
      refs=excluded.refs, zoho_modified=excluded.zoho_modified, lines=excluded.lines, observed_at=now();
    return jsonb_build_object('ok', true);
  elsif op = 'job' then
    insert into tx_jobs(item_id, started_at, finished_at, docs, calls, error)
    values (p->>'item_id', coalesce(nullif(p->>'started','')::timestamptz, now()), nullif(p->>'finished','')::timestamptz, (p->>'docs')::int, (p->>'calls')::int, p->>'error')
    on conflict (item_id) do update set started_at = coalesce(nullif(p->>'started','')::timestamptz, tx_jobs.started_at),
      finished_at = nullif(p->>'finished','')::timestamptz, docs = (p->>'docs')::int, calls = (p->>'calls')::int, error = p->>'error';
    return jsonb_build_object('ok', true);
  else raise exception 'op';
  end if;
end $$;
revoke all on function public.audit_tx(text, jsonb) from public, anon, authenticated;
grant execute on function public.audit_tx(text, jsonb) to service_role;

-- Para la página (solo el dueño).
--  'buscar': productos por nombre/SKU.  'leer': pide a audit-sync que lea de Zoho la historia del producto.
--  'ver': la historia guardada + totales (llegó, se vendió, devoluciones, ajustes) vs saldo de Zoho.
create or replace function public.audit_historia(op text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = audit, pg_temp as $$
declare res jsonb; it text := nullif(trim(coalesce(p->>'item_id','')),''); q text := nullif(trim(coalesce(p->>'q','')),'');
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;
  if op = 'buscar' then
    select coalesce(jsonb_agg(x order by x.name), '[]') into res from (
      select i.zoho_id item_id, i.name, i.sku, i.stock_on_hand saldo from public.pwc_items i
      where q is not null and (i.name ilike '%'||q||'%' or i.sku ilike q) limit 40) x;
  elsif op = 'leer' then
    if it is null or not exists (select 1 from public.pwc_items where zoho_id = it) then raise exception 'Producto no encontrado'; end if;
    if exists (select 1 from tx_jobs where item_id = it and finished_at is null and started_at > now() - interval '4 minutes') then
      return jsonb_build_object('ok', true, 'ya', true);
    end if;
    insert into tx_jobs(item_id, started_at, finished_at, error) values (it, now(), null, null)
      on conflict (item_id) do update set started_at = now(), finished_at = null, error = null;
    perform net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_url') || '/functions/v1/audit-sync',
      headers := jsonb_build_object('Content-Type','application/json',
        'Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_anon'),
        'x-pwc-key', (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_key')),
      body := jsonb_build_object('item', it), timeout_milliseconds := 150000);
    return jsonb_build_object('ok', true);
  elsif op = 'ver' then
    with m as (
      select t.kind, t.number, t.doc_date, t.status, t.party, t.refs, sum((l->>'qty')::numeric) qty, sum(coalesce((l->>'rec')::numeric,0)) rec
      from tx_docs t, jsonb_array_elements(coalesce(t.lines,'[]')) l
      where l->>'item_id' = it group by 1,2,3,4,5,6)
    select jsonb_build_object(
      'item', (select jsonb_build_object('item_id', i.zoho_id, 'name', i.name, 'sku', i.sku, 'saldo', i.stock_on_hand, 'synced', i.synced_at) from public.pwc_items i where i.zoho_id = it),
      'job', (select to_jsonb(j) from tx_jobs j where j.item_id = it),
      'docs', (select coalesce(jsonb_agg(to_jsonb(m) order by m.doc_date, m.number), '[]') from m),
      'totales', (select jsonb_build_object(
          'pedido_po', coalesce(sum(qty) filter (where kind='po' and status not in ('draft','cancelled','void')),0),
          'recibido_po', coalesce(sum(rec) filter (where kind='po' and status not in ('draft','cancelled','void')),0),
          'llego_bills', coalesce(sum(qty) filter (where kind='bill' and status not in ('draft','void')),0),
          'vendido', coalesce(sum(qty) filter (where kind='inv' and status not in ('draft','void','pending_approval','approved')),0),
          'en_draft', coalesce(sum(qty) filter (where kind='inv' and status in ('draft','pending_approval','approved')),0),
          'devuelto', coalesce(sum(qty) filter (where kind='cn' and status not in ('draft','void')),0),
          'ajustes', coalesce(sum(qty) filter (where kind='adj' and status = 'adjusted'),0)) from m)) into res;
  else raise exception 'op';
  end if;
  return coalesce(res, 'null'::jsonb);
end $$;
revoke all on function public.audit_historia(text, jsonb) from public, anon;
grant execute on function public.audit_historia(text, jsonb) to authenticated;
