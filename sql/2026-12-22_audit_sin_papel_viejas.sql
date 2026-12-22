-- Christian (22 dic 2026): las 23 facturas viejas de «Falta el papel» son entregas cuyo papel nunca se escaneó.
-- Salen de esa lista. No se borra ni se marca nada: la factura, su historia y el conteo quedan igual.
-- Las facturas nuevas sí siguen apareciendo cuando les falta el papel.
create table if not exists audit.sin_papel_ok (
  number text primary key,
  motivo text,
  at timestamptz not null default now()
);
alter table audit.sin_papel_ok enable row level security;
revoke all on audit.sin_papel_ok from anon, authenticated;

insert into audit.sin_papel_ok(number, motivo)
  select 'INV-' || n, 'Entrega de antes del 22 dic: el papel nunca se escaneó'
  from unnest(array[18843,18842,18841,18840,18839,18836,18833,18832,18831,18830,18829,18828,18827,18826,18824,18823,18822,18820,18817,18816,18814,18812,18811]) n
on conflict (number) do nothing;

do $$
declare s text := pg_get_functiondef('public.audit_prep(text,jsonb)'::regprocedure);
  a text := $a$           and pendiente_salir('inv', d.doc_id) is null));$a$;
  b text := $b$           and not exists (select 1 from sin_papel_ok k where k.number = d.number)
           and pendiente_salir('inv', d.doc_id) is null));$b$;
begin
  if s like '%sin_papel_ok%' then return; end if;
  if position(a in s) = 0 then raise exception 'audit_prep: patrón no encontrado'; end if;
  execute replace(s, a, b);
end $$;
