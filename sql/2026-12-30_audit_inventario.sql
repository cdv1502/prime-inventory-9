-- Audit · Inventario: la lista completa con NUESTRO número, y un candado para que nada de lo que el jefe haga en Zoho lo mueva.
-- Cambia 3 funciones (audit.stock, audit.compras_estado, audit.revisar_auto). Con lo que hay hoy, todos los números quedan iguales. No cambia conteos, marcas ni facturas, y no escribe en Zoho.
-- Se aplica al final (después de 2026-12-30_audit_ajuste.sql) y ANTES de publicar la página. Después va 2026-12-30_audit_draft_doble.sql. Si se vuelve a aplicar audit_stock, audit_fue_directo o audit_nuevos_zoho, esta se aplica otra vez después.
-- Para quitarlo: volver a aplicar 2026-12-30_audit_nuevos_zoho.sql y las versiones viejas de pi9.fn_versions (why = 'antes de 2026-12-30_audit_inventario'); drop trigger marca_fija_t on audit.dispatch.
insert into pi9.fn_versions(fn, def, why)
  select p.oid::regprocedure::text, pg_get_functiondef(p.oid), 'antes de 2026-12-30_audit_inventario' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'audit' and p.proname in ('stock', 'compras_estado', 'revisar_auto') and not exists (select 1 from pi9.fn_versions v where v.why = 'antes de 2026-12-30_audit_inventario');

-- ==== 1. El candado: lo que Zoho decía en el momento de cada marca. Si después el jefe borra, rehace o cambia la referencia, la marca sigue valiendo lo mismo. ====
create table if not exists audit.marca_fija (
  dispatch_id bigint primary key references audit.dispatch(id) on delete cascade, at timestamptz not null default now(),
  refs text, reemplaza text[] not null default '{}',             -- facturas: su orden, y las facturas borradas que esta reemplaza
  po text, sola boolean, raiz text                                -- compras: su P.O., si era el único Bill de esa P.O., y el Bill borrado que reemplaza
);
alter table audit.marca_fija enable row level security;
revoke all on audit.marca_fija from public, anon, authenticated;

-- El Bill borrado (y ya marcado) que este Bill vuelve a hacer: mismo número, misma P.O. o las mismas cajas, del mismo proveedor.
create or replace function audit.bill_viejo(p_doc text) returns text language sql stable set search_path to 'audit', 'pg_temp' as $$
  with n as (select d.*, upper((regexp_match(coalesce(d.refs, ''), '(PO-\d+)', 'i'))[1]) po from docs d where d.kind = 'bill' and d.doc_id = p_doc),
  o as (select d.doc_id, d.number, d.zoho_created, m.id, m.po from docs d join n on n.party is not distinct from d.party
        join lateral (select t.id, upper(f.po) po from dispatch t left join marca_fija f on f.dispatch_id = t.id where t.kind = 'bill' and t.doc_id = d.doc_id order by t.id desc limit 1) m on true
        where d.kind = 'bill' and d.doc_id <> p_doc and d.status in ('void', 'deleted') and coalesce(d.zoho_created <= n.zoho_created, true)),
  l as (select doc_id, jsonb_object_agg(item_id, q) j from (select doc_id, item_id, trim_scale(sum(qty)) q from doc_lines where kind = 'bill' and (doc_id = p_doc or doc_id in (select o.doc_id from o)) group by 1, 2) z group by 1)
  select o.doc_id from o, n where o.number = n.number or o.po = n.po or (o.po is not distinct from n.po and (select j from l where l.doc_id = o.doc_id) = (select j from l where l.doc_id = p_doc)) order by o.id desc limit 1
