-- Pallet: peso de cada pallet, sin papel. Anibal lo escribe en Pallet; a Christian le sale en Audit para pedir el truck.
-- Solo guarda número de orden, número de pallet, libras y hora. No cambia conteos, marcas, stock, Zoho ni PI9.
-- Va antes que la función read-number y que la página. La página vieja sigue funcionando igual con esto instalado.

create table if not exists audit.pallet_envio (
  doc text primary key,                     -- igual que en Pallet: '18871', 'so 09014', 'est 678'
  pallets int not null check (pallets between 1 and 60),
  terminado_at timestamptz,                 -- Anibal dijo que ya no hay más pallets
  no_at timestamptz,                        -- "no se pesa" (delivery)
  at timestamptz not null default now()     -- último cambio
);
create table if not exists audit.pallet_peso (
  doc text not null references audit.pallet_envio(doc) on delete cascade,
  n int not null, lb int not null check (lb between 1 and 9999),
  at timestamptz not null default now(),
  pedido_at timestamptz,                    -- Christian ya pidió el truck con esta pallet
  primary key (doc, n)
);
alter table audit.pallet_envio enable row level security;
alter table audit.pallet_peso enable row level security;
revoke all on audit.pallet_envio, audit.pallet_peso from public, anon, authenticated;

-- Cada envío con su factura (si se grabó con el SO, la factura que nombra ese SO), y si es delivery.
create or replace function audit.pallet_envios() returns table (doc text, pallets int, terminado_at timestamptz, no_at timestamptz, at timestamptz, number text, party text, delivery boolean, faltan int, pesos jsonb)
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select e.doc, e.pallets, e.terminado_at, e.no_at, e.at,
    coalesce(d.number, case when e.doc like 'so %' then 'SO-' || substr(e.doc, 4) when e.doc like 'est %' then 'EST-' || substr(e.doc, 5) else 'INV-' || e.doc end),
    coalesce(d.party, (select o.customer from so_orders o where e.doc like 'so %' and o.number = 'SO-' || substr(e.doc, 4) limit 1)),
    coalesce(g.delivery, coalesce(d.refs, '') ~* '(^|[^a-z])van-', false),
    e.pallets - (select count(*)::int from pallet_peso w where w.doc = e.doc and w.n <= e.pallets),
    (select coalesce(jsonb_object_agg(w.n, w.lb), '{}') from pallet_peso w where w.doc = e.doc and w.n <= e.pallets)
  from pallet_envio e
  left join lateral (select x.* from docs x where x.kind = 'inv' and case
      when e.doc ~ '^\d+$' then x.number = 'INV-' || e.doc
      when e.doc like 'so %' then x.refs ~* ('(^|[^0-9a-z])SO-0*' || ltrim(substr(e.doc, 4), '0') || '([^0-9]|$)') else false end
    order by coalesce(x.status, '') in ('void', 'deleted'), x.zoho_created desc nulls last limit 1) d on true
  left join doc_flags g on g.kind = 'inv' and g.doc_id = d.doc_id
$$;
revoke all on function audit.pallet_envios() from public, anon, authenticated;

-- Lo que ve Pallet: lo que falta pesar, y lo de las últimas 24 horas por si hay que corregir. Solo números; nada de clientes.
create or replace function audit.pallet_pesar() returns jsonb
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select coalesce(jsonb_agg(jsonb_build_object('doc', doc, 'n', pallets, 'fin', terminado_at is not null, 'no', no_at is not null, 'pesos', pesos) order by at), '[]')
  from audit.pallet_envios() where not delivery and at > now() - interval '14 days'
    and (at > now() - interval '1 day' or (no_at is null and (faltan > 0 or terminado_at is null)))
$$;
revoke all on function audit.pallet_pesar() from public, anon, authenticated;

