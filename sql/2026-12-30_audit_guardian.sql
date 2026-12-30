-- Audit · Guardián de Zoho: revisa lo que el jefe mueve en Zoho y enseña solo lo raro; resumen del día; y una foto del inventario cada noche.
-- Todo es NUEVO: 4 tablas, 5 funciones y 3 tareas. No cambia ninguna función, conteo, marca ni factura que ya existe, y no escribe en Zoho.
-- Se aplica al final, y ANTES de publicar la página.
-- Para quitarlo: select cron.unschedule('pwc-zoho-noche'), cron.unschedule('audit-foto-noche'), cron.unschedule('audit-guardian'); y borrar public.audit_guardian y audit.guardian_*; las tablas pueden quedarse.

-- «Ya lo sé»: ese aviso no vuelve a salir, a menos que cambie (la clave lleva las cantidades).
create table if not exists audit.guardian_visto (
  clave text primary key, at timestamptz not null default now(), by_user uuid default auth.uid()
);
-- Foto de cada noche. foto_stock guarda un producto solo cuando algo suyo cambió: su estado una noche es su última fila hasta ese día.
create table if not exists audit.foto_noche (
  dia date primary key, at timestamptz not null default now(), stock_at timestamptz, docs_at timestamptz, productos int not null, no_cuadran int not null
);
create table if not exists audit.foto_stock (
  dia date not null, item_id text not null, name text, hay numeric, debe numeric, zoho numeric, primary key (item_id, dia)
);
-- Lo último que revisó, para que Hoy abra rápido (revisar todo tarda unos 5 segundos).
create table if not exists audit.guardian_ultimo (id int primary key default 1 check (id = 1), at timestamptz not null, res jsonb not null);
alter table audit.guardian_ultimo enable row level security;
alter table audit.guardian_visto enable row level security;
alter table audit.foto_noche enable row level security;
alter table audit.foto_stock enable row level security;
revoke all on audit.guardian_ultimo, audit.guardian_visto, audit.foto_noche, audit.foto_stock from anon, authenticated;

-- Desde cuándo mira: el jefe aplicó los dos ajustes del conteo 2026. Con otro conteo oficial se cambia aquí.
create or replace function audit.guardian_desde() returns timestamptz language sql immutable as $$ select '2026-12-29 19:11+00'::timestamptz $$;

-- Lo raro que sigue abierto. dif = cuántas cajas tiene Zoho de más (+) o de menos (−). Si Zoho ya quedó bien, no sale.
create or replace function audit.guardian_casos()
 returns table(clave text, tipo text, kind text, doc_id text, number text, party text, cuando timestamptz, lineas jsonb, extra jsonb)
 language sql stable set search_path to 'audit', 'pg_temp'
