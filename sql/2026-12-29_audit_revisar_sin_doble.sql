-- «Revisar cambios» sumaba dos veces lo agregado a mano cuando el jefe YA lo había puesto en la factura.
-- Ejemplo: 33 cajas agregadas a mano, el jefe las factura (33) y la marca siguiente dice 33: Audit proponía 33 + 33 = 66.
-- Ahora lo agregado a mano se suma solo si la marca (o el papel) todavía no lo trae. Es la misma regla que ya usa rev_seguir_marca.
-- También: una línea que el jefe agregó DESPUÉS de leer el papel no toma la lectura de otra línea.
-- Cambia solo lo que Audit propone en esa pantalla. No toca marcas guardadas, conteo, PI9 ni Zoho.
do $mig$
declare s text := pg_get_functiondef('audit.revisar(text)'::regprocedure); o text := s;
  bien boolean;
begin
  if position('''fac''' in s) > 0 then raise notice 'Ya estaba instalado.'; return; end if;
  insert into pi9.fn_versions(fn, def, why) values ('audit.revisar(text)', o, 'antes de 2026-12-29_audit_revisar_sin_doble');

  -- 1. La lectura del papel guarda cuánto decía la factura en esa línea, y salta las líneas agregadas después.
  s := replace(s, $a$jsonb_build_object('salio', q, 'name', l.name,$a$, $b$jsonb_build_object('salio', q, 'fac', l.qty, 'name', l.name,$b$);
  s := replace(s, $a$      continue when x is null;$a$, $b$      continue when x is null or exists (select 1 from doc_events ev where ev.kind = 'inv' and ev.doc_id = ai.doc_id
        and ev.item_id = l.item_id and ev.change = 'linea_agregada' and ev.observed_at > ai.created_at);$b$);
  -- 2. La marca de la factura guarda lo facturado en ese momento.
  s := replace(s, $a$      base := base || jsonb_build_object(x->>'item_id', jsonb_build_object('salio', (x->>'salio')::numeric, 'name', x->>'name',
        'nota', '✍️ Tu marca', 'dudoso', false));$a$, $b$      base := base || jsonb_build_object(x->>'item_id', jsonb_build_object('salio', (x->>'salio')::numeric, 'fac', (x->>'facturado')::numeric, 'name', x->>'name',
        'nota', '✍️ Tu marca', 'dudoso', false));$b$);
  -- 3. Lo agregado a mano: no se suma si la marca ya lo trae (facturado más que antes de agregarlo, o salió más de lo facturado).
  s := replace(s, $a$           where e.removed_at is null and (e.number = d.number or e.number = any(sos)) group by e.item_id, e.name loop$a$,
    $b$           where e.removed_at is null and (e.number = d.number or e.number = any(sos))
             and not coalesce((base->e.item_id->>'fac')::numeric > e.base_qty
               or (base->e.item_id->>'salio')::numeric > (base->e.item_id->>'fac')::numeric, false)
           group by e.item_id, e.name loop$b$);
  bien := (length(s) - length(replace(s, '''fac''', ''))) / 5 = 4 and position('linea_agregada' in s) > 0;
  if not bien then raise exception 'La función de la base no es la esperada: no se cambió nada.'; end if;
  execute s;
end $mig$;