-- Cambios que manda Pallet, en orden. Repetir los mismos no cambia nada. Uno dañado se salta: así no traba a los demás.
--  {doc,n}          hay n pallets grabadas (nunca baja; si son más que antes, el envío se abre otra vez)
--  {doc,n,fin:true} terminó el envío · {doc,n,quita:true} son solo n · {doc,p,lb} peso · {doc,no:true|false} no se pesa
create or replace function audit.pallet_cambios(cs jsonb) returns void
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare c jsonb; k text; v_n int; v_p int; v_lb int;
begin
  if jsonb_typeof(cs) is distinct from 'array' then return; end if;
  for c in select x from jsonb_array_elements(cs) with ordinality t(x, i) order by i limit 200 loop
    begin
      k := c->>'doc'; v_n := (c->>'n')::int; v_p := (c->>'p')::int; v_lb := (c->>'lb')::int;
      if k is null or k !~ '^(\d{2,7}|so \d{3,7}|est \d{1,7})$' then continue; end if;
      if v_n is not null then
        insert into pallet_envio(doc, pallets) values (k, v_n) on conflict (doc) do nothing;
        if coalesce((c->>'quita')::boolean, false) then
          update pallet_envio set pallets = v_n, at = now() where doc = k and pallets > v_n;
          delete from pallet_peso where doc = k and n > v_n;
        elsif coalesce((c->>'fin')::boolean, false) then
          update pallet_envio set terminado_at = now(), at = now() where doc = k and terminado_at is null;
        else
          update pallet_envio set pallets = v_n, terminado_at = null, at = now() where doc = k and pallets < v_n;
        end if;
      elsif c ? 'no' then
        update pallet_envio set no_at = case when (c->>'no')::boolean then now() end, at = now() where doc = k and (no_at is not null) <> (c->>'no')::boolean;
      elsif v_p is not null and v_lb is not null then
        insert into pallet_peso(doc, n, lb) select k, v_p, v_lb from pallet_envio where doc = k and v_p between 1 and pallets
          on conflict (doc, n) do update set lb = excluded.lb, at = now() where pallet_peso.lb <> excluded.lb;
        if found then update pallet_envio set at = now() where doc = k; end if;
      end if;
    exception when others then null;
    end;
  end loop;
end $$;
revoke all on function audit.pallet_cambios(jsonb) from public, anon, authenticated;

-- Audit (solo el titular)
create or replace function public.audit_pallet(op text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare r jsonb; v_t bigint; v_c int;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  if op = 'empezar' then
    insert into pallet_inicio(number)
      select d.number from docs d where d.kind = 'inv' and d.number = p->>'number' and coalesce(d.status, '') not in ('void', 'deleted')
    on conflict (number) do update set at = now() where pallet_inicio.at < now() - interval '2 days';
    return jsonb_build_object('ok', true);
  elsif op = 'trucks' then
    -- Listas para pedir truck: terminadas, con todos los pesos, y con alguna pallet sin pedir (o corregida después de pedir).
    -- Si la orden sale en 2 viajes, el segundo trae solo las pallets nuevas.
    select coalesce(jsonb_agg(jsonb_build_object('doc', e.doc, 'number', e.number, 'party', e.party, 'cambio', w.cambio, 'pesos', w.pesos) order by e.terminado_at), '[]') into r
    from audit.pallet_envios() e cross join lateral (
      select jsonb_agg(jsonb_build_object('n', a.n, 'lb', a.lb) order by a.n) pesos, bool_or(a.pedido_at is not null) cambio
      from pallet_peso a where a.doc = e.doc and a.n <= e.pallets
        and (a.pedido_at is null or exists (select 1 from pallet_peso b where b.doc = a.doc and b.pedido_at = a.pedido_at and b.at > b.pedido_at))
    ) w where e.terminado_at is not null and e.no_at is null and not e.delivery and e.faltan = 0 and w.pesos is not null;
    return r;
  elsif op = 'pesos' then
    select coalesce(jsonb_agg(jsonb_build_object('doc', e.doc, 'number', e.number, 'party', e.party, 'pallets', e.pallets, 'fin', e.terminado_at is not null, 'no', e.no_at is not null,
      'pedido', (select max(a.pedido_at) from pallet_peso a where a.doc = e.doc),
      'pesos', (select coalesce(jsonb_agg(jsonb_build_object('n', a.n, 'lb', a.lb) order by a.n), '[]') from pallet_peso a where a.doc = e.doc)) order by e.doc), '[]') into r
    from audit.pallet_envios() e where e.number = p->>'number';
    return r;
  elsif op = 'pedido' then
    -- n y lb = lo que Christian tenía en la pantalla. Si un peso cambió mientras tanto, no se marca.
    perform 1 from pallet_envio where doc = p->>'doc' for update;
    select x->'pesos' into r from jsonb_array_elements(public.audit_pallet('trucks')) x where x->>'doc' = p->>'doc';
    if r is null then return jsonb_build_object('ok', true); end if;
    select count(*), sum((x->>'lb')::int) into v_c, v_t from jsonb_array_elements(r) x;
    if v_c <> (p->>'n')::int or v_t <> (p->>'lb')::int then raise exception 'Un peso cambió. Mira los números otra vez.'; end if;
    update pallet_peso set pedido_at = now() where doc = p->>'doc' and n in (select (x->>'n')::int from jsonb_array_elements(r) x);
    return jsonb_build_object('ok', true);
  end if;
  raise exception 'OP';
end $$;
revoke all on function public.audit_pallet(text, jsonb) from public, anon;
grant execute on function public.audit_pallet(text, jsonb) to authenticated;

-- audit_numero (service_role, la usa read-number): se agrega 'pallet_pesos'. Lo demás queda igual.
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
  elsif op = 'pallet_pesos' then
    perform audit.pallet_cambios(p->'cambios');
    return jsonb_build_object('pesar', audit.pallet_pesar());
  end if;
  raise exception 'OP';
end $function$;
