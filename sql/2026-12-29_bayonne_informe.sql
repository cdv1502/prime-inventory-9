-- Merge 3: página de stock para el manager de Bayonne, e informe semanal dentro de Audit.
-- Todo es NUEVO: 1 tabla, 7 funciones y 1 regla de fotos. Solo leen. No cambia ninguna función, conteo, marca ni factura que ya existe, y no escribe en Zoho.
-- Se aplica después de 2026-12-29_audit_pantallas.sql y ANTES de publicar la página.
-- Para quitarlo: drop policy "bayonne fotos read" on storage.objects; drop function public.bayonne_stock(), public.bayonne_foto(text), public.bayonne_entra(), public.audit_informe(jsonb), audit.bayonne_lista(), audit.zoho_dif(), audit.so_salio(text); drop table audit.bayonne_acceso;

-- ==== 1. Página de Bayonne ====
-- Quién puede entrar. NO es pi9.members: así este usuario no es de PI9 ni de Audit, y todas las funciones de esas apps lo rechazan.
create table if not exists audit.bayonne_acceso (
  user_id uuid primary key references auth.users(id) on delete cascade, nombre text not null, activo boolean not null default true, at timestamptz not null default now()
);
alter table audit.bayonne_acceso enable row level security;
revoke all on audit.bayonne_acceso from public, anon, authenticated;

create or replace function public.bayonne_entra() returns boolean language sql stable security definer set search_path to 'pg_temp' as $$
  select exists (select 1 from audit.bayonne_acceso a where a.user_id = auth.uid() and a.activo) or public.audit_is_owner()
$$;

-- Lo que ve: nombre, foto, «Hay» (nuestro stock menos lo apartado en órdenes en espera y lo facturado que falta preparar) y «En camino» (está en Zoho y no ha llegado).
-- ¿La orden de esta factura ya está marcada como que salió? Entonces nuestro stock ya la restó.
create or replace function audit.so_salio(p_refs text) returns boolean language sql stable set search_path to 'audit', 'pg_temp' as $$
  select exists (select 1 from regexp_matches(coalesce(p_refs, ''), 'SO-?0*(\d+)', 'gi') g join so_marca m on m.number = 'SO-' || lpad(g[1], 5, '0'))
$$;
create or replace function audit.bayonne_lista()
 returns table(name text, foto text, hay numeric, camino numeric)
 language sql stable set search_path to 'audit', 'pg_temp'
as $function$
  with s as materialized (select st.item_id, st.hay, st.base_at from stock() st),
  a as (
    select x.item_id, sum(x.q) q from (select y.item_id, y.qty q from apartado() y
      union all select l.item_id, l.qty from docs d join doc_lines l using (kind, doc_id) join s b on b.item_id = l.item_id
        where d.kind = 'inv' and coalesce(d.status, '') not in ('void', 'deleted') and d.doc_id = num_live(d.number)
          and not exists (select 1 from prep p where p.number = d.number and p.estado = 'esperando')
          and not exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = d.doc_id) and not so_salio(d.refs)
          and (num_pend(d.number) or (effect('inv', d.status, 1) <> 0 and coalesce((select max(e.zoho_modified) from doc_events e where e.kind = 'inv' and e.doc_id = d.doc_id and e.delta < 0), d.zoho_created) > b.base_at))) x group by 1),
  c as (select y->>'item_id' item_id, max(y->>'name') name, sum((y->>'falta')::numeric) q from llegadas() l, jsonb_array_elements(l.lineas) y group by 1),
  u as (select item_id from s union select item_id from c)
  select coalesce(i.name, c.name), f.base, greatest(coalesce(s.hay, 0) - coalesce(a.q, 0), 0), greatest(coalesce(c.q, 0), 0)
  from u left join s using (item_id) left join a using (item_id) left join c using (item_id)
    left join public.pwc_items i on i.zoho_id = u.item_id left join pi9.item_photo f on f.zoho_id = u.item_id
  where coalesce(i.name, c.name) is not null and coalesce(i.name, c.name) !~* '^(service|tax|eli)\M'
    and not exists (select 1 from v_ocultos o where o.item_id = u.item_id and o.motivo = 'administrativo')
    -- Inactivo en Zoho, o que ya no se va a pedir más: solo si queda algo.
    and (coalesce(s.hay, 0) > 0 or coalesce(c.q, 0) > 0
      or (i.zoho_status = 'active' and not exists (select 1 from v_ocultos o where o.item_id = u.item_id)))