$$;
-- A qué compra pertenece cada Bill marcado. Los que se borraron y se rehicieron son una sola compra, con el nombre del que está vivo.
create or replace function audit.bill_k() returns table(doc_id text, k text) language sql stable set search_path to 'audit', 'pg_temp' as $$
  with m as (select distinct on (t.doc_id) t.doc_id, t.id, coalesce(f.raiz, t.doc_id) raiz, coalesce(d.status, '') in ('void', 'deleted') muerto from dispatch t left join marca_fija f on f.dispatch_id = t.id left join docs d on d.kind = 'bill' and d.doc_id = t.doc_id
             where t.kind = 'bill' order by t.doc_id, t.id desc),
  n as materialized (select d.doc_id, bill_viejo(d.doc_id) viejo, d.zoho_created from docs d where d.kind = 'bill' and coalesce(d.status, '') not in ('void', 'deleted') and exists (select 1 from m where m.muerto) and not exists (select 1 from m where m.doc_id = d.doc_id)),
  g as (select m.raiz, coalesce((select x.doc_id from m x where x.raiz = m.raiz and not x.muerto order by x.id desc limit 1),
          (select n.doc_id from n join m x on x.doc_id = n.viejo where x.raiz = m.raiz order by n.zoho_created desc nulls last limit 1), (select x.doc_id from m x where x.raiz = m.raiz order by x.id desc limit 1)) vivo from m group by 1)
  select m.doc_id, 'bill:' || g.vivo from m join g using (raiz)
$$;
create or replace function audit.marca_fijar(p_id bigint) returns void language sql set search_path to 'audit', 'pg_temp' as $$
  insert into marca_fija(dispatch_id, refs, reemplaza, po, sola, raiz)
  select t.id, d.refs,
    case when t.kind = 'inv' then coalesce((select array_agg(distinct o.number) from docs o join dispatch z on z.kind = 'inv' and z.doc_id = o.doc_id
      where o.kind = 'inv' and o.status in ('void', 'deleted') and o.number <> t.number and coalesce(d.status, '') not in ('void', 'deleted')
        and exists (select 1 from regexp_matches(coalesce(o.refs, ''), 'SO-?0*(\d+)', 'gi') a join regexp_matches(coalesce(d.refs, ''), 'SO-?0*(\d+)', 'gi') b on a[1] = b[1])), '{}') else '{}' end,
    case when t.kind = 'bill' then b.po end,
    case when t.kind = 'bill' then b.po is null or not exists (select 1 from docs o where o.kind = 'bill' and o.doc_id <> t.doc_id and coalesce(o.status, '') not in ('void', 'deleted') and upper((regexp_match(coalesce(o.refs, ''), '(PO-\d+)', 'i'))[1]) = upper(b.po)) end,
    case when t.kind = 'bill' then coalesce((select f.raiz from dispatch z join marca_fija f on f.dispatch_id = z.id where z.kind = 'bill' and z.doc_id = t.doc_id and z.id < t.id order by z.id desc limit 1),
      (select coalesce(f.raiz, z.doc_id) from dispatch z left join marca_fija f on f.dispatch_id = z.id where z.kind = 'bill' and z.doc_id = bill_viejo(t.doc_id) order by z.id desc limit 1), t.doc_id) end
  from dispatch t left join docs d on d.kind = t.kind and d.doc_id = t.doc_id left join lateral (select (regexp_match(coalesce(d.refs, ''), '(PO-\d+)', 'i'))[1] po) b on true
  where t.id = p_id on conflict do nothing
$$;
-- Si algo fallara aquí, la marca se guarda igual.
create or replace function audit.marca_fija_trg() returns trigger language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  begin perform marca_fijar(new.id); exception when others then raise warning 'marca_fijar %: %', new.number, sqlerrm; end;
  return null;
end $$;
drop trigger if exists marca_fija_t on audit.dispatch;
create trigger marca_fija_t after insert on audit.dispatch for each row execute function audit.marca_fija_trg();
do $$ declare r record; begin for r in select id from audit.dispatch t where not exists (select 1 from audit.marca_fija f where f.dispatch_id = t.id) order by id loop perform audit.marca_fijar(r.id); end loop; end $$;