as $function$
  with corte as (select guardian_desde() t),
  adm as materialized (select o.item_id from v_ocultos o where o.motivo = 'administrativo' union select i.zoho_id from public.pwc_items i where i.name ~* '^(service|tax|eli)\M'),
  z0 as materialized (select * from zoho_dif()),
  z as materialized (select * from z0 where not exists (select 1 from adm where adm.item_id = z0.item_id)),
  ult as (select max(finished_at) t from runs where fetched is not null),
  -- Zoho acaba de cambiar y falta leer su documento: todavía no se juzga.
  fresco as materialized (select distinct h.zoho_id item_id from public.pwc_history h where h.event = 'change' and h.observed_at > (select t from ult)),
  viva as materialized (select d.* from docs d where d.kind = 'inv' and effect('inv', d.status, 1) <> 0 and d.doc_id = num_live(d.number) and not num_pend(d.number)),
  -- Órdenes marcadas cuya factura todavía no tiene su propia marca.
  so as materialized (select m.number orden, m.customer, m.lineas, m.marked_at t, m.aplicado_inv, viva.doc_id, viva.number from (select distinct on (number) * from so_marca order by number, id desc) m left join viva on viva.number = m.aplicado_inv
    where m.aplicado_inv is null or not exists (select 1 from dispatch t where t.kind = 'inv' and t.number = m.aplicado_inv)),
  -- 1) La factura no dice lo que él marcó. Si es de antes del conteo, solo cuenta cuando explica justo la diferencia.
  m1 as (select v.doc_id, v.item_id, v.name, v.zoho_qty zoho, v.salio real, v.salio - v.zoho_qty dif, z.dif zdif, 'marca' motivo, greatest(v.marked_at, v.zoho_modified) t
    from v_despacho_vs_zoho v join viva using (doc_id) left join z on z.item_id = v.item_id
    where v.kind = 'inv' and v.zoho_qty <> v.salio and not exists (select 1 from adm where adm.item_id = v.item_id) and not exists (select 1 from fresco f where f.item_id = v.item_id)
      and case when z.item_id is null then greatest(v.marked_at, v.zoho_modified) > (select t from corte) else sign(z.dif) = sign(v.salio - v.zoho_qty) and (greatest(v.marked_at, v.zoho_modified) > z.base_at or z.dif = v.salio - v.zoho_qty) end
    -- Todavía sin marca propia («Para revisar»), pero la orden sí estaba marcada: se compara con esa marca.
    union all
    select so.doc_id, x.item_id, x.name, x.zoho, x.real, x.real - x.zoho, z.dif, 'marca', so.t
    from so, lateral (select coalesce(l.item_id, y.e->>'item_id') item_id, coalesce(l.name, y.e->>'name') name, coalesce(l.qty, 0) zoho, coalesce((y.e->>'salio')::numeric, 0) real
        from (select * from doc_lines where kind = 'inv' and doc_id = so.doc_id) l full join (select e from jsonb_array_elements(so.lineas) e) y on y.e->>'item_id' = l.item_id) x
      join z on z.item_id = x.item_id and sign(z.dif) = sign(x.real - x.zoho)
    where x.zoho <> x.real and not exists (select 1 from fresco f where f.item_id = x.item_id) and not exists (select 1 from extras e where e.removed_at is null and e.item_id = x.item_id and e.number in (so.orden, so.number))),
  -- 2) Lo que agregó a mano y no está en la factura.
  m2 as (select viva.doc_id, e.item_id, max(e.name) n, max(e.en_factura) zoho, max(e.base_qty) + sum(e.qty) real, max(e.base_qty) + sum(e.qty) - max(e.en_factura) dif, max(z.dif) zdif, 'agregado' motivo, max(e.created_at) t
    from v_extras e join viva on viva.number = e.factura left join z on z.item_id = e.item_id
    where not e.en_zoho and not exists (select 1 from m1 where m1.doc_id = viva.doc_id and m1.item_id = e.item_id) and not exists (select 1 from adm where adm.item_id = e.item_id)
      and not exists (select 1 from fresco f where f.item_id = e.item_id) and case when z.item_id is null then e.created_at > (select t from corte) else z.dif > 0 and (e.created_at > z.base_at or z.dif = e.base_qty + e.qty - e.en_factura) end
    group by 1, 2),
  -- 3) Se trajo de Bayonne y Zoho lo restó de aquí.
  m3 as (select viva.doc_id, b.item_id, z.name, 0::numeric, 0::numeric, -least(b.qty, -z.dif), z.dif, 'bayonne', b.at from bayonne b join viva on viva.number = b.number join z on z.item_id = b.item_id and z.dif < 0 and b.at > z.base_at
    where not exists (select 1 from m1 where m1.doc_id = viva.doc_id and m1.item_id = b.item_id)),
  mi as (select * from m1 union all select * from m2 where dif > 0 union all select * from m3),
  -- 4) El Bill trae menos de lo que él recibió. (Si trae más, ya sale en «En Zoho pero no ha llegado».)
  re as (select distinct upper(po_number) po from po_recibo),
  bk as materialized (select d.*, upper(r.po) po, case when re.po is null then 'bill:' || d.doc_id else 'po:' || re.po end k from docs d left join v_bill_recibo r on r.doc_id = d.doc_id left join re on re.po = upper(r.po) where d.kind = 'bill' and effect('bill', d.status, 1) = 1),
  ce as materialized (select distinct on (c.k, c.item_id) c.k, c.item_id, c.t, c.q from compras_estado() c order by c.k, c.item_id, c.t desc),
  bl as (select bk.k, l.item_id, sum(l.qty) q from bk join doc_lines l on l.kind = 'bill' and l.doc_id = bk.doc_id group by 1, 2),
  bm as (select (select min(bk.doc_id) from bk where bk.k = ce.k) doc_id, ce.item_id, z.name, coalesce(bl.q, 0) zoho, ce.q real, coalesce(bl.q, 0) - ce.q dif, z.dif zdif, 'bill_menos' motivo, ce.t
    from ce join z on z.item_id = ce.item_id and z.dif < 0 left join bl on bl.k = ce.k and bl.item_id = ce.item_id where ce.q > coalesce(bl.q, 0) and exists (select 1 from bk where bk.k = ce.k)),
  ml as (select 'inv' kind, mi.* from mi union all select 'bill', bm.* from bm),
  c_marca as (select ml.kind, ml.doc_id, max(ml.t) t, jsonb_agg(jsonb_build_object('item_id', ml.item_id, 'name', ml.name, 'zoho', ml.zoho, 'real', ml.real, 'dif', ml.dif, 'motivo', ml.motivo) order by ml.name) l from ml group by 1, 2),
  -- 5) Una compra que vuelve a sumar justo lo que acaba de salir, y él no ha dicho que llegó.
  sa as materialized (
    select x.number, x.party, x.t, x.item_id, sum(x.q) q from (
      select a.number, d.party, coalesce(salio_at(a.doc_id), a.marked_at) t, y->>'item_id' item_id, (y->>'salio')::numeric q from v_despacho_actual a join docs d on d.kind = 'inv' and d.doc_id = a.doc_id and coalesce(d.status, '') not in ('void', 'deleted'), jsonb_array_elements(a.lineas) y where a.kind = 'inv'
      union all select b.number, d.party, coalesce(salio_at(d.doc_id), b.at), b.item_id, -b.qty from bayonne b join docs d on d.kind = 'inv' and d.doc_id = num_live(b.number)
      union all select d.number, d.party, coalesce(salio_at(d.doc_id), v.decided_at), v.item_id, -v.qty from directo v join docs d on d.kind = 'inv' and d.doc_id = num_live(v.inv_number) where v.estado = 'si'
      union all select coalesce(so.aplicado_inv, so.orden), so.customer, so.t, y->>'item_id', (y->>'salio')::numeric from so, jsonb_array_elements(so.lineas) y) x
    where x.item_id is not null group by 1, 2, 3, 4 having sum(x.q) > 0),
  sn as (select number, count(*) n from sa group by 1),
  bn as (select bk.* from bk where coalesce(bk.zoho_created, bk.zoho_modified) > (select t from corte)
      and not exists (select 1 from ce where ce.k = bk.k and ce.q > 0) and not exists (select 1 from directo v where v.bill_doc_id = bk.doc_id and v.estado = 'si') and not exists (select 1 from fue_directo f where f.bill_doc_id = bk.doc_id and f.deshecho_at is null)),
  bq as (select bn.doc_id, sa.number, sa.party, count(*) n, max(abs(extract(epoch from coalesce(bn.zoho_created, bn.zoho_modified) - sa.t))) seg, jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', l.name, 'dif', l.qty) order by l.name) l, sum(l.qty) cajas
    from bn join doc_lines l on l.kind = 'bill' and l.doc_id = bn.doc_id join sa on sa.item_id = l.item_id and sa.q = l.qty where abs(extract(epoch from coalesce(bn.zoho_created, bn.zoho_modified) - sa.t)) < 10 * 86400 group by 1, 2, 3),
  bd as (select distinct on (bq.doc_id) bq.* from bq join sn using (number) where (sn.n >= 3 and bq.n >= 3 and bq.n >= 0.8 * sn.n) or (sn.n < 3 and bq.n = sn.n and bq.seg < 86400) order by bq.doc_id, bq.n desc, bq.seg),
  -- 6) Un ajuste que no es de PI9 y que no dejó bien el producto; o uno de PI9 subido dos veces.
  aj as (select d.doc_id, d.number, d.party, d.zoho_modified t, d.number ~* 'PI9' and not exists (select 1 from docs o where o.kind = 'adj' and o.status = 'adjusted' and o.number = d.number and o.doc_id <> d.doc_id) nuestro
    from docs d where d.kind = 'adj' and d.status = 'adjusted' and d.zoho_modified > (select t from corte)),
  ajl as (select aj.doc_id, l.item_id, l.name, l.qty dif from aj join doc_lines l on l.kind = 'adj' and l.doc_id = aj.doc_id left join z on z.item_id = l.item_id
    where not aj.nuestro and l.qty <> 0 and z.dif is distinct from 0 and not exists (select 1 from adm where adm.item_id = l.item_id) and not exists (select 1 from fresco f where f.item_id = l.item_id)),
  -- 7) Borró una factura que sí salió.
  bo as (select d.doc_id, d.number, d.party, y->>'item_id' item_id, z.name, (y->>'salio')::numeric dif, (select max(e.observed_at) from doc_events e where e.kind = 'inv' and e.doc_id = d.doc_id) t
    from docs d join v_despacho_actual a on a.kind = 'inv' and a.doc_id = d.doc_id, jsonb_array_elements(a.lineas) y join z on z.item_id = y->>'item_id' and z.dif > 0
    where d.kind = 'inv' and d.status in ('void', 'deleted') and (y->>'salio')::numeric > 0 and not exists (select 1 from docs o where o.kind = 'inv' and o.number = d.number and coalesce(o.status, '') not in ('void', 'deleted'))
      and exists (select 1 from doc_events e where e.kind = 'inv' and e.doc_id = d.doc_id and e.observed_at > (select t from corte) and e.new_status in ('void', 'deleted'))),
  -- 8) Zoho cambió y ningún documento lo explica.
  su as (select v.item_id, max(coalesce(z.name, v.name)) n, sum(v.sin_explicar) dif, max(v.observed_at) t from v_movimientos v left join z on z.item_id = v.item_id
    where v.observed_at > (select t from corte) and v.observed_at <= (select t from ult) and v.sin_explicar <> 0 and z.dif is distinct from 0
      and not exists (select 1 from adm where adm.item_id = v.item_id) and not exists (select 1 from fresco f where f.item_id = v.item_id) group by 1 having sum(v.sin_explicar) <> 0),
  -- 9) Nombre cambiado (sin contar mayúsculas, espacios ni signos), o producto apagado que todavía tiene cajas.
  hi as materialized (select h.zoho_id, h.observed_at t, h.before_row->>'name' a, h.after_row->>'name' d, h.after_row->>'zoho_status' s, h.status_changed from public.pwc_history h where h.event = 'change' and h.observed_at > (select t from corte)
      and (h.before_row->>'name' is distinct from h.after_row->>'name' or h.status_changed) and not exists (select 1 from adm where adm.item_id = h.zoho_id)),
  nm as (select hi.zoho_id item_id, (array_agg(hi.a order by hi.t))[1] a, (array_agg(hi.d order by hi.t desc))[1] d, max(hi.t) t from hi where hi.a is distinct from hi.d and not exists (select 1 from nuevo_zoho n where n.zoho_id = hi.zoho_id) group by 1),
  ap as (select hi.zoho_id item_id, max(hi.t) t from hi join public.pwc_items i on i.zoho_id = hi.zoho_id and i.zoho_status = 'inactive' where hi.status_changed group by 1),
  -- 10) Dos facturas iguales al mismo cliente en menos de un día. Si él marcó las dos, son de verdad.
  dn as (select v.*, (select count(*) from doc_lines l where l.kind = 'inv' and l.doc_id = v.doc_id) n, exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = v.doc_id) m from viva v where v.zoho_created > (select t from corte)),
  du as (select b.doc_id, b.number, b.party, a.number otra, b.zoho_created t, jsonb_agg(jsonb_build_object('item_id', lb.item_id, 'name', lb.name, 'dif', -lb.qty) order by lb.name) l
    from dn a join dn b on b.party = a.party and b.number <> a.number and (b.zoho_created, b.doc_id) > (a.zoho_created, a.doc_id) and b.zoho_created - a.zoho_created < interval '1 day' and not (a.m and b.m)
      join doc_lines la on la.kind = 'inv' and la.doc_id = a.doc_id join doc_lines lb on lb.kind = 'inv' and lb.doc_id = b.doc_id and lb.item_id = la.item_id and lb.qty = la.qty
    group by 1, 2, 3, 4, 5, a.n, b.n having count(*) = least(a.n, b.n)),
  -- 11) No cuadra y nada de lo de arriba lo explica entero.
  xp as (select ml.item_id, sum(sign(ml.dif) * least(abs(ml.dif), abs(ml.zdif))) q from ml where ml.zdif is not null group by 1),
  nc as (select z.item_id, z.name, z.zoho, z.debe, z.dif - coalesce(xp.q, 0) dif from z left join xp using (item_id) where z.dif <> 0 and z.dif <> coalesce(xp.q, 0)
      and not exists (select 1 from ajl where ajl.item_id = z.item_id) and not exists (select 1 from bo where bo.item_id = z.item_id) and not exists (select 1 from su where su.item_id = z.item_id)),
  -- Desde qué noche está mal, según las fotos. Si ya estaba mal en la primera foto, no se sabe.
  fo as (select nc.item_id, (select max(f.dia) from foto_stock f where f.item_id = nc.item_id and f.zoho = f.debe) bien from nc),
  -- 12) Menos de cero, en un producto del que no tenemos un conteo.
  ne as (select v.item_id, v.producto n, v.cantidad q, v.cuando t from v_alertas_visibles v where v.tipo = 'negativo' and not exists (select 1 from z0 where z0.item_id = v.item_id) and not exists (select 1 from adm where adm.item_id = v.item_id) and not exists (select 1 from fresco f where f.item_id = v.item_id)),
  todo as (
    select 'marca' tipo, c.kind, c.doc_id, d.number, d.party, c.t, c.l, case when c.kind = 'bill' then jsonb_build_object('po', (select r.po from v_bill_recibo r where r.doc_id = c.doc_id)) end x from c_marca c join docs d on d.kind = c.kind and d.doc_id = c.doc_id
    union all select 'repite', 'bill', bd.doc_id, bk.number, bk.party, coalesce(bk.zoho_created, bk.zoho_modified), bd.l, jsonb_build_object('po', bk.po, 'inv', bd.number, 'cliente', bd.party, 'cajas', bd.cajas,
        'otros', (select coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', l.name, 'dif', l.qty) order by l.name), '[]') from doc_lines l where l.kind = 'bill' and l.doc_id = bd.doc_id and not exists (select 1 from adm where adm.item_id = l.item_id)
          and not exists (select 1 from jsonb_array_elements(bd.l) y where y->>'item_id' = l.item_id))) from bd join bk on bk.doc_id = bd.doc_id
    union all select 'ajuste', 'adj', aj.doc_id, aj.number, aj.party, aj.t, (select jsonb_agg(jsonb_build_object('item_id', x.item_id, 'name', x.name, 'dif', x.dif) order by x.name) from ajl x where x.doc_id = aj.doc_id), null from aj where exists (select 1 from ajl x where x.doc_id = aj.doc_id)
    union all select 'borrada', 'inv', bo.doc_id, bo.number, bo.party, max(bo.t), jsonb_agg(jsonb_build_object('item_id', bo.item_id, 'name', bo.name, 'dif', bo.dif) order by bo.name), null from bo group by 3, 4, 5
    union all select 'suelto', null, su.item_id, null, null, su.t, jsonb_build_array(jsonb_build_object('item_id', su.item_id, 'name', su.n, 'dif', su.dif)), null from su
    union all select 'nombre', null, nm.item_id, null, null, nm.t, jsonb_build_array(jsonb_build_object('item_id', nm.item_id, 'name', nm.d, 'antes', nm.a)), null from nm where upper(regexp_replace(nm.a, '[^[:alnum:]]', '', 'g')) is distinct from upper(regexp_replace(nm.d, '[^[:alnum:]]', '', 'g'))
    union all select 'apagado', null, ap.item_id, null, null, ap.t, jsonb_build_array(jsonb_build_object('item_id', ap.item_id, 'name', z.name, 'hay', z.debe)), null from ap join z on z.item_id = ap.item_id and z.debe > 0
    union all select 'doble', 'inv', du.doc_id, du.number, du.party, du.t, du.l, jsonb_build_object('otra', du.otra) from du
    union all select 'producto', null, nc.item_id, null, null, null, jsonb_build_array(jsonb_build_object('item_id', nc.item_id, 'name', nc.name, 'dif', nc.dif, 'zoho', nc.zoho, 'debe', nc.debe, 'bien', fo.bien)), null from nc join fo using (item_id)
    union all select 'negativo', null, ne.item_id, null, null, ne.t, jsonb_build_array(jsonb_build_object('item_id', ne.item_id, 'name', ne.n, 'dif', ne.q)), null from ne)
  -- La clave lleva solo producto y cantidades: si algo cambia, el aviso vuelve a salir.
  select t.tipo || ':' || coalesce(t.kind || ':', '') || t.doc_id || ':' || md5(coalesce((select string_agg(concat_ws('/', y->>'item_id', trim_scale((y->>'dif')::numeric), y->>'antes', case when t.tipo = 'nombre' then y->>'name' end), ',' order by y->>'item_id') from jsonb_array_elements(t.l) y), '') || coalesce(t.x->>'inv', t.x->>'otra', '')),
    t.tipo, t.kind, t.doc_id, t.number, t.party, t.t, t.l, t.x from todo t
