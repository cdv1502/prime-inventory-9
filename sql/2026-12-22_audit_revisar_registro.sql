-- Registro de "Revisar cambios" (para el informe de los viernes al jefe).
-- audit.rev_docs: cada factura comparada (cuadró o tuvo diferencias). Una fila por número de factura.
-- audit.rev_diffs: cada diferencia encontrada. Una fila por factura + producto: si el jefe borra y rehace la factura
-- con el mismo número, la diferencia se actualiza, no se duplica.
-- Solo Audit: no cambia Zoho ni PI9.

create table if not exists audit.rev_docs (
  number text primary key,
  doc_id text not null,
  so_refs text,
  party text,
  doc_date date,
  first_checked_at timestamptz not null default now(),
  last_checked_at timestamptz not null default now(),
  resultado text not null check (resultado in ('cuadra','diferencias')),
  diffs int not null default 0,
  iguales int not null default 0,
  auto_marcada_at timestamptz,        -- Audit la marcó sola como "Salió completa" porque cuadró
  reemplazada boolean not null default false  -- el jefe la borró y la hizo de nuevo
);

create table if not exists audit.rev_diffs (
  id bigserial primary key,
  number text not null,
  item_id text not null,
  doc_id text not null,
  so_refs text,
  party text,
  name text,
  zoho_qty numeric,                   -- lo que dice la factura de Zoho cuando se encontró
  salio_qty numeric,                  -- lo que salió según papel / marcas (null = no se sabe)
  dudoso boolean not null default false,
  nota text,
  found_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  decision text check (decision in ('aceptada','modificada','zoho_corrigio')),
  decided_at timestamptz,
  decided_qty numeric,                -- lo que Christian dejó como "salió"
  zoho_ok_at timestamptz,             -- cuando la factura de Zoho quedó igual a lo que salió (null = pendiente)
  unique (number, item_id)
);
alter table audit.rev_docs enable row level security;
alter table audit.rev_diffs enable row level security;
revoke all on audit.rev_docs, audit.rev_diffs from anon, authenticated;

-- Guarda el resultado de audit.revisar(). Las diferencias que ya no aparecen y no tenían decisión = el jefe ya lo corrigió.
create or replace function audit.rev_guardar(r jsonb) returns void
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare n text := r->>'number'; nd int := jsonb_array_length(coalesce(r->'diffs','[]'));
begin
  if n is null then return; end if;
  insert into rev_docs(number, doc_id, so_refs, party, doc_date, resultado, diffs, iguales, reemplazada)
    values (n, r->>'doc_id', r->>'refs', r->>'party', nullif(r->>'doc_date','')::date,
            case when nd > 0 then 'diferencias' else 'cuadra' end, nd, coalesce((r->>'iguales')::int, 0),
            jsonb_array_length(coalesce(r->'reemplaza','[]')) > 0)
  on conflict (number) do update set doc_id = excluded.doc_id, so_refs = excluded.so_refs, party = excluded.party,
    doc_date = excluded.doc_date, last_checked_at = now(), resultado = excluded.resultado, diffs = excluded.diffs,
    iguales = excluded.iguales, reemplazada = rev_docs.reemplazada or excluded.reemplazada;
  insert into rev_diffs(number, item_id, doc_id, so_refs, party, name, zoho_qty, salio_qty, dudoso, nota)
    select n, y->>'item_id', r->>'doc_id', r->>'refs', r->>'party', y->>'name', (y->>'zoho')::numeric,
           nullif(y->>'salio','')::numeric, coalesce((y->>'dudoso')::boolean, false), left(y->>'nota', 300)
    from jsonb_array_elements(coalesce(r->'diffs','[]')) y where coalesce(y->>'item_id','') <> ''
  on conflict (number, item_id) do update set doc_id = excluded.doc_id, so_refs = excluded.so_refs, party = excluded.party,
    name = excluded.name, zoho_qty = excluded.zoho_qty, salio_qty = excluded.salio_qty, dudoso = excluded.dudoso,
    nota = excluded.nota, updated_at = now()
    where rev_diffs.decision is null;
  update rev_diffs f set decision = 'zoho_corrigio', decided_at = now(), decided_qty = f.salio_qty, zoho_ok_at = now(), updated_at = now()
    where f.number = n and f.decision is null
      and not exists (select 1 from jsonb_array_elements(coalesce(r->'diffs','[]')) y where y->>'item_id' = f.item_id);
