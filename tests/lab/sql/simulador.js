// Simulador: órdenes al azar contra la verdad del estante. node sim.js <semilla0> <n> <db>
const { Client } = require('pg'); const { execSync } = require('child_process');
const [s0, N, DB, ONLY] = [+process.argv[2], +process.argv[3], process.argv[4], process.argv[5]];
const E = { ...process.env, PGHOST:process.env.PGHOST || '/tmp/pgs', PGPORT:process.env.PGPORT || '5544', PGUSER:'postgres' };
execSync(`dropdb --if-exists ${DB} 2>/dev/null; createdb -T ${process.env.BASE || 'base'} ${DB}`, { env:E, shell:'/bin/bash' });
const UID = '00000000-0000-0000-0000-000000000001', START = 40;
const rnd = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
(async () => {
  const c = new Client({ host:E.PGHOST, port:+E.PGPORT, user:'postgres', database:DB }); await c.connect();
  const q = async (t, a) => (await c.query(t, a)).rows;
  await q(`set jit=off`); await q(`select set_config('lab.uid','${UID}',false)`);
  await q(`create or replace function auth.role() returns text language sql as $$select ''::text$$`);
  await q(`insert into pi9.members(user_id,display_name,role) values ('${UID}','T','owner')`);
  const K = N * 4 + 4;
  await q(`insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status) select '5'||lpad(g::text,5,'0'),'S'||g,'P'||g,'MC',${START},now()-interval '3 days','active' from generate_series(0,${K}) g`);
  await q(`insert into pi9.items(item_ref,zoho_id,sku,name,kind,count_unit,source) select 'I'||g,'5'||lpad(g::text,5,'0'),'S'||g,'P'||g,'eligible','MC','x' from generate_series(0,${K}) g`);
  await q(`select pi9('open','{"name":"Of","mode":"official"}')`);
  const rpc = async (f, op, p) => (await q(`select ${f}($1,$2::jsonb) r`, [op, JSON.stringify(p)]))[0].r;
  const now = async () => (await q('select clock_timestamp() t'))[0].t;
  const uuid = () => require('crypto').randomUUID();
  const silent = [], asks = [], errs = [], cuad = [], sinres = [], stats = {};
  for (let n = 0; n < N; n++) {
    const seed = s0 + n; if (ONLY && seed !== +ONLY) continue;
    const R = rnd(seed), pick = a => a[Math.floor(R() * a.length)], p = x => R() < x, int = (a, b) => a + Math.floor(R() * (b - a + 1));
    const it = i => '5' + String(n * 4 + i).padStart(5, '0'), ref = i => 'I' + (n * 4 + i), log = [];
    const DF = +process.env.DIF || 0; const shelf = [0, 1, 2, 3].map(() => START + (DF && p(.35) ? int(-DF, DF) : 0)); log.push('estante real ' + shelf), counted = [null, null, null, null], tag = [];
    const pasos = []; const paso = (t, f) => pasos.push([t, f]);
    const mv = d => { for (const i in d) shelf[i] -= d[i]; };
    let docId = 0, num = 'INV-' + (30000 + seed), so = 'SO-' + String(40000 + seed).padStart(5, '0'), cur = null;
    const L = o => Object.entries(o).filter(([, v]) => v > 0).map(([i, v]) => ({ item_id:it(+i), name:'P' + (n * 4 + +i), qty:v }));
    const ingest = async (o, st, isNew, refs) => { const t = await now(); if (isNew) cur = { id:`d${seed}_${++docId}`, num, refs, created:t }; cur.o = o; cur.st = st;
      await rpc('audit_sync', 'ingest', { kind:'inv', doc:{ id:cur.id, number:cur.num, status:st, party:'X', date:t.toISOString().slice(0, 10), refs:cur.refs || '', created:cur.created, modified:t }, lines:L(o) }); await rpc('audit_sync', 'run', { fetched:1 }); };
    const gone = async () => { await rpc('audit_gone', 'resultado', { id:cur.id, existe:false }); };
    const ver = async () => { const d = (await q(`select zoho_modified from audit.docs where doc_id=$1`, [cur.id]))[0], base = (await q(`select max(id) m from audit.dispatch where kind='inv' and doc_id=$1`, [cur.id]))[0].m, pr = (await q(`select estado,preparado from audit.prep where number=$1`, [cur.num]))[0];
      return { req:uuid(), doc_id:cur.id, base, zoho_modified:(await q(`select zoho_modified::text t from audit.docs where doc_id=$1`, [cur.id]))[0].t, productos:L(cur.o).length, en_espera:pr?.estado === 'esperando' }; };
    const lin = s => Object.entries(cur.o).filter(([, v]) => v > 0).map(([i, v]) => ({ item_id:it(+i), salio:s[i] ?? v }));
    const vivo = {}; // físico ya salido
    const sale = d => { mv(d); for (const i in d) vivo[i] = (vivo[i] || 0) + d[i]; };
    const flujo = pick(['so', 'so', 'inv', 'inv', 'hold']);
    let final; // lo que de verdad salió
    if (flujo === 'so') {
      const o = { 0:int(1, 8), 1:int(1, 8) }, sal = { ...o }, ex = {};
      if (p(.35)) { sal[0] = int(0, o[0]); tag.push('salió menos'); }
      if (p(.5)) { ex[2] = int(1, 9); tag.push('agregado a mano nuevo'); }
      if (p(.2)) { ex[1] = int(1, 5); tag.push('agregado a mano +N de la orden'); }
      final = { 0:sal[0], 1:sal[1] + (ex[1] || 0), 2:ex[2] || 0, 3:0 };
      const soLin = () => q(`insert into audit.so_orders(so_id,number,so_date,status,customer,lines,lines_modified,zoho_modified,zoho_created) values ($1,$2,current_date,'draft','X',$3::jsonb,now(),now(),now())`, ['9' + seed, so, JSON.stringify(L(o).map(x => ({ ...x, qty_inv:0 })))]);
      paso(`SO ${JSON.stringify(o)}`, soLin);
      const orden = [];
      orden.push([`marca SO salió ${JSON.stringify(sal)}`, async () => { await rpc('audit_ordenes', 'marcar', { so_id:'9' + seed, lineas:Object.entries(sal).map(([i, v]) => ({ item_id:it(+i), salio:v })) }); sale(sal); }]);
      for (const i in ex) orden.push([`a mano ${i}:+${ex[i]}`, async () => { await rpc('audit_extras', 'agregar', { kind:'so', number:so, item_id:it(+i), qty:ex[i] }); sale({ [i]:ex[i] }); }]);
      if (p(.5)) orden.reverse(); orden.forEach(x => paso(...x));
      const modo = pick(['igual', 'igual', 'como salió', 'como salió', 'otra cantidad', 'producto de más', 'sin lo agregado']); tag.push('jefe: ' + modo);
      let inv = modo === 'igual' ? { ...o, 2:ex[2] || 0 } : modo === 'como salió' ? { ...final } : modo === 'otra cantidad' ? { 0:int(1, 9), 1:int(1, 9), 2:ex[2] ? int(1, 12) : 0 } : modo === 'producto de más' ? { ...final, 3:int(1, 6) } : { ...o };
      const draft = p(.4); if (draft) tag.push('draft primero');
      paso(`factura ${JSON.stringify(inv)} ${draft ? 'draft' : 'sent'}`, () => ingest(inv, draft ? 'draft' : 'sent', true, so));
      if (draft) paso('pasa a sent', () => ingest(inv, 'sent'));
      if (p(.25)) { tag.push('borra y rehace'); const mismo = p(.5); const inv2 = p(.5) ? { ...final } : inv;
        if (p(.5)) { paso('borrada', gone); paso(`rehecha ${mismo ? 'mismo' : 'otro'} número ${JSON.stringify(inv2)}`, () => { if (!mismo) num = 'INV-' + (60000 + seed); return ingest(inv2, 'sent', true, so); }); }
        else { let v; paso(`rehecha antes de ver el borrado, ${mismo ? 'mismo' : 'otro'} número ${JSON.stringify(inv2)}`, () => { v = cur; if (!mismo) num = 'INV-' + (60000 + seed); return ingest(inv2, 'sent', true, so); }); paso('se ve el borrado', async () => { await rpc('audit_gone', 'resultado', { id:v.id, existe:false }); }); }
        inv = inv2; }
      if (p(.4)) { tag.push('corrige al final'); paso(`jefe corrige a ${JSON.stringify(final)}`, () => ingest(final, 'sent')); }
    } else {
      const o = { 0:int(2, 9), 1:int(1, 8) }, draft = p(.3); if (draft) tag.push('draft');
      paso(`factura ${JSON.stringify(o)} ${draft ? 'draft' : 'sent'}`, () => ingest(o, draft ? 'draft' : 'sent', true, ''));
      if (draft && p(.6)) paso('pasa a sent', () => ingest(cur.o, 'sent'));
      if (p(.15)) { tag.push('cambia antes de marcar'); o[0] = int(2, 9); paso(`jefe cambia a ${JSON.stringify(o)}`, () => ingest({ ...o }, cur.st)); }
      if (p(.12)) { tag.push('rehecha antes de marcar'); paso('borrada', gone); paso('rehecha igual', () => ingest(cur.o, 'sent', true, '')); }
      if (flujo === 'inv') {
        const sal = { ...o }; let ex = {}, cambio = null;
        if (p(.35)) { sal[0] = int(0, o[0] - 1); tag.push('salió menos'); }
        if (p(.1)) { sal[1] = o[1] + int(1, 3); tag.push('salió más'); }
        if (p(.25)) { ex[2] = int(1, 6); tag.push('agregado'); }
        if (p(.2)) { cambio = int(1, 5); sal[0] = 0; tag.push('cambio por otro'); }
        final = { 0:sal[0], 1:sal[1], 2:ex[2] || 0, 3:cambio || 0 };
        const guarda = async s => { const b = await ver(); const ls = lin(s); if (cambio) Object.assign(ls.find(x => x.item_id === it(0)), { cambio_item_id:it(3), cambio_por:'P' + (n * 4 + 3), cambio_qty:cambio }); await rpc('audit_simple', 'guardar', { ...b, lineas:ls, extras:Object.entries(ex).map(([i, v]) => ({ item_id:it(+i), name:'P', qty:v })), bayonne:[], directo:[], no_directo:[] }); };
        paso(`marca ${JSON.stringify(final)}`, async () => { await guarda(sal); sale(final); });
        if (p(.2)) { tag.push('deshacer y marcar otra vez'); paso('deshacer y marcar', async () => { const id = (await q(`select max(id) m from audit.dispatch where doc_id=$1`, [cur.id]))[0].m; await rpc('audit_simple', 'deshacer', { req:uuid(), doc_id:cur.id, id }); await guarda(sal); }); }
      } else {
        const f = int(1, o[0]); final = { 0:o[0], 1:o[1], 2:0, 3:0 };
        paso(`en espera, faltan ${f}`, async () => { const b = await ver(); await rpc('audit_simple', 'esperar', { ...b, lineas:lin({ 0:o[0] - f }), extras:[], bayonne:[], faltan:[{ item_id:it(0), qty_pendiente:f }] }); });
        const m = pick(['llegó', 'no_va', 'despues-salio', 'despues-no', 'despues-abierto']); tag.push(m);
        if (m === 'llegó') paso('ya llegó, sale todo', async () => { const b = await ver(); await rpc('audit_simple', 'guardar', { ...b, lineas:lin({}), extras:[], bayonne:[], resto:[] }); sale({ 0:o[0], 1:o[1] }); });
        else { const md = m === 'no_va' ? 'no_va' : 'despues'; final[0] = o[0] - f;
          paso(`enviar así ${md}`, async () => { const b = await ver(); await rpc('audit_simple', 'guardar', { ...b, lineas:lin({ 0:o[0] - f }), extras:[], bayonne:[], resto:[{ item_id:it(0), qty:f, modo:md }] }); sale({ 0:o[0] - f, 1:o[1] }); });
          if (m === 'despues-salio') { final[0] = o[0]; paso('salió el resto', async () => { await rpc('audit_simple', 'resto', { req:uuid(), doc_id:cur.id, modo:'salio' }); sale({ 0:f }); }); }
          if (m === 'despues-no') paso('ya no se manda', async () => { await rpc('audit_simple', 'resto', { req:uuid(), doc_id:cur.id, modo:'no_va' }); }); }
      }
      const fi = final;
      paso('pasa a sent', async () => { if (cur.st === 'draft') await ingest(cur.o, 'sent'); });
      if (p(.25)) { tag.push('rehecha después'); const c2 = p(.5) ? { ...fi } : { ...o }; paso('borrada', gone); paso(`rehecha mismo número ${JSON.stringify(c2)}`, () => ingest(c2, 'sent', true, '')); }
      if (p(.35)) { tag.push('corrige al final'); paso(`jefe corrige a ${JSON.stringify(fi)}`, () => ingest(fi, 'sent')); }
    }
    // cada producto se cuenta en un momento al azar
    const cu = [0, 1, 2, 3].map(i => [int(0, pasos.length), i]);
    let fallo = null;
    for (let k = 0; k <= pasos.length; k++) {
      for (const [w, i] of cu) if (w === k) { await q(`insert into pi9.entries(id,campaign_id,item_ref,user_id,device,op,qty,unit,client_at,server_at) select gen_random_uuid(),id,$1,'${UID}','L',case when $2::int=0 then 'zero' else 'count' end,$2::int,'MC',clock_timestamp(),clock_timestamp() from pi9.campaigns where status='open'`, [ref(i), shelf[i]]); counted[i] = shelf[i]; log.push(`  cuenta ${i}=${shelf[i]}`); }
      if (k < pasos.length) { log.push(pasos[k][0]); try { await pasos[k][1](); } catch (e) { fallo = e.message; log.push('  ERROR ' + e.message); break; } }
    }
    if (fallo) { errs.push([seed, fallo, tag.join(', '), log]); continue; }
    await rpc('audit_sync', 'ingest', { kind:'inv', doc:{ id:'zz' + seed, number:'INV-Z' + seed, status:'draft', party:'X', date:'2026-12-01', refs:'', created:await now(), modified:await now() }, lines:[] });
    const est = await rpc('audit_conteo', 'estado', {}), aj = {};
    let sc = '';
    for (const i of [0, 1, 2, 3]) { const x = est.productos.find(y => y.item_ref === ref(i)), ev = +(await q(`select coalesce(sum(delta),0) s from audit.doc_events where item_id=$1`, [it(i)]))[0].s;
      aj[i] = counted[i] - (START + (+x?.ajuste_antes || 0)); const zoho = START + ev + aj[i], d = +x?.sin_decidir || 0;
      const linea = [seed, `prod ${i}: Zoho quedaría ${zoho}, estante ${shelf[i]}${d ? `, pregunta ${d}` : ''}`, flujo + ' | ' + tag.join(', '), log, x?.movs?.map(m => `${m.number} ${m.delta} ${m.change} → ${m.final}/${m.sugerido}${m.respuesta ? ' resp ' + m.respuesta : ''}`), x?.en_espera];
      const falta = (cur.o[i] || 0) - final[i];
      if (d) { const M = x.movs, u = M.filter(m => m.final == null), fijo = counted[i] + M.filter(m => m.final === 'despues').reduce((a, m) => a + +m.delta, 0); let ok = false;
        // Zoho al final = contado + lo que salió después. Las órdenes en espera se suman aparte.
        for (let b = 0; b < 1 << u.length; b++) { let z = fijo - (+x.en_espera || 0); u.forEach((m, j) => { if (b >> j & 1) z += +m.delta; }); if (z === shelf[i] || z === shelf[i] - falta) ok = true; }
        if (!ok) { sinres.push([seed, `prod ${i}: ninguna respuesta da ${shelf[i]}`, flujo + ' | ' + tag.join(', '), log, M.map(m => `${m.number} ${m.delta} ${m.change} → ${m.final}/${m.sugerido}`), x.en_espera]); } } if (zoho !== shelf[i] && zoho !== shelf[i] - falta) (d ? asks : silent).push(linea); else if (d) asks.push(linea);
      stats[flujo] = (stats[flujo] || 0) + 1; }
  }
  // El jefe aplica el ajuste del conteo de lo que quedó decidido: Audit no debe dar falsas diferencias.
  { const est = await rpc('audit_conteo', 'estado', {}), P = Object.fromEntries(est.productos.map(x => [x.item_ref, x])), tot = await q(`select t.item_ref, t.total::int, c.zoho_id from pi9.totals t join pi9.cut c using(campaign_id,item_ref)`), t = await now(), L = [], pend = new Set();
    for (const r of tot) { const x = P[r.item_ref]; if (x?.sin_decidir) { pend.add(r.item_ref); continue; } const a = r.total - (START + (+x?.ajuste_antes || 0)); if (a) L.push({ item_id:r.zoho_id, name:'x', qty:a }); }
    await rpc('audit_sync', 'ingest', { kind:'adj', doc:{ id:'aj1', number:'ADJ-1', status:'adjusted', party:'Physical inventory count', date:t.toISOString().slice(0, 10), refs:'', created:t, modified:t }, lines:L }); await rpc('audit_sync', 'run', { fetched:1 });
    await q(`update public.pwc_items i set synced_at=clock_timestamp(), stock_on_hand=${START}+coalesce((select sum(delta) from audit.doc_events e where e.item_id=i.zoho_id),0)`);
    for (const x of (await rpc('audit_cuadre', 'detalle', {})).productos) if (!pend.has(x.item_ref)) { const g = +x.item_ref.slice(1), sd = s0 + Math.floor(g / 4); cuad.push([sd, `prod ${g % 4}: estado ${x.estado} dif ${x.dif}`, '', [], JSON.stringify(x).slice(0, 700), P[x.item_ref] ? JSON.stringify(P[x.item_ref].movs.map(m => [m.number, m.delta, m.final])) : '']); } }
  console.log(JSON.stringify({ stats, silent:silent.length, asks:asks.length, errs:errs.length, sinres:sinres.length, cuad:cuad.length }));
  require('fs').writeFileSync(`${require("os").tmpdir()}/sim_${DB}.json`, JSON.stringify({ silent, asks, errs, sinres, cuad }, null, 1));
  await c.end();
})().catch(e => { console.error(e); process.exit(1); });
