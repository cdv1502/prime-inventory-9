-- Pallet: a Anibal le salen como botones las órdenes que Christian está preparando.
-- Se guarda SOLO el número y la hora del primer ✓ verde en Audit. No cambia conteos, marcas, estado de la orden, Zoho ni PI9.
-- Pallet (sin login) recibe solo números, por la función read-number, después de comprobar la clave del script.

create table if not exists audit.pallet_inicio (
  number text primary key,              -- 'INV-18849'; las de prueba: '999'
  at timestamptz not null default now(),
  prueba boolean not null default false
);
alter table audit.pallet_inicio enable row level security;
revoke all on audit.pallet_inicio from anon, authenticated;

-- Audit (solo el titular): "empecé esta orden". Si ya estaba, no cambia nada (salvo que sea de hace más de 2 días).
create or replace function public.audit_pallet(op text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  if op = 'empezar' then
    insert into pallet_inicio(number)
      select d.number from docs d where d.kind = 'inv' and d.number = p->>'number' and coalesce(d.status, '') not in ('void', 'deleted')
    on conflict (number) do update set at = now() where pallet_inicio.at < now() - interval '2 days';
    return jsonb_build_object('ok', true);
  end if;
  raise exception 'OP';
end $$;
revoke all on function public.audit_pallet(text, jsonb) from public, anon;
grant execute on function public.audit_pallet(text, jsonb) to authenticated;

-- Lista para Pallet (la llama read-number con service_role):
--  · empezadas: hasta 2 días sin terminar (en espera o nunca terminada → se va sola), y hasta 1 día después de terminar;
--  · terminadas sin ✓ verdes: 12 horas (Pallet esconde las que ya tienen video);
--  · nunca deliveries (marca 🚚 o VAN- en la referencia), ni facturas anuladas.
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
  select coalesce(jsonb_agg(jsonb_build_object('n', regexp_replace(x.number, '^INV-', ''), 'fin', x.fin is not null, 'ini', x.ini, 'prueba', x.prueba) order by x.at), '[]')
  from x left join docs d on d.kind = 'inv' and d.number = x.number
  left join doc_flags g on g.kind = 'inv' and g.doc_id = d.doc_id
  where (x.prueba or d.doc_id is not null)
    and coalesce(d.status, '') not in ('void', 'deleted')
    and not coalesce(g.delivery, coalesce(d.refs, '') ~* '(^|[^a-z])van-', false)
$$;
revoke all on function audit.pallet_ordenes() from public, anon, authenticated;

-- audit_numero (service_role, la usa read-number): se agrega 'pallet_ordenes'. Lo demás queda igual.
create or replace function public.audit_numero(op text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $function$
declare r jsonb;
begin
  if op = 'gasto' then
    return jsonb_build_object('gasto_mes', (select coalesce(sum(cost_usd), 0) from audit.ai_runs where created_at >= date_trunc('month', now() at time zone 'America/New_York') at time zone 'America/New_York'));
  elsif op = 'script_ok' then
    return jsonb_build_object('ok', exists(select 1 from audit.pallet_scripts where url_hash = encode(extensions.digest(p->>'u', 'sha256'), 'hex')));
  elsif op = 'log' then
    insert into audit.ai_runs(kind, doc_id, model, pages, input_tokens, output_tokens, cost_usd, ok, error, resultado)
    values ('read_number', p->>'origen', p->>'model', 1, (p->>'input_tokens')::int, (p->>'output_tokens')::int, (p->>'cost_usd')::numeric, (p->>'ok')::boolean, p->>'error', p->'resultado');
    return '{}'::jsonb;
  elsif op = 'verificar' then
    -- ¿Existe en Zoho (lo que Prime Audit ya leyó)? factura por número; SO por las referencias de la factura.
    r := '{}'::jsonb;
    if coalesce(p->>'factura', '') <> '' then
      r := r || jsonb_build_object('factura', (select jsonb_build_object('number', d.number, 'party', d.party) from audit.docs d
             where d.kind = 'inv' and regexp_replace(d.number, '\D', '', 'g')::bigint = (p->>'factura')::bigint limit 1));
    end if;
    if coalesce(p->>'so', '') <> '' then
      r := r || jsonb_build_object('so', (select jsonb_build_object('number', d.number, 'party', d.party) from audit.docs d
             where d.kind = 'inv' and d.refs ~* ('(^|[^0-9])SO-0*' || ((p->>'so')::bigint)::text || '([^0-9]|$)') order by d.number desc limit 1));
    end if;
    return r;
  elsif op = 'pallet_ordenes' then
    return jsonb_build_object('ordenes', audit.pallet_ordenes());
  end if;
  raise exception 'OP';
end $function$;
