-- Pedidos que Christian toma en el warehouse: cliente, fecha, hora y productos, para mandarlos por WhatsApp.
-- Va aparte de todo: no toca facturas, marcas, conteos ni Zoho. pidio = lo que pidió el cliente; salio = lo que se lleva.
create table if not exists audit.pedidos (
  id uuid primary key,
  rev int not null default 1,
  cliente text not null,
  creado timestamptz not null default now(),
  estado text not null default 'abierto' check (estado in ('abierto', 'facturado', 'borrado')),
  lineas jsonb not null,
  envios jsonb not null default '[]',   -- [{req, at, cliente, lineas}] lo que decía cada mensaje mandado
  by_user uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table audit.pedidos enable row level security;
revoke all on audit.pedidos from anon, authenticated;

create or replace function audit.pedido_json(x audit.pedidos) returns jsonb
language sql stable set search_path to 'pg_temp' as $$
  select jsonb_build_object('id', x.id, 'rev', x.rev, 'cliente', x.cliente, 'creado', x.creado, 'estado', x.estado, 'lineas', x.lineas, 'envios', x.envios, 'updated_at', x.updated_at)
$$;
revoke all on function audit.pedido_json(audit.pedidos) from public, anon, authenticated;

create or replace function public.audit_pedidos(op text, p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare x pedidos; v_id uuid; v_cli text; v_lin jsonb; w text[]; t timestamptz;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;

  if op = 'lista' then
    return (select coalesce(jsonb_agg(pedido_json(z) order by z.creado desc), '[]') from pedidos z
      where z.estado = 'abierto' or (z.estado = 'facturado' and z.updated_at > now() - interval '14 days'));
  elsif op = 'buscar' then
    if length(trim(coalesce(p->>'q', ''))) < 2 then return '[]'; end if;
    w := regexp_split_to_array(upper(trim(p->>'q')), '\s+');
    return (select coalesce(jsonb_agg(jsonb_build_object('item_id', i.zoho_id, 'name', i.name, 'stock', i.stock_on_hand) order by i.hay desc, i.name), '[]')
      from (select z.zoho_id, z.name, z.stock_on_hand, coalesce(z.stock_on_hand, 0) > 0 hay from public.pwc_items z where z.zoho_status = 'active'
              and not exists (select 1 from unnest(w) u where position(u in upper(z.name || ' ' || coalesce(z.sku, ''))) = 0)
            order by 4 desc, z.name limit 25) i);
  elsif op = 'clientes' then
    v_cli := upper(trim(coalesce(p->>'q', '')));
    if length(v_cli) < 2 then return '[]'; end if;
    return (select coalesce(jsonb_agg(n order by n), '[]') from (select distinct upper(trim(c)) n from (
        select party c from docs where kind = 'inv' union all select customer from so_orders union all select cliente from pedidos where estado <> 'borrado') y
      where position(v_cli in upper(c)) > 0 order by 1 limit 8) z);
  end if;

  v_id := (p->>'id')::uuid;
  if v_id is null then raise exception 'Falta el pedido.'; end if;
  select * into x from pedidos where id = v_id for update;

  if op = 'ver' then
    return case when x.id is null then null else pedido_json(x) end;

  elsif op = 'guardar' then
    v_cli := left(regexp_replace(trim(coalesce(p->>'cliente', '')), '\s+', ' ', 'g'), 80);
    if v_cli = '' then raise exception 'Escribe el nombre del cliente.'; end if;
    if jsonb_typeof(p->'lineas') is distinct from 'array' or jsonb_array_length(p->'lineas') = 0 then raise exception 'Agrega al menos un producto.'; end if;
    if jsonb_array_length(p->'lineas') > 300 then raise exception 'Son demasiados productos para un pedido.'; end if;
    if exists (select 1 from jsonb_array_elements(p->'lineas') l where coalesce(trim(l->>'name'), '') = '' or coalesce(l->>'pidio', '') !~ '^\d{1,6}(\.\d{1,3})?$'
        or coalesce(l->>'salio', '') !~ '^\d{1,6}(\.\d{1,3})?$') then raise exception 'Revisa las cantidades.'; end if;
    if exists (select 1 from jsonb_array_elements(p->'lineas') l where (l->>'pidio')::numeric = 0 and (l->>'salio')::numeric = 0) then raise exception 'Revisa las cantidades.'; end if;
    if exists (select 1 from jsonb_array_elements(p->'lineas') l group by coalesce(nullif(l->>'item_id', ''), 'txt:' || lower(trim(l->>'name'))) having count(*) > 1) then raise exception 'Hay un producto repetido.'; end if;
    select jsonb_agg(jsonb_build_object('item_id', nullif(l->>'item_id', ''), 'name', left(trim(l->>'name'), 120), 'pidio', (l->>'pidio')::numeric, 'salio', (l->>'salio')::numeric) order by n)
      into v_lin from jsonb_array_elements(p->'lineas') with ordinality e(l, n);
    if x.id is null then
      t := (p->>'creado')::timestamptz;
      if t is null or t > now() or t < now() - interval '7 days' then t := now(); end if;
      insert into pedidos(id, cliente, creado, lineas) values (v_id, v_cli, t, v_lin) on conflict (id) do nothing returning * into x;
      if x.id is not null then return pedido_json(x); end if;
      select * into x from pedidos where id = v_id for update; -- el otro toque llegó primero
    end if;
    if x.estado = 'borrado' then raise exception 'Este pedido se borró.'; end if;
    if x.cliente = v_cli and x.lineas = v_lin then return pedido_json(x); end if; -- repetido: ya estaba guardado
    if x.rev is distinct from (p->>'rev')::int then raise exception 'Este pedido cambió en otro teléfono. Ábrelo otra vez.'; end if;
    -- Si ya tenía factura y se le agrega algo, vuelve a la lista: hay que avisar otra vez.
    update pedidos set cliente = v_cli, lineas = v_lin, rev = rev + 1, estado = 'abierto', updated_at = now() where id = v_id returning * into x;
    return pedido_json(x);
  end if;

  if x.id is null or x.estado = 'borrado' then raise exception 'No encontré ese pedido.'; end if;
  if op = 'enviado' then
    if coalesce(p->>'req', '') = '' then raise exception 'Falta el número del envío.'; end if;
    if not exists (select 1 from jsonb_array_elements(x.envios) e where e->>'req' = p->>'req') then
      if x.rev is distinct from (p->>'rev')::int then raise exception 'Este pedido cambió en otro teléfono. Ábrelo otra vez.'; end if;
      update pedidos set envios = envios || jsonb_build_object('req', p->>'req', 'at', now(), 'cliente', cliente, 'lineas', lineas), updated_at = now() where id = v_id returning * into x;
    end if;
  elsif op = 'no_enviado' then
    -- Abrió WhatsApp pero no lo mandó: se quita solo el último envío, y solo si es ese.
    if x.envios->-1->>'req' = p->>'req' then update pedidos set envios = envios - (-1), updated_at = now() where id = v_id returning * into x; end if;
  elsif op = 'estado' then
    if coalesce(p->>'estado', '') not in ('abierto', 'facturado', 'borrado') then raise exception 'op'; end if;
    update pedidos set estado = p->>'estado', updated_at = now() where id = v_id returning * into x;
  else raise exception 'op';
  end if;
  return pedido_json(x);
end $$;
revoke all on function public.audit_pedidos(text, jsonb) from public, anon;
grant execute on function public.audit_pedidos(text, jsonb) to authenticated;