end $$;

-- Después de cada lectura de Zoho: decisiones tomadas con ✏️ Modificar (marca guardada en la factura) y facturas ya corregidas en Zoho.
create or replace function audit.rev_actualizar() returns void
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  -- Marcada a mano después de encontrar la diferencia (Modificar o Faltó): lo que quedó en la marca + lo agregado a mano.
  update rev_diffs f set decision = 'modificada', decided_at = t.marked_at, updated_at = now(),
         decided_qty = coalesce((select (x->>'salio')::numeric from jsonb_array_elements(t.lineas) x where x->>'item_id' = f.item_id limit 1), 0)
           + coalesce((select sum(e.qty) from extras e where e.removed_at is null and e.item_id = f.item_id and e.number = f.number), 0)
    from (select distinct on (t.doc_id) t.* from dispatch t where t.kind = 'inv' order by t.doc_id, t.marked_at desc) t
    where f.decision is null and t.doc_id = f.doc_id and t.marked_at >= f.found_at;
  -- Zoho ya dice lo mismo que salió.
  update rev_diffs f set zoho_ok_at = now(), updated_at = now()
    where f.decision in ('aceptada','modificada') and f.zoho_ok_at is null and f.decided_qty is not null
      and f.decided_qty = coalesce((select sum(l.qty) from docs d join doc_lines l on l.kind = d.kind and l.doc_id = d.doc_id
                                    where d.kind = 'inv' and d.number = f.number and coalesce(d.status,'') not in ('draft','void','deleted')
                                      and l.item_id = f.item_id), 0);
end $$;

-- revisar_auto: ahora guarda cada comparación (cuadre o no) y actualiza el registro.
create or replace function audit.revisar_auto() returns integer
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare d record; r jsonb; n int := 0;
begin
  for d in select x.doc_id, x.number, x.zoho_modified from docs x
           where x.kind = 'inv' and coalesce(x.status,'') not in ('draft','void','deleted') and x.doc_date >= current_date - 21
             and not exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = x.doc_id
                             and (t.zoho_modified_al_marcar is null or t.zoho_modified_al_marcar >= x.zoho_modified))
             and exists (select 1 from doc_lines l where l.kind = 'inv' and l.doc_id = x.doc_id) loop
    r := revisar(d.doc_id);
    continue when r is null;
    perform rev_guardar(r);
    continue when jsonb_array_length(r->'diffs') > 0 or (r->>'iguales')::int = 0;
    insert into dispatch(kind, doc_id, number, estado, nota, lineas, zoho_modified_al_marcar, marked_at)
      select 'inv', d.doc_id, d.number, 'completo', left('Cuadra con ' || array_to_string(array(select jsonb_array_elements_text(r->'fuentes')), ', ') || ' (Audit lo revisó solo)', 500),
        coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', l.name, 'facturado', l.qty, 'salio', l.qty) order by l.name), '[]'),
        d.zoho_modified, now()
      from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id;
    update rev_docs set auto_marcada_at = now() where number = d.number;
    n := n + 1;
  end loop;
  perform rev_actualizar();
  return n;
end $$;