$function$;

create or replace function public.bayonne_stock() returns jsonb language plpgsql stable security definer set search_path to 'audit', 'pg_temp' as $$
begin
  if not public.bayonne_entra() then raise exception 'SIN_ACCESO'; end if;
  return jsonb_build_object('at', now(), 'items', (select coalesce(jsonb_agg(jsonb_build_object('n', l.name, 'f', l.foto, 'h', l.hay, 'c', l.camino) order by l.name), '[]') from bayonne_lista() l));
end $$;

-- Fotos: solo las de productos (lista y grande). No las de productos nuevos, papeles ni nada más.
create or replace function public.bayonne_foto(p text) returns boolean language sql stable security definer set search_path to 'pg_temp' as $$
  select p ~ '-[tm]\.jpg$' and public.bayonne_entra() and exists (select 1 from pi9.item_photo f where f.base = left(p, length(p) - 6))
$$;
drop policy if exists "bayonne fotos read" on storage.objects;
create policy "bayonne fotos read" on storage.objects for select to authenticated using (bucket_id = 'pi9-fotos' and public.bayonne_foto(name));

-- ==== 2. Informe semanal ====
-- Cuánto debería decir Zoho según lo que pasó de verdad, y la diferencia. dif > 0: a Zoho le sobran cajas · dif < 0: le faltan.
-- Zoho debe = nuestro stock − facturado que no ha salido + salió y Zoho todavía no lo restó + Zoho ya lo sumó y no ha llegado − llegó y Zoho no lo ha sumado.
create or replace function audit.zoho_dif()
 returns table(item_id text, name text, zoho numeric, debe numeric, dif numeric, base_at timestamptz)
 language sql stable set search_path to 'audit', 'pg_temp'
