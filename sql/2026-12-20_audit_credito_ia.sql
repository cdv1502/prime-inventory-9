-- Crédito de la IA (Anthropic): lo que se cargó menos lo que gastaron las IAs (audit.ai_runs).
-- Ya aplicado en PWC (migración audit_credito_ia, 2026-12-20).
create table if not exists audit.credito (
  id bigserial primary key,
  monto_usd numeric not null,          -- + recarga, o ajuste (+/-) para que cuadre con la consola
  tipo text not null check (tipo in ('inicio','recarga','ajuste')),
  nota text,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
alter table audit.credito enable row level security;
insert into audit.credito(monto_usd, tipo, nota, created_at, created_by)
select 5, 'inicio', 'Crédito inicial en la cuenta de Anthropic "prime hookah"', '2026-12-19 00:00:00+00', null
where not exists (select 1 from audit.credito);

create or replace function public.audit_credito(op text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = audit, pg_temp as $$
declare desde timestamptz; cargado numeric; gastado numeric; queda numeric; m numeric;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  select min(created_at), coalesce(sum(monto_usd), 0) into desde, cargado from audit.credito;
  select coalesce(sum(cost_usd), 0) into gastado from audit.ai_runs where created_at >= desde;
  queda := cargado - gastado;
  if op = 'recarga' or op = 'ajuste' then
    m := (p->>'monto')::numeric;
    if m is null or m < 0 or m > 1000 then raise exception 'Monto no válido'; end if;
    if op = 'ajuste' then m := m - queda; end if;  -- en ajuste, "monto" es el saldo real que se ve en la consola
    insert into audit.credito(monto_usd, tipo, nota) values (round(m, 5), op, nullif(p->>'nota', ''));
    return public.audit_credito('estado', '{}');
  elsif op = 'estado' then
    return jsonb_build_object('cargado', round(cargado, 2), 'gastado', round(gastado, 4), 'queda', round(queda, 2),
      'desde', desde,
      'gasto_7d', round((select coalesce(sum(cost_usd), 0) from audit.ai_runs where created_at >= greatest(desde, now() - interval '7 days')), 4),
      'ultima_recarga', (select max(created_at) from audit.credito where tipo = 'recarga'),
      'error_saldo', exists (select 1 from audit.ai_runs where created_at >= now() - interval '2 days' and ok = false and error ~* 'credit|balance'));
  end if;
  raise exception 'op';
end $$;
revoke all on function public.audit_credito(text, jsonb) from public, anon;
grant execute on function public.audit_credito(text, jsonb) to authenticated;
