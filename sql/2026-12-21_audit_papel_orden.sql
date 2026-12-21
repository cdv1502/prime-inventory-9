-- Subir el papel (scan) a una Sales Order que todavía no tiene factura.
-- Se guarda como evidencia kind 'so' (doc_id = so_id). Cuando el jefe hace la factura,
-- el papel pasa solo a esa factura (kind 'inv'). La IA NO lo lee sola: solo cuando se toca el botón.

create or replace function audit.so_evid_pasar() returns integer
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare e record; d record; n int := 0;
begin
  for e in select distinct number from evidence where kind = 'so' and number is not null loop
    select * into d from docs x where x.kind = 'inv' and coalesce(x.status,'') not in ('draft','void')
      and x.refs ~* ('(^|[^0-9])' || regexp_replace(e.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')
      order by x.zoho_created desc nulls last limit 1;
    continue when not found;
    update evidence set kind = 'inv', doc_id = d.doc_id,
      nota = left(coalesce(nota || ' · ', '') || 'Subido en la orden ' || e.number, 500), number = d.number
      where kind = 'so' and number = e.number;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function audit.so_marca_trg() returns trigger
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  if exists (select 1 from so_marca where aplicado_inv is null) then perform so_marca_aplicar(); end if;
  if exists (select 1 from evidence where kind = 'so') then perform so_evid_pasar(); end if;
  return null;
end $$;

-- audit_write 'evidencia': acepta kind 'so' (Sales Order de so_orders).
do $do$ declare d text; begin
  d := pg_get_functiondef('public.audit_write(text,jsonb)'::regprocedure);
  if position('so_orders' in d) > 0 then return; end if;
  d := replace(d, $a$    select * into d from docs where kind = p->>'kind' and doc_id = p->>'doc_id';
    if not found then raise exception 'Documento no encontrado'; end if;
    if coalesce(p->>'path','') !~ ('^' || d.kind$a$, $a$    if p->>'kind' = 'so' then
      select 'so'::text kind, s.so_id doc_id, s.number into d from so_orders s where s.so_id = p->>'doc_id';
    else
      select * into d from docs where kind = p->>'kind' and doc_id = p->>'doc_id';
    end if;
    if not found then raise exception 'Documento no encontrado'; end if;
    if coalesce(p->>'path','') !~ ('^' || d.kind$a$);
  if position('so_orders' in d) = 0 then raise exception 'audit_write: no se pudo parchar'; end if;
  d := replace(d, $a$      returning to_jsonb(evidence.*) into r;
    return r;$a$, $a$      returning to_jsonb(evidence.*) into r;
    if d.kind = 'so' then perform so_evid_pasar(); end if;
    return r;$a$);
  execute d;
end $do$;

-- audit_ordenes 'lista': cuántas páginas de papel tiene cada orden.
do $do$ declare d text; begin
  d := pg_get_functiondef('public.audit_ordenes(text,jsonb)'::regprocedure);
  if position('papeles' in d) > 0 then return; end if;
  d := replace(d, $a$ order by m.id desc limit 1) marca$a$, $a$ order by m.id desc limit 1) marca,
             (select count(*) from evidence e where e.kind = 'so' and e.number = v.number) papeles$a$);
  if position('papeles' in d) = 0 then raise exception 'audit_ordenes: no se pudo parchar'; end if;
  execute d;
end $do$;
