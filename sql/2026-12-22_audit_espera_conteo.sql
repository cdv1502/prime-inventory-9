-- Órdenes en espera (hold) y el conteo oficial. Caso INV-18849: tiene una marca del 21/12 pero sigue esperando mercancía.
-- 1) Mientras una factura está «Por preparar» o «Esperando mercancía», nada salió: su resta en Zoho cuenta como
--    "después de contar" (antes solo pasaba con Por preparar; Esperando con marca contaba como salida).
-- 2) Al liberar el hold vale la hora en que salió del hold, no una marca o papel anterior (prep.espera_desde).
-- 3) Factura que Zoho restó ANTES del corte y sigue en el almacén (ej. INV-18837): su mercancía está en el estante y se
--    cuenta, así que se suma a lo esperado (audit.conteo_pend) hasta que salga. Si sale después de contar ese producto,
--    se sigue sumando; si sale antes, no.
-- Las marcas se conservan. No cambia Zoho, ni PI9, ni las respuestas manuales del conteo.

alter table audit.prep add column if not exists espera_desde timestamptz;
update audit.prep set espera_desde = at where estado = 'esperando' and espera_desde is null;

create table if not exists audit.conteo_pend (
  campaign_id uuid not null,
  doc_id text not null,
  number text not null,
  item_id text not null,
  qty numeric not null,
  salio_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (campaign_id, doc_id, item_id)
);
alter table audit.conteo_pend enable row level security;
revoke all on audit.conteo_pend from anon, authenticated;