as $function$
  with s as materialized (select st.item_id, st.hay, st.base_at, st.fuente from stock() st),
  -- Facturas vivas que Zoho ya restó, y su última marca.
  fx as materialized (select d.doc_id, d.number, coalesce(d.refs, '') refs, exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = d.doc_id) marcada, effect('inv', d.status, 1) <> 0 resta,
           (select max(e.zoho_modified) from doc_events e where e.kind = 'inv' and e.doc_id = d.doc_id and e.delta < 0) t, d.zoho_created
         from docs d where d.kind = 'inv' and coalesce(d.status, '') not in ('void', 'deleted') and d.doc_id = num_live(d.number)),
  refs as materialized (select f.doc_id, f.marcada, f.resta, 'SO-' || lpad(g[1], 5, '0') so from fx f, regexp_matches(f.refs, 'SO-?0*(\d+)', 'gi') g),
  -- Salió y Zoho no lo ha restado: órdenes marcadas sin factura que reste, y facturas marcadas que siguen en Draft.
  so as (select m.* from (select distinct on (number) * from so_marca order by number, id desc) m
         where not exists (select 1 from refs r where r.so = m.number and (r.marcada or r.resta))),
  dr as (select t.* from v_despacho_actual t join fx f on f.doc_id = t.doc_id where t.kind = 'inv' and not f.resta),
  nr as (
    select so.marked_at t, y->>'item_id' item_id, (y->>'salio')::numeric q from so, jsonb_array_elements(so.lineas) y
    union all select so.marked_at, e.item_id, e.qty from so join extras e on e.kind = 'so' and e.number = so.number and e.removed_at is null
    union all select dr.marked_at, z.i, z.q from dr, jsonb_array_elements(dr.lineas) y, lateral (values (y->>'item_id', (y->>'salio')::numeric), (nullif(y->>'cambio_item_id', ''), (y->>'cambio_qty')::numeric)) z(i, q)
    union all select dr.marked_at, e.item_id, e.qty from dr join extras e on e.removed_at is null and (e.number = dr.number or e.number in (select r.so from refs r where r.doc_id = dr.doc_id))
      where not exists (select 1 from jsonb_array_elements(dr.lineas) y where y->>'item_id' = e.item_id and ((y->>'facturado')::numeric > e.base_qty or (y->>'salio')::numeric > (y->>'facturado')::numeric))
    union all select dr.marked_at, b.item_id, -b.qty from dr join bayonne b on b.number = dr.number),
  -- Lo que llegó, según sus marcas, de compras que Zoho todavía no ha sumado.
  bi as materialized (select distinct 'po:' || upper(r.po) k from docs d join v_bill_recibo r on r.doc_id = d.doc_id where d.kind = 'bill' and effect('bill', d.status, 1) = 1 and r.po is not null
         union select 'bill:' || d.doc_id from docs d where d.kind = 'bill' and effect('bill', d.status, 1) = 1),
  ce as (select distinct on (c.k, c.item_id) c.k, c.item_id, c.t, c.q from compras_estado() c order by c.k, c.item_id, c.t desc),
  mv as ( -- solo cuenta lo que pasó después del punto de partida. Un recuento suelto no se aplicó en Zoho: ahí cuenta todo.
    select nr.item_id, nr.t, nr.q from nr
    union all select ce.item_id, ce.t, -ce.q from ce where not exists (select 1 from bi where bi.k = ce.k)
    union all select y->>'item_id', l.creada, (y->>'falta')::numeric from llegadas() l, jsonb_array_elements(l.lineas) y),
  a as (select s.item_id, sum(mv.q) q from mv join s using (item_id) where mv.t > s.base_at or s.fuente = 'recuento' group by 1),
  -- Zoho ya lo restó y sigue aquí: órdenes por preparar o en espera, y facturas nuevas sin marcar.
  p as (select l.item_id, sum(l.qty) q from fx f join doc_lines l on l.kind = 'inv' and l.doc_id = f.doc_id join s on s.item_id = l.item_id
        where f.resta and (num_pend(f.number) or (not f.marcada and not so_salio(f.refs) and coalesce(f.t, f.zoho_created) > s.base_at)) group by 1)
  select s.item_id, i.name, k.z, k.d, k.z - k.d, s.base_at
  from s join public.pwc_items i on i.zoho_id = s.item_id left join p on p.item_id = s.item_id left join a on a.item_id = s.item_id
  -- El stock de Zoho se lee cada media hora: se le suma lo que Zoho movió después de esa lectura.
  cross join lateral (select i.stock_on_hand + coalesce((select sum(e.delta) from doc_events e where e.item_id = s.item_id and e.zoho_modified > i.synced_at), 0) z, s.hay - coalesce(p.q, 0) + coalesce(a.q, 0) d) k
  -- Zoho acaba de cambiar y falta leer su documento: se compara en la próxima lectura.
  where k.z is not null and not exists (select 1 from public.pwc_history h where h.zoho_id = s.item_id and h.event = 'change' and h.observed_at > (select max(finished_at) from runs where fetched is not null))
$function$;

