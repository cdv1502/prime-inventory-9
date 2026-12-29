-- Audit · «No viene: fue directo al cliente» en «En Zoho pero no ha llegado».
-- El jefe manda cajas de otro warehouse o del proveedor directo al cliente: Zoho las suma con el Bill y las resta con la factura, pero nunca pasan por aquí.
-- Nuevo: 1 tabla, 1 función con su permiso y 1 aviso interno (trigger). Cambia audit.stock() en 2 líneas: con una factura mandada en dos partes
-- (unas cajas de aquí y otras directo) solo quita las que no salieron de aquí. No escribe en Zoho ni en el conteo de PI9.
-- Se aplica después de 2026-12-29_audit_stock.sql y ANTES de publicar la página.

-- Lo que se guardó con cada toque, para «Deshacer» y para no guardarlo dos veces.
create table if not exists audit.fue_directo (
  req uuid primary key, bill_doc_id text not null, bill_number text, inv_doc_id text, inv_number text, dispatch_id bigint,
  lineas jsonb not null, antes jsonb not null, at timestamptz not null default now(), by_user uuid default auth.uid(), deshecho_at timestamptz
);
alter table audit.fue_directo enable row level security;
revoke all on audit.fue_directo from anon, authenticated;

-- Nuestro stock, por producto: lo contado + lo que él marcó que llegó − lo que él marcó que salió. Zoho no decide nada aquí.
create or replace function audit.stock()
 returns table(item_id text, hay numeric, base numeric, base_at timestamptz, fuente text, movs jsonb)
 language sql stable set search_path to 'audit', 'pg_temp'
as $function$
  with camp as (select * from pi9.campaigns where mode = 'official' order by created_at desc limit 1),
  -- 1) Punto de partida: lo contado en el conteo oficial, o un recuento más nuevo de ese producto.
  cu as (
    select coalesce(x.zoho_id, nn.zoho_id) item_id, sum(l.qty)::numeric qty, min(least(l.client_at, l.server_at)) t
    from camp join pi9.lines l on l.campaign_id = camp.id and not l.voided join pi9.cut x on x.campaign_id = camp.id and x.item_ref = l.item_ref
    left join lateral (select i.zoho_id from public.pwc_items i where x.zoho_id is null
        and upper(btrim(regexp_replace(i.name, '\s+', ' ', 'g'))) = upper(btrim(regexp_replace(x.name, '\s+', ' ', 'g')))
        order by (i.zoho_status = 'active') desc limit 1) nn on true
    where coalesce(x.zoho_id, nn.zoho_id) is not null group by 1),
  b0 as (select item_id, qty, t, 'conteo' f from cu union all select item_id, qty, at, fuente from stock_base),
  ba0 as (select distinct on (item_id) * from b0 order by item_id, t desc),
  -- 2) Lo que salió. Una marca por número de factura: la de la factura viva, o la última si el jefe la borró.
  d1 as (select distinct on (t.number) t.number, t.doc_id, t.lineas, coalesce(salio_at(t.doc_id), t.marked_at) t, d.status, d.refs
         from v_despacho_actual t join docs d on d.kind = 'inv' and d.doc_id = t.doc_id where t.kind = 'inv'
         order by t.number, (t.doc_id = num_live(t.number)) desc, t.id desc),
  so_de as (select d1.number, 'SO-' || lpad(g[1], 5, '0') so from d1, regexp_matches(coalesce(d1.refs, ''), 'SO-?0*(\d+)', 'gi') g),
  -- Borrada y hecha de nuevo con otro número, que ya tiene su marca: no se resta dos veces.
  dv as (select d1.* from d1 where not (coalesce(d1.status, '') in ('deleted', 'void') and exists (select 1 from so_de a join so_de b using (so) join d1 o on o.number = b.number
         where a.number = d1.number and b.number <> d1.number and coalesce(o.status, '') not in ('deleted', 'void')))),
  dl as (select dv.number, dv.t, y->>'item_id' item_id, (y->>'salio')::numeric salio, (y->>'facturado')::numeric fac, y->>'cambio_item_id' ci, (y->>'cambio_qty')::numeric cq
         from dv, jsonb_array_elements(dv.lineas) y),
  -- Órdenes marcadas que todavía no tienen una factura marcada.
  so1 as (select distinct on (m.number) m.number, m.lineas, (select min(z.marked_at) from so_marca z where z.number = m.number and z.aplicado_inv is not distinct from m.aplicado_inv) t
          from so_marca m order by m.number, m.id desc),
  so2 as (select so1.* from so1 where not exists (select 1 from so_marca m join dv on dv.number = m.aplicado_inv where m.number = so1.number and m.id = (select max(id) from so_marca where number = so1.number))),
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
         select e.number, x.item_id, e.t, -least(x.qty, greatest(0, e.q + x.qty - (select sum(y.qty) from doc_lines y where y.kind = 'bill' and y.doc_id = x.bill_doc_id and y.item_id = x.item_id))) from directo x join (select distinct on (k, item_id) * from es3 order by k, item_id, t desc) e on e.k = 'bill:' || x.bill_doc_id and e.item_id = x.item_id where x.estado = 'si'),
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

