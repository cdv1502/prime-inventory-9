const { chromium, devices } = require('playwright'); const fs = require('fs'); const { makeGas } = require('./gas.js');
const KEY = 'k'.repeat(40), U = 'https://script.google.com/macros/s/LABTEST123/exec';
const G = makeGas(fs.readFileSync(require('path').join(__dirname, '../../') + 'pallet/apps-script.gs', 'utf8'), KEY);
const mes = new Date().toLocaleString('en-CA', { timeZone: 'America/New_York' }).slice(0, 7);
const M = G.root.createFolder(mes); const f1 = M.createFolder('18846'); const v = f1.createFolder('videos'); const inv = f1.createFolder('invoice');
G.File('18846 Pallet 1 de 2.mp4', v.getId(), 'video/mp4', Buffer.from('x'));
G.File('Scanned_20261219.pdf', inv.getId(), 'application/pdf', fs.readFileSync(__dirname + '/scan.pdf'));
const e1 = M.createFolder('est 678'); e1.createFolder('invoice'); G.File('Scanned_est.pdf', e1.getFoldersByName('invoice').next().getId(), 'application/pdf', fs.readFileSync(__dirname + '/scan.pdf'));
// Mal guardados (caso real 19-dic): PDF suelto en el mes con el número en el nombre, otro sin número, y un SO sin factura todavía
G.File('18846.pdf', M.getId(), 'application/pdf', fs.readFileSync(__dirname + '/scan.pdf'));
G.File('Scanned_20261220-0915.pdf', M.getId(), 'application/pdf', fs.readFileSync(__dirname + '/scan.pdf'));
const s99 = M.createFolder('so 09099'); G.File('so99.pdf', s99.createFolder('invoice').getId(), 'application/pdf', fs.readFileSync(__dirname + '/scan.pdf'));
// Papel viejo (antes del 19-dic) ya marcado sin pegarse: la central lo tiene en la lista de atrasados
const f42 = M.createFolder('18842'); const old42 = G.File('Scanned_20261218-1453.pdf', f42.createFolder('invoice').getId(), 'application/pdf', fs.readFileSync(__dirname + '/scan.pdf'), 'Prime Audit ✓ 2026-12-19 17:37');
const ATR = [{ id: old42.getId(), carpeta: '18842', numero: 'INV-18842', name: 'Scanned_20261218-1453.pdf', mime: 'application/pdf' }];
const FX = { estado: { ultima: { fin: new Date().toISOString() }, alertas: 563, eventos: 3049, no_cuadra: 0, alertas_7d: 215, documentos: 173, sin_marcar: 53, casos_abiertos: 0, llegadas_sin_marcar: 4, po_por_recibir: 4, casos_corregidos_zoho: 0 },
  bills: [{ kind: 'bill', doc_id: 'b1', number: '171', party: 'choice', doc_date: '2026-12-14', refs: 'PO-01384', po: 'PO-01384', prs: 'PR-00927', zoho_rec: 'completo', cajas: 63 },
    { kind: 'bill', doc_id: 'b2', number: '4003', party: 'THREE KING', doc_date: '2026-12-18', refs: 'PO-01388', po: 'PO-01388', zoho_rec: 'pendiente', qty_yet: 120, cajas: 120 }],
  despachos: [{ kind: 'inv', refs: 'SO-09015 · VAN-864123', cajas: 2.32, fotos: 0, party: 'Hkahstore Set Store', doc_id: 'd48', number: 'INV-18848', doc_date: '2026-12-18' },
    { kind: 'inv', refs: 'PH-13977404', cajas: 536, fotos: 8, party: 'KING OUTLET', doc_id: 'd46', number: 'INV-18846', doc_date: '2026-12-18' }] };
