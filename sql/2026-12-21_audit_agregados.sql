-- Prime Audit: productos que salieron "de más", escritos a mano en el papel (no están en la orden ni en la factura).
-- Christian los anota en Audit; Audit vigila si el jefe ya los puso en la factura de Zoho. Zoho sigue solo lectura.
create table if not exists audit.extras (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('so','inv')),
  number text not null,                 -- SO-09024 o INV-18850
  item_id text not null, name text, qty numeric not null check (qty > 0),
  base_qty numeric not null default 0,  -- lo que ya tenía la orden/factura de ese producto al anotarlo
  nota text, created_by uuid default auth.uid(), created_at timestamptz not null default now(), removed_at timestamptz
);
create index if not exists extras_number on audit.extras(number) where removed_at is null;
alter table audit.extras enable row level security;

-- Estado de cada agregado: ¿ya está en una factura de Zoho con la cantidad nueva?
create or replace view audit.v_extras as
select e.*, f.number factura, coalesce(f.qty, 0) en_factura,
       (f.number is not null and coalesce(f.qty, 0) >= e.base_qty + e.qty) en_zoho
from audit.extras e
left join lateral (
  select d.number, (select sum(l.qty) from audit.doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id and l.item_id = e.item_id) qty
  from audit.docs d
  where d.kind = 'inv' and coalesce(d.status,'') <> 'void'
    and (d.number = e.number or (e.kind = 'so' and d.refs ~* ('(^|[^0-9])' || regexp_replace(e.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')))
  order by d.zoho_modified desc nulls last limit 1) f on true
where e.removed_at is null;

create or replace function public.audit_extras(op text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = audit, pg_temp as $$
declare res jsonb; it record; base numeric := 0; k text := p->>'kind'; n text := nullif(trim(coalesce(p->>'number','')),'');
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  if op = 'agregar' then
    if k not in ('so','inv') or n is null then raise exception 'Falta la orden o factura'; end if;
    if coalesce((p->>'qty')::numeric, 0) <= 0 then raise exception 'Escribe cuántas cajas salieron'; end if;
    select zoho_id, name into it from public.pwc_items where zoho_id = p->>'item_id';
    if not found then raise exception 'Producto no encontrado'; end if;
    if k = 'inv' then
      select coalesce(sum(l.qty), 0) into base from doc_lines l join docs d on d.kind = l.kind and d.doc_id = l.doc_id where d.kind = 'inv' and d.number = n and l.item_id = it.zoho_id;
    else
      select coalesce(sum((l->>'qty')::numeric), 0) into base from so_orders s, jsonb_array_elements(coalesce(s.lines,'[]')) l where s.number = n and l->>'item_id' = it.zoho_id;
    end if;
    insert into extras(kind, number, item_id, name, qty, base_qty, nota)
      values (k, n, it.zoho_id, it.name, (p->>'qty')::numeric, base, left(nullif(trim(coalesce(p->>'nota','')),''), 300))
      returning to_jsonb(extras.*) into res;
  elsif op = 'quitar' then
    update extras set removed_at = now() where id = (p->>'id')::bigint and removed_at is null returning to_jsonb(extras.*) into res;
  elsif op = 'lista' then
    select coalesce(jsonb_agg(to_jsonb(v) order by v.en_zoho, v.created_at desc), '[]') into res from v_extras v
      where n is null or v.number = n or v.factura = n
         or (v.kind = 'so' and exists (select 1 from docs d where d.kind = 'inv' and d.number = n and d.refs ~* ('(^|[^0-9])' || regexp_replace(v.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')));
  elsif op = 'pendientes' then
    select jsonb_build_object('n', count(*)) into res from v_extras where not en_zoho;
  else raise exception 'op';
  end if;
  return coalesce(res, 'null'::jsonb);
end $$;
revoke all on function public.audit_extras(text, jsonb) from public, anon;
grant execute on function public.audit_extras(text, jsonb) to authenticated;

-- Buscar el error: los agregados que Zoho todavía no tiene explican que el estante tenga MENOS.
do $do$ declare d text; a text := $a$  select jsonb_build_object('orden', 7, 'tipo', 'cuentas'$a$; begin
  d := pg_get_functiondef('public.audit_pistas(text)'::regprocedure);
  if position('v_extras' in d) > 0 then return; end if;
  if position(a in d) = 0 then raise exception 'no encuentro cuentas'; end if;
  d := replace(d, a, $b$  for r in select x.number, x.qty, x.created_at from v_extras x where x.item_id = it and not x.en_zoho order by x.created_at loop
    res := res || jsonb_build_object('orden', 3, 'tipo', 'agregado', 'efecto', 'estante_menos',
      'titulo', r.number || ': salió +' || r.qty || ' escrito a mano, todavía no está en Zoho',
      'detalle', 'Anotado en Audit el ' || to_char(r.created_at at time zone 'America/New_York', 'DD Mon') || '. Zoho no lo ha restado.', 'docs', jsonb_build_array(r.number), 'qty', r.qty);
  end loop;

$b$ || a);
  execute d;
end $do$;
