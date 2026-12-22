-- "🕒 Por preparar": facturas que el jefe subió y que en el almacén todavía no se prepararon.
-- "⏳ Esperando mercancía": Christian la pone con un toque (falta mercancía; puede tener ya una marca, ej. 18849).
-- Regla: factura (o draft) creada en los últimos 3 días, sin papel (factura u orden), sin marca (factura u orden).
-- Christian lo corrige con un toque: "Ya salió" o "Todavía no se ha hecho" (audit.prep).
-- No cuentan como "sin marcar", ni faltante, ni error del jefe, ni entran al informe. No cambian Zoho ni PI9.
-- Conteo oficial: mientras está por preparar, sus cajas siguen en el estante, así que su resta en Zoho cuenta como
-- "después de contar" (no sale un surplus falso). Cuando sale, se decide con la hora en que salió.

create table if not exists audit.prep (
  number text primary key,
  estado text not null check (estado in ('salio','por_preparar','esperando')),
  at timestamptz not null default now(),
  by_user uuid default auth.uid()
);
alter table audit.prep enable row level security;
revoke all on audit.prep from anon, authenticated;

-- Momento en que se sabe que salió: primera marca, papel o marca de la orden.
create or replace function audit.salio_at(p_doc text) returns timestamptz
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select least(
    (select min(t.marked_at) from dispatch t where t.kind = 'inv' and t.doc_id = d.doc_id),
    (select min(e.created_at) from evidence e where e.kind = 'inv' and e.doc_id = d.doc_id),
    (select min(m.marked_at) from so_marca m where d.refs ~* ('(^|[^0-9])' || regexp_replace(m.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')),
    (select min(e.created_at) from evidence e join so_orders s on e.kind = 'so' and e.doc_id = s.so_id
       where d.refs ~* ('(^|[^0-9])' || regexp_replace(s.number, '^SO-0*', 'SO-?0*') || '([^0-9]|$)')),
    (select p.at from prep p where p.number = d.number and p.estado = 'salio'))
  from docs d where d.kind = 'inv' and d.doc_id = p_doc
$$;

create or replace function audit.por_preparar(k text, p_doc text) returns boolean
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select k = 'inv' and coalesce((
    select case
      when coalesce(d.status,'') in ('void','deleted') then false
      when exists (select 1 from prep p where p.number = d.number and p.estado in ('salio','esperando')) then false
      when salio_at(d.doc_id) is not null then false
      when exists (select 1 from prep p where p.number = d.number and p.estado = 'por_preparar') then true
      else coalesce(d.zoho_created, d.doc_date::timestamptz) >= now() - interval '3 days'
    end from docs d where d.kind = 'inv' and d.doc_id = p_doc), false)
$$;

-- 'por_preparar' | 'esperando' | null (null = ya salió o no se sabe).
create or replace function audit.pendiente_salir(k text, p_doc text) returns text
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select case when k <> 'inv' then null
    when exists (select 1 from docs d join prep p on p.number = d.number where d.kind = 'inv' and d.doc_id = p_doc and p.estado = 'esperando') then 'esperando'
    when por_preparar(k, p_doc) then 'por_preparar' end
$$;

-- Conteo: respuestas automáticas (by_user vacío) para facturas por preparar o que salieron después.
create or replace function audit.prep_conteo() returns void
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
declare camp record;
begin
  select * into camp from pi9.campaigns where status <> 'closed' order by created_at desc limit 1;
  if camp.id is null then return; end if;
  with ev as (
    select e.id, d.doc_id, por_preparar('inv', d.doc_id) pp, salio_at(d.doc_id) sal,
      (select min(least(l.client_at, l.server_at)) from pi9.lines l join pi9.cut x on x.campaign_id = camp.id and x.item_ref = l.item_ref
         where l.campaign_id = camp.id and x.zoho_id = e.item_id and not l.voided) c1
    from doc_events e join docs d on d.kind = 'inv' and d.doc_id = e.doc_id
    where e.kind = 'inv' and e.zoho_modified > camp.cut_synced_at and coalesce(e.delta, 0) < 0
      and d.doc_date >= current_date - 21)
  insert into conteo_resp(campaign_id, event_id, cuando, by_user)
    select camp.id, ev.id, case when ev.pp then 'despues' when ev.sal < ev.c1 then 'antes' else 'despues' end, null
    from ev
    where ev.pp or exists (select 1 from conteo_resp r where r.campaign_id = camp.id and r.event_id = ev.id and r.by_user is null)
  on conflict (campaign_id, event_id) do update set cuando = excluded.cuando, at = now()
    where conteo_resp.by_user is null;
end $$;

-- Para la app (solo el titular).
create or replace function public.audit_prep(op text, p jsonb) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular'; end if;
  if op = 'lista' then
    return jsonb_build_object(
      'por_preparar', (select coalesce(jsonb_agg(jsonb_build_object('doc_id', d.doc_id, 'number', d.number, 'party', d.party, 'status', d.status,
           'refs', d.refs, 'creada', d.zoho_created, 'lineas', (select count(*) from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id),
           'cajas', (select sum(qty) from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id),
           'manual', exists (select 1 from prep x where x.number = d.number)) order by d.zoho_created desc), '[]')
         from docs d where d.kind = 'inv' and d.doc_date >= current_date - 30 and por_preparar('inv', d.doc_id)),
      'esperando', (select coalesce(jsonb_agg(jsonb_build_object('doc_id', d.doc_id, 'number', d.number, 'party', d.party, 'status', d.status,
           'refs', d.refs, 'desde', x.at, 'marca', (select v.estado from v_despacho_actual v where v.kind = 'inv' and v.doc_id = d.doc_id),
           'lineas', (select count(*) from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id)) order by x.at desc), '[]')
         from prep x join docs d on d.kind = 'inv' and d.number = x.number and coalesce(d.status,'') not in ('void','deleted')
         where x.estado = 'esperando'),
      'sin_papel', (select coalesce(jsonb_agg(jsonb_build_object('doc_id', d.doc_id, 'number', d.number, 'party', d.party, 'doc_date', d.doc_date)
           order by d.doc_date desc, d.number desc), '[]')
         from docs d where d.kind = 'inv' and coalesce(d.status,'') not in ('draft','void','deleted') and d.doc_date >= current_date - 14
           and not exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = d.doc_id)
           and not exists (select 1 from evidence e where e.kind = 'inv' and e.doc_id = d.doc_id)
           and pendiente_salir('inv', d.doc_id) is null));
  elsif op = 'ver' then
    return (select jsonb_build_object('pendiente', pendiente_salir('inv', d.doc_id),
      'manual', (select x.estado from prep x where x.number = d.number)) from docs d where d.kind = 'inv' and d.doc_id = p->>'doc_id');
  elsif op = 'marcar' then
    if p->>'estado' is null then delete from prep where number = p->>'number';
    elsif p->>'estado' in ('salio','por_preparar','esperando') then
      insert into prep(number, estado) values (p->>'number', p->>'estado')
        on conflict (number) do update set estado = excluded.estado, at = now(), by_user = auth.uid();
    else raise exception 'Estado inválido'; end if;
    perform prep_conteo();
    return jsonb_build_object('ok', true);
  end if;
  raise exception 'op';
end $$;
revoke all on function public.audit_prep(text, jsonb) from public, anon;
grant execute on function public.audit_prep(text, jsonb) to authenticated;

-- "Invoices sin marcar": no cuentan las que están por preparar o esperando mercancía.
do $$
declare s text := pg_get_functiondef('public.audit_read(text,jsonb)'::regprocedure);
begin
  s := replace(s, $a$and not exists (select 1 from dispatch x where x.kind='inv' and x.doc_id=d.doc_id)),$a$,
                  $b$and not exists (select 1 from dispatch x where x.kind='inv' and x.doc_id=d.doc_id) and audit.pendiente_salir('inv', d.doc_id) is null),$b$);
  s := replace(s, $a$m.estado, m.marked_at, br.po,$a$, $b$m.estado, m.marked_at, audit.pendiente_salir(d.kind, d.doc_id) pendiente, br.po,$b$);
  s := replace(s, $a$(p->>'filtro'='sin_marcar' and m.estado is null and$a$, $b$(p->>'filtro'='sin_marcar' and m.estado is null and audit.pendiente_salir(d.kind, d.doc_id) is null and$b$);
  if (length(s) - length(replace(s, 'pendiente_salir', ''))) / length('pendiente_salir') < 3 then raise exception 'audit_read: patrón no encontrado'; end if;
  execute s;
end $$;

-- El conteo se actualiza con cada lectura de Zoho.
create or replace function audit.revisar_auto_y_prep() returns void
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  begin perform prep_conteo(); exception when others then null; end;
end $$;
do $$
declare s text := pg_get_functiondef('audit.so_marca_trg()'::regprocedure);
begin
  if s not like '%prep_conteo%' then
    s := replace(s, $a$  perform revisar_auto();$a$, $b$  perform revisar_auto();
  perform revisar_auto_y_prep();$b$);
    if s not like '%revisar_auto_y_prep%' then raise exception 'so_marca_trg: patrón no encontrado'; end if;
    execute s;
  end if;
end $$;

-- Revisar cambios no compara (ni marca sola) una factura por preparar o esperando mercancía.
do $$
declare s text := pg_get_functiondef('audit.revisar(text)'::regprocedure);
begin
  if s not like '%pendiente_salir%' then
    s := replace(s, $a$  if not found or coalesce(d.status,'') in ('draft','void','deleted') then return null; end if;$a$,
      $b$  if not found or coalesce(d.status,'') in ('draft','void','deleted') then return null; end if;
  if pendiente_salir('inv', d.doc_id) is not null then return null; end if;$b$);
    if s not like '%pendiente_salir%' then raise exception 'revisar: patrón no encontrado'; end if;
    execute s;
  end if;
end $$;

-- Lo que Christian dijo el 2026-12-22: 18837 y 18849 esperan mercancía; 18851, 18854 y 18855 se preparan mañana.
insert into audit.prep(number, estado) values ('INV-18837','esperando'), ('INV-18849','esperando'),
  ('INV-18851','por_preparar'), ('INV-18854','por_preparar'), ('INV-18855','por_preparar')
on conflict (number) do update set estado = excluded.estado, at = now();
select audit.prep_conteo();

-- La lectura sola de papeles tampoco gasta en las que esperan mercancía.
do $$
declare s text := pg_get_functiondef('audit.auto_leer(integer)'::regprocedure);
begin
  if s not like '%pendiente_salir%' then
    s := replace(s, $a$      and exists (select 1 from evidence e where e.kind = 'inv' and e.doc_id = x.doc_id)$a$,
      $b$      and exists (select 1 from evidence e where e.kind = 'inv' and e.doc_id = x.doc_id)
      and pendiente_salir('inv', x.doc_id) is null$b$);
    if s not like '%pendiente_salir%' then raise exception 'auto_leer: patrón no encontrado'; end if;
    execute s;
  end if;
end $$;