-- Cuándo salió una factura, por su número: igual que salio_at, pero con la orden que tenía al marcarla y con las marcas de antes de que la borraran y la rehicieran.
create or replace function audit.salio_num(p_number text, p_doc text, p_refs text) returns timestamptz language sql stable set search_path to 'audit', 'pg_temp' as $$
  with s as (select 'SO-' || lpad(g[1], 5, '0') so from regexp_matches(coalesce(p_refs, ''), 'SO-?0*(\d+)', 'gi') g)
  select least(
    (select min(t.marked_at) from dispatch t where t.kind = 'inv' and t.number = p_number and t.marked_at > e0.t and (t.doc_id = p_doc
       or exists (select 1 from jsonb_array_elements(t.lineas) a join dispatch z on z.kind = 'inv' and z.doc_id = p_doc, jsonb_array_elements(z.lineas) b where a->>'item_id' = b->>'item_id'))),
    (select min(e.created_at) from evidence e where e.kind = 'inv' and e.doc_id = p_doc and e.created_at > e0.t),
    (select min(m.marked_at) from so_marca m where m.number in (select so from s) and m.marked_at > e0.t),
    (select min(e.created_at) from evidence e join so_orders o on e.kind = 'so' and e.doc_id = o.so_id where o.number in (select so from s) and e.created_at > e0.t),
    (select p.at from prep p where p.number = p_number and p.estado = 'salio'))
  from (select coalesce((select p.espera_desde from prep p where p.number = p_number), '-infinity'::timestamptz) t) e0
$$;

-- ==== 2. Las 3 funciones que cambian ====
create or replace function audit.compras_estado()
 returns table(k text, number text, t timestamptz, item_id text, q numeric)
 language sql stable set search_path to 'audit', 'pg_temp'
as $function$
  -- La P.O. de un Bill es la que tenía cuando él lo marcó. Un Bill borrado en Zoho sigue contando: las cajas ya están aquí.
  with bi as (select t.id, t.doc_id, t.number, t.nota, t.lineas, t.marked_at, coalesce(f.sola, true) sola, upper(f.po) po, bk.k from dispatch t left join marca_fija f on f.dispatch_id = t.id left join bill_k() bk on bk.doc_id = t.doc_id where t.kind = 'bill'),
  es as ( -- estados de cada compra, en orden
    select 'po:' || upper(r.po_number) k, r.po_number number, r.at t, 'po' src, y->>'item_id' item_id, coalesce((y->>'llego')::numeric, 0) q from po_recibo r, jsonb_array_elements(r.lineas) y where coalesce(y->>'name', '') !~* '^(service|tax|eli)\M'
    union all
    select case when r.po is null then coalesce(t.k, 'bill:' || t.doc_id) else 'po:' || r.po end, coalesce(t.po, t.number),
        case when t.nota like 'Llegó antes de contar%' then '-infinity'::timestamptz else t.marked_at end, 'bill', z.i, z.q
      from bi t left join (select distinct upper(po_number) po from po_recibo) r on r.po = t.po, jsonb_array_elements(t.lineas) y,
        lateral (values (y->>'item_id', (y->>'salio')::numeric), (nullif(y->>'cambio_item_id', ''), (y->>'cambio_qty')::numeric)) z(i, q)
      where z.i is not null and z.q is not null and (r.po is null or t.sola) and coalesce(y->>'name', '') !~* '^(service|tax|eli)\M'),
  es2 as (select k, number, t, src, item_id, sum(q) q from es group by 1, 2, 3, 4, 5)
  select k, number, t, item_id, q from es2
  union all
  -- «Llegó otro en su lugar» que después se corrigió: en la marca nueva del Bill vale 0. Lo que ya marcó en la P.O. no se pierde.
  select m.k, m.number, m.t, i.item_id, 0 from (select distinct k, number, t from es2 where src = 'bill') m
    join (select k, item_id from es2 group by 1, 2 having bool_and(src = 'bill')) i using (k)
    where not exists (select 1 from es2 e where e.k = m.k and e.t = m.t and e.item_id = i.item_id)
$function$;

