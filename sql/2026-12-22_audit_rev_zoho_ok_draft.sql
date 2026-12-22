-- Falla: «el jefe ya lo corrigió en Zoho» (rev_diffs.zoho_ok_at) se ponía mal cuando la factura estaba en DRAFT.
-- rev_actualizar comparaba lo que salió con las líneas de facturas que NO están en draft. Con la factura en draft esa
-- suma es 0, así que un «no salió» (0) cuadraba solo y quedaba como corregido para siempre (INV-18855, INV-18856).
-- Ahora: se compara con la factura viva (la que no está borrada ni anulada), draft incluido, y si Zoho deja de
-- cuadrar se quita la marca de corregido. No toca conteos, marcas, ni el aviso «Zoho quedó igual al conteo».
-- Arregla solas las filas que ya quedaron mal. INSTALADO 2026-12-22 con el OK de Christian (7 filas: 18855 ×1, 18856 ×6).
create or replace function audit.rev_actualizar() returns void
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  perform rev_desde_marcas();
  update rev_diffs f set decision = 'modificada', decided_at = t.marked_at, updated_at = now(),
         decided_qty = coalesce((select (x->>'salio')::numeric from jsonb_array_elements(t.lineas) x where x->>'item_id' = f.item_id limit 1), 0)
           + coalesce((select sum(e.qty) from extras e where e.removed_at is null and e.item_id = f.item_id and e.number = f.number), 0) + por_mandar(f.number, f.item_id)
    from (select distinct on (t.doc_id) t.* from dispatch t where t.kind = 'inv' order by t.doc_id, t.marked_at desc) t
    where f.decision is null and t.doc_id = f.doc_id and t.marked_at >= f.found_at;
  -- Lo que hoy dice Zoho para esa factura (la versión viva, draft incluido).
  with z as (
    select f.id, f.decided_qty, f.zoho_ok_at,
      coalesce((select sum(l.qty) from docs d join doc_lines l on l.kind = d.kind and l.doc_id = d.doc_id
                where d.kind = 'inv' and d.number = f.number and coalesce(d.status,'') not in ('void','deleted')
                  and l.item_id = f.item_id), 0) zq
    from rev_diffs f
    where f.decision in ('aceptada','modificada') and f.decided_qty is not null and f.directo_po is null)
  update rev_diffs f set zoho_ok_at = case when z.zq = z.decided_qty then now() end, updated_at = now()
    from z where z.id = f.id
      and (z.zq = z.decided_qty) is distinct from (z.zoho_ok_at is not null);
end $$;
select audit.rev_actualizar();