-- Para el informe del viernes (solo lectura). p.desde / p.hasta (fechas, por defecto los últimos 7 días).
create or replace function public.audit_rev_informe(p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare a timestamptz := coalesce(nullif(p->>'desde','')::date, current_date - 7);
        b timestamptz := coalesce(nullif(p->>'hasta','')::date, current_date) + 1;
begin
  if not (public.audit_is_owner() or coalesce(auth.role(), '') = 'service_role') then raise exception 'Solo el titular'; end if;
  return jsonb_build_object(
    'facturas', (select coalesce(jsonb_agg(to_jsonb(d) order by d.number), '[]') from rev_docs d where d.last_checked_at >= a and d.first_checked_at < b),
    'diferencias', (select coalesce(jsonb_agg(to_jsonb(f) order by f.number, f.name), '[]') from rev_diffs f
                    where f.found_at < b and (f.found_at >= a or f.updated_at >= a or f.zoho_ok_at is null)));
end $$;
revoke all on function public.audit_rev_informe(jsonb) from public, anon;
grant execute on function public.audit_rev_informe(jsonb) to authenticated, service_role;

-- Aceptar también deja la decisión en el registro.
create or replace function public.audit_revisar(op text, p jsonb) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare r jsonb; d docs; v_l jsonb; sos text[];
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  if op = 'lista' then
    return coalesce((select jsonb_agg(x order by x->>'doc_date' desc, x->>'number' desc) from (
      select revisar(f.doc_id) x from docs f
      where f.kind = 'inv' and coalesce(f.status,'') not in ('draft','void','deleted') and f.doc_date >= current_date - 21) z
      where x is not null and jsonb_array_length(x->'diffs') > 0), '[]');
  elsif op = 'ver' then
    select * into d from docs where kind = 'inv' and (doc_id = p->>'doc_id' or (p->>'doc_id' is null and number = p->>'number'))
      order by zoho_created desc nulls last limit 1;
    return revisar(d.doc_id);
  elsif op = 'aceptar' then
    r := revisar(p->>'doc_id');
    if r is null then raise exception 'No hay nada que revisar en esa factura'; end if;
    -- Lo que salió: lo que eligió en pantalla (p.salio {item_id: qty}), si no el papel / tus marcas, si no lo que dice Zoho.
    select coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id,
             'salio', coalesce(nullif(p->'salio'->>l.item_id, '')::numeric,
               (select (y->>'salio')::numeric from jsonb_array_elements(r->'diffs') y where y->>'item_id' = l.item_id and y->>'salio' is not null), l.qty))), '[]')
      into v_l from doc_lines l where l.kind = 'inv' and l.doc_id = p->>'doc_id';
    -- Lo que salió y no está en la factura (ej. RUBBES LARGE): queda como "agregado a mano" en Audit (no toca Zoho ni PI9).
    select coalesce(array_agg(distinct 'SO-' || lpad(g[1], 5, '0')), '{}') into sos
      from regexp_matches(coalesce(r->>'refs',''), 'SO-?0*(\d+)', 'gi') g;
    insert into extras(kind, number, item_id, name, qty, base_qty, nota)
      select 'inv', r->>'number', z.item_id, z.name, z.falta, 0, 'Aceptado en Revisar cambios'
      from (select y->>'item_id' item_id, y->>'name' name,
                   coalesce(nullif(p->'salio'->>(y->>'item_id'), '')::numeric, (y->>'salio')::numeric, 0)
                   - coalesce((select sum(e.qty) from extras e where e.removed_at is null and e.item_id = y->>'item_id'
                                 and (e.number = r->>'number' or e.number = any(sos))), 0) falta
            from jsonb_array_elements(r->'diffs') y
            where (y->>'zoho')::numeric = 0 and coalesce(y->>'item_id','') <> '') z
      where z.falta > 0;
    -- Registro para el informe: decisión "aceptada" con lo que quedó como salió.
    perform rev_guardar(r);
    update rev_diffs f set decision = 'aceptada', decided_at = now(), updated_at = now(),
           decided_qty = coalesce(nullif(p->'salio'->>f.item_id, '')::numeric, f.salio_qty, f.zoho_qty)
      where f.number = r->>'number' and f.decision is null;
    return public.audit_write('despacho', jsonb_build_object('kind', 'inv', 'doc_id', p->>'doc_id',
      'estado', case when exists (select 1 from jsonb_array_elements(v_l) e join doc_lines l on l.kind = 'inv' and l.doc_id = p->>'doc_id' and l.item_id = e->>'item_id'
                                  where (e->>'salio')::numeric <> l.qty) then 'falto' else 'completo' end,
      'nota', 'Aceptado en Revisar cambios', 'lineas', v_l));
  elsif op = 'zoho' then
    -- Para el aviso en Hoy: consultas a Zoho hoy (hora NJ), si Zoho dijo "límite" y si Audit está en pausa.
    return (select jsonb_build_object('llamadas', coalesce(sum(calls), 0),
      'limite', coalesce(bool_or(coalesce(error,'') like '%zoho_limite%'), false),
      'ultima', max(started_at)) from runs
      where (started_at at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date)
      || jsonb_build_object('pausa', (public.audit_gone('presupuesto', '{}'))->'motivo');
  end if;
  raise exception 'op';
end $$;
