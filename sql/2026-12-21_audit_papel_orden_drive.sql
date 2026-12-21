-- Copia en Drive del papel subido a una Sales Order (pallets → mes → "so 09024" → invoice).
-- La copia la hace el teléfono con el script de Google; aquí solo se anota qué páginas ya están en Drive.
alter table audit.evidence add column if not exists drive_at timestamptz;

do $do$ declare d text; begin
  d := pg_get_functiondef('public.audit_write(text,jsonb)'::regprocedure);
  if position('evidencia_drive' in d) > 0 then return; end if;
  d := replace(d, $a$  elsif op = 'despacho' then$a$, $a$  elsif op = 'evidencia_drive' then
    update evidence set drive_at = now()
      where id in (select x::bigint from jsonb_array_elements_text(coalesce(p->'ids','[]')) x) and drive_at is null;
    return jsonb_build_object('ok', true);
  elsif op = 'despacho' then$a$);
  if position('evidencia_drive' in d) = 0 then raise exception 'audit_write: no se pudo parchar'; end if;
  execute d;
end $do$;

do $do$ declare d text; begin
  d := pg_get_functiondef('public.audit_ordenes(text,jsonb)'::regprocedure);
  if position('sin_drive' in d) > 0 then return; end if;
  d := replace(d, $a$ e.kind = 'so' and e.number = v.number) papeles$a$, $a$ e.kind = 'so' and e.number = v.number) papeles,
             (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'path', e.path) order by e.id), '[]') from evidence e
               where e.kind = 'so' and e.number = v.number and e.drive_at is null) sin_drive$a$);
  if position('sin_drive' in d) = 0 then raise exception 'audit_ordenes: no se pudo parchar'; end if;
  execute d;
end $do$;
