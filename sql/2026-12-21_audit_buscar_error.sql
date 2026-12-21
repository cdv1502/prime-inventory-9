-- Prime Audit: "🔍 Buscar el error" de un producto. Reglas fijas (sin IA), con números de documento.
-- Cada pista dice hacia dónde mueve el estante vs Zoho:
--   'estante_menos' = explica que el estante tenga MENOS que Zoho (faltante).
--   'estante_mas'   = explica que el estante tenga MÁS que Zoho (sobrante).
-- Lo que la IA leyó en el papel para UN producto (botón "📄 Leer los papeles en Drive"). Así no se paga dos veces.
create table if not exists audit.pista_ia (item_id text not null, number text not null, facturado numeric, salio numeric, nota text, costo numeric,
  leido_at timestamptz not null default now(), primary key (item_id, number));
alter table audit.pista_ia enable row level security;
create or replace function public.audit_pistas_ia(p jsonb) returns jsonb
language plpgsql security definer set search_path = audit, pg_temp as $f$
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  insert into audit.pista_ia(item_id, number, facturado, salio, nota, costo)
    values (p->>'item_id', p->>'number', nullif(p->>'facturado','')::numeric, nullif(p->>'salio','')::numeric, p->>'nota', nullif(p->>'costo','')::numeric)
    on conflict (item_id, number) do update set facturado = excluded.facturado, salio = excluded.salio, nota = excluded.nota, costo = excluded.costo, leido_at = now();
  return jsonb_build_object('ok', true);
end $f$;
revoke all on function public.audit_pistas_ia(jsonb) from public, anon;
grant execute on function public.audit_pistas_ia(jsonb) to authenticated;