$function$;

-- La foto: nuestro stock, lo que Zoho debe decir y lo que Zoho dice. Una por noche; si se repite, vale la última.
create or replace function audit.guardian_foto()
 returns int language plpgsql security definer set search_path to 'audit', 'pg_temp'
as $function$
declare v_dia date := (now() at time zone 'America/New_York')::date; n int; malos int;
begin
  create temp table if not exists _foto(item_id text, name text, hay numeric, debe numeric, zoho numeric) on commit drop;
  truncate _foto;
  insert into _foto select z.item_id, z.name, s.hay, z.debe, z.zoho from zoho_dif() z join stock() s using (item_id);
  select count(*), count(*) filter (where f.zoho <> f.debe and not exists (select 1 from v_ocultos o where o.item_id = f.item_id and o.motivo = 'administrativo') and f.name !~* '^(service|tax|eli)\M') into n, malos from _foto f;
  if n = 0 then return 0; end if;
  delete from foto_stock where dia = v_dia;
  insert into foto_stock(dia, item_id, name, hay, debe, zoho)
    select v_dia, f.* from _foto f left join lateral (select x.name, x.hay, x.debe, x.zoho from foto_stock x where x.item_id = f.item_id and x.dia < v_dia order by x.dia desc limit 1) u on true
    where (u.name, u.hay, u.debe, u.zoho) is distinct from (f.name, f.hay, f.debe, f.zoho);
  insert into foto_noche(dia, at, stock_at, docs_at, productos, no_cuadran)
    values (v_dia, now(), (select max(synced_at) from public.pwc_items), (select max(finished_at) from runs where fetched is not null), n, malos)
    on conflict (dia) do update set at = excluded.at, stock_at = excluded.stock_at, docs_at = excluded.docs_at, productos = excluded.productos, no_cuadran = excluded.no_cuadran;
  return n;
