-- Ciudad y estado de entrega (Delivery To) de cada factura y Sales Order. Solo ciudad y estado: la dirección no se guarda.
-- Lo llena audit-sync con la lista de facturas que ya lee en cada corrida (sin consultas extra a Zoho).
create table if not exists audit.entrega (
  kind text not null, doc_id text not null, number text not null,
  city text, state text, drop_ship boolean not null default false,
  at timestamptz not null default now(),
  primary key (kind, doc_id)
);
alter table audit.entrega enable row level security;
revoke all on audit.entrega from anon, authenticated;

-- «BROOKLYN», «New York» → «Brooklyn, NY». Vacío = Zoho no trae ciudad ni estado.
create or replace function audit.lugar_txt(p_city text, p_state text, p_drop boolean) returns text
language sql immutable set search_path to 'pg_temp' as $$
  with e(n, a) as (values ('ALABAMA','AL'),('ALASKA','AK'),('ARIZONA','AZ'),('ARKANSAS','AR'),('CALIFORNIA','CA'),('COLORADO','CO'),('CONNECTICUT','CT'),('DELAWARE','DE'),
    ('DISTRICT OF COLUMBIA','DC'),('FLORIDA','FL'),('GEORGIA','GA'),('HAWAII','HI'),('IDAHO','ID'),('ILLINOIS','IL'),('INDIANA','IN'),('IOWA','IA'),('KANSAS','KS'),('KENTUCKY','KY'),
    ('LOUISIANA','LA'),('MAINE','ME'),('MARYLAND','MD'),('MASSACHUSETTS','MA'),('MICHIGAN','MI'),('MINNESOTA','MN'),('MISSISSIPPI','MS'),('MISSOURI','MO'),('MONTANA','MT'),('NEBRASKA','NE'),
    ('NEVADA','NV'),('NEW HAMPSHIRE','NH'),('NEW JERSEY','NJ'),('NEW MEXICO','NM'),('NEW YORK','NY'),('NORTH CAROLINA','NC'),('NORTH DAKOTA','ND'),('OHIO','OH'),('OKLAHOMA','OK'),('OREGON','OR'),
    ('PENNSYLVANIA','PA'),('PUERTO RICO','PR'),('RHODE ISLAND','RI'),('SOUTH CAROLINA','SC'),('SOUTH DAKOTA','SD'),('TENNESSEE','TN'),('TEXAS','TX'),('UTAH','UT'),('VERMONT','VT'),
    ('VIRGINIA','VA'),('WASHINGTON','WA'),('WEST VIRGINIA','WV'),('WISCONSIN','WI'),('WYOMING','WY')),
  z as (select nullif(btrim(regexp_replace(coalesce(p_city, ''), '\s+', ' ', 'g'), ' ,.'), '') c, nullif(btrim(regexp_replace(coalesce(p_state, ''), '\s+', ' ', 'g'), ' ,.'), '') s)
  select coalesce(nullif(concat_ws(', ', case when c in (upper(c), lower(c)) then initcap(c) else c end,
      coalesce((select a from e where n = upper(s)), case when length(s) <= 2 then upper(s) else s end)), ''), case when p_drop then 'Drop ship' else '' end) from z
$$;
revoke all on function audit.lugar_txt(text, text, boolean) from public, anon, authenticated;

create or replace function public.audit_entrega(op text, p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare n int;
begin
  if op = 'lista' then
    if not public.audit_is_owner() then raise exception 'SIN_PERMISO'; end if;
    -- { "INV-1": "Bronx, NY" }. Si el jefe rehízo la factura con el mismo número, vale la más nueva.
    return (select coalesce(jsonb_object_agg(e.number, lugar_txt(e.city, e.state, e.drop_ship) order by length(e.doc_id), e.doc_id), '{}') from entrega e where e.number <> '');
  end if;
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'SIN_PERMISO'; end if;
  if op = 'guardar' then
    insert into entrega(kind, doc_id, number, city, state, drop_ship)
      select distinct on (x->>'id') p->>'kind', x->>'id', coalesce(x->>'number', ''), left(x->>'city', 80), left(x->>'state', 40), coalesce((x->>'drop')::boolean, false)
      from jsonb_array_elements(p->'docs') x where coalesce(x->>'id', '') <> ''
      on conflict (kind, doc_id) do update set number = excluded.number, city = excluded.city, state = excluded.state, drop_ship = excluded.drop_ship, at = now()
      where (entrega.number, entrega.city, entrega.state, entrega.drop_ship) is distinct from (excluded.number, excluded.city, excluded.state, excluded.drop_ship);
    get diagnostics n = row_count;
    return jsonb_build_object('cambios', n);
  elsif op = 'faltan' then
    -- Sales Orders pendientes que todavía no tienen ciudad (su lista no la trae; hay que abrir cada una, solo una vez).
    return (select coalesce(jsonb_agg(z.so_id), '[]') from (select v.so_id from v_so_pendiente v where v.so_id::text !~ '^inv:'
        and not exists (select 1 from entrega e where e.kind = 'so' and e.doc_id = v.so_id::text) group by v.so_id order by v.so_id desc limit 3) z);
  end if;
  raise exception 'op';
end $$;
revoke all on function public.audit_entrega(text, jsonb) from public, anon;
grant execute on function public.audit_entrega(text, jsonb) to authenticated, service_role;
