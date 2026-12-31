// Ensayo «después del conteo»: órdenes, compras, llegadas sin P.O., créditos, recuentos y lo que hace el jefe en Zoho, al azar y mezclado sobre los mismos productos.
// Compara nuestro stock con el estante «de verdad» después de CADA paso, y al final (el jefe ya corrigió todo) Zoho contra nuestro stock y el Guardián.
// COPIA LOCAL, datos inventados. Uso: BASE=<copia> PGHOST=/tmp/pgs PGPORT=5544 node tests/lab/sql/despues_conteo.js <semilla> <n> <db> [solo esta semilla]
const { Client } = require('pg'), { execSync } = require('child_process'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const [s0, N, DB, ONLY] = [+process.argv[2], +process.argv[3], process.argv[4], process.argv[5]], CERRADO = !!process.env.CERRADO;
const E = { ...process.env, PGHOST:process.env.PGHOST || '/tmp/pgs', PGPORT:process.env.PGPORT || '5544', PGUSER:'postgres' }, UID = '00000000-0000-0000-0000-000000000001';
const rnd = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const hasta = (f, m) => { const t = fs.readFileSync(path.join(__dirname, f), 'utf8'), i = m ? t.indexOf('\\echo ' + m) : -1; return i < 0 ? t : t.slice(0, i); };
const X = 4, TOT = 40 + X * (N + 1);
execSync(`dropdb --if-exists ${DB} 2>/dev/null; createdb -T ${process.env.BASE || 'base'} ${DB}`, { env:E, shell:'/bin/bash' });
const pre = hasta('simple.sql', '== A. Marcar') + hasta('stock.sql', '== 1. Salidas') + hasta('llegada_sin_po.sql', '== 1. Anotar') + `
create or replace function audit.guardian_desde() returns timestamptz language sql stable as $$select now()-interval '1 day 12 hours'$$;
insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status) select '100'||g,'S'||g,'ITEM '||g,'MC',20,now()-interval '3 days','active' from generate_series(61,${TOT}) g;
insert into pi9.items(item_ref,zoho_id,sku,name,kind,count_unit,source) select 'I'||g,'100'||g,'S'||g,'ITEM '||g,'eligible','MC','x' from generate_series(61,${TOT}) g;
insert into pi9.cut(campaign_id,item_ref,zoho_id,sku,name,kind,count_unit,zoho_stock,zoho_status) select c.id,'I'||g,'100'||g,'S'||g,'ITEM '||g,'eligible','MC',20,'active' from pi9.campaigns c, generate_series(61,${TOT}) g;
select count(cuenta('I'||g,20,now()-interval '1 day')) from generate_series(41,${TOT}) g;
update public.pwc_items set stock_on_hand=20, synced_at=now()-interval '20 hours';
${CERRADO ? `select pi9('close',jsonb_build_object('confirm',(select id::text from pi9.campaigns)));` : ''}
analyze;`;
execSync(`psql -q ${DB} -f -`, { env:E, input:pre, stdio:['pipe', 'ignore', 'pipe'] });
(async () => {
  const c = new Client({ host:E.PGHOST, port:+E.PGPORT, user:'postgres', database:DB }); await c.connect();
  const q = async (t, a) => (await c.query(t, a)).rows, uno = async (t, a) => { const r = (await q(t, a))[0]; return r && Object.values(r)[0]; };
  await q('set jit=off'); await q('select set_config($1,$2,false)', ['lab.uid', UID]);
  const J = JSON.stringify, fallas = [], cuenta = {}; let pasos = 0;
  for (let n = 0; n < N; n++) {
    const seed = s0 + n; if (ONLY && seed !== +ONLY) continue;
    const R = rnd(seed), p = x => R() < x, int = (a, b) => a + Math.floor(R() * (b - a + 1)), G = [1, 2, 3, 4].map(i => 40 + n * X + i), id = g => '100' + g;
    const shelf = Object.fromEntries(G.map(g => [g, 20])), log = [], inv = {}, bills = {}, cns = {}; let k = 0, mal = null;
    const uid = t => `${t}${seed}x${++k}`, num = t => `${t}-${String(seed * 20 + (++k)).padStart(5, '0')}`, mv = (d, s) => { for (const g in d) shelf[g] += s * d[g]; };
    const pick = () => { const o = {}; for (const g of G) if (p(.5)) o[g] = int(1, 5); if (!Object.keys(o).length) o[G[0]] = int(1, 5); return o; };
    const li = o => J(Object.fromEntries(Object.entries(o).filter(([, v]) => v > 0))), mas = (a, b) => { const o = { ...a }; for (const g in b) o[g] = (o[g] || 0) + b[g]; return o; };
    const zoho = async () => { const z = Object.fromEntries(G.map(g => [g, 20])); for (const d of Object.values(inv)) if (d.st === 'sent') for (const g in d.l) z[g] -= d.l[g]; for (const d of [...Object.values(bills), ...Object.values(cns)]) if (d.st === 'open') for (const g in d.l) z[g] += d.l[g];
      await q(`insert into public.pwc_history(run_id,zoho_id,observed_at,event,before_row,after_row,new_negative,status_changed) select gen_random_uuid(),i.zoho_id,clock_timestamp(),'change',jsonb_build_object('stock_on_hand',i.stock_on_hand),jsonb_build_object('stock_on_hand',(z.value)::numeric),false,false from public.pwc_items i join jsonb_each_text($1::jsonb) z on i.zoho_id='100'||z.key where i.stock_on_hand<>(z.value)::numeric`, [J(z)]);
      await q(`update public.pwc_items i set stock_on_hand=(z.value)::numeric, synced_at=clock_timestamp() from jsonb_each_text($1::jsonb) z where i.zoho_id='100'||z.key`, [J(z)]); await q('insert into audit.runs(fetched,finished_at) values(1,clock_timestamp())'); return z; };
    const doc = async (kind, D) => { const t = await uno('select clock_timestamp()'); D.creado ||= t; if (kind === 'bill') { await q('drop table if exists _new'); await q(`select audit_sync('ingest',jsonb_build_object('kind','bill','doc',jsonb_build_object('id',$1::text,'number',$2::text,'status',$3::text,'party','P','date',current_date,'refs',$4::text,'created',$5::timestamptz,'modified',$6::timestamptz),'lines',li($7::jsonb)))`, [D.id, D.num, D.st, D.refs, D.creado, t, li(D.l)]); }
      else if (kind === 'cn') { await q('drop table if exists _new'); await q(`select audit_sync('ingest',jsonb_build_object('kind','cn','doc',jsonb_build_object('id',$1::text,'number',$2::text,'status',$3::text,'party','C','date',current_date,'created',$4::timestamptz,'modified',$5::timestamptz),'lines',coalesce(li($6::jsonb),'[]')))`, [D.id, D.num, D.st, D.creado, t, li(D.l)]); }
      else await q('select fact($1,$2,$3,$4,li($5::jsonb),$6,$7)', [D.id, D.num, D.refs, D.creado, li(D.l), D.st, t]); await zoho(); };
    // ---- una orden
    const orden = function* () {
      const so = num('SO'), pide = pick(), sale = {}; for (const g in pide) sale[g] = p(.7) ? pide[g] : int(0, pide[g]); const ex = p(.25) ? { [G[int(0, 3)]]:int(1, 3) } : {}; for (const g in ex) if (pide[g]) delete ex[g];
      const total = mas(sale, ex), D = { id:uid('f'), num:num('INV'), refs:p(.75) ? so : null, st:p(.4) ? 'draft' : 'sent', l:pide }; let hecha = false; const por = D.refs && p(.5);
      if (por) { yield ['orden ' + so + ' ' + li(pide) + ' sale ' + li(sale) + ' extra ' + li(ex), async () => { const sid = uid('s'); await q(`insert into audit.so_orders(so_id,number,so_date,status,customer,lines,zoho_modified,lines_modified,zoho_created) values($1,$2,current_date,'open','X',(select jsonb_agg(x||'{"qty_inv":0}') from jsonb_array_elements(li($3::jsonb)) x),clock_timestamp(),clock_timestamp(),clock_timestamp())`, [sid, so, li(pide)]);
          await q(`select audit_ordenes('marcar',jsonb_build_object('so_id',$1::text,'lineas',$2::jsonb))`, [sid, J(Object.entries(sale).map(([g, v]) => ({ item_id:id(g), salio:v })))]); for (const g in ex) await q(`select audit_extras('agregar',jsonb_build_object('kind','so','number',$1::text,'item_id',$2::text,'qty',$3::numeric))`, [so, id(g), ex[g]]); mv(total, -1); hecha = true; }]; }
      if (por && p(.3)) D.l = total; if (!Object.values(D.l).some(v => v > 0)) D.l = pide;
      yield [`factura ${D.num} ${D.refs || ''} ${D.st} ${li(D.l)}`, async () => { inv[D.id] = D; await doc('inv', D); }];
      const guarda = async (s, x = {}, e = {}) => { const sal = {}; for (const g in D.l) sal[g] = s[g] || 0; await q(`select audit_simple('guardar',pantalla($1,$2::jsonb,$3::jsonb))`, [D.id, J(sal), J({ ...x, extras:Object.entries(e).filter(([, v]) => v > 0).map(([g, v]) => ({ item_id:id(g), name:'ITEM ' + g, qty:v })) })]); };
      if (!por) {
        if (p(.3)) { const g0 = Object.keys(pide)[0]; yield ['en espera falta ' + g0, async () => { const s = { ...pide }; s[g0] = 0; await q(`select audit_simple('esperar',pantalla($1,$2::jsonb,$3::jsonb))`, [D.id, J(s), J({ faltan:[{ item_id:id(g0), qty_pendiente:pide[g0] }] })]); }]; }
        const by = p(.15) ? Object.keys(sale).find(g => sale[g] > 0) : null;
        yield [`marca ${D.num} sale ${li(sale)} extra ${li(ex)}${by ? ' Bayonne ' + by : ''}`, async () => { await guarda(sale, by ? { bayonne:[{ item_id:id(by), qty:1 }] } : {}, ex); mv(total, -1); if (by) { shelf[by] += 1; D.by = by; } hecha = true; }];
        if (p(.2)) { yield ['deshacer ' + D.num, async () => { await q('select desh($1)', [D.id]); mv(total, 1); if (by) shelf[by] -= 1; }]; yield ['marca otra vez', async () => { await guarda(sale, by ? { bayonne:[{ item_id:id(by), qty:1 }] } : {}, ex); mv(total, -1); if (by) shelf[by] += 1; }]; }
      }
      const cam = int(0, 3); for (let i = 0; i < cam; i++) { const r = R();
        if (r < .3) yield ['el jefe corrige ' + D.num, async () => { D.l = Object.values(total).some(v => v) ? total : pide; await doc('inv', D); }];
        else if (r < .5) yield ['el jefe pasa a sent ' + D.num, async () => { D.st = 'sent'; await doc('inv', D); }];
        else if (r < .75) yield ['el jefe borra y rehace ' + D.num + ' mismo número', async () => { await q(`select audit_gone('resultado',jsonb_build_object('id',$1::text,'existe',false))`, [D.id]); delete inv[D.id]; Object.assign(D, { id:uid('f'), creado:null, l:Object.values(total).some(v => v) ? total : pide }); inv[D.id] = D; await doc('inv', D); }];
        else if (D.refs) yield ['el jefe borra ' + D.num + ' y hace otra con otro número', async () => { await q(`select audit_gone('resultado',jsonb_build_object('id',$1::text,'existe',false))`, [D.id]); delete inv[D.id]; Object.assign(D, { id:uid('f'), num:num('INV'), creado:null }); inv[D.id] = D; await doc('inv', D); }];
      }
      D.fin = async () => { D.l = { ...total }; if (D.by) D.l[D.by] -= 1; if (!Object.values(D.l).some(v => v > 0)) { D.st = 'void'; D.l = pide; } else D.st = 'sent'; await doc('inv', D);
        // Una factura rehecha sale otra vez en «Por preparar»: Christian la marca con lo que dice.
        if (D.st === 'sent' && !await uno(`select 1 from audit.dispatch where kind='inv' and doc_id=$1`, [D.id]) && !await uno('select audit.so_salio($1)', [D.refs || ''])) { log.push('marca la rehecha ' + D.num); await guarda(D.l); } };
    };
    // ---- una compra
    const compra = function* () {
      const po = num('PO'), pide = pick(), vino = {}; for (const g in pide) vino[g] = p(.7) ? pide[g] : int(0, pide[g]); const B = { id:uid('b'), num:uid('B'), refs:po, st:'open', l:pide }, r = R(); let lle = null, visto = false;
      const rec = async v => q(`select audit_po_recibo('guardar',jsonb_build_object('po',$1::text,'req',gen_random_uuid(),'base',coalesce((select max(id) from audit.po_recibo where po_number=$1),0),'lineas',(select jsonb_agg(jsonb_build_object('k','100'||key||'#1','llego',value)) from jsonb_each($2::jsonb))))`, [po, J(v)]);
      if (r < .3) yield [`llegó sin P.O. ${li(vino)}`, async () => { if (!Object.values(vino).some(v => v)) vino[Object.keys(vino)[0]] = 1; lle = await uno('select lleg($1::jsonb)', [li(vino)]); mv(vino, 1); visto = true; }];
      else if (r < .6) { yield [`P.O. ${po} ${li(pide)} recibe ${li(vino)}`, async () => { await q(`insert into audit.po_status(po_id,po_number,vendor,po_date,order_status,billed_status,received_status,observed_at,zoho_modified) values($1,$2,'P',current_date,'issued','to_be_billed','to_be_received',now(),now())`, [po, po]); await q(`insert into audit.po_lineas(po_id,lineas,leida_at,zoho_modified) select $1,jsonb_agg(jsonb_build_object('k','100'||key||'#1','item_id','100'||key,'name','ITEM '||key,'pedido',value)),now(),now() from jsonb_each($2::jsonb)`, [po, J(pide)]);
          await rec(vino); mv(vino, 1); visto = true; }]; if (p(.3)) yield ['corrige lo recibido ' + po, async () => { const g = Object.keys(vino)[0], d = vino[g] ? -1 : 1; vino[g] += d; shelf[g] += d; await rec(vino); }]; }
      yield [`Bill ${B.num} de ${po} ${li(pide)}`, async () => { bills[B.id] = B; await doc('bill', B); }];
      if (r < .3) yield ['es la misma llegada', async () => { const x = await uno('select es($1,$2)', [lle, 'po:' + po]); if (x !== 'ok') throw Error('es: ' + x); }];
      const marca = async () => { const full = Object.keys(B.l).every(g => B.l[g] === (vino[g] || 0)); await q(`select audit_write('despacho',jsonb_build_object('kind','bill','doc_id',$1::text,'estado',$2::text,'lineas',$3::jsonb))`, [B.id, full ? 'completo' : 'falto', J(full ? [] : Object.keys(B.l).map(g => ({ item_id:id(g), salio:vino[g] || 0 })))]); if (!visto) { mv(vino, 1); visto = true; } };
      if (r >= .6 || p(.4)) yield [`marca el Bill, vino ${li(vino)}`, marca];
      if (p(.4)) { yield ['el jefe borra el Bill', async () => { await q(`select audit_gone_bill('resultado',jsonb_build_object('id',$1::text,'existe',false))`, [B.id]); delete bills[B.id]; await zoho(); }]; yield ['y lo rehace con la misma P.O.', async () => { Object.assign(B, { id:uid('b'), num:uid('B'), creado:null }); bills[B.id] = B; await doc('bill', B); }]; if (p(.4)) yield ['marca el Bill nuevo', marca]; }
      B.fin = async () => { B.l = { ...vino }; if (!Object.values(vino).some(v => v)) { await q(`select audit_gone_bill('resultado',jsonb_build_object('id',$1::text,'existe',false))`, [B.id]); delete bills[B.id]; await zoho(); } else await doc('bill', B); };
      if (!B.finOk) finales.push(() => B.fin());
    };
    const credito = function* () { const l = { [G[int(0, 3)]]:int(1, 4) }, g = Object.keys(l)[0], C = { id:uid('c'), num:uid('CN-'), st:'open', l }, v = { [g]:p(.4) ? l[g] : p(.5) ? 0 : int(0, l[g]) };
      yield [`crédito ${li(l)}`, async () => { cns[C.id] = C; await doc('cn', C); }];
      yield [`regresó ${J(v)}`, async () => { const L = await uno(`select jsonb_agg(jsonb_build_object('item_id',item_id,'qty',qty-cubre,'vuelve',$2::numeric)) from audit.creditos() where doc_id=$1`, [C.id, v[g]]); const r = await uno(`select audit_devolucion('responder',jsonb_build_object('doc_id',$1::text,'llegada',null,'lineas',$2::jsonb))`, [C.id, J(L)]);
        if (r?.pregunta) await q(`select audit_devolucion('responder',jsonb_build_object('doc_id',$1::text,'llegada','otra','lineas',$2::jsonb))`, [C.id, J(L)]); mv(v, 1); }];
      finales.push(async () => { C.l = v[g] ? v : {}; if (!v[g]) { C.st = 'void'; C.l = l; } await doc('cn', C); }); };
    const recuento = function* () { const g = G[int(0, 3)]; yield ['recuento ' + g, async () => { await q(`select audit_stock('anotar',jsonb_build_object('number','INV-1','casos',jsonb_build_array(jsonb_build_object('item_id',$1::text,'tipo','hay','salio',1,'pedido',1,'nuestro',1))))`, [id(g)]); await q(`select audit_stock('contado',jsonb_build_object('item_id',$1::text,'qty',$2::numeric))`, [id(g), shelf[g]]); }]; };
    const finales = [], act = []; for (let i = int(1, 2); i > 0; i--) act.push(orden()); if (p(.7)) act.push(compra()); if (p(.35)) act.push(credito()); if (p(.25)) act.push(recuento());
    const mira = async donde => { const h = Object.fromEntries((await q('select item_id, hay::float8 h from audit.stock() where item_id=any($1)', [G.map(id)])).map(r => [r.item_id.slice(3), r.h])); const d = G.filter(g => h[g] !== shelf[g]); if (d.length) mal = `${donde}: ${d.map(g => `${g} app ${h[g]} estante ${shelf[g]}`).join(', ')}`; };
    try {
      while (act.length && !mal) { const i = int(0, act.length - 1), s = act[i].next(); if (s.done) { act.splice(i, 1); continue; } log.push(s.value[0]); await s.value[1](); pasos++; await mira('nuestro stock'); }
      if (!mal) { for (const f of finales) { await f(); } for (const D of Object.values(inv)) if (D.fin) await D.fin(); log.push('el jefe corrige todo'); await mira('después de que el jefe corrige');
        const z = await zoho(), gd = G.filter(g => z[g] !== shelf[g]); if (!mal && gd.length) mal = 'el ensayo mismo no cuadra ' + J([z, shelf]);
        const df = await q('select item_id, dif::float8 d, zoho::float8 z from audit.zoho_dif() where item_id=any($1) and dif<>0', [G.map(id)]); if (!mal && df.length) mal = 'diferencia falsa con Zoho: ' + J(df);
        if (!mal) { const ca = await q(`select tipo, number, lineas from audit.guardian_casos() g where exists (select 1 from jsonb_array_elements(g.lineas) y where y->>'item_id'=any($1))`, [G.map(id)]); for (const x of ca) cuenta['guardián ' + x.tipo] = (cuenta['guardián ' + x.tipo] || 0) + 1; if (process.env.VER) for (const x of ca) console.log(seed, 'GUARDIÁN', J(x), '\n   ' + log.join('\n   ')); } }
    } catch (e) { mal = 'error: ' + e.message; }
    if (mal) { fallas.push(seed); console.log(`FAIL semilla ${seed} → ${mal}`); if (process.env.VER || ONLY) console.log('   ' + log.join('\n   ')); }
  }
  console.log(`semillas ${s0}..${s0 + N - 1}: ${pasos} pasos, ${fallas.length} con falla · ${J(cuenta)}`); await c.end();
})();