end $function$;

-- Revisa todo y guarda el resultado. La usan la página y la tarea de cada 15 minutos. Los avisos de «Ya lo sé» se quitan al enseñarlos.
create or replace function audit.guardian_revisa()
 returns jsonb language plpgsql security definer set search_path to 'audit', 'pg_temp'
as $function$
declare res jsonb; hoy date := (now() at time zone 'America/New_York')::date; ini date;
begin
  -- Desde el último día (antes de hoy) en que el jefe movió algo.
    select coalesce(max((e.zoho_modified at time zone 'America/New_York')::date), hoy) into ini from doc_events e where e.delta <> 0 and e.kind in ('inv', 'bill', 'adj') and e.zoho_modified > guardian_desde() and (e.zoho_modified at time zone 'America/New_York')::date < hoy;
    with ca as materialized (select * from guardian_casos()),
    adm as materialized (select o.item_id from v_ocultos o where o.motivo = 'administrativo' union select i.zoho_id from public.pwc_items i where i.name ~* '^(service|tax|eli)\M'),
    ev as (select e.kind, e.doc_id, max(e.zoho_modified) t, sum(e.delta) cajas, count(distinct e.item_id) prods from doc_events e
      where e.delta <> 0 and e.kind in ('inv', 'bill', 'adj') and e.zoho_modified > guardian_desde() and (e.zoho_modified at time zone 'America/New_York')::date >= ini and not exists (select 1 from adm where adm.item_id = e.item_id) group by 1, 2),
    ll as materialized (select l.doc_id, l.number, l.k from llegadas() l),
    mo as (select ev.*, d.number, d.party, d.status, r.po,
        case when exists (select 1 from ca where ca.kind = ev.kind and ca.doc_id = ev.doc_id) then 'raro'
          when d.status in ('void', 'deleted') then 'bien'
          when ev.kind = 'inv' and effect('inv', d.status, 1) <> 0 and (num_pend(d.number) or (not exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = d.doc_id) and not so_salio(d.refs))) then 'falta'
          when ev.kind = 'bill' and exists (select 1 from ll where ll.doc_id = d.doc_id or ll.k = 'po:' || upper(r.po)) then 'falta' else 'bien' end v
      from ev join docs d using (kind, doc_id) left join v_bill_recibo r on ev.kind = 'bill' and r.doc_id = d.doc_id)
    select jsonb_build_object('desde', ini, 'hoy', hoy, 'stock_at', (select max(synced_at) from public.pwc_items), 'docs_at', (select max(finished_at) from runs where fetched is not null),
      'movs', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'doc_id', doc_id, 'number', number, 'po', po, 'party', party, 'borrada', status in ('void', 'deleted'), 't', t, 'cajas', cajas, 'prods', prods, 'v', v) order by t desc), '[]') from mo),
      'casos', (select coalesce(jsonb_agg(to_jsonb(ca) order by ca.cuando desc nulls last, abs((ca.lineas->0->>'dif')::numeric) desc nulls last, ca.clave), '[]') from ca),
      'draft', (select coalesce(jsonb_agg(jsonb_build_object('number', d.number, 'party', d.party, 'dias', hoy - d.doc_date) order by d.doc_date), '[]') from docs d where d.kind = 'inv' and d.status = 'draft' and d.doc_date < hoy - 1),
      'noche', (select to_jsonb(f) from foto_noche f order by f.dia desc limit 1)) into res;
  res := res || jsonb_build_object('at', now());
  insert into guardian_ultimo(id, at, res) values (1, now(), res) on conflict (id) do update set at = excluded.at, res = excluded.res;
  return res;
