-- «Se trajo de Bayonne»: cajas de una orden que salieron del otro warehouse (inventario aparte, sin P.O.).
-- El cliente las recibe y Zoho las resta de Irvington, pero nunca salieron del estante de Irvington.
-- No cambia Zoho ni los conteos de PI9. Se guarda por NÚMERO de factura: sigue valiendo si el jefe la borra y la rehace.
--
-- Conteo oficial: esa parte de la resta de Zoho siempre se corrige con el ajuste del conteo (como si fuera «antes de contar»),
-- se cuente cuando se cuente, y nunca se espera en el estante por una orden en espera. Así Zoho queda igual al estante.
insert into pi9.fn_versions(fn, def, why)
  select p.oid::regprocedure::text, pg_get_functiondef(p.oid), 'antes de 2026-12-22_audit_bayonne' from pg_proc p
  where p.oid in ('public.audit_conteo(text,jsonb)'::regprocedure, 'audit.cuadre_items(uuid)'::regprocedure, 'public.audit_simple(text,jsonb)'::regprocedure, 'public.audit_rev_informe(jsonb)'::regprocedure)
    and not exists (select 1 from pi9.fn_versions v where v.why = 'antes de 2026-12-22_audit_bayonne');

create table if not exists audit.bayonne (
  number text not null,
  item_id text not null,
  name text,
  qty numeric not null check (qty > 0),
  at timestamptz not null default now(),
  by_user uuid default auth.uid(),
  primary key (number, item_id)
);
alter table audit.bayonne enable row level security;
revoke all on audit.bayonne from anon, authenticated;

-- Movimientos de Zoho después del corte, separando la parte de Bayonne en su propia fila (id negativo, bay = true).
-- De lo que Zoho lleva restado por esa factura, las primeras «qty» cajas son de Bayonne. Se sigue movimiento a movimiento:
-- si el jefe quita la línea, o borra y rehace la factura, esa parte vuelve y se resta otra vez, y la suma queda bien.
create or replace function audit.bayonne_antes(p_cut timestamptz)
returns table (number text, item_id text, qty numeric, r0 numeric)
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  -- r0 = lo que Zoho ya tenía restado por esa factura el día del corte (lo de hoy menos lo que pasó después).
  select b.number, b.item_id, b.qty, greatest(0,
      coalesce((select -sum(l.effect) from doc_lines l where l.kind = 'inv' and l.doc_id = num_live(b.number) and l.item_id = b.item_id), 0)
      + coalesce((select sum(e.delta) from doc_events e where e.kind = 'inv' and e.number = b.number and e.item_id = b.item_id and e.zoho_modified > p_cut), 0))
  from bayonne b
$$;
revoke all on function audit.bayonne_antes(timestamptz) from public, anon, authenticated;

create or replace function audit.eventos_conteo(p_cut timestamptz)
returns table (id bigint, kind text, doc_id text, number text, item_id text, delta numeric, change text, zoho_modified timestamptz, bay boolean)
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  with ev as (select e.id, e.kind, e.doc_id, e.number, e.item_id, e.delta, e.change, e.zoho_modified, b.qty,
      b.r0 - sum(e.delta) over w r
    from doc_events e left join bayonne_antes(p_cut) b on e.kind = 'inv' and b.number = e.number and b.item_id = e.item_id
    where e.zoho_modified > p_cut
    window w as (partition by e.kind, e.number, e.item_id order by e.zoho_modified, e.id)),
  -- r = restado después de este movimiento; r + delta = restado antes.
  sp as (select ev.*, coalesce(least(qty, greatest(0, r + delta)) - least(qty, greatest(0, r)), 0) d from ev)
  select id, kind, doc_id, number, item_id, delta - d, change, zoho_modified, false from sp where d = 0 or delta <> d
  union all
  select -id, kind, doc_id, number, item_id, d, change, zoho_modified, true from sp where d <> 0
$$;
revoke all on function audit.eventos_conteo(timestamptz) from public, anon, authenticated;