-- «No sé en qué factura iba» se guarda con el número del Bill. Cuando después se dice la factura, vale esa y no se cuenta dos veces.
create or replace function audit.directo_uno_trg() returns trigger
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $$
begin
  if new.estado = 'si' and new.inv_number not like 'BILL %' then
    delete from directo x where x.inv_number = 'BILL ' || new.bill_doc_id and x.item_id = new.item_id; end if;
  return null;
end $$;
drop trigger if exists directo_uno on audit.directo;
create trigger directo_uno after insert or update on audit.directo for each row execute function audit.directo_uno_trg();

-- opciones {doc_id}: facturas a las que les faltaron justo esas cajas. guardar {req, doc_id, inv_doc_id?}. deshacer {req}. doc_id = el Bill.
create or replace function public.audit_fue_directo(op text, p jsonb) returns jsonb
language plpgsql security definer set search_path to 'audit', 'pg_temp' as $function$
declare b record; d docs; u dispatch; h fue_directo; v_lin jsonb; v_inv text; v_num text; v_req uuid; r jsonb; v_antes jsonb; todo boolean;
begin
  if not public.audit_is_owner() then raise exception 'Solo el titular puede ver la auditoría'; end if;

  if op = 'deshacer' then
    select * into h from fue_directo where req = (p->>'req')::uuid for update;
    if not found then raise exception 'No encuentro lo que quieres deshacer.'; end if;
    if h.deshecho_at is not null then return jsonb_build_object('ok', true, 'ya', true); end if;
    perform pg_advisory_xact_lock(hashtext('audit_simple:' || coalesce(h.inv_doc_id, '')));
    if h.dispatch_id is not null and h.dispatch_id is distinct from (select max(id) from dispatch where kind = 'inv' and doc_id = h.inv_doc_id) then
      raise exception 'Esa factura se marcó otra vez después. Corrígela desde la factura.'; end if;
    delete from directo x where x.bill_doc_id = h.bill_doc_id and x.inv_number = coalesce(h.inv_number, 'BILL ' || h.bill_doc_id)
      and x.item_id in (select y->>'item_id' from jsonb_array_elements(h.lineas) y);
    insert into directo select * from jsonb_populate_recordset(null::directo, h.antes->'directo') on conflict (inv_number, item_id) do nothing;
    if h.dispatch_id is not null then
      delete from dispatch where id = h.dispatch_id;
      delete from rev_diffs f where f.doc_id = h.inv_doc_id and f.item_id in (select y->>'item_id' from jsonb_array_elements(h.lineas) y);
      insert into rev_diffs select * from jsonb_populate_recordset(null::rev_diffs, h.antes->'rev') on conflict (number, item_id) do nothing;
      delete from conteo_resp z using doc_events e where e.id = z.event_id and z.at = h.at
        and ((e.kind = 'inv' and e.number = h.inv_number) or (e.kind = 'bill' and e.doc_id = h.bill_doc_id));
      insert into conteo_resp select * from jsonb_populate_recordset(null::conteo_resp, h.antes->'resp') on conflict (campaign_id, event_id) do nothing;
    end if;
    update fue_directo set deshecho_at = now() where req = h.req;
    return jsonb_build_object('ok', true);
  end if;
  if op not in ('opciones', 'guardar') then raise exception 'op'; end if;

  if op = 'guardar' then
    v_req := (p->>'req')::uuid; if v_req is null then raise exception 'Recarga la página y prueba otra vez.'; end if;
    perform pg_advisory_xact_lock(hashtext('audit_fue_directo:' || coalesce(p->>'doc_id', '')));
    select * into h from fue_directo where req = v_req;
    if found then return jsonb_build_object('ok', true, 'repetido', true); end if;
  end if;
  select * into b from llegadas() l where l.doc_id = p->>'doc_id';
  if not found then raise exception 'Esa compra ya no está en la lista. Ábrela otra vez.'; end if;
  if not b.puede then raise exception 'Esa P.O. tiene varios Bills. Abre cada uno.'; end if;

  -- Facturas ya marcadas a las que les faltó JUSTO lo que falta de esta compra, sin cambios del jefe por revisar.
  if op = 'opciones' then
    return (select coalesce(jsonb_agg(jsonb_build_object('doc_id', z.doc_id, 'number', z.number, 'party', z.party) order by z.dist, z.doc_id desc), '[]') from (
      select x.doc_id, x.number, x.party, abs(x.doc_date - b.creada::date) dist from docs x
      where x.kind = 'inv' and coalesce(x.status, '') not in ('draft', 'void', 'deleted') and x.doc_date between b.creada::date - 30 and b.creada::date + 30
        and fue_directo_cabe(x.doc_id, b.lineas) order by dist limit 4) z);
  end if;

  v_inv := nullif(p->>'inv_doc_id', '');
  if v_inv is not null then
    perform pg_advisory_xact_lock(hashtext('audit_simple:' || v_inv));
    select * into d from docs where kind = 'inv' and doc_id = v_inv;
    if not found or not fue_directo_cabe(v_inv, b.lineas) then raise exception 'Esa factura cambió. Prueba otra vez.'; end if;
    select * into u from dispatch where kind = 'inv' and doc_id = v_inv order by id desc limit 1;
  end if;
  v_num := coalesce(d.number, 'BILL ' || b.doc_id);
  v_antes := jsonb_build_object(
    'directo', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from directo x where x.inv_number = v_num and x.item_id in (select y->>'item_id' from jsonb_array_elements(b.lineas) y)),
    'rev', (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from rev_diffs f where f.doc_id = v_inv and f.item_id in (select y->>'item_id' from jsonb_array_elements(b.lineas) y)),
    'resp', (select coalesce(jsonb_agg(to_jsonb(z)), '[]') from conteo_resp z join doc_events e on e.id = z.event_id where v_inv is not null
       and ((e.kind = 'inv' and e.number = v_num) or (e.kind = 'bill' and e.doc_id = b.doc_id)) and e.item_id in (select y->>'item_id' from jsonb_array_elements(b.lineas) y)));

  insert into directo(inv_number, inv_doc_id, item_id, name, qty, bill_doc_id, bill_number, po, vendor, estado)
    select v_num, coalesce(v_inv, ''), y->>'item_id', y->>'name', (y->>'falta')::numeric, b.doc_id, b.number, b.po, b.vendor, 'si' from jsonb_array_elements(b.lineas) y
  on conflict (inv_number, item_id) do update set estado = 'si', bill_doc_id = excluded.bill_doc_id, bill_number = excluded.bill_number, po = excluded.po,
    vendor = excluded.vendor, qty = excluded.qty, decided_at = now(), decided_by = auth.uid();

  if v_inv is not null then
    -- Igual que al contestar «fue directo» al preparar: la marca nueva cuenta esas cajas como mandadas. Así no es faltante ni error del jefe.
    select bool_and((x->>'salio')::numeric = 0) into todo from jsonb_array_elements(u.lineas) x where x->>'item_id' in (select y->>'item_id' from jsonb_array_elements(b.lineas) y);
    select jsonb_agg(case when y.v is null then x else x || jsonb_build_object('salio', x->'facturado') end) into v_lin
      from jsonb_array_elements(u.lineas) x left join lateral (select z v from jsonb_array_elements(b.lineas) z where z->>'item_id' = x->>'item_id' limit 1) y on true;
    r := public.audit_write('despacho', jsonb_build_object('kind', 'inv', 'doc_id', v_inv, 'nota', 'Fue directo al cliente (' || coalesce(b.po, 'Bill ' || b.number) || ')', 'lineas', v_lin,
      'estado', case when exists (select 1 from jsonb_array_elements(v_lin) x where coalesce(x->>'cambio_item_id', '') <> '') then 'cambio'
                     when exists (select 1 from jsonb_array_elements(v_lin) x where (x->>'salio')::numeric <> (x->>'facturado')::numeric) then 'falto' else 'completo' end));
    -- Todo directo: en el conteo los dos movimientos se anulan. Si una parte salió de aquí, manda la hora de cada uno.
    if todo then perform directo_conteo(d.number); end if;
  end if;
  insert into fue_directo(req, bill_doc_id, bill_number, inv_doc_id, inv_number, dispatch_id, lineas, antes)
    values (v_req, b.doc_id, b.number, v_inv, d.number, (r->>'id')::bigint, b.lineas, v_antes);
  return jsonb_build_object('ok', true, 'number', d.number, 'party', d.party);