end $function$;

-- Lo que usa la página de Audit. Solo el titular.
create or replace function public.audit_guardian(op text, p jsonb default '{}'::jsonb)
 returns jsonb
 language plpgsql security definer set search_path to 'audit', 'pg_temp'
as $function$
declare res jsonb; v_dia date;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;

  -- ver = revisa ahora. resumen = lo último que revisó.
  if op in ('ver', 'resumen') then
    if op = 'ver' then res := guardian_revisa(); else select u.res into res from guardian_ultimo u; end if;
    if res is null then return null; end if;
    return res || (select jsonb_build_object('casos', coalesce(jsonb_agg(x order by o) filter (where v.clave is null), '[]'), 'vistos', coalesce(jsonb_agg(x order by o) filter (where v.clave is not null), '[]'))
      from jsonb_array_elements(res->'casos') with ordinality c(x, o) left join guardian_visto v on v.clave = x->>'clave');

  -- «Ya lo sé» y «Volver a avisar».
  elsif op = 'visto' then
    if coalesce((p->>'quitar')::boolean, false) then delete from guardian_visto g where g.clave in (select jsonb_array_elements_text(p->'claves'));
    else insert into guardian_visto(clave) select distinct left(x, 300) from jsonb_array_elements_text(p->'claves') x on conflict do nothing; end if;
    return jsonb_build_object('ok', true);

  elsif op = 'fotos' then
    return (select coalesce(jsonb_agg(to_jsonb(f) order by f.dia desc), '[]') from (select * from foto_noche order by dia desc limit 60) f);

  -- Una noche: lo que no cuadraba, o los productos que busca.
  elsif op = 'foto' then
    v_dia := (p->>'dia')::date;
    return (select jsonb_build_object('noche', (select to_jsonb(f) from foto_noche f where f.dia = v_dia), 'lineas', (select coalesce(jsonb_agg(to_jsonb(y) order by y.name), '[]') from (
      select x.* from (select distinct on (f.item_id) f.item_id, f.name, f.hay, f.debe, f.zoho from foto_stock f where f.dia <= v_dia order by f.item_id, f.dia desc) x
      where case when btrim(coalesce(p->>'q', '')) = '' then x.zoho <> x.debe and x.name !~* '^(service|tax|eli)\M' and not exists (select 1 from v_ocultos o where o.item_id = x.item_id and o.motivo = 'administrativo')
        else not exists (select 1 from regexp_split_to_table(lower(btrim(p->>'q')), '\s+') w where strpos(lower(x.name), w) = 0) end order by x.name limit 200) y)));
  end if;
  raise exception 'op';
