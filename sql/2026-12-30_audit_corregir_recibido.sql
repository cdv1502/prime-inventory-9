-- Audit · Corregir lo que se marcó al recibir una P.O., también cuando ya hay Bill.
-- 1) audit_po_recibo('ver') dice además «ahora»: lo que vale hoy cada producto si el Bill se marcó después que la P.O. La pantalla empieza con eso.
-- 2) audit.stock(): bajar una marca de «llegó» es corregir un error, así que vale desde el día en que se marcó de más. Si el producto se contó después, el conteo ya lo arregló y no se resta otra vez.
-- No cambia tablas, conteos, marcas ni Zoho. Se aplica al final, después de 2026-12-30_audit_inventario.sql. Si se vuelve a aplicar un archivo que tenga audit.stock o audit_po_recibo, este va otra vez después.
-- Para quitarlo: las versiones viejas están en pi9.fn_versions (why = 'antes de 2026-12-30_audit_corregir_recibido').
insert into pi9.fn_versions(fn, def, why)
  select p::text, pg_get_functiondef(p), 'antes de 2026-12-30_audit_corregir_recibido' from unnest(array['audit.stock()', 'public.audit_po_recibo(text,jsonb)']::regprocedure[]) p
  where not exists (select 1 from pi9.fn_versions v where v.why = 'antes de 2026-12-30_audit_corregir_recibido');
do $do$
declare d text; n text;
begin
  d := pg_get_functiondef('audit.stock()'::regprocedure);
  if position('l00 as' in d) = 0 then
    n := replace(d, 'l0 as (select k, number, t, item_id, q - coalesce(lag(q) over (partition by k, item_id order by t), 0) q from es3),',
      'l00 as (select k, number, t, item_id, q - coalesce(lag(q) over (partition by k, item_id order by t), 0) q from es3),
  -- Bajar una marca es corregirla: vale desde la última vez que subió, no desde hoy.
  l0 as (select k, number, item_id, q, case when q < 0 then coalesce(max(t) filter (where q > 0) over (partition by k, item_id order by t rows between unbounded preceding and 1 preceding), t) else t end t from l00),');
    if n = d then raise exception 'stock: patrón no encontrado'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('public.audit_po_recibo(text,jsonb)'::regprocedure);
  if position('''ahora''' in d) = 0 then
    n := replace(d, '''lineas'', m.lineas) end);', '''lineas'', m.lineas) end,
    -- Lo que vale hoy, si marcó el Bill después que la P.O.
    ''ahora'', case when op = ''ver'' and m.id is not null then (select jsonb_object_agg(e.item_id, e.q) from (select distinct on (x.item_id) x.* from compras_estado() x where x.k = ''po:'' || upper(s.po_number) order by x.item_id, x.t desc) e where e.t > m.at) end);');
    if n = d then raise exception 'recibo: patrón no encontrado'; end if;
    execute n;
  end if;
end $do$;
