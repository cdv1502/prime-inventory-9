-- Prime Audit: marcar una Sales Order (todavía sin factura) con lo que salió y lo que no.
-- Cuando el jefe hace la factura de esa SO, lo marcado pasa solo a la factura (Invoices → marcada), una sola vez.
-- No toca Zoho ni PI9: es lo mismo que marcar la factura a mano, solo que antes.
create table if not exists audit.so_marca (
  id bigint generated always as identity primary key,
  so_id text not null, number text not null, customer text,
  estado text not null check (estado in ('completo','falto')),
  nota text, lineas jsonb not null default '[]',          -- [{item_id, name, pedido, salio}]
  marked_by uuid default auth.uid(), marked_at timestamptz not null default now(),
  aplicado_inv text, aplicado_at timestamptz             -- factura a la que se pasó
);
create index if not exists so_marca_number on audit.so_marca(number);
alter table audit.so_marca enable row level security;

-- Pasa la última marca de cada SO a su factura (si ya existe y no está marcada todavía).
create or replace function audit.so_marca_aplicar() returns int
language plpgsql security definer set search_path = audit, pg_temp as $$
declare m record; d record; v_lineas jsonb; n int := 0;
begin
  for m in select distinct on (number) * from so_marca order by number, id desc loop
    continue when m.aplicado_inv is not null;
    select * into d from docs x where x.kind = 'inv' and coalesce(x.status,'') not in ('draft','void')
      and x.refs ~* ('(^|[^0-9])' || regexp_replace(m.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')
      order by x.zoho_created desc nulls last limit 1;
    continue when not found;
    continue when not exists (select 1 from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id);
    if not exists (select 1 from dispatch z where z.kind = 'inv' and z.doc_id = d.doc_id) then
      select coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', l.name, 'facturado', l.qty,
               'salio', least(l.qty, greatest(0, coalesce((x.y->>'salio')::numeric, l.qty)))) order by l.name), '[]') into v_lineas
        from doc_lines l
        left join lateral (select y from jsonb_array_elements(m.lineas) y where y->>'item_id' = l.item_id limit 1) x on true
        where l.kind = 'inv' and l.doc_id = d.doc_id;
      insert into dispatch(kind, doc_id, number, estado, nota, lineas, zoho_modified_al_marcar, marked_by, marked_at)
        values ('inv', d.doc_id, d.number,
          case when exists (select 1 from jsonb_array_elements(v_lineas) e where (e->>'salio')::numeric < (e->>'facturado')::numeric) then 'falto' else 'completo' end,
          left('Marcado en la orden ' || m.number || coalesce(' · ' || m.nota, ''), 500), v_lineas, d.zoho_modified, m.marked_by, m.marked_at);
    end if;
    update so_marca set aplicado_inv = d.number, aplicado_at = now() where number = m.number and aplicado_inv is null;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function audit.so_marca_aplicar() from public, anon, authenticated;

create or replace function audit.so_marca_trg() returns trigger
language plpgsql security definer set search_path = audit, pg_temp as $$
begin
  if exists (select 1 from so_marca where aplicado_inv is null) then perform so_marca_aplicar(); end if;
  return null;
end $$;
create trigger so_marca_docs after insert or update on audit.docs for each statement execute function audit.so_marca_trg();
create trigger so_marca_lines after insert on audit.doc_lines for each statement execute function audit.so_marca_trg();

-- audit_ordenes: op 'marcar' (guardar lo que salió de una SO) y la última marca en op 'lista'.
do $do$ declare d text; begin
  d := pg_get_functiondef('public.audit_ordenes(text,jsonb)'::regprocedure);
  if position('so_marca' in d) > 0 then return; end if;
  d := replace(d, $a$             sum(v.pendiente) cajas$a$, $a$             sum(v.pendiente) cajas,
             (select to_jsonb(m) from so_marca m where m.number = v.number order by m.id desc limit 1) marca$a$);
  d := replace(d, $a$  else raise exception 'op';
  end if;
  return coalesce(res, 'null'::jsonb);$a$, $a$  elsif op = 'marcar' then
    declare s record; v_l jsonb;
    begin
      select * into s from so_orders where so_id = p->>'so_id';
      if not found then raise exception 'Orden no encontrada'; end if;
      select coalesce(jsonb_agg(jsonb_build_object('item_id', l->>'item_id', 'name', l->>'name', 'pedido', (l->>'qty')::numeric,
               'salio', least((l->>'qty')::numeric, greatest(0, coalesce((x.y->>'salio')::numeric, (l->>'qty')::numeric))))), '[]') into v_l
        from jsonb_array_elements(coalesce(s.lines, '[]')) l
        left join lateral (select y from jsonb_array_elements(coalesce(p->'lineas','[]')) y where y->>'item_id' = l->>'item_id' limit 1) x on true
        where coalesce(l->>'item_id','') <> '';
      insert into so_marca(so_id, number, customer, estado, nota, lineas)
        values (s.so_id, s.number, s.customer,
          case when exists (select 1 from jsonb_array_elements(v_l) e where (e->>'salio')::numeric < (e->>'pedido')::numeric) then 'falto' else 'completo' end,
          left(nullif(trim(coalesce(p->>'nota','')),''), 500), v_l)
        returning to_jsonb(so_marca.*) into res;
      perform so_marca_aplicar();
    end;
  else raise exception 'op';
  end if;
  return coalesce(res, 'null'::jsonb);$a$);
  if position('so_marca m where' in d) = 0 or position('''marcar''' in d) = 0 then raise exception 'patch no aplicó'; end if;
  execute d;
end $do$;