CREATE OR REPLACE FUNCTION audit.stock()
 RETURNS TABLE(item_id text, hay numeric, base numeric, base_at timestamp with time zone, fuente text, movs jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'audit', 'pg_temp'
AS $function$
  with camp as (select * from pi9.campaigns where mode = 'official' order by created_at desc limit 1),
  -- 1) Punto de partida: lo contado en el conteo oficial, o un recuento más nuevo de ese producto.
  lg as materialized (select n.* from camp cross join lateral conteo_liga(camp.id) n),
  cu0 as (
    select x.item_ref, coalesce(x.zoho_id, nn.zoho_id) item_id, sum(l.qty)::numeric qty, min(least(l.client_at, l.server_at)) t
    from camp join pi9.lines l on l.campaign_id = camp.id and not l.voided join pi9.cut x on x.campaign_id = camp.id and x.item_ref = l.item_ref
    left join lg nn on x.zoho_id is null and nn.item_ref = x.item_ref
    where coalesce(x.zoho_id, nn.zoho_id) is not null group by 1, 2),
  -- Producto nuevo del conteo que el jefe puso en uno que ya se había contado: se suman.
  cu as (select item_id, sum(qty) qty, max(t) t from cu0 group by 1),
  -- El 0 de «fuera del conteo» no vale si después se supo que ese producto sí se contó.
  b0 as (select item_id, qty, t, 'conteo' f from cu union all select item_id, qty, at, fuente from stock_base b where not (b.fuente = 'fuera del conteo' and exists (select 1 from cu where cu.item_id = b.item_id))),
  ba0 as (select distinct on (item_id) * from b0 order by item_id, t desc),
  -- 2) Lo que salió. Una marca por número de factura: la última que se hizo. La orden y la hora son las de cuando se marcó (marca_fija), no las que Zoho diga ahora.
  d1 as (select distinct on (t.number) t.number, t.doc_id, t.lineas, f.refs, coalesce(salio_num(t.number, t.doc_id, f.refs), t.marked_at) t
         from v_despacho_actual t left join marca_fija f on f.dispatch_id = t.id where t.kind = 'inv' order by t.number, t.id desc),
  so_de as (select d1.number, 'SO-' || lpad(g[1], 5, '0') so from d1, regexp_matches(coalesce(d1.refs, ''), 'SO-?0*(\d+)', 'gi') g
            union select m.aplicado_inv, m.number from so_marca m where m.aplicado_inv is not null),
  -- Borrada y hecha de nuevo con otro número, que ya tiene su marca: no se resta dos veces.
  dv as (select d1.* from d1 where not exists (select 1 from dispatch o join marca_fija f on f.dispatch_id = o.id where o.kind = 'inv' and o.number <> d1.number and d1.number = any(f.reemplaza))),
  dl as (select dv.number, dv.t, y->>'item_id' item_id, (y->>'salio')::numeric salio, (y->>'facturado')::numeric fac, y->>'cambio_item_id' ci, (y->>'cambio_qty')::numeric cq
         from dv, jsonb_array_elements(dv.lineas) y),
  -- Órdenes marcadas que todavía no tienen una factura marcada.
  so1 as (select distinct on (m.number) m.number, m.lineas, (select min(z.marked_at) from so_marca z where z.number = m.number and z.aplicado_inv is not distinct from m.aplicado_inv) t
          from so_marca m order by m.number, m.id desc),
  so2 as (select so1.* from so1 where not exists (select 1 from so_marca m join d1 on d1.number = m.aplicado_inv where m.number = so1.number and m.id = (select max(id) from so_marca where number = so1.number))),
  sal as (
    select number, t, item_id, salio q from dl
    union all select number, t, ci, cq from dl where coalesce(ci, '') <> '' and cq > 0
    union all -- Agregado a mano, si la factura marcada todavía no lo trae.
    select dv.number, dv.t, e.item_id, e.qty from dv join extras e on e.removed_at is null and (e.number = dv.number or e.number in (select so from so_de where so_de.number = dv.number))
      where not exists (select 1 from dl where dl.number = dv.number and dl.item_id = e.item_id and (dl.fac > e.base_qty or dl.salio > dl.fac))
    union all select so2.number, so2.t, y->>'item_id', (y->>'salio')::numeric from so2, jsonb_array_elements(so2.lineas) y
    union all select so2.number, so2.t, e.item_id, e.qty from so2 join extras e on e.kind = 'so' and e.number = so2.number and e.removed_at is null
    -- No salió de este estante: se trajo de Bayonne, o el proveedor lo mandó directo (solo si esa marca ya lo cuenta como salido).
    union all select dv.number, dv.t, b.item_id, -b.qty from dv join bayonne b on b.number = dv.number
    union all select dv.number, dv.t, x.item_id, -least(x.qty, greatest(0, dl.salio + x.qty - coalesce(dl.fac, x.qty))) from dv join directo x on x.inv_number = dv.number and x.estado = 'si' join dl on dl.number = dv.number and dl.item_id = x.item_id),
  s1 as (select number, item_id, min(t) t, sum(q) q from sal group by 1, 2 having sum(q) <> 0),
  -- 3) Lo que llegó según sus marcas (nunca porque Zoho lo diga). Cada marca se compara con la anterior: solo cuenta lo nuevo.
  es3 as (select * from compras_estado()),
  -- Producto nuevo que nunca se contó: empieza en 0 el día que llega por primera vez.
  ba as (select * from ba0 union all select e.item_id, 0, min(e.t) - interval '1 second', 'llegada' from es3 e
         where e.t > '-infinity' and not exists (select 1 from ba0 where ba0.item_id = e.item_id) group by 1),
  l0 as (select k, number, t, item_id, q - coalesce(lag(q) over (partition by k, item_id order by t), 0) q from es3),
  l1 as (select number, item_id, t, q from l0 where q <> 0
         union all -- Envío directo del proveedor al cliente: nunca entró aquí. Lo que sí llegó de ese Bill se queda.
         select e.number, x.item_id, e.t, -least(x.qty, greatest(0, e.q + x.qty - coalesce((select sum((y->>'facturado')::numeric) from v_despacho_actual v, jsonb_array_elements(v.lineas) y where v.kind = 'bill' and v.doc_id = x.bill_doc_id and y->>'item_id' = x.item_id),
             (select sum(y.qty) from doc_lines y where y.kind = 'bill' and y.doc_id = x.bill_doc_id and y.item_id = x.item_id)))) from directo x join bill_k() bk on bk.doc_id = x.bill_doc_id join (select distinct on (k, item_id) * from es3 order by k, item_id, t desc) e on e.k = bk.k and e.item_id = x.item_id where x.estado = 'si'),
  -- Lo que se respondió en «Movimientos durante el conteo» manda sobre la hora.
  re as (select e.number, e.item_id, min(r.cuando) c from conteo_resp r join camp on camp.id = r.campaign_id join doc_events e on e.id = r.event_id group by 1, 2 having count(distinct r.cuando) = 1),
  mv as (
    select s1.item_id, 'salio' tipo, s1.number, s1.t, -s1.q q from s1 union all select l1.item_id, 'llego', l1.number, l1.t, l1.q from l1),
  m2 as (select mv.* from mv join ba using (item_id) left join re on ba.f = 'conteo' and mv.tipo = 'salio' and re.number = mv.number and re.item_id = mv.item_id
         where case re.c when 'antes' then false when 'despues' then true else mv.t > ba.t end)
  select ba.item_id, ba.qty + coalesce(sum(m2.q), 0) hay, ba.qty base, ba.t base_at, ba.f fuente,
    coalesce(jsonb_agg(jsonb_build_object('tipo', m2.tipo, 'number', m2.number, 'qty', m2.q, 'at', m2.t) order by m2.t) filter (where m2.number is not null), '[]') movs
  from ba left join m2 using (item_id) group by 1, 3, 4, 5