end $function$;

revoke all on function audit.guardian_desde(), audit.guardian_casos(), audit.guardian_foto(), audit.guardian_revisa() from public, anon, authenticated;
revoke all on function public.audit_guardian(text, jsonb) from public, anon;
grant execute on function public.audit_guardian(text, jsonb) to authenticated;

-- 10:02 PM: una lectura más del stock (19 llamadas a Zoho), porque el jefe trabaja después de las 5:30 PM. A las 10:10 Audit ya lee las facturas. 10:25 PM: la foto.
-- La hora es la de New Jersey: se programa a las 2 y a las 3 UTC, y solo trabaja la que cae a las 10 PM.
do $do$ begin
  if to_regnamespace('cron') is null then return; end if;
  perform cron.schedule('pwc-zoho-noche', '2 2,3 * * *', $c$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='pwc_url') || '/functions/v1/zoho-items',
    headers := jsonb_build_object('Content-Type','application/json',
      'Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='pwc_anon'),
      'x-pwc-key', (select decrypted_secret from vault.decrypted_secrets where name='pwc_key')),
    body := '{"mode":"sync"}'::jsonb, timeout_milliseconds := 60000)
  where extract(hour from now() at time zone 'America/New_York') = 22;
  $c$);
  perform cron.schedule('audit-foto-noche', '25 2,3 * * *', $c$select audit.guardian_foto() where extract(hour from now() at time zone 'America/New_York') = 22$c$);
  -- Unos minutos después de cada lectura de documentos (10, 25, 40, 55), solo si hubo una nueva.
  perform cron.schedule('audit-guardian', '13,28,43,58 * * * *', $c$select audit.guardian_revisa() where (select max(finished_at) from audit.runs where fetched is not null) > coalesce((select at from audit.guardian_ultimo), '-infinity')$c$);
end $do$;
