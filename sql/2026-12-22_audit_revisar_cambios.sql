-- Revisar cambios: cuando el jefe corrige (o borra y rehace) una factura, Audit la compara sola con lo que ya se sabe
-- que salió: tu marca anterior, la marca de la orden (SO), la lectura del papel con IA ya hecha y lo agregado a mano.
-- Si todo cuadra, la marca "Salió completa" se pone sola. Si hay diferencias, quedan para Aceptar o Modificar.
-- Solo Audit: no cambia Zoho ni PI9.

create or replace function audit.revisar(p_doc text) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare
  d docs; sos text[]; vers text[]; base jsonb := '{}'; fuentes text[] := '{}';
  ai record; av record; z record; m record; l record; x jsonb; v jsonb; cubre boolean := false;
  cambiada boolean; diffs jsonb := '[]'; iguales int := 0; q numeric; ext numeric;
begin
  select * into d from docs where kind = 'inv' and doc_id = p_doc;
  if not found or coalesce(d.status,'') in ('draft','void','deleted') then return null; end if;
  -- Ya marcada después del último cambio en Zoho: no hay nada que revisar.
  if exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = d.doc_id
             and (t.zoho_modified_al_marcar is null or t.zoho_modified_al_marcar >= d.zoho_modified)) then return null; end if;
  select coalesce(array_agg(distinct 'SO-' || lpad(g[1], 5, '0')), '{}') into sos
    from regexp_matches(coalesce(d.refs,''), 'SO-?0*(\d+)', 'gi') g;
  -- Versiones viejas: facturas borradas con el mismo número o de la misma SO.
  select coalesce(array_agg(x.doc_id), '{}') into vers from docs x
    where x.kind = 'inv' and x.doc_id <> d.doc_id and x.status = 'deleted'
      and (x.number = d.number or exists (select 1 from unnest(sos) s
            where x.refs ~* ('(^|[^0-9])' || regexp_replace(s, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')));

  -- 1) Lectura del papel con IA (la última, de esta factura o de una versión vieja).
  select * into ai from ai_runs a where a.kind = 'inv' and a.ok and a.model like '%haiku%' and a.resultado ? 'lineas'
    and (a.doc_id = d.doc_id or a.doc_id = any(vers)) order by a.created_at desc limit 1;
  if found then
    cambiada := ai.doc_id = d.doc_id and d.zoho_modified > ai.created_at;
    fuentes := fuentes || ('papel leído con IA ' || to_char(ai.created_at at time zone 'America/New_York', 'DD/MM HH12:MI am'));
    cubre := true;
    for l in select dl.item_id, dl.name, dl.qty, dl.pos from doc_lines dl where dl.kind = 'inv' and dl.doc_id = ai.doc_id and dl.pos is not null loop
      select y into x from jsonb_array_elements(ai.resultado->'lineas') y where (y->>'pos')::int = l.pos limit 1;
      continue when x is null;
      select y into v from ai_runs b, jsonb_array_elements(b.resultado->'lineas') y
        where b.kind = 'inv' and b.doc_id = ai.doc_id and b.ok and b.model like '%opus%'
          and b.created_at between ai.created_at and ai.created_at + interval '5 minutes' and (y->>'pos')::int = l.pos
        order by b.created_at desc limit 1;
      q := case x->>'estado' when 'check' then l.qty when 'sin_check' then 0
             when 'cantidad_cambiada' then nullif(x->>'cantidad_salio','')::numeric else null end;
      if v is not null and v->>'cantidad_salio' is not null then q := (v->>'cantidad_salio')::numeric; end if;
      base := base || jsonb_build_object(l.item_id, jsonb_build_object('salio', q, 'name', l.name,
        'nota', '🤖 ' || coalesce(v->>'nota', x->>'nota', '') || case when cambiada then ' (papel leído antes del último cambio en Zoho)' else '' end,
        'dudoso', q is null or (x->>'estado' = 'cantidad_cambiada' and (v is null or not coalesce((v->>'seguro')::boolean, false)))));
    end loop;
  end if;

  -- 2) Lo marcado en la orden (SO) antes de que hubiera factura.
  select * into m from so_marca s where s.number = any(sos) order by s.id desc limit 1;
  if found then
    fuentes := fuentes || ('tu marca en la orden ' || m.number);
    for x in select * from jsonb_array_elements(m.lineas) loop
      base := base || jsonb_build_object(x->>'item_id', jsonb_build_object('salio', (x->>'salio')::numeric, 'name', x->>'name',
        'nota', '✍️ Marcado en ' || m.number, 'dudoso', false));
    end loop;
  end if;

  -- 3) Tu marca en la factura (esta, antes del cambio, o la versión borrada). Es lo más seguro.
  select * into z from dispatch t where t.kind = 'inv' and (t.doc_id = d.doc_id or t.doc_id = any(vers)) order by t.marked_at desc limit 1;
  if found then
    fuentes := fuentes || ('tu marca del ' || to_char(z.marked_at at time zone 'America/New_York', 'DD/MM HH12:MI am'));
    cubre := true;
    for x in select * from jsonb_array_elements(z.lineas) loop
      base := base || jsonb_build_object(x->>'item_id', jsonb_build_object('salio', (x->>'salio')::numeric, 'name', x->>'name',
        'nota', '✍️ Tu marca', 'dudoso', false));
      if coalesce(x->>'cambio_item_id','') <> '' and coalesce((x->>'cambio_qty')::numeric, 0) > 0 then
        base := base || jsonb_build_object(x->>'cambio_item_id', jsonb_build_object(
          'salio', coalesce((base->(x->>'cambio_item_id')->>'salio')::numeric, 0) + (x->>'cambio_qty')::numeric,
          'name', coalesce(x->>'cambio_por', ''), 'nota', '✍️ Se mandó en lugar de ' || coalesce(x->>'name',''), 'dudoso', false));
      end if;
    end loop;
  end if;

  if not cardinality(fuentes) > 0 then return null; end if;

  -- 4) Lo agregado a mano (salió aunque no estaba en la orden/factura).
  for x in select jsonb_build_object('item_id', e.item_id, 'name', e.name, 'qty', sum(e.qty)) from extras e
           where e.removed_at is null and (e.number = d.number or e.number = any(sos)) group by e.item_id, e.name loop
    base := base || jsonb_build_object(x->>'item_id', jsonb_build_object(
      'salio', coalesce((base->(x->>'item_id')->>'salio')::numeric, 0) + (x->>'qty')::numeric, 'name', x->>'name',
      'nota', coalesce(nullif(base->(x->>'item_id')->>'nota','') || ' · ', '') || '➕ agregado a mano +' || (x->>'qty'),
      'dudoso', coalesce((base->(x->>'item_id')->>'dudoso')::boolean, false)));
  end loop;
  if exists (select 1 from extras e where e.removed_at is null and (e.number = d.number or e.number = any(sos))) then
    fuentes := fuentes || 'agregado a mano'::text; end if;

  -- Comparar: cada producto de la factura de Zoho y cada producto que salió.
  for l in
    select coalesce(dl.item_id, b.key) item_id, coalesce(dl.name, b.value->>'name') name, dl.pos, coalesce(dl.qty, 0) zoho, b.value bv
    from (select item_id, max(name) name, min(pos) pos, sum(qty) qty from doc_lines where kind = 'inv' and doc_id = d.doc_id group by item_id) dl
    full join jsonb_each(base) b on b.key = dl.item_id
    order by dl.pos nulls last, 2
  loop
    if l.bv is null then
      -- En la factura, pero ni el papel ni tu marca dicen nada de este producto.
      if cubre then
        diffs := diffs || jsonb_build_object('item_id', l.item_id, 'name', l.name, 'pos', l.pos, 'zoho', l.zoho, 'salio', null,
          'nota', 'No estaba en el papel ni en tu marca', 'dudoso', true);
      else iguales := iguales + 1; end if;
    elsif (l.bv->>'salio') is null or (l.bv->>'salio')::numeric <> l.zoho then
      diffs := diffs || jsonb_build_object('item_id', l.item_id, 'name', l.name, 'pos', l.pos, 'zoho', l.zoho,
        'salio', (l.bv->>'salio')::numeric, 'nota', l.bv->>'nota', 'dudoso', coalesce((l.bv->>'dudoso')::boolean, false)
          or (l.bv->>'salio') is null);
    else iguales := iguales + 1; end if;
  end loop;

  return jsonb_build_object('doc_id', d.doc_id, 'number', d.number, 'party', d.party, 'doc_date', d.doc_date,
    'zoho_modified', d.zoho_modified, 'refs', d.refs, 'fuentes', to_jsonb(fuentes), 'reemplaza', to_jsonb(vers),
    'diffs', diffs, 'iguales', iguales);
end $$;

-- Las que cuadran se marcan solas como "Salió completa".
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
    continue when r is null or jsonb_array_length(r->'diffs') > 0 or (r->>'iguales')::int = 0;
    insert into dispatch(kind, doc_id, number, estado, nota, lineas, zoho_modified_al_marcar, marked_at)
      select 'inv', d.doc_id, d.number, 'completo', left('Cuadra con ' || array_to_string(array(select jsonb_array_elements_text(r->'fuentes')), ', ') || ' (Audit lo revisó solo)', 500),
        coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', l.name, 'facturado', l.qty, 'salio', l.qty) order by l.name), '[]'),
        d.zoho_modified, now()
      from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function audit.so_marca_trg() returns trigger
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  if exists (select 1 from so_marca where aplicado_inv is null) then perform so_marca_aplicar(); end if;
  if exists (select 1 from evidence where kind = 'so') then perform so_evid_pasar(); end if;
  perform revisar_auto();
  return null;
end $$;

-- Para la app (solo el titular).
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
revoke all on function public.audit_revisar(text, jsonb) from public, anon;
grant execute on function public.audit_revisar(text, jsonb) to authenticated;
