-- Registro del informe: también las facturas que Christian ya marcó a mano (Faltó / Cambio) y lo agregado a mano.
-- Quedan ya decididas ('modificada', decided_qty = lo que marcó). zoho_ok_at se llena cuando Zoho queda igual.
create or replace function audit.rev_desde_marcas() returns void
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  -- Líneas de la marca que no cuadran con lo facturado.
  insert into rev_diffs(number, item_id, doc_id, so_refs, party, name, zoho_qty, salio_qty, nota, found_at, decision, decided_at, decided_qty)
    select t.number, x->>'item_id', t.doc_id, d.refs, d.party, x->>'name', (x->>'facturado')::numeric, (x->>'salio')::numeric,
           left('✍️ Tu marca' || coalesce(' · ' || nullif(t.nota,''), ''), 300), t.marked_at, 'modificada', t.marked_at, (x->>'salio')::numeric
    from (select distinct on (doc_id) * from dispatch where kind = 'inv' order by doc_id, marked_at desc) t
    join docs d on d.kind = 'inv' and d.doc_id = t.doc_id and coalesce(d.status,'') not in ('void','deleted')
    cross join jsonb_array_elements(t.lineas) x
    where d.doc_date >= date '2026-12-01' and (x->>'salio')::numeric is distinct from (x->>'facturado')::numeric
  on conflict (number, item_id) do nothing;
  -- Lo que se mandó en lugar de otro (Cambio).
  insert into rev_diffs(number, item_id, doc_id, so_refs, party, name, zoho_qty, salio_qty, nota, found_at, decision, decided_at, decided_qty)
    select t.number, x->>'cambio_item_id', t.doc_id, d.refs, d.party, x->>'cambio_por',
           coalesce((select sum(l.qty) from doc_lines l where l.kind = 'inv' and l.doc_id = t.doc_id and l.item_id = x->>'cambio_item_id'), 0),
           (x->>'cambio_qty')::numeric, left('✍️ Se mandó en lugar de ' || coalesce(x->>'name',''), 300), t.marked_at, 'modificada', t.marked_at,
           (x->>'cambio_qty')::numeric + coalesce((select sum(l.qty) from doc_lines l where l.kind = 'inv' and l.doc_id = t.doc_id and l.item_id = x->>'cambio_item_id'), 0)
    from (select distinct on (doc_id) * from dispatch where kind = 'inv' order by doc_id, marked_at desc) t
    join docs d on d.kind = 'inv' and d.doc_id = t.doc_id and coalesce(d.status,'') not in ('void','deleted')
    cross join jsonb_array_elements(t.lineas) x
    where d.doc_date >= date '2026-12-01' and coalesce(x->>'cambio_item_id','') <> '' and coalesce((x->>'cambio_qty')::numeric, 0) > 0
  on conflict (number, item_id) do nothing;
  -- Agregado a mano (de la orden o de la factura), anotado con el número de la factura.
  insert into rev_diffs(number, item_id, doc_id, so_refs, party, name, zoho_qty, salio_qty, nota, found_at, decision, decided_at, decided_qty)
    select v.factura, e.item_id, d.doc_id, d.refs, d.party, e.name, e.base_qty, e.base_qty + e.qty,
           left('➕ agregado a mano +' || e.qty || coalesce(' · ' || nullif(e.nota,''), ''), 300), e.created_at, 'modificada', e.created_at, e.base_qty + e.qty
    from extras e join v_extras v on v.id = e.id
    join lateral (select * from docs d where d.kind = 'inv' and d.number = v.factura and coalesce(d.status,'') not in ('void','deleted')
                  order by d.zoho_modified desc limit 1) d on true
    where e.removed_at is null and v.factura is not null
  on conflict (number, item_id) do nothing;
end $$;

create or replace function audit.rev_actualizar() returns void
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  perform rev_desde_marcas();
  update rev_diffs f set decision = 'modificada', decided_at = t.marked_at, updated_at = now(),
         decided_qty = coalesce((select (x->>'salio')::numeric from jsonb_array_elements(t.lineas) x where x->>'item_id' = f.item_id limit 1), 0)
           + coalesce((select sum(e.qty) from extras e where e.removed_at is null and e.item_id = f.item_id and e.number = f.number), 0)
    from (select distinct on (t.doc_id) t.* from dispatch t where t.kind = 'inv' order by t.doc_id, t.marked_at desc) t
    where f.decision is null and t.doc_id = f.doc_id and t.marked_at >= f.found_at;
  update rev_diffs f set zoho_ok_at = now(), updated_at = now()
    where f.decision in ('aceptada','modificada') and f.zoho_ok_at is null and f.decided_qty is not null
      and f.decided_qty = coalesce((select sum(l.qty) from docs d join doc_lines l on l.kind = d.kind and l.doc_id = d.doc_id
                                    where d.kind = 'inv' and d.number = f.number and coalesce(d.status,'') not in ('draft','void','deleted')
                                      and l.item_id = f.item_id), 0);
end $$;

-- STARBUZZ 40MM de la 18844: Christian confirmó que salieron 8 (regla del "-8").
update audit.rev_diffs set salio_qty = 8, dudoso = false, nota = '🤖 "-8" = salieron 8 (confirmado por Christian)', updated_at = now()
  where number = 'INV-18844' and name = 'STARBUZZ 40MM' and decision is null;

-- Presupuesto de consultas a Zoho: solo frena a Audit mientras PI9 lee productos (lunes a viernes 9:00–17:30 NJ)
-- y Audit ya usó 450 ese día; entonces lee 1 vez por hora. Después de las 5:30 pm vuelve a cada 15 min
-- (el jefe corrige hasta las 9 pm y PI9 ya no lee). El error de límite de Zoho sigue parando todo hasta mañana.
do $$
declare s text := pg_get_functiondef('public.audit_gone(text,jsonb)'::regprocedure);
begin
  s := replace(s, $a$    if (select coalesce(sum(calls),0) from runs where (started_at at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date) >= 600
       and exists (select 1 from runs where started_at > now() - interval '55 minutes') then$a$,
  $b$    if extract(isodow from now() at time zone 'America/New_York') <= 5
       and (now() at time zone 'America/New_York')::time between time '09:00' and time '17:30'
       and (select coalesce(sum(calls),0) from runs where (started_at at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date) >= 450
       and exists (select 1 from runs where started_at > now() - interval '55 minutes') then$b$);
  if s not like '%17:30%' then raise exception 'presupuesto: patrón no encontrado'; end if;
  execute s;
end $$;

-- Christian ya decidió STARBUZZ 40MM de la 18844 (salieron 8 = Zoho).
update audit.rev_diffs set decision = 'aceptada', decided_at = now(), decided_qty = 8, zoho_ok_at = now(), updated_at = now()
  where number = 'INV-18844' and name = 'STARBUZZ 40MM' and decision is null;