-- Cajas que siguen en el estante aunque Zoho ya las restó (órdenes en espera), sin contar las que vienen de Bayonne.
create or replace function audit.pend_conteo(p_camp uuid)
returns table (item_ref text, q numeric, docs jsonb)
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select z.item_ref, sum(z.qty), jsonb_agg(jsonb_build_object('number', z.number, 'qty', z.qty, 'salio', z.salio_at) order by z.number)
  from (select x.item_ref, cp.number, cp.salio_at,
          cp.qty - case when cp.doc_id like 'num:%' then least(cp.qty, b.qty, coalesce(b.r0, 0)) else 0 end qty
        from conteo_pend cp
        join pi9.campaigns c on c.id = p_camp
        join pi9.cut x on x.campaign_id = p_camp and x.zoho_id = cp.item_id
        left join bayonne_antes(c.cut_synced_at) b on b.number = cp.number and b.item_id = cp.item_id
        cross join lateral (select coalesce((select min(least(l.client_at, l.server_at)) from pi9.lines l
               where l.campaign_id = p_camp and l.item_ref = x.item_ref and not l.voided), 'infinity'::timestamptz) c1) k
        where cp.campaign_id = p_camp and (cp.desde is null or cp.desde < k.c1) and (cp.salio_at is null or cp.salio_at > k.c1)) z
  where z.qty > 0 group by z.item_ref
$$;
revoke all on function audit.pend_conteo(uuid) from public, anon, authenticated;

-- Cambia un trozo exacto de una función. Si el trozo no está una sola vez, no instala nada.
create or replace function pg_temp.parche(f regprocedure, a text, b text) returns void language plpgsql as $$
declare s text := pg_get_functiondef(f);
begin
  if position(b in s) > 0 then return; end if;
  if (length(s) - length(replace(s, a, ''))) / length(a) <> 1 then raise exception '%: trozo no encontrado: %', f, left(a, 80); end if;
  execute replace(s, a, b);
end $$;

-- 1) Movimientos durante el conteo.
select pg_temp.parche('public.audit_conteo(text,jsonb)', $a$      select x.item_ref, sum(cp.qty) q,
             jsonb_agg(jsonb_build_object('number', cp.number, 'qty', cp.qty, 'salio', cp.salio_at) order by cp.number) docs
      from audit.conteo_pend cp join pi9.cut x on x.campaign_id = camp.id and x.zoho_id = cp.item_id
      where cp.campaign_id = camp.id
        and (cp.desde is null or cp.desde < coalesce((select min(least(l.client_at, l.server_at)) from pi9.lines l
               where l.campaign_id = camp.id and l.item_ref = x.item_ref and not l.voided), 'infinity'::timestamptz))
        and (cp.salio_at is null or cp.salio_at > coalesce((select min(least(l.client_at, l.server_at)) from pi9.lines l
               where l.campaign_id = camp.id and l.item_ref = x.item_ref and not l.voided), 'infinity'::timestamptz))
      group by x.item_ref),$a$, $b$      select pc.item_ref, pc.q, pc.docs from audit.pend_conteo(camp.id) pc),$b$);
select pg_temp.parche('public.audit_conteo(text,jsonb)', $a$             r.cuando resp
      from doc_events e
$a$, $b$             case when e.bay then 'antes' else r.cuando end resp, e.bay
      from audit.eventos_conteo(camp.cut_synced_at) e
$b$);
select pg_temp.parche('public.audit_conteo(text,jsonb)', $a$'respuesta', resp, 'final', final)$a$, $b$'respuesta', resp, 'final', final, 'bayonne', bay)$b$);

-- 2) ¿Zoho cuadra con el conteo? Lo mismo, y lo que sigue en el estante por una orden en espera ya no sale como diferencia.
select pg_temp.parche('audit.cuadre_items(uuid)', $a$    join doc_events e on$a$, $b$    join audit.eventos_conteo((select k.cut_synced_at from pi9.campaigns k where k.id = camp_id)) e on$b$);
select pg_temp.parche('audit.cuadre_items(uuid)', $a$e.delta, e.zoho_modified t, r.cuando resp, b.c1, b.c2,
           coalesce(r.cuando, case$a$, $b$e.delta, e.zoho_modified t, case when e.bay then 'antes' else r.cuando end resp, b.c1, b.c2,
           coalesce(case when e.bay then 'antes' else r.cuando end, case$b$);
select pg_temp.parche('audit.cuadre_items(uuid)', $a$ end dif0
    from base b),$a$, $b$ end dif0, coalesce(pc.q, 0) en_espera
    from base b left join audit.pend_conteo(camp_id) pc on pc.item_ref = b.item_ref),$b$);