$function$;

CREATE OR REPLACE FUNCTION audit.revisar_auto()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'audit', 'pg_temp'
AS $function$
declare d record; r jsonb; n int := 0;
begin
  for d in select x.doc_id, x.number, x.zoho_modified from docs x
           where x.kind = 'inv' and coalesce(x.status,'') not in ('draft','void','deleted') and x.doc_date >= current_date - 21
             and not exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = x.doc_id
                             and (t.zoho_modified_al_marcar is null or t.zoho_modified_al_marcar >= x.zoho_modified))
             -- Si Christian tocó «Deshacer», Audit no la vuelve a marcar sola (hasta que el jefe la cambie en Zoho).
             and not exists (select 1 from dispatch_deshecho u where u.doc_id = x.doc_id and u.zoho_modified is not distinct from x.zoho_modified)
             and exists (select 1 from doc_lines l where l.kind = 'inv' and l.doc_id = x.doc_id) loop
    r := revisar(d.doc_id);
    continue when r is null;
    -- Segunda factura igual de una orden que ya salió con otra factura: no se marca sola, porque restaría dos veces.
    continue when not exists (select 1 from ai_runs a where a.kind = 'inv' and a.doc_id = d.doc_id and a.ok) and not exists (select 1 from dispatch t where t.kind = 'inv' and t.number = d.number)
      and exists (select 1 from docs x, regexp_matches(coalesce(x.refs, ''), 'SO-?0*(\d+)', 'gi') g join so_marca m on m.number = 'SO-' || lpad(g[1], 5, '0') join docs o on o.kind = 'inv' and o.doc_id = num_live(m.aplicado_inv)
        where x.kind = 'inv' and x.doc_id = d.doc_id and m.aplicado_inv <> d.number and coalesce(o.status, '') not in ('void', 'deleted'));
    perform rev_guardar(r);
    continue when jsonb_array_length(r->'diffs') > 0 or (r->>'iguales')::int = 0;
    insert into dispatch(kind, doc_id, number, estado, nota, lineas, zoho_modified_al_marcar, marked_at)
      select 'inv', d.doc_id, d.number, 'completo', left('Cuadra con ' || array_to_string(array(select jsonb_array_elements_text(r->'fuentes')), ', ') || ' (Audit lo revisó solo)', 500),
        coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', l.name, 'facturado', l.qty, 'salio', l.qty) order by l.name), '[]'),
        d.zoho_modified, now()
      from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id;
    update rev_docs set auto_marcada_at = now() where number = d.number;
    n := n + 1;
  end loop;
  perform rev_actualizar();
  return n;
