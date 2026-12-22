-- Lectura sola de papeles (Christian, 2026-12-22: "Sí, y también las nuevas"): la IA lee cada papel subido de una
-- factura sin marcar, sin esperar al conteo oficial. Lo que cuadra se marca solo (revisar_auto); lo que no, o lo
-- dudoso, queda en "Facturas para revisar". Respeta el tope del mes ($20 en audit-read-slip) y el crédito
-- (no lee si quedan menos de $0.50; Hoy ya avisa en rojo). Una lectura dudosa nunca se marca sola.

create table if not exists audit.auto_lectura (
  doc_id text primary key,
  pedido_at timestamptz not null default now(),
  req_id bigint
);
alter table audit.auto_lectura enable row level security;
revoke all on audit.auto_lectura from anon, authenticated;

create or replace function audit.auto_leer(p_max int default 3) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare queda numeric; d record; n int := 0; rid bigint; hechos text[] := '{}';
begin
  select coalesce((select sum(monto_usd) from credito), 0)
         - coalesce((select sum(cost_usd) from ai_runs where created_at >= (select min(created_at) from credito)), 0) into queda;
  if queda < 0.5 then return jsonb_build_object('pausa', 'sin_credito', 'queda', queda); end if;
  for d in
    select x.doc_id, x.number from docs x
    where x.kind = 'inv' and coalesce(x.status,'') not in ('draft','void','deleted') and x.doc_date >= current_date - 21
      and not exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = x.doc_id
                      and (t.zoho_modified_al_marcar is null or t.zoho_modified_al_marcar >= x.zoho_modified))
      and exists (select 1 from evidence e where e.kind = 'inv' and e.doc_id = x.doc_id)
      -- la última página subida hace más de 10 min (el papel completo ya está)
      and (select max(e.created_at) from evidence e where e.kind = 'inv' and e.doc_id = x.doc_id) < now() - interval '10 minutes'
      -- todavía no se leyó después de la última página
      and not exists (select 1 from ai_runs a where a.kind = 'inv' and a.doc_id = x.doc_id and a.model like '%haiku%'
                      and a.created_at > (select max(e.created_at) from evidence e where e.kind = 'inv' and e.doc_id = x.doc_id))
      and not exists (select 1 from auto_lectura q where q.doc_id = x.doc_id and q.pedido_at > now() - interval '6 hours')
    order by x.doc_date desc, x.number desc
    limit greatest(1, least(p_max, 10))
  loop
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_url') || '/functions/v1/audit-read-slip',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_anon'),
        'x-pwc-key', (select decrypted_secret from vault.decrypted_secrets where name = 'pwc_key')),
      body := jsonb_build_object('kind', 'inv', 'doc_id', d.doc_id, 'auto', true),
      timeout_milliseconds := 180000) into rid;
    insert into auto_lectura(doc_id, pedido_at, req_id) values (d.doc_id, now(), rid)
      on conflict (doc_id) do update set pedido_at = now(), req_id = excluded.req_id;
    hechos := hechos || d.number; n := n + 1;
  end loop;
  return jsonb_build_object('pedidas', n, 'facturas', to_jsonb(hechos), 'queda', round(queda, 2));
end $$;

-- Cada lectura guardada vuelve a comparar: lo que cuadra se marca solo.
create or replace function audit.ai_runs_trg() returns trigger
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  begin perform revisar_auto(); exception when others then null; end; -- nunca impedir que se guarde la lectura
  return null;
end $$;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'ai_runs_revisar') then
    create trigger ai_runs_revisar after insert on audit.ai_runs for each statement execute function audit.ai_runs_trg();
  end if;
end $$;

-- Una lectura dudosa (❓) siempre queda para revisar, aunque el número sea igual a Zoho.
do $$
declare s text := pg_get_functiondef('audit.revisar(text)'::regprocedure);
begin
  s := replace(s, $a$    elsif (l.bv->>'salio') is null or (l.bv->>'salio')::numeric <> l.zoho then$a$,
                  $b$    elsif (l.bv->>'salio') is null or (l.bv->>'salio')::numeric <> l.zoho or coalesce((l.bv->>'dudoso')::boolean, false) then$b$);
  if s not like '%<> l.zoho or coalesce((l.bv->>''dudoso'')::boolean, false) then%' then raise exception 'revisar: patrón no encontrado'; end if;
  execute s;
end $$;

-- Cada 15 min (a los :07, :22, :37, :52), hasta 3 papeles por vez.
select cron.schedule('audit-leer-papeles', '7,22,37,52 * * * *', $$select audit.auto_leer(3)$$)
  where not exists (select 1 from cron.job where jobname = 'audit-leer-papeles');
