-- Facturas borradas en Zoho (el jefe borra una factura y la vuelve a hacer con el mismo número).
-- Zoho no avisa cuando se borra algo. audit-sync pregunta por algunas facturas cada corrida (GET invoices/{id}):
-- si Zoho dice "no existe", la factura queda con status 'deleted' y sus líneas dejan de restar stock (evento 'borrada').
-- Primero las que tienen otra factura más nueva con el mismo número; después una ronda por las últimas 3 semanas.

alter table audit.docs add column if not exists gone_checked_at timestamptz;

create or replace function audit.effect(k text, st text, q numeric) returns numeric
language sql immutable as $$
  select case
    when k='inv'  and coalesce(st,'') not in ('draft','void','deleted','pending_approval','approved','') then -q
    when k='bill' and coalesce(st,'') not in ('draft','void','deleted','') then q
    when k='adj'  and st='adjusted' then q
    else 0 end $$;

create or replace function public.audit_gone(op text, p jsonb) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare d record; n int := 0;
begin
  if op = 'candidatos' then
    return coalesce((select jsonb_agg(doc_id) from (
      (select x.doc_id from docs x
        where x.kind = 'inv' and coalesce(x.status,'') not in ('deleted','void')
          and (x.gone_checked_at is null or x.gone_checked_at < now() - interval '2 hours')
          and exists (select 1 from docs y where y.kind = 'inv' and y.number = x.number and y.doc_id <> x.doc_id
                        and y.zoho_created > x.zoho_created and coalesce(y.status,'') not in ('deleted','void'))
        order by x.zoho_created desc limit 3)
      union
      (select x.doc_id from docs x
        where x.kind = 'inv' and coalesce(x.status,'') not in ('deleted','void','draft')
          and x.doc_date >= current_date - 21
          and (x.gone_checked_at is null or x.gone_checked_at < now() - interval '1 day')
        order by x.gone_checked_at nulls first, x.zoho_created desc limit 1)) z), '[]'::jsonb);
  elsif op = 'resultado' then
    select * into d from docs where kind = 'inv' and doc_id = p->>'id';
    if not found then return jsonb_build_object('ok', false); end if;
    update docs set gone_checked_at = now() where kind = 'inv' and doc_id = d.doc_id;
    if coalesce((p->>'existe')::boolean, true) or d.status = 'deleted' then return jsonb_build_object('ok', true); end if;
    insert into doc_events(kind,doc_id,number,item_id,name,change,old_status,new_status,old_qty,new_qty,old_effect,new_effect,delta,zoho_modified)
      select 'inv', d.doc_id, d.number, l.item_id, l.name, 'borrada', d.status, 'deleted', l.qty, l.qty, l.effect, 0, -coalesce(l.effect,0), now()
      from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id;
    get diagnostics n = row_count;
    update doc_lines set effect = 0 where kind = 'inv' and doc_id = d.doc_id;
    update docs set status = 'deleted' where kind = 'inv' and doc_id = d.doc_id;
    return jsonb_build_object('ok', true, 'borrada', d.number, 'eventos', n);
  elsif op = 'presupuesto' then
    -- Límite diario de Zoho (plan sin confirmar). Si Zoho ya dijo "límite" hoy, Audit no lee hasta mañana.
    -- Si Audit ya gastó 600 consultas hoy, lee como mucho 1 vez por hora: la lectura de productos de PI9 va primero.
    if exists (select 1 from runs where (started_at at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date
               and error ilike '%zoho_limite%') then return jsonb_build_object('pausa', true, 'motivo', 'limite'); end if;
    if (select coalesce(sum(calls),0) from runs where (started_at at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date) >= 600
       and exists (select 1 from runs where started_at > now() - interval '55 minutes') then
      return jsonb_build_object('pausa', true, 'motivo', 'presupuesto'); end if;
    return jsonb_build_object('pausa', false);
  end if;
  raise exception 'op';
end $$;
revoke all on function public.audit_gone(text, jsonb) from public, anon, authenticated;
grant execute on function public.audit_gone(text, jsonb) to service_role;

-- Una factura borrada no cuenta en ninguna lista (igual que una anulada).
do $do$ declare r record; d text; begin
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('audit','public') and p.prokind = 'f'
             and p.proname in ('audit_read','audit_pistas','so_factura') loop
    d := pg_get_functiondef(r.oid);
    if position('''deleted''' in d) > 0 then continue; end if;
    d := replace(d, $a$'draft','void','pending_approval','approved')$a$, $a$'draft','void','deleted','pending_approval','approved')$a$);
    d := replace(d, $a$'draft','void')$a$, $a$'draft','void','deleted')$a$);
    execute d;
  end loop;
end $do$;

create or replace view audit.v_extras as
 SELECT e.id, e.kind, e.number, e.item_id, e.name, e.qty, e.base_qty, e.nota, e.created_by, e.created_at, e.removed_at,
    f.number AS factura,
    COALESCE(f.qty, (0)::numeric) AS en_factura,
    ((f.number IS NOT NULL) AND (COALESCE(f.qty, (0)::numeric) >= (e.base_qty + e.qty))) AS en_zoho
   FROM (audit.extras e
     LEFT JOIN LATERAL ( SELECT d.number,
            ( SELECT sum(l.qty) AS sum FROM audit.doc_lines l
                  WHERE ((l.kind = 'inv'::text) AND (l.doc_id = d.doc_id) AND (l.item_id = e.item_id))) AS qty
           FROM audit.docs d
          WHERE ((d.kind = 'inv'::text) AND (COALESCE(d.status, ''::text) NOT IN ('void','deleted')) AND ((d.number = e.number) OR ((e.kind = 'so'::text) AND (d.refs ~* (('(^|[^0-9])'::text || regexp_replace(e.number, '^SO-0*'::text, 'SO-?0*'::text)) || '([^0-9]|$)'::text)))))
          ORDER BY d.zoho_modified DESC NULLS LAST
         LIMIT 1) f ON (true))
  WHERE (e.removed_at IS NULL);