end $function$;

-- ==== 3. La lista ====
-- Cajas que están aquí pero ya tienen dueño: apartadas en una orden en espera, o facturadas y por preparar. Es la misma cuenta que usa la página de Bayonne.
create or replace function audit.reservado()
 returns table(item_id text, number text, party text, qty numeric, espera boolean)
 language sql stable set search_path to 'audit', 'pg_temp'
as $function$
  -- Primero las facturas y después sus líneas: revisar factura por factura (y no línea por línea) baja de 3.6 s a 0.3 s.
  with f as materialized (select d.doc_id, d.number, d.party, d.status, d.refs, d.zoho_created from docs d
      where d.kind = 'inv' and coalesce(d.status, '') not in ('void', 'deleted') and not exists (select 1 from dispatch t where t.kind = 'inv' and t.doc_id = d.doc_id)
        and not exists (select 1 from prep p where p.number = d.number and p.estado = 'esperando')),
  g as materialized (select f.*, num_pend(f.number) pend, case when effect('inv', f.status, 1) <> 0 then coalesce((select max(e.zoho_modified) from doc_events e where e.kind = 'inv' and e.doc_id = f.doc_id and e.delta < 0), f.zoho_created) end t
      from f where f.doc_id = num_live(f.number) and not so_salio(f.refs))
  select y.item_id, y.number, y.party, y.qty, true from apartado() y
  union all select l.item_id, g.number, g.party, l.qty, false from g join doc_lines l on l.kind = 'inv' and l.doc_id = g.doc_id join stock() b on b.item_id = l.item_id where g.pend or g.t > b.base_at
$function$;

-- Lo que usa la página de Audit. Solo el titular. No cambia conteos, marcas ni Zoho.
create or replace function public.audit_inventario(op text, p jsonb default '{}'::jsonb)
 returns jsonb
 language plpgsql security definer set search_path to 'audit', 'pg_temp'