end $function$;

-- ¿A esa factura le faltaron justo esas cajas, y no hay nada pendiente en ella?
create or replace function audit.fue_directo_cabe(p_inv text, p_lineas jsonb) returns boolean
language sql stable security definer set search_path to 'audit', 'pg_temp' as $$
  select coalesce((select t.zoho_modified_al_marcar >= d.zoho_modified
      and not exists (select 1 from prep z where z.number = d.number and z.estado = 'esperando')
      and not exists (select 1 from jsonb_array_elements(p_lineas) y where not exists (
        select 1 from jsonb_array_elements(t.lineas) x where x->>'item_id' = y->>'item_id' and coalesce(x->>'cambio_item_id', '') = ''
          and (x->>'facturado')::numeric - (x->>'salio')::numeric = (y->>'falta')::numeric
          and (x->>'facturado')::numeric = (select sum(l.qty) from doc_lines l where l.kind = 'inv' and l.doc_id = d.doc_id and l.item_id = x->>'item_id')))
      and not exists (select 1 from directo x join jsonb_array_elements(p_lineas) y on y->>'item_id' = x.item_id where x.inv_number = d.number and x.estado = 'si')
      and not exists (select 1 from extras e join jsonb_array_elements(p_lineas) y on y->>'item_id' = e.item_id where e.number = d.number and e.removed_at is null)
      and not exists (select 1 from bayonne e join jsonb_array_elements(p_lineas) y on y->>'item_id' = e.item_id where e.number = d.number)
      and not exists (select 1 from prep_lineas e join jsonb_array_elements(p_lineas) y on y->>'item_id' = e.item_id where e.number = d.number and e.modo = 'despues' and e.salio_at is null)
    from docs d join lateral (select * from dispatch t where t.kind = 'inv' and t.doc_id = d.doc_id order by t.id desc limit 1) t on true
    where d.kind = 'inv' and d.doc_id = p_inv), false)
$$;

revoke all on function audit.fue_directo_cabe(text, jsonb), audit.directo_uno_trg() from public, anon, authenticated;
revoke all on function public.audit_fue_directo(text, jsonb) from public, anon;
grant execute on function public.audit_fue_directo(text, jsonb) to authenticated;