create or replace function public.audit_pistas(it text)
returns jsonb language plpgsql stable security definer set search_path = audit, pg_temp as $$
declare res jsonb := '[]'; r record; camp uuid; contado numeric; corte numeric; saldo numeric;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;
  select stock_on_hand into saldo from public.pwc_items where zoho_id = it;

  -- 0) Conteo de Prime Inventory (campaña abierta o la última)
  select c.id into camp from pi9.campaigns c order by (c.status <> 'closed') desc, c.created_at desc limit 1;
  select t.total, ct.zoho_stock into contado, corte from pi9.cut ct left join pi9.totals t on t.campaign_id = ct.campaign_id and t.item_ref = ct.item_ref
    where ct.campaign_id = camp and ct.zoho_id = it limit 1;
  if contado is not null then
    res := res || jsonb_build_object('orden', 0, 'tipo', 'conteo', 'efecto', case when contado < corte then 'estante_menos' when contado > corte then 'estante_mas' else 'ok' end,
      'titulo', 'Conteo: contaste ' || contado || ', Zoho tenía ' || corte || ' en el corte',
      'detalle', case when contado = corte then 'El conteo cuadra.' else 'Diferencia: ' || (contado - corte) end, 'docs', '[]'::jsonb, 'contado', contado, 'corte', corte);
  end if;

  -- 1) Devoluciones (credit notes): Zoho sumó stock. ¿Regresó físicamente?
  for r in select t.number, t.doc_date, t.party, sum((l->>'qty')::numeric) q,
             (select string_agg(i.number, ', ' order by i.doc_date desc) from tx_docs i, jsonb_array_elements(i.lines) il
               where i.kind='inv' and i.party = t.party and il->>'item_id' = it and i.doc_date between t.doc_date - 30 and t.doc_date) venta
           from tx_docs t, jsonb_array_elements(t.lines) l where t.kind='cn' and l->>'item_id' = it and coalesce(t.status,'') not in ('draft','void')
           group by 1,2,3 order by 2 desc loop
    res := res || jsonb_build_object('orden', 1, 'tipo', 'devolucion', 'efecto', 'estante_menos',
      'titulo', 'Devolución ' || r.number || ' (' || r.party || ', ' || r.doc_date || '): Zoho sumó +' || r.q,
      'detalle', 'Si la mercancía no regresó al warehouse (solo fue crédito), el estante tiene ' || r.q || ' menos que Zoho.'
        || coalesce(' Venta original: ' || r.venta || '.', ''),
      'docs', jsonb_build_array(r.number) || coalesce(to_jsonb(string_to_array(r.venta, ', ')), '[]'), 'qty', r.q);
  end loop;

  -- 2) Facturas marcadas "Faltó" en Audit: Zoho restó y no salió → estante con MÁS.
  for r in select v.number, v.party, sum(v.zoho_qty) zq, sum(v.salio) s from v_despacho_vs_zoho v
           where v.kind = 'inv' and v.item_id = it and v.zoho_qty <> v.salio group by 1,2 loop
    res := res || jsonb_build_object('orden', 2, 'tipo', 'falto', 'efecto', case when r.s < r.zq then 'estante_mas' else 'estante_menos' end,
      'titulo', r.number || ' (' || r.party || '): Zoho restó ' || r.zq || ', salió ' || r.s,
      'detalle', 'Marcado en Audit. Zoho debe corregir la factura.', 'docs', jsonb_build_array(r.number), 'qty', r.zq - r.s);
  end loop;

  -- 3) Órdenes sin factura (SO en Draft / sin facturar, facturas en Draft): si ya salieron, Zoho no las restó.
  for r in select v.number, v.customer, v.so_date, v.status, sum(v.pendiente) q from v_so_pendiente v where v.item_id = it group by 1,2,3,4 order by 3 loop
    res := res || jsonb_build_object('orden', 3, 'tipo', 'sin_factura', 'efecto', 'estante_menos',
      'titulo', r.number || ' (' || r.customer || ', ' || r.so_date || '): ' || r.q || ' sin factura',
      'detalle', '¿Ya salió del warehouse? Si salió, Zoho todavía no lo restó.', 'docs', jsonb_build_array(r.number), 'qty', r.q);
  end loop;

  -- 4) Facturas editadas después de creadas en este producto (el papel puede ser otra versión).
  for r in select e.number, min(e.zoho_modified) cuando, string_agg(distinct coalesce(e.old_qty::text,'0') || '→' || coalesce(e.new_qty::text,'0'), ', ') cambio
           from doc_events e where e.kind='inv' and e.item_id = it and e.change in ('editado','linea_agregada','linea_quitada') group by 1 loop
    res := res || jsonb_build_object('orden', 4, 'tipo', 'editada', 'efecto', 'revisar',
      'titulo', r.number || ': la cantidad cambió en Zoho (' || r.cambio || ')',
      'detalle', 'Compara el papel que salió con lo que dice Zoho hoy.', 'docs', jsonb_build_array(r.number));
  end loop;

  -- 5) Posible duplicado: mismo cliente, mismo producto, 2 facturas en 3 días.
  for r in select a.number n1, b.number n2, a.party, a.doc_date d1, b.doc_date d2 from
             (select t.number, t.party, t.doc_date from tx_docs t, jsonb_array_elements(t.lines) l where t.kind='inv' and l->>'item_id' = it and coalesce(t.status,'') not in ('draft','void')) a
             join (select t.number, t.party, t.doc_date from tx_docs t, jsonb_array_elements(t.lines) l where t.kind='inv' and l->>'item_id' = it and coalesce(t.status,'') not in ('draft','void')) b
             on a.party = b.party and a.number < b.number and abs(b.doc_date - a.doc_date) <= 3 loop
    res := res || jsonb_build_object('orden', 5, 'tipo', 'duplicado', 'efecto', 'revisar',
      'titulo', r.n1 || ' y ' || r.n2 || ' (' || r.party || ')',
      'detalle', 'Mismo cliente y producto en ' || r.d1 || ' y ' || r.d2 || '. ¿Salieron las dos?', 'docs', jsonb_build_array(r.n1, r.n2));
  end loop;

  -- 6) Cambios de Zoho sin documento (alguien borró o cambió algo).
  for r in select a.cuando, a.detalle, a.cantidad from v_alertas_visibles a where a.item_id = it and a.tipo = 'cambio_sin_documento' order by a.cuando desc limit 10 loop
    res := res || jsonb_build_object('orden', 6, 'tipo', 'sin_documento', 'efecto', 'revisar',
      'titulo', 'Zoho cambió ' || coalesce(r.cantidad::text,'') || ' sin documento (' || to_char(r.cuando at time zone 'America/New_York', 'DD Mon HH24:MI') || ')',
      'detalle', coalesce(r.detalle, ''), 'docs', '[]'::jsonb, 'qty', r.cantidad);
  end loop;

  -- 7) Cuentas de Zoho: llegó + devoluciones + ajustes − vendido vs saldo.
  select jsonb_build_object('orden', 7, 'tipo', 'cuentas', 'efecto', case when x.debe = saldo then 'ok' else 'revisar' end,
      'titulo', 'Cuentas de Zoho: llegó ' || x.llego || ', devoluciones ' || x.dev || ', ajustes ' || x.adj || ', vendido ' || x.vend || ' → debería quedar ' || x.debe || ', Zoho dice ' || coalesce(saldo::text,'?'),
      'detalle', case when x.debe = saldo then 'Zoho no tiene errores de suma. El error está entre Zoho y el estante.' else 'Diferencia ' || (saldo - x.debe) || ': stock inicial o un documento que no se ve.' end,
      'docs', '[]'::jsonb) as j into r from (
    select coalesce(sum(q) filter (where kind='bill'),0) llego, coalesce(sum(q) filter (where kind='cn'),0) dev, coalesce(sum(q) filter (where kind='adj'),0) adj,
           coalesce(sum(q) filter (where kind='inv'),0) vend,
           coalesce(sum(q) filter (where kind='bill'),0) + coalesce(sum(q) filter (where kind='cn'),0) + coalesce(sum(q) filter (where kind='adj'),0) - coalesce(sum(q) filter (where kind='inv'),0) debe
    from (select t.kind, (l->>'qty')::numeric q from tx_docs t, jsonb_array_elements(t.lines) l
          where l->>'item_id' = it and ((t.kind in ('bill','cn','inv') and coalesce(t.status,'') not in ('draft','void','pending_approval','approved')) or (t.kind='adj' and t.status='adjusted'))) z) x
    where exists (select 1 from tx_docs t, jsonb_array_elements(t.lines) l where l->>'item_id' = it);
  if found and r.j is not null then res := res || r.j; end if;

  -- 8) Facturas recientes (30 días) con este producto: papel escaneado o no, marcada o no.
  for r in select t.number, t.doc_id, t.refs, t.party, t.doc_date, sum((l->>'qty')::numeric) q,
             (select to_jsonb(x) from pista_ia x where x.item_id = it and x.number = t.number) ia,
             exists (select 1 from evidence e where e.kind='inv' and e.number = t.number) papel,
             exists (select 1 from v_despacho_actual m where m.kind='inv' and m.number = t.number) marcada
           from tx_docs t, jsonb_array_elements(t.lines) l where t.kind='inv' and l->>'item_id' = it and t.doc_date >= current_date - 30
             and coalesce(t.status,'') not in ('draft','void')
           group by 1,2,3,4,5 order by 5 desc loop
    res := res || jsonb_build_object('orden', 8, 'tipo', 'reciente',
      'efecto', case when r.marcada then 'ok' when r.ia is null or (r.ia->>'salio') is null then 'revisar' when (r.ia->>'salio')::numeric < r.q then 'estante_mas' when (r.ia->>'salio')::numeric > r.q then 'estante_menos' else 'ok' end,
      'titulo', r.number || ' (' || r.party || ', ' || r.doc_date || '): ' || r.q,
      'detalle', case when r.marcada then 'Ya marcada en Audit.' when r.papel then 'Tiene papel escaneado: mira si este producto tiene check.' else 'Sin papel en Audit: busca el papel y mira el check.' end,
      'docs', jsonb_build_array(r.number), 'papel', r.papel, 'marcada', r.marcada,
      'number', r.number, 'doc_id', r.doc_id, 'refs', r.refs, 'qty', r.q, 'ia', r.ia);
  end loop;
  return res;
end $$;
revoke all on function public.audit_pistas(text) from public, anon;
grant execute on function public.audit_pistas(text) to authenticated;