const DOC = { doc: { kind: 'inv', doc_id: 'd46', number: 'INV-18846', party: 'KING OUTLET', refs: 'PH-13977404', doc_date: '2026-12-18', status: 'paid' },
  lineas: [1, 2, 3].map(p => ({ pos: p, item_id: 'I' + p, name: 'ITEM ' + p, qty: 2, kind: 'inv', doc_id: 'd46' })), eventos: [], historia: [], evidencias: [], despacho: null, no_cuadra: [], caso: null };
const ok = (n, c, i = '') => console.log(c ? 'PASS' : 'FAIL', n, i);
(async () => {
  const br = await chromium.launch(); const ctx = await br.newContext({ ...devices['Galaxy S9+'] }); const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  const S = { up: [], ev: [], slip: 0, reg: 0, desp: [] };
  await pg.route(U, async r => { const a = JSON.parse(r.request().postData()).a; if (a === 'nuevos' && S.drv?.length) { S.veces = (S.veces || 0) + 1; const f = S.drv.shift(); if (f === 'lento') { S.llego = true; await new Promise(z => setTimeout(z, 2500)); return r.abort().catch(() => {}); } if (f === 'lock') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Lock timeout: another process was holding the lock for too long.' }) }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(G.doPost(r.request().postData())) }); });
  await pg.route('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/*', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync((process.env.PDFJS || __dirname + '/node_modules/') + 'pdfjs-dist/build/' + r.request().url().split('/').pop()) }));
  await pg.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async r => {
    const q = r.request(), p = new URL(q.url()).pathname, j = (b, s = 200) => r.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    const tok = (q.headers().authorization || '').slice(7);
    if (p === '/auth/v1/token') { const b = q.postDataJSON(); return b.password === 'pw' ? j({ access_token: b.email === 'owner@lab' ? 'tok-o' : 'tok-c', refresh_token: 'r', expires_at: Date.now() / 1000 + 3600, user: { email: b.email } }) : j({ error_description: 'Invalid login credentials' }, 400); }
    if (tok === 'tok-c') return j({ message: 'Solo el titular puede ver la auditoría' }, 400);
    if (p === '/rest/v1/rpc/audit_read') { const b = q.postDataJSON(); if (b.op === 'documento') return j(['INV-18846'].includes(b.p.q) ? { ...DOC, evidencias: S.ev } : b.p.q === 'INV-18842' ? { ...DOC, doc: { ...DOC.doc, doc_id: 'd42', number: 'INV-18842', party: 'Star Importers' }, evidencias: [] } : null); return j(b.op === 'despachos' && b.p.kind === 'bill' ? FX.bills : FX[b.op] ?? []); }
    if (p === '/rest/v1/rpc/audit_po_por_llegar') { if (S.poFalla) return j({ message: 'sin función' }, 404); const b = q.postDataJSON(); return j([{ po: 'PO-01392', vendor: 'ADALYA INC', date: '2026-12-27', borrador: false, cajas: 153, faltan: 153 }, { po: 'PO-01393', vendor: 'choice', date: '2026-12-28', borrador: true, cajas: 97, faltan: 97 }].filter(x => !b.q || (x.po + x.vendor).toLowerCase().includes(b.q.toLowerCase()))); }
    if (p === '/rest/v1/rpc/audit_write') { const b = q.postDataJSON(); if (b.op === 'despacho') S.desp.push(b.p); if (b.op === 'evidencia') { S.ev.push({ id: S.ev.length + 1, path: b.p.path, tipo: b.p.tipo }); return j({ ok: true }); } return j({ ok: true }); }
    if (p === '/rest/v1/rpc/audit_drive_atrasados') { const b = q.postDataJSON(); if (b.op === 'hecho') { const i = ATR.findIndex(x => x.id === b.p.id); if (i >= 0) ATR.splice(i, 1); return j({ ok: true }); } return j(ATR); }
    if (p === '/rest/v1/rpc/audit_conteo') return j({ campana: { name: 'practica', status: 'open' }, productos: [], pendientes: 0 });
    if (p === '/rest/v1/rpc/audit_pallet_registrar') { S.reg++; return j(true); }
    if (p.startsWith('/storage/v1/object/sign/')) return j({ signedURL: '/object/sign/x?t=1' });
    if (p.startsWith('/storage/v1/object/audit-evidence/')) { S.up.push(p); return j({ Key: p }); }
    if (p === '/functions/v1/audit-read-slip') { S.slip++; return j({ lineas: DOC.lineas.map(l => ({ pos: l.pos, item_id: l.item_id, name: l.name, facturado: 2, estado: l.pos === 2 ? 'sin_check' : 'check', salio: l.pos === 2 ? 0 : 2, nota: '' })), comentario: 'Línea 2 sin check.', paginas: 2, costo_usd: 0.001 }); }
    return j({ message: 'no mock ' + p }, 404);
  });
  await pg.goto('http://localhost:8099/pallet/'); await pg.evaluate(([u, k]) => { localStorage.setItem('pi9.session', JSON.stringify({ access: 'tok-o', exp: 9e9 })); localStorage.setItem('pallet.cfg', JSON.stringify({ u, k })); }, [U, KEY]);
  await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('#em');
  ok('sesión de PI9 no abre Audit (login separado)', true);
  ok('logo arriba (se carga)', await pg.waitForFunction(() => document.querySelector('header h1 img')?.naturalWidth > 0, null, { timeout: 5000 }).then(() => true, () => false));
  await pg.fill('#em', 'counter@lab'); await pg.fill('#pw', 'pw'); await pg.click('#bt'); await pg.waitForTimeout(800);
  ok('contador no entra a Audit', /titular|no tiene acceso/.test(await pg.textContent('#app')), (await pg.textContent('#app')).slice(0, 80));
  await pg.click('#salir'); await pg.fill('#em', 'owner@lab'); await pg.fill('#pw', 'pw'); await pg.click('#bt');
  await pg.waitForSelector('.stop', { timeout: 10000 }); await pg.click('nav [data-t="lista"]'); await pg.click('[data-ir="tab:llegadas"]'); await pg.waitForSelector('#ch .chip');
  await pg.click('nav [data-t="hoy"]'); await pg.waitForSelector('.stop'); ok('Hoy no lleva título; las demás sí', !(await pg.$('#tit')));
  ok('registra el script de Pallet', S.reg === 1);
  await pg.waitForFunction(() => /Cámbiale el nombre/.test(document.querySelector('#drv')?.textContent || ''), null, { timeout: 60000 }).catch(() => {});
  ok('papel atrasado de INV-18842 se pega a su factura y sale de la lista', S.up.filter(u => u.includes('/d42/')).length === 2 && ATR.length === 0, `subidas d42 ${S.up.filter(u => u.includes('/d42/')).length} · quedan ${ATR.length}`);
  ok('Hoy trae los 2 papeles de 18846 (el de invoice y el que estaba suelto), 2 págs. cada uno', S.up.filter(u => !u.includes('/d42/')).length === 4, `subidas ${S.up.length}`);
  ok('Hoy ya no muestra la lista de «Revisar» (el papel queda dentro de la factura)', (await pg.locator('[data-rev]').count()) === 0 && !/papeles nuevos/.test(await pg.textContent('#drv')));
  ok('la IA no lee sola', S.slip === 0);
  const suelto = Object.values(G.files).find(f => f.name === '18846.pdf');
  ok('18846.pdf suelto quedó en 18846/invoice', G.folders[suelto.parent].name === 'invoice' && G.folders[G.folders[suelto.parent].parent].name === '18846');
  const drvTxt = await pg.textContent('#drv');
  ok('avisa el papel sin número en el nombre', /Scanned_20261220-0915\.pdf/.test(drvTxt) && /Cámbiale el nombre/.test(drvTxt), drvTxt);
  ok('avisa el SO que espera factura, no el estimate', /so 09099/.test(drvTxt) && !/est 678/.test(drvTxt), drvTxt);
  const pdfFile = Object.values(G.files).find(f => f.name === 'Scanned_20261219.pdf');
  ok('PDF marcado en Drive (no se vuelve a traer)', /^Prime Audit ✓/.test(pdfFile.desc));
  const estF = Object.values(G.files).find(f => f.name === 'Scanned_est.pdf');
  ok('papel de estimate se deja (no hay factura)', !estF.desc);
  await pg.click('nav button[data-t="documento"]').catch(() => {}); await pg.fill('#q', 'INV-18846'); await pg.click('#b'); await pg.waitForTimeout(2000);
  ok('la factura INV-18846 muestra su papel firmado', !/Todavía no hay papel/.test(await pg.textContent('#m')), (await pg.textContent('#m')).slice(0, 300));
  // Drive falla un momento: se intenta otra vez solo, y nunca sale un aviso sin motivo.
  { const hoy = async drv => { S.drv = drv; S.veces = 0; S.llego = false; await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop', { timeout: 10000 }); };
    const vis = v => pg.evaluate(v => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); }, v), drv = () => pg.textContent('#drv');
    await hoy(['lento']); for (let i = 0; i < 40 && !S.llego; i++) await pg.waitForTimeout(100); await vis('hidden'); await pg.waitForTimeout(50); await vis('visible'); await pg.waitForTimeout(300);
    ok('pantalla apagada: sin aviso rojo ni vacío', S.llego && !/No pude/.test(await drv()), await drv());
    await pg.waitForFunction(() => /Cámbiale el nombre/.test(document.querySelector('#drv')?.textContent || ''), null, { timeout: 15000 }).catch(() => {}); ok('pantalla apagada: revisa otra vez solo y termina', /Cámbiale el nombre/.test(await drv()), await drv());
    await hoy(['lock']); await pg.waitForFunction(() => /Drive está ocupado\. Audit lo intenta otra vez solo/.test(document.querySelector('#drv')?.textContent || ''), null, { timeout: 8000 }).catch(() => {}); ok('Drive ocupado: lo dice en palabras simples', /Drive está ocupado/.test(await drv()), await drv());
    await pg.waitForFunction(() => /Cámbiale el nombre/.test(document.querySelector('#drv')?.textContent || ''), null, { timeout: 15000 }).catch(() => {}); ok('Drive ocupado: se arregla solo', /Cámbiale el nombre/.test(await drv()), await drv());
    await hoy(['lock', 'lock', 'lock', 'lock']); await pg.evaluate(() => { const o = window.setTimeout; window.setTimeout = (f, t, ...a) => o(f, t >= 15000 && t <= 40000 ? 1500 : t, ...a); });
    await pg.waitForSelector('#drvO', { timeout: 20000 }).catch(() => {}); ok('si sigue fallando: motivo, tranquilidad y botón', /Drive está ocupado\. No se perdió nada/.test(await drv()), await drv());
    await pg.waitForTimeout(1200); await pg.click('#drvO'); await pg.waitForFunction(() => /Cámbiale el nombre/.test(document.querySelector('#drv')?.textContent || ''), null, { timeout: 15000 }).catch(() => {}); ok('Probar otra vez funciona', /Cámbiale el nombre/.test(await drv()), await drv()); S.drv = []; }
  // Despachos 🎥
  await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop', { timeout: 10000 }); await pg.click('nav [data-t="lista"]'); await pg.click('[data-ir="tab:todas"]'); await pg.waitForSelector('#ch .chip'); await pg.click('[data-f="sin_marcar"]'); await pg.waitForTimeout(1500);
  const t = await pg.textContent('#r');
  ok('Despachos: 🎥 1 de 2 en INV-18846 y "sin video" en la otra', /🎥 1 de 2/.test(t) && /sin video/.test(t), t.replace(/\s+/g, ' ').slice(0, 200));
  // Marcar varias de un toque
  await pg.click('#r [data-pick="d48"]'); ok('el check no abre la factura', !!(await pg.$('#multi:not([hidden])')) && /1 elegida/.test(await pg.textContent('#mn')));
  await pg.click('#mall'); ok('Elegir todas → 2', /2 elegidas/.test(await pg.textContent('#mn')));
  await pg.click('#mok'); await pg.waitForTimeout(1500);
  ok('Salieron completas guarda 2 como completo', S.desp.length === 2 && S.desp.every(d => d.estado === 'completo' && d.kind === 'inv' && d.lineas.length === 0), JSON.stringify(S.desp));
  await pg.screenshot({ path: require('os').tmpdir() + '/audit_multi.png' });
  // Purchase orders (P.O.): las que Zoho ya recibió salen marcadas solas
  ok('menú de 4: Hoy, Órdenes, Buscar, Más', (await pg.locator('nav button').allTextContents()).join() === 'Hoy,Órdenes,Buscar,Más');
  await pg.click('nav button[data-t="lista"]'); await pg.click('[data-ir="tab:llegadas"]'); await pg.waitForTimeout(1200);
  const po = (await pg.textContent('#m')).replace(/\s+/g, ' ');
  ok('P.O.: PO-01384 recibida en Zoho, PO-01388 sin recibir', /PO-01384 · 171/.test(po) && /Recibida en Zoho/.test(po) && /PR-00927/.test(po) && /Sin recibir en Zoho/.test(po), po.slice(0, 300));
  ok('P.O. sin Bill: PO-01392 sale por llegar y PO-01393 como borrador', /Por llegar \(2\)/.test(po) && /PO-01392 · ADALYA INC/.test(po) && /153 cajas/.test(po) && /Borrador del jefe/.test(po), po.slice(0, 400));
  ok('P.O. sin Bill: no se pueden elegir para marcar', (await pg.locator('[data-po] [data-pick]').count()) === 0);
  ok('P.O.: chip "Sin recibir en Zoho (6)" = 4 con Bill + 2 sin Bill', /Sin recibir en Zoho \(6\)/.test(await pg.textContent('#ch')));
  await pg.screenshot({ path: require('os').tmpdir() + '/audit_po.png' });
  await pg.fill('#q', 'adalya'); await pg.click('#b'); await pg.waitForTimeout(800);
  ok('P.O.: buscar por proveedor deja solo la de Adalya', (await pg.locator('[data-po]').count()) === 1);
  await pg.click('#ch [data-f="no_cuadra"]'); await pg.waitForTimeout(800); ok('P.O. sin Bill: no salen en No cuadran', (await pg.locator('[data-po]').count()) === 0);
  S.poFalla = true; await pg.fill('#q', ''); await pg.click('#ch [data-f=""]'); await pg.waitForTimeout(800);
  ok('P.O.: si esa lectura falla, la lista de siempre sale y se avisa', /PO-01384 · 171/.test(await pg.textContent('#r')) && /No pude leer/.test(await pg.textContent('#r'))); S.poFalla = false;
  await pg.click('nav button:has-text("Buscar")'); await pg.fill('#q', 'PO-01392'); await pg.click('#b'); await pg.waitForTimeout(1200);
  ok('Buscar PO-01392 la encuentra aunque no tenga Bill', /ADALYA INC/.test(await pg.textContent('#r')));
  // Buscar solo con número
  await pg.click('nav button:has-text("Buscar")'); await pg.fill('#q', '18846'); await pg.click('#b'); await pg.waitForTimeout(1200);
  ok('Buscar con solo el número (18846) encuentra INV-18846', /KING OUTLET/.test(await pg.textContent('#r')), (await pg.textContent('#r')).slice(0, 80));
  ok('sin errores JS', !errs.length, errs.join(' | '));
  await pg.screenshot({ path: require('os').tmpdir() + '/audit_end.png', fullPage: true });
  await br.close();
})().catch(e => { console.error('CRASH', e); process.exit(1); });
