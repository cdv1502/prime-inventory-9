-- Envío directo: arreglos después del primer caso real (INV-18846).
-- 1) Aceptar no deja guardar si falta contestar "¿envío directo?" (Christian tocó Aceptar con la página vieja
--    y el carbón quedó como faltante).
-- 2) audit_directo {ver:'INV-…'} devuelve lo confirmado, para mostrarlo en la factura.
do $$
declare s text := pg_get_functiondef('public.audit_revisar(text,jsonb)'::regprocedure);
begin
  s := replace(s, $a$    if r is null then raise exception 'No hay nada que revisar en esa factura'; end if;$a$,
  $b$    if r is null then raise exception 'No hay nada que revisar en esa factura'; end if;
    if exists (select 1 from jsonb_array_elements(r->'diffs') y where jsonb_typeof(y->'directo') = 'object') then
      raise exception 'Primero contesta si fue envío directo del proveedor (si no ves la pregunta, recarga la página).'; end if;$b$);
  if s not like '%Primero contesta%' then raise exception 'audit_revisar: patrón no encontrado'; end if;
  execute s;
  s := pg_get_functiondef('public.audit_directo(jsonb)'::regprocedure);
  s := replace(s, $a$  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  select * into d$a$, $b$  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  if p ? 'ver' then
    return coalesce((select jsonb_agg(jsonb_build_object('item_id', item_id, 'name', name, 'qty', qty, 'po', po, 'bill', bill_number, 'vendor', vendor) order by po, name)
      from directo where inv_number = p->>'ver' and estado = 'si'), '[]');
  end if;
  select * into d$b$);
  if s not like '%p ? ''ver''%' then raise exception 'audit_directo: patrón no encontrado'; end if;
  execute s;
end $$;

-- Arreglo de datos de la 18846 (hecho el 2026-12-22, ya aplicado): Christian confirmó por escrito que el carbón
-- (PO-01387 Coconara 80/80/80, PO-01388 Three King 60/60) fue envío directo. Se guardó en audit.directo,
-- se agregó una marca nueva (dispatch, append-only) con el carbón como salido (directo_po) y quedaron solo
-- los 3 sabores AL 50G que faltaron; rev_diffs con directo_po; conteo con los dos movimientos "antes".
