-- ⚠️ NO INSTALADO en la base real: Christian decidió el 22 dic 2026 que no se instale. No aplicarlo sin su OK.
-- Conteo: el aviso «Faltan en el conteo y están en una orden sin factura» también mira lo agregado a mano a esa orden.
-- Ejemplo: 33 cajas escritas a mano en una orden de Bayonne. Si el jefe aplica el conteo antes de facturarlas, Zoho las restaría dos veces.
-- Solo cambia ese aviso. No cambia conteos, marcas ni ajustes. La versión anterior queda en pi9.fn_versions.
do $$
declare d text := pg_get_functiondef('public.audit_conteo(text,jsonb)'::regprocedure); n text;
  viejo text := 'join (select v.item_id, sum(v.pendiente) pend, string_agg(distinct v.number, '', '') nums from v_so_pendiente v group by 1) o';
  nuevo text := 'join (select v.item_id, sum(v.pendiente) pend, string_agg(distinct v.number, '', '') nums from (
              select item_id, pendiente, number from v_so_pendiente
              union all select e.item_id, e.qty, e.number from extras e
                where e.kind = ''so'' and e.removed_at is null and e.number in (select w.number from v_so_pendiente w)) v group by 1) o';
begin
  if position('from extras e' in d) > 0 then return; end if;
  if position(viejo in d) = 0 then raise exception 'audit_conteo cambió: revisar antes de instalar'; end if;
  insert into pi9.fn_versions(fn, def, why) values ('public.audit_conteo', d, 'antes de 2026-12-22_audit_agregados_sin_factura');
  n := replace(d, viejo, nuevo); execute n;
end $$;
