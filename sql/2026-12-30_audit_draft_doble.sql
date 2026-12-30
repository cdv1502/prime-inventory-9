-- Audit · Una orden marcada y su factura todavía en Draft: si Christian marca también la factura, las cajas se restan una sola vez.
-- Antes contaban la orden y la factura a la vez, hasta que el jefe sacaba la factura de Draft. Se aplica después de 2026-12-30_audit_inventario.sql; si ese se vuelve a aplicar, este también. No cambia conteos ni marcas.
-- Para quitarlo: la versión vieja de audit.stock está en pi9.fn_versions (why = 'antes de 2026-12-30_audit_draft_doble').
insert into pi9.fn_versions(fn, def, why) select 'audit.stock()', pg_get_functiondef('audit.stock()'::regprocedure), 'antes de 2026-12-30_audit_draft_doble'
  where not exists (select 1 from pi9.fn_versions v where v.why = 'antes de 2026-12-30_audit_draft_doble');
alter table audit.marca_fija add column if not exists ordenes text[] not null default '{}';  -- las órdenes ya marcadas que esta marca de factura reemplaza

-- Las órdenes marcadas que son de esta factura, según lo que decía Zoho al marcarla. Si la orden va por partes, una factura anterior a la marca de la orden es otra parte.
create or replace function audit.marca_ordenes(p_id bigint) returns text[] language sql stable set search_path to 'audit', 'pg_temp' as $$
  select coalesce(array_agg(distinct m.number), '{}') from dispatch t join marca_fija f on f.dispatch_id = t.id left join docs d on d.kind = 'inv' and d.doc_id = t.doc_id
    cross join lateral regexp_matches(coalesce(f.refs, ''), 'SO-?0*(\d+)', 'gi') g
    join lateral (select z.number, max(z.marked_at) at from so_marca z where z.number = 'SO-' || lpad(g[1], 5, '0') and z.marked_at <= t.marked_at group by 1) m on true
    where t.id = p_id and t.kind = 'inv' and (d.zoho_created > m.at or not exists (select 1 from so_orders o, jsonb_array_elements(coalesce(o.lines, '[]')) l where o.number = m.number and coalesce((l->>'qty_inv')::numeric, 0) > 0
      and exists (select 1 from jsonb_array_elements(o.lines) k where coalesce((k->>'qty')::numeric, 0) > coalesce((k->>'qty_inv')::numeric, 0))))
$$;
revoke all on function audit.marca_ordenes(bigint) from public, anon, authenticated;
create or replace function audit.marca_fija_trg() returns trigger language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  begin perform marca_fijar(new.id); update marca_fija set ordenes = marca_ordenes(new.id) where dispatch_id = new.id; exception when others then raise warning 'marca_fijar %: %', new.number, sqlerrm; end;
  return null;
end $$;
update audit.marca_fija set ordenes = audit.marca_ordenes(dispatch_id);

do $do$ declare v text := pg_get_functiondef('audit.stock()'::regprocedure); a text := 'm.id = (select max(id) from so_marca where number = so1.number))),'; begin
  if v like '%f.ordenes%' then return; end if;
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 then raise exception 'audit.stock no es la versión esperada'; end if;
  execute replace(v, a, 'm.id = (select max(id) from so_marca where number = so1.number))
    -- O la factura ya tiene su marca, aunque siga en Draft. Si después se marcó otra parte de esa orden, esa sí cuenta.
    and not exists (select 1 from d1 join dispatch o on o.kind = ''inv'' and o.number = d1.number join marca_fija f on f.dispatch_id = o.id where so1.number = any(f.ordenes) and not exists (select 1 from so_marca z where z.number = so1.number and z.aplicado_inv = d1.number))),');
end $do$;