-- Hora de salida: no cuentan marcas ni papeles de antes de ponerla en espera.
create or replace function audit.salio_at(p_doc text) returns timestamptz
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select least(
    (select min(t.marked_at) from dispatch t where t.kind = 'inv' and t.doc_id = d.doc_id and t.marked_at > e0.t),
    (select min(e.created_at) from evidence e where e.kind = 'inv' and e.doc_id = d.doc_id and e.created_at > e0.t),
    (select min(m.marked_at) from so_marca m where d.refs ~* ('(^|[^0-9])' || regexp_replace(m.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)') and m.marked_at > e0.t),
    (select min(e.created_at) from evidence e join so_orders s on e.kind = 'so' and e.doc_id = s.so_id
       where d.refs ~* ('(^|[^0-9])' || regexp_replace(s.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)') and e.created_at > e0.t),
    (select p.at from prep p where p.number = d.number and p.estado = 'salio'))
  from docs d
  cross join lateral (select coalesce((select p.espera_desde from prep p where p.number = d.number), '-infinity'::timestamptz) t) e0
  where d.kind = 'inv' and d.doc_id = p_doc
$$;

-- Restas de facturas en Zoho después del corte, con si siguen pendientes, cuándo salieron y cuándo se contó el producto.
create or replace function audit.prep_conteo_ev(p_camp uuid, p_cut timestamptz)
returns table (id bigint, pend boolean, sal timestamptz, c1 timestamptz)
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select e.id, pendiente_salir('inv', d.doc_id) is not null, salio_at(d.doc_id),
    (select min(least(l.client_at, l.server_at)) from pi9.lines l join pi9.cut x on x.campaign_id = p_camp and x.item_ref = l.item_ref
       where l.campaign_id = p_camp and x.zoho_id = e.item_id and not l.voided)
  from doc_events e join docs d on d.kind = 'inv' and d.doc_id = e.doc_id
  where e.kind = 'inv' and e.zoho_modified > p_cut and coalesce(e.delta, 0) < 0 and d.doc_date >= current_date - 60
$$;

create or replace function audit.prep_conteo() returns void
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare camp record;
begin
  select * into camp from pi9.campaigns where status <> 'closed' order by created_at desc limit 1;
  if camp.id is null then return; end if;

  -- a) Restas de Zoho después del corte.
  -- Ya no está pendiente y no sabemos cuándo salió: se quita la respuesta automática (vuelve la regla normal).
  delete from conteo_resp r using prep_conteo_ev(camp.id, camp.cut_synced_at) v
    where r.campaign_id = camp.id and r.event_id = v.id and r.by_user is null and not v.pend and v.sal is null;
  insert into conteo_resp(campaign_id, event_id, cuando, by_user)
    select camp.id, v.id, case when v.pend then 'despues' when v.c1 is null or v.sal < v.c1 then 'antes' else 'despues' end, null
    from prep_conteo_ev(camp.id, camp.cut_synced_at) v
    where v.pend or (v.sal is not null and exists (select 1 from conteo_resp r where r.campaign_id = camp.id and r.event_id = v.id and r.by_user is null))
  on conflict (campaign_id, event_id) do update set cuando = excluded.cuando, at = now()
    where conteo_resp.by_user is null and conteo_resp.cuando is distinct from excluded.cuando;

  -- b) Facturas que Zoho restó antes del corte y siguen en el almacén.
  insert into conteo_pend(campaign_id, doc_id, number, item_id, qty)
    select camp.id, d.doc_id, d.number, l.item_id, sum(l.qty)
    from docs d join doc_lines l on l.kind = 'inv' and l.doc_id = d.doc_id
    where d.kind = 'inv' and d.doc_date >= current_date - 60 and l.item_id is not null and l.qty > 0
      and coalesce(d.status, '') not in ('draft', 'void', 'deleted')
      and coalesce(d.zoho_created, d.doc_date::timestamptz) <= camp.cut_synced_at
      and pendiente_salir('inv', d.doc_id) is not null
      and not exists (select 1 from doc_events e where e.kind = 'inv' and e.doc_id = d.doc_id and e.item_id = l.item_id
                        and e.zoho_modified > camp.cut_synced_at and coalesce(e.delta, 0) < 0)
    group by d.doc_id, d.number, l.item_id
  on conflict do nothing;
  delete from conteo_pend cp using docs d
    where cp.campaign_id = camp.id and d.kind = 'inv' and d.doc_id = cp.doc_id and coalesce(d.status, '') in ('void', 'deleted');
  update conteo_pend cp set salio_at = case when pendiente_salir('inv', cp.doc_id) is null
      then coalesce(cp.salio_at, salio_at(cp.doc_id), now()) end
    where cp.campaign_id = camp.id
      and cp.salio_at is distinct from case when pendiente_salir('inv', cp.doc_id) is null then coalesce(cp.salio_at, salio_at(cp.doc_id), now()) end;
end $$;

-- audit_prep 'marcar': guarda desde cuándo está en espera.
do $$
declare s text := pg_get_functiondef('public.audit_prep(text,jsonb)'::regprocedure);
  a text := $a$insert into prep(number, estado, nota) values (p->>'number', p->>'estado', nullif(trim(p->>'nota'), ''))
        on conflict (number) do update set estado = excluded.estado, at = now(), by_user = auth.uid(),$a$;
  b text := $b$insert into prep(number, estado, nota, espera_desde) values (p->>'number', p->>'estado', nullif(trim(p->>'nota'), ''),
          case when p->>'estado' = 'esperando' then now() end)
        on conflict (number) do update set estado = excluded.estado, at = now(), by_user = auth.uid(),
          espera_desde = case when excluded.estado = 'esperando' then coalesce(prep.espera_desde, now()) else prep.espera_desde end,$b$;
begin
  if s like '%espera_desde%' then return; end if;
  if position(a in s) = 0 then raise exception 'audit_prep: patrón no encontrado'; end if;
  execute replace(s, a, b);
end $$;

-- audit_conteo 'estado': suma lo que sigue en el almacén por facturas en espera restadas antes del corte.
do $$
declare s text := pg_get_functiondef('public.audit_conteo(text,jsonb)'::regprocedure);
begin
  if s like '%conteo_pend%' then return; end if;
  s := replace(s, $a$    with mv as ($a$, $b$    with pend as (
      select x.item_ref, sum(cp.qty) q,
             jsonb_agg(jsonb_build_object('number', cp.number, 'qty', cp.qty, 'salio', cp.salio_at) order by cp.number) docs
      from audit.conteo_pend cp join pi9.cut x on x.campaign_id = camp.id and x.zoho_id = cp.item_id
      where cp.campaign_id = camp.id
        and (cp.salio_at is null or cp.salio_at > coalesce((select min(least(l.client_at, l.server_at)) from pi9.lines l
               where l.campaign_id = camp.id and l.item_ref = x.item_ref and not l.voided), 'infinity'::timestamptz))
      group by x.item_ref),
    mv as ($b$);
  s := replace(s, $a$- (max(zoho_corte) + coalesce(sum(delta) filter$a$,
                  $b$- (max(zoho_corte) + coalesce((select pd.q from pend pd where pd.item_ref = m.item_ref), 0) + coalesce(sum(delta) filter$b$);
  s := replace(s, $a$    it as (select item_ref, max(name) name, max(zoho_corte) zoho_corte,$a$,
                  $b$    it0 as (select item_ref, max(name) name, max(zoho_corte) zoho_corte,$b$);
  s := replace(s, $a$           from mv3 m group by item_ref)$a$, $b$           from mv3 m group by item_ref),
    it as (select coalesce(a.item_ref, b.item_ref) item_ref, coalesce(a.name, x.name) name, coalesce(a.zoho_corte, x.zoho_stock) zoho_corte,
             coalesce(a.contado, (select tt.total from pi9.totals tt where tt.campaign_id = camp.id and tt.item_ref = b.item_ref)) contado,
             case when a.ajuste_antes is null and b.q is null then null else coalesce(a.ajuste_antes, 0) + coalesce(b.q, 0) end ajuste_antes,
             coalesce(a.total_mov, 0) total_mov, coalesce(a.sin_decidir, 0) sin_decidir, coalesce(a.movs, '[]'::jsonb) movs,
             b.q en_espera, b.docs espera_docs
           from it0 a full join pend b on b.item_ref = a.item_ref
           left join pi9.cut x on x.campaign_id = camp.id and x.item_ref = b.item_ref)$b$);
  s := replace(s, $a$'sin_decidir', sin_decidir, 'movs', movs)$a$,
                  $b$'sin_decidir', sin_decidir, 'movs', movs, 'en_espera', en_espera, 'espera_docs', espera_docs)$b$);
  if s not like '%it0 as (%' or s not like '%pd.q from pend%' or s not like '%''en_espera'', en_espera%' or s not like '%with pend as (%' then
    raise exception 'audit_conteo: patrón no encontrado';
  end if;
  execute s;
end $$;

select audit.prep_conteo();

-- Una factura que el jefe borró y rehízo (ej. INV-18842, del 17/12, rehecha el 21/12) no es «nueva»:
-- «Por preparar» automático mira la primera versión y la fecha de la factura.
create or replace function audit.por_preparar(k text, p_doc text) returns boolean
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select k = 'inv' and coalesce((
    select case
      when coalesce(d.status,'') in ('void','deleted') then false
      when exists (select 1 from prep p where p.number = d.number and p.estado in ('salio','esperando')) then false
      when salio_at(d.doc_id) is not null then false
      when exists (select 1 from prep p where p.number = d.number and p.estado = 'por_preparar') then true
      else (select min(coalesce(o.zoho_created, o.doc_date::timestamptz)) from docs o where o.kind = 'inv' and o.number = d.number) >= now() - interval '3 days'
           and d.doc_date >= current_date - 3
    end from docs d where d.kind = 'inv' and d.doc_id = p_doc), false)
$$;
select audit.prep_conteo();
