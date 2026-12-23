// Ensayo del conteo 28-31: órdenes de todo tipo cruzadas sobre los mismos productos, dos personas contando, y el jefe aplica el ajuste al final.
const { Client } = require('pg'); const { execSync } = require('child_process');
const [seed, DB] = [+process.argv[2], process.argv[3]], E = { ...process.env, PGHOST:process.env.PGHOST || '/tmp/pgs', PGPORT:process.env.PGPORT || '5544', PGUSER:'postgres' };
execSync(`dropdb --if-exists ${DB} 2>/dev/null; createdb -T ${process.env.BASE || 'base'} ${DB}`, { env:E, shell:'/bin/bash' });
const UID = '00000000-0000-0000-0000-000000000001', NP = 60, NO = 24; let a = seed;
const R = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }, int = (x, y) => x + Math.floor(R() * (y - x + 1)), p = x => R() < x, pick = x => x[int(0, x.length - 1)];
(async () => {
  const c = new Client({ host:E.PGHOST, port:+E.PGPORT, user:'postgres', database:DB }); await c.connect(); const q = async (t, v) => (await c.query(t, v)).rows;
  await q('set jit=off'); await q(`select set_config('lab.uid','${UID}',false)`); await q(`create or replace function auth.role() returns text language sql as $$select ''::text$$`);
  await q(`insert into pi9.members(user_id,display_name,role) values ('${UID}','T','owner')`);
  const Z0 = Array.from({ length:NP }, () => int(20, 60)), shelf = Z0.map(z => Math.max(0, z + (p(.3) ? int(-4, 4) : 0))), it = i => '9' + String(i).padStart(4, '0');
  for (let i = 0; i < NP; i++) { await q(`insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status) values ($1,$1,$2,'MC',$3,now()-interval '3 days','active')`, [it(i), 'P' + i, Z0[i]]); await q(`insert into pi9.items(item_ref,zoho_id,sku,name,kind,count_unit,source) values ($1,$2,$2,$3,'eligible','MC','x')`, ['I' + i, it(i), 'P' + i]); }
  await q(`select pi9('open','{"name":"Of","mode":"official"}')`);
  const rpc = async (f, op, x) => (await q(`select ${f}($1,$2::jsonb) r`, [op, JSON.stringify(x)]))[0].r, now = async () => (await q('select clock_timestamp() t'))[0].t, uuid = () => require('crypto').randomUUID();
  const c1 = {}, salida = {}, porFac = new Set(), log = []; // salida[numero|item] = lista de horas
  const sale = async (o, d) => { const t = await now(); for (const i in d) if (d[i]) { shelf[i] -= d[i]; (salida[o.id + '|' + i] ??= []).push([+t, d[i]]); } };
  const ingest = async (o, L, st, nuevo) => { const t = await now(); if (nuevo) { o.doc = `d${o.id}_${o.v = (o.v || 0) + 1}`; o.creada = t; } o.L = { ...L }; o.st = st;
    await rpc('audit_sync', 'ingest', { kind:'inv', doc:{ id:o.doc, number:o.num, status:st, party:'C' + o.id, date:t.toISOString().slice(0, 10), refs:o.so || '', created:o.creada, modified:t }, lines:Object.entries(L).filter(([, v]) => v).map(([i, v]) => ({ item_id:it(i), name:'P' + i, qty:v })) }); await rpc('audit_sync', 'run', { fetched:1 }); };
  const orden = id => { const o = { id, num:'INV-' + (20000 + id) }, ped = {}, P = []; while (Object.keys(ped).length < int(3, 6)) ped[int(0, NP - 1)] = int(1, 4);
    const ks = Object.keys(ped), fin = { ...ped }; if (p(.4)) { const k = pick(ks); fin[k] = int(0, ped[k] - 1); } let ex = null;
    if (p(.35)) { do ex = int(0, NP - 1); while (ped[ex] != null); fin[ex] = int(1, 3); }
    if (p(.5)) { o.so = 'SO-0' + (3000 + id);
      P.push(async () => { await q(`insert into audit.so_orders(so_id,number,so_date,status,customer,lines,lines_modified,zoho_modified,zoho_created) values ($1,$2,current_date,'draft','C',$3::jsonb,now(),now(),now())`, ['s' + id, o.so, JSON.stringify(ks.map(i => ({ item_id:it(i), name:'P' + i, qty:ped[i], qty_inv:0 })))]); });
      P.push(async () => { await rpc('audit_ordenes', 'marcar', { so_id:'s' + id, lineas:ks.map(i => ({ item_id:it(i), salio:fin[i] })) }); if (ex != null) await rpc('audit_extras', 'agregar', { kind:'so', number:o.so, item_id:it(ex), qty:fin[ex] }); await sale(o, fin); o.sinFactura = true; });
      const L = pick([ped, fin, { ...ped, ...(ex != null ? { [ex]:fin[ex] } : {}) }]);
      if (p(.4)) P.push(() => ingest(o, L, 'draft', true)); P.push(async () => { await ingest(o, L, 'sent', !o.doc); o.sinFactura = false; await q(`update audit.so_orders set status='closed' where number=$1`, [o.so]); });
    } else { P.push(() => ingest(o, ped, p(.3) ? 'draft' : 'sent', true));
      const b = async () => ({ req:uuid(), doc_id:o.doc, base:(await q(`select max(id) m from audit.dispatch where doc_id=$1`, [o.doc]))[0].m, zoho_modified:(await q(`select zoho_modified::text t from audit.docs where doc_id=$1`, [o.doc]))[0].t, productos:ks.length, bayonne:[], directo:[], no_directo:[] });
      if (p(.3)) P.push(async () => rpc('audit_simple', 'esperar', { ...await b(), en_espera:false, extras:[], lineas:ks.map((i, n) => ({ item_id:it(i), salio:n ? ped[i] : 0 })), faltan:[{ item_id:it(ks[0]), qty_pendiente:ped[ks[0]] }] })), o.hold = true;
      P.push(async () => { await rpc('audit_simple', 'guardar', { ...await b(), en_espera:!!o.hold, extras:ex != null ? [{ item_id:it(ex), name:'x', qty:fin[ex] }] : [], lineas:ks.map(i => ({ item_id:it(i), salio:fin[i] })), resto:[] }); await sale(o, fin); });
      P.push(async () => { if (o.st === 'draft') await ingest(o, o.L, 'sent'); }); }
    // El jefe deja la factura como de verdad salió: editándola, o borrándola y rehaciéndola.
    if (p(.3)) P.push(() => rpc('audit_gone', 'resultado', { id:o.doc, existe:false }), () => ingest(o, fin, 'sent', true)); else P.push(() => ingest(o, fin, 'sent'));
    o.P = P; return o; };
  const T = []; const ent = (o, d0, d1) => { let t = d0 + R() * (d1 - d0) * .6; for (const f of o.P) { T.push([t, f, o]); t += R() * (d1 - d0) * .35; } };
  for (let i = 0; i < NO; i++) ent(orden(i), 0, 1);
  for (let i = 0; i < NP; i++) T.push([.05 + R() * .85, async () => { const t = await now(); c1[i] = +t; const partes = p(.3) ? 2 : 1, x = int(0, shelf[i]); // a veces se cuenta en dos registros
    for (const n of partes === 2 ? [x, shelf[i] - x] : [shelf[i]]) await q(`insert into pi9.entries(id,campaign_id,item_ref,user_id,device,op,qty,unit,client_at,server_at) select gen_random_uuid(),id,$1,'${UID}','L',case when $2::int=0 then 'zero' else 'count' end,$2::int,'MC',clock_timestamp(),clock_timestamp() from pi9.campaigns where status='open'`, ['I' + i, n]); }]);
  T.sort((x, y) => x[0] - y[0]); const corte = process.env.TARDE ? 1 : 99; // aplica el ajuste con lo que falte por facturar
  const antes = T.filter(x => x[0] < corte), luego = T.filter(x => x[0] >= corte);
  for (const [, f] of antes) await f();
  let est = await rpc('audit_conteo', 'estado', {}), preguntas = 0;
  // Christian contesta lo que la app pregunta, con lo que de verdad pasó.
  for (let v = 0; v < 6; v++) { let n = 0; est = await rpc('audit_conteo', 'estado', {});
    for (const x of est.productos) { const m = x.movs.find(y => y.final == null); if (!m) continue; n++; preguntas++; const id = +m.number.slice(4) - 20000, i = +x.item_ref.slice(1), s = salida[id + '|' + i];
      await rpc('audit_conteo', 'responder', { event_id:m.event_id, cuando:s && s[0][0] < c1[i] ? 'antes' : 'despues' }); } if (!n) break; }
  est = await rpc('audit_conteo', 'estado', {}); const P = Object.fromEntries(est.productos.map(x => [x.item_ref, x])), avisa = new Set((est.por_facturar || []).map(x => x.item_ref)), L = [];
  for (const r of await q(`select t.item_ref, t.total::int from pi9.totals t`)) { const i = +r.item_ref.slice(1), d = r.total - (Z0[i] + (+P[r.item_ref]?.ajuste_antes || 0)); if (d) L.push({ item_id:it(i), name:'P' + i, qty:d }); }
  const t = await now(); await rpc('audit_sync', 'ingest', { kind:'adj', doc:{ id:'aj', number:'ADJ-1', status:'adjusted', party:'Physical inventory count', date:t.toISOString().slice(0, 10), refs:'', created:t, modified:t }, lines:L });
  for (const [, f] of luego) await f(); await rpc('audit_sync', 'run', { fetched:1 });
  await q(`update public.pwc_items i set synced_at=clock_timestamp(), stock_on_hand=stock_on_hand+coalesce((select sum(delta) from audit.doc_events e where e.item_id=i.zoho_id),0)`);
  const Z = Object.fromEntries((await q(`select zoho_id, stock_on_hand::int s from public.pwc_items`)).map(x => [x.zoho_id, x.s])), malos = [];
  for (let i = 0; i < NP; i++) if (Z[it(i)] !== shelf[i]) malos.push(`P${i} Zoho ${Z[it(i)]} estante ${shelf[i]}${avisa.has('I' + i) ? ' (avisado antes)' : ''} ${JSON.stringify(P['I' + i]?.movs?.map(m => [m.number, m.delta, m.change, m.final, m.sugerido]))}`);
  const cu = await rpc('audit_cuadre', 'detalle', {}), estCu = Object.fromEntries(cu.productos.map(x => [x.zoho_id, x.estado])), callados = malos.filter(m => !/\(avisado/.test(m) && !estCu[it(+m.match(/^P(\d+)/)[1])]), falsas = cu.productos.filter(x => ['shortage', 'surplus'].includes(x.estado) && Z[x.zoho_id] === shelf[+x.item_ref.slice(1)]);
  console.log(`semilla ${seed}: ${NP} productos, ${NO} órdenes, ${T.length} pasos (${luego.length} después del ajuste) · preguntas ${preguntas} · Zoho distinto del estante ${malos.length} (sin ningún aviso ${callados.length}) · avisos falsos ${falsas.length}`);
  if (process.env.VER) { (process.env.TARDE ? callados : malos).forEach(m => console.log('   ' + m)); falsas.slice(0, 3).forEach(f => console.log('   falso ' + JSON.stringify(f).slice(0, 500))); }
  if (process.env.VER) for (const m of malos) { const i = m.match(/^P(\d+)/)[1]; console.log('   > P' + i + ' contado ' + new Date(c1[i]).toISOString().slice(14,23), Object.entries(salida).filter(([k]) => k.endsWith('|' + i)).map(([k, v]) => k + ' ' + v.map(x => new Date(x[0]).toISOString().slice(14, 23) + ' x' + x[1])).join(' ; ')); } await c.end(); process.exit(malos.length + falsas.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