select pg_temp.parche('audit.cuadre_items(uuid)', $a$b.total - (b.corte + coalesce((select$a$, $b$b.total - (b.corte + coalesce(pc.q, 0) + coalesce((select$b$);
select pg_temp.parche('audit.cuadre_items(uuid)', $a$d.total + coalesce(ag.movido, 0) debe,$a$, $b$d.total - d.en_espera + coalesce(ag.movido, 0) debe,$b$);

-- 3) Guardar, poner en espera, deshacer y ver.
select pg_temp.parche('public.audit_simple(text,jsonb)', $a$      'version', d.zoho_modified);$a$, $b$      'bayonne', (select coalesce(jsonb_object_agg(z.item_id, z.qty), '{}') from bayonne z where z.number = d.number),
      'version', d.zoho_modified);$b$);
select pg_temp.parche('public.audit_simple(text,jsonb)', $a$) cambios
          from dispatch t$a$, $b$) cambios,
            (select coalesce(jsonb_agg(jsonb_build_object('name', z.name, 'qty', z.qty) order by z.name), '[]') from bayonne z where z.number = t.number) bayonne
          from dispatch t$b$);
select pg_temp.parche('public.audit_simple(text,jsonb)', $a$from prep_lineas z where z.number = d.number));

$a$, $b$from prep_lineas z where z.number = d.number),
    'bayonne', (select coalesce(jsonb_agg(to_jsonb(z)), '[]') from bayonne z where z.number = d.number));

$b$);
select pg_temp.parche('public.audit_simple(text,jsonb)', $a$    -- Dejar en espera: no crea marca, nada cuenta como salido.
$a$, $b$    -- Se trajo de Bayonne: salió para el cliente, pero no del estante de Irvington. (La página de antes no manda esta parte: no se toca.)
    if p ? 'bayonne' then
      for x in select * from jsonb_array_elements(p->'bayonne') loop
        if coalesce((x->>'qty')::numeric, 0) <= 0 or not exists (select 1 from jsonb_array_elements(coalesce(p->'lineas', '[]')) y
             where y->>'item_id' = x->>'item_id' and (y->>'salio')::numeric >= (x->>'qty')::numeric) then
          raise exception 'Revisa cuántas cajas se trajeron de Bayonne.'; end if;
      end loop;
      delete from bayonne where number = d.number;
      insert into bayonne(number, item_id, name, qty)
        select d.number, y->>'item_id', (select max(l.name) from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id and l.item_id = y->>'item_id'), (y->>'qty')::numeric
        from jsonb_array_elements(p->'bayonne') y;
    end if;

    -- Dejar en espera: no crea marca, nada cuenta como salido.
$b$);
select pg_temp.parche('public.audit_simple(text,jsonb)', $a$      -- La espera vuelve a como estaba.$a$, $b$      if v_prep.estado is distinct from 'esperando' and g.resultado ? 'bayonne' then
        delete from bayonne where number = d.number;
        insert into bayonne select * from jsonb_populate_recordset(null::bayonne, g.resultado->'bayonne');
      end if;
      -- La espera vuelve a como estaba.$b$);

-- 4) Informe semanal: lo que Zoho restó de Irvington y salió de Bayonne. conteo_corrige = true: el ajuste del conteo oficial
--    ya lo devuelve, así que NO se le pide al jefe. false: hay que pedirle que sume esas cajas a Irvington.
select pg_temp.parche('public.audit_rev_informe(jsonb)', $a$  return jsonb_build_object(
$a$, $b$  return jsonb_build_object(
    'bayonne', (select coalesce(jsonb_agg(jsonb_build_object('number', z.number, 'party', d.party, 'item_id', z.item_id, 'name', z.name, 'qty', z.qty, 'at', z.at,
        'conteo_corrige', exists (select 1 from pi9.campaigns c where c.mode = 'official' and (c.status <> 'closed' or c.closed_at >=
            coalesce((select max(e.zoho_modified) from doc_events e where e.kind = 'inv' and e.number = z.number and e.item_id = z.item_id and e.delta < 0), now())))) order by z.number, z.name), '[]')
      from bayonne z left join docs d on d.kind = 'inv' and d.doc_id = num_live(z.number) where z.at >= a and z.at < b),
$b$);