as $function$
declare res jsonb; v_item text := p->>'item_id'; camp uuid := (select id from pi9.campaigns where mode = 'official' order by created_at desc limit 1);
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;

  -- Todos los productos: h = lo que hay, r = de eso, lo que ya tiene dueño, z = Zoho, c = como lo anotó al contarlo si en Zoho tiene otro nombre.
  if op = 'lista' then
    -- Producto nuevo del conteo que el jefe ya creó con el mismo nombre: se une por su número. Si después le cambia el nombre, no se pierde.
    insert into nuevo_zoho(campaign_id, item_ref, zoho_id) select camp, l.item_ref, l.zoho_id from conteo_liga(camp) l where camp is not null on conflict do nothing;
    with s as materialized (select * from stock()),
    r as (select x.item_id, sum(x.qty) q from reservado() x group by 1),
    c as (select n.zoho_id, string_agg(x.name, ' · ' order by x.name) name from nuevo_zoho n join pi9.cut x on x.campaign_id = n.campaign_id and x.item_ref = n.item_ref where n.campaign_id = camp group by 1),
    t as (
      select s.item_id i, coalesce(i.name, c.name, (select max(l.name) from doc_lines l where l.item_id = s.item_id), 'Producto ' || s.item_id) n, s.hay h, coalesce(r.q, 0) r, i.stock_on_hand z, i.zoho_status est,
        case when i.name is not null and upper(regexp_replace(c.name, '[^[:alnum:]]', '', 'g')) <> upper(regexp_replace(i.name, '[^[:alnum:]]', '', 'g')) then c.name end c
      from s left join r using (item_id) left join public.pwc_items i on i.zoho_id = s.item_id left join c on c.zoho_id = s.item_id
      union all -- Contado como nuevo y todavía sin producto en Zoho.
      select 'ref:' || x.item_ref, x.name, sum(l.qty), 0, null, null, null from pi9.cut x join pi9.lines l on l.campaign_id = x.campaign_id and l.item_ref = x.item_ref and not l.voided
        where x.campaign_id = camp and x.zoho_id is null and x.kind = 'eligible' and not exists (select 1 from nuevo_zoho n where n.campaign_id = camp and n.item_ref = x.item_ref) group by x.item_ref, x.name)
    select jsonb_build_object('at', now(), 'zoho_at', (select max(synced_at) from public.pwc_items),
      'items', coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('i', t.i, 'n', t.n, 'c', t.c, 'h', t.h, 'r', nullif(t.r, 0), 'z', t.z)) order by t.n), '[]')) into res
    from t where t.n !~* '^(service|tax|eli)\M' and not exists (select 1 from v_ocultos o where o.item_id = t.i and o.motivo = 'administrativo')
      -- Apagado en Zoho, o que ya no se va a pedir más: solo si queda algo.
      and (t.h <> 0 or t.i like 'ref:%' or t.est is null or (t.est = 'active' and not exists (select 1 from v_ocultos o where o.item_id = t.i)));
    return res;

  -- Dónde Zoho está mal de verdad: descontando lo normal (órdenes por preparar o sin factura, compras que no han llegado). aj = ya va en un archivo de ajuste.
  elsif op = 'zoho' then
    return (select coalesce(jsonb_object_agg(z.item_id, jsonb_build_object('z', z.zoho, 'debe', z.debe, 'aj', coalesce((select sum((l->>'qty')::numeric) from ajuste_abiertos() a, jsonb_array_elements(a.lineas) l where l->>'item_id' = z.item_id), 0) = -z.dif)), '{}')
      from zoho_dif() z where z.dif <> 0 and z.name !~* '^(service|tax|eli)\M' and not exists (select 1 from v_ocultos o where o.item_id = z.item_id and o.motivo = 'administrativo'));

  -- De dónde sale el número de un producto: el conteo y cada marca.
  elsif op = 'producto' then
    if v_item like 'ref:%' then
      return (select jsonb_build_object('hay', sum(l.qty), 'base', sum(l.qty), 'base_at', min(least(l.client_at, l.server_at)), 'fuente', 'conteo', 'movs', '[]'::jsonb, 'reservado', '[]'::jsonb) from pi9.lines l where l.campaign_id = camp and l.item_ref = substr(v_item, 5) and not l.voided having count(*) > 0);
    end if;
    return (select jsonb_build_object('hay', s.hay, 'base', s.base, 'base_at', s.base_at, 'fuente', s.fuente, 'movs', (select coalesce(jsonb_agg(m || jsonb_build_object('party', (select max(d.party) from docs d where d.number = m->>'number' and d.kind = 'inv')) order by m->>'at'), '[]') from jsonb_array_elements(s.movs) m),
        'reservado', (select coalesce(jsonb_agg(jsonb_build_object('number', r.number, 'party', r.party, 'qty', r.qty, 'espera', r.espera) order by r.number), '[]') from reservado() r where r.item_id = v_item))
      from stock() s where s.item_id = v_item);
  end if;
  raise exception 'op';
end $function$;

revoke all on function audit.bill_viejo(text), audit.bill_k(), audit.marca_fijar(bigint), audit.marca_fija_trg(), audit.salio_num(text, text, text), audit.reservado() from public, anon, authenticated;
revoke all on function public.audit_inventario(text, jsonb) from public, anon;
grant execute on function public.audit_inventario(text, jsonb) to authenticated;