-- Lo que falta corregir en Zoho. Solo cantidades: sin dinero, precios ni pagos.
create or replace function public.audit_informe(p jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path to 'audit', 'pg_temp' as $$
declare v_dias int := least(greatest(coalesce((p->>'dias')::int, 7), 1), 60); res jsonb;
  desde constant date := '2026-12-21';  -- las facturas de antes ya se revisaron con Christian y no se vuelven a pedir
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;
  with z as materialized (select * from zoho_dif() x where not exists (select 1 from v_ocultos o where o.item_id = x.item_id and o.motivo = 'administrativo') and x.name !~* '^(service|tax|eli)\M'),
  -- Facturas: lo que él confirmó contra lo que dice Zoho ahora. Si el stock ya quedó bien (ajuste o conteo), no se pide.
  f0 as (select f.number, f.item_id, f.name, d.doc_id, d.party, d.status, effect('inv', d.status, 1) = 0 draft, f.decided_qty debe, coalesce((select sum(l.qty) from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id and l.item_id = f.item_id), 0) ahora,
           nullif(substring(f.nota from 'en lugar de (.+)$'), '') en_lugar, coalesce(salio_at(d.doc_id), f.decided_at) salio
         from rev_diffs f join docs d on d.kind = 'inv' and d.doc_id = num_live(f.number)
         where f.decision in ('aceptada', 'modificada') and f.decided_qty is not null and f.directo_po is null and d.doc_date >= desde
           and coalesce(d.status, '') not in ('void', 'deleted') and not num_pend(f.number)),
  f1 as (select f0.*, f0.status in ('paid', 'partially_paid') pagada from f0 left join z using (item_id) where f0.ahora <> f0.debe and (f0.draft or sign(z.dif) = sign(f0.debe - f0.ahora))),
  -- Bill con cajas de más, o con otro producto. Lo que falta sale en «no ha llegado».
  c1 as (select v.number, v.item_id, v.name, v.zoho_qty ahora, v.salio debe, v.party from v_despacho_vs_zoho v join docs d using (kind, doc_id) join z on z.item_id = v.item_id
         where v.kind = 'bill' and v.salio > v.zoho_qty and z.dif < 0 and d.doc_date >= desde and effect('bill', d.status, 1) = 1),
  ya as (select item_id from f1 union select item_id from c1),
  -- Solo stock: factura cerrada, cajas de Bayonne y productos que contó esta semana.
  s1 as (
    select f1.item_id, f1.name, f1.ahora - f1.debe cambio, 'factura' motivo, f1.number, f1.salio at, null::numeric contado from f1 where pagada and not draft
    union all select b.item_id, z.name, least(b.qty, -z.dif), 'bayonne', b.number, b.at, null from bayonne b join z on z.item_id = b.item_id and z.dif < 0 and b.at > z.base_at
      join docs d on d.kind = 'inv' and d.doc_id = num_live(b.number) and effect('inv', d.status, 1) <> 0 where b.item_id not in (select item_id from ya)
    union all select c.item_id, z.name, -z.dif, 'contado', null, c.cerrado_at, c.contado from (select distinct on (item_id) * from por_contar where cerrado_at >= now() - make_interval(days => v_dias) order by item_id, cerrado_at desc) c
      join z on z.item_id = c.item_id and z.dif <> 0 where c.item_id not in (select item_id from ya) and c.item_id not in (select b.item_id from bayonne b join z z2 on z2.item_id = b.item_id where b.at > z2.base_at))
  select jsonb_build_object('at', now(), 'zoho_at', (select max(synced_at) from public.pwc_items),
    'facturas', (select coalesce(jsonb_agg(y order by y->>'number'), '[]') from (select jsonb_build_object('number', number, 'party', max(party), 'draft', bool_or(draft), 'salio', min(salio),
        'lineas', jsonb_agg(jsonb_build_object('item_id', item_id, 'name', name, 'ahora', ahora, 'debe', debe, 'en_lugar', en_lugar) order by debe, name)) y from f1 where draft or not pagada group by number) q),
    'compras', (select coalesce(jsonb_agg(y order by y->>'number'), '[]') from (select jsonb_build_object('number', number, 'party', max(party), 'lineas', jsonb_agg(jsonb_build_object('item_id', item_id, 'name', name, 'ahora', ahora, 'debe', debe) order by name)) y from c1 group by number) q),
    'stock', (select coalesce(jsonb_agg(to_jsonb(s1) order by s1.name), '[]') from s1),
    'no_llego', (select coalesce(jsonb_agg(jsonb_build_object('number', l.number, 'po', l.po, 'vendor', l.vendor, 'dias', (now() at time zone 'America/New_York')::date - (l.creada at time zone 'America/New_York')::date,
        'lineas', (select jsonb_agg(jsonb_build_object('item_id', y->>'item_id', 'name', y->>'name', 'falta', y->'falta') order by y->>'name') from jsonb_array_elements(l.lineas) y)) order by l.creada), '[]') from llegadas() l),
    -- Zoho no cuadra y Audit no sabe por qué. Solo lo ve Christian; él decide si va.
    'raras', (select coalesce(jsonb_agg(jsonb_build_object('item_id', z.item_id, 'name', z.name, 'zoho', z.zoho, 'debe', z.debe, 'cambio', -z.dif) order by abs(z.dif) desc, z.name), '[]') from z
        where z.dif <> 0 and z.item_id not in (select item_id from ya) and z.item_id not in (select item_id from s1))) into res;
  return res;
end $$;

revoke all on function audit.bayonne_lista(), audit.zoho_dif(), audit.so_salio(text) from public, anon, authenticated;
revoke all on function public.bayonne_entra(), public.bayonne_stock(), public.bayonne_foto(text), public.audit_informe(jsonb) from public, anon;
grant execute on function public.bayonne_entra(), public.bayonne_stock(), public.bayonne_foto(text), public.audit_informe(jsonb) to authenticated;
