// Fallas encontradas en las pruebas estrictas del 21 dic 2026 (PI9 y Pallet). Cada una falló antes del arreglo.
// node tests/lab/serve.js "$PWD" 8099 &   luego   node tests/lab/estricta.test.js
const { chromium, devices } = require('playwright'); const fs = require('fs');
const { make, install } = require('./fake.js'); const { makeGas } = require('./gas.js');
const BASE = 'http://localhost:8099/', jpg = __dirname + '/test.jpg';
const ok = (n, c, i = '') => { console.log(c ? 'PASS' : 'FAIL', n, i); if (!c) process.exitCode = 1; };
(async () => {
  const br = await chromium.launch(), S = make();
  const mk = async opts => { const ctx = await br.newContext({ ...opts, acceptDownloads: true }), pg = await ctx.newPage();
    pg.on('pageerror', e => ok('sin errores de JS', false, e.message)); await install(pg, S, { email: 'owner@lab' }); await pg.goto(BASE);
    await pg.fill('#email', 'owner@lab'); await pg.fill('#pw', 'pw'); await pg.selectOption('#dev', 'LAP'); await pg.click('[data-act=login]'); await pg.waitForSelector('.prog'); await pg.waitForTimeout(500);
    await pg.evaluate(() => localStorage.setItem('pi9.whitebg', '0')); return pg; };
  const o = await mk({ viewport: { width: 1366, height: 800 } });
  const total = ref => { const e = S.entries.filter(x => x.ref === ref); return e.filter(l => ['count', 'zero'].includes(l.op) && !e.some(v => v.op === 'void' && v.target === l.id)).reduce((a, l) => a + l.qty, 0); };
  const abre = async (pg, n) => { await pg.fill('#q', 'FLAVOR ' + String(n).padStart(4, '0')); await pg.waitForTimeout(150); await pg.click(`[data-open=R${n}]`); await pg.waitForTimeout(150); };
  const cuenta = async (pg, q) => { await pg.fill('#qty', String(q)); await pg.click('#addbtn'); await pg.click('[data-act=ok]'); await pg.waitForTimeout(500); };

  // Laptop: la cantidad escrita no pasa a otro producto
  await o.click('[data-filter=todo]'); await abre(o, 7); await o.fill('#qty', '25');
  await o.click('[data-act=sync]'); await o.waitForTimeout(500);
  ok('lo escrito se conserva al sincronizar', await o.inputValue('#qty') === '25');
  await abre(o, 8); ok('la cantidad no pasa al producto siguiente', await o.inputValue('#qty') === '', await o.inputValue('#qty'));
  // Corregir: cada registro muestra su cantidad
  await cuenta(o, 5); await cuenta(o, 8);
  const fix = o.locator('[data-fix]'); await fix.nth(0).click(); const a = await o.inputValue('#cqty'); await fix.nth(1).click(); const b = await o.inputValue('#cqty');
  ok('Corregir muestra la cantidad de cada registro', a !== b && [a, b].sort().join() === '5,8', `${a} y ${b}`);
  await o.click('.confirm [data-act=cancel]');
  // Doble toque
  await o.click('[data-act=recount]'); await o.fill('#rqty', '9');
  await o.evaluate(() => { const x = document.querySelector('[data-act=okrecount]'); x.click(); x.click(); }); await o.waitForTimeout(900);
  ok('doble toque en Reconteo no suma dos veces', total('R8') === 9, 'total ' + total('R8'));
  // Foto: abre otro producto mientras se prepara
  S.cut.push({ item_ref: 'NEW-a', name: 'NUEVO UNO', kind: 'eligible', count_unit: 'MC', zoho_status: 'new_in_count', photo: null }, { item_ref: 'NEW-b', name: 'NUEVO DOS', kind: 'eligible', count_unit: 'MC', zoho_status: 'new_in_count', photo: null });
  await o.click('[data-tab=progress]'); await o.waitForTimeout(700); await o.click('[data-tab=count]');
  await o.evaluate(() => { const f = window.createImageBitmap; window.createImageBitmap = async (...x) => { await new Promise(r => setTimeout(r, 900)); return f(...x); }; });
  await o.fill('#q', 'NUEVO'); await o.waitForTimeout(150); await o.click('[data-open=NEW-a]'); await o.setInputFiles('#iphoto', jpg); await o.click('.list [data-open=NEW-b]'); await o.waitForTimeout(2200);
  const ph = r => !!S.cut.find(x => x.item_ref === r).photo; ok('la foto va al producto correcto', ph('NEW-a') && !ph('NEW-b'), `uno ${ph('NEW-a')} · dos ${ph('NEW-b')}`);
  // Producto nuevo: cancelar mientras se prepara la foto; doble toque; foto dañada
  await o.fill('#q', 'ZZ CANCELADO'); await o.waitForTimeout(150); await o.click('[data-act=newitem]'); await o.setInputFiles('#nphoto', jpg); await o.click('[data-act=cancelnew]'); await o.waitForTimeout(2000);
  ok('cancelar producto nuevo no lo vuelve a abrir', !(await o.locator('#nname').count()));
  await o.fill('#q', 'ZZ DOBLE'); await o.waitForTimeout(150); await o.click('[data-act=newitem]'); await o.evaluate(() => { const x = document.querySelector('[data-act=oknew]'); x.click(); x.click(); }); await o.waitForTimeout(900);
  ok('doble toque en Crear: uno solo y sin error', S.cut.filter(x => x.name === 'ZZ DOBLE').length === 1 && !(await o.locator('.err').count()));
  await o.fill('#q', 'ZZ FOTO MALA'); await o.waitForTimeout(150); await o.click('[data-act=newitem]'); await o.setInputFiles('#nphoto', { name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('no es foto') }); await o.click('[data-act=oknew]'); await o.waitForTimeout(2000);
  ok('foto dañada: no crea sin avisar', !S.cut.some(x => x.name === 'ZZ FOTO MALA') && /todavía no se creó/.test(await o.textContent('.err')));
  await o.click('[data-act=oknew]'); await o.waitForTimeout(800); ok('y se puede crear sin foto', S.cut.some(x => x.name === 'ZZ FOTO MALA'));

  // Informe: faltante en una orden sin factura
  S.conteo = { campana: {}, productos: [], pendientes: 0, por_facturar: [{ item_ref: 'R8', name: 'KARTEL X', diferencia: -3, pendiente: 3, ordenes: 'SO-09024' }] };
  await o.route('**/rpc/audit_conteo', r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(S.conteo) }));
  await o.click('[data-tab=report]'); await o.waitForTimeout(1200); const inf = (await o.textContent('main')).replace(/\s+/g, ' ');
  ok('informe avisa de órdenes sin factura', /órdenes sin factura|en órdenes/.test(inf) && /KARTEL X: faltan 3 · 3 sin facturar en SO-09024/.test(inf));

  // Conteo sin internet y la campaña se cierra
  const c = await mk(devices['Galaxy S9+']); await c.click('[data-filter=todo]'); await abre(c, 20); await c.context().setOffline(true);
  await cuenta(c, 4); S.camp = null; await c.context().setOffline(false); await c.waitForTimeout(1500);
  ok('avisa del conteo que no subió', await c.locator('[data-lost]').count() === 1 && /no subió/.test(await c.textContent('[data-lost]')));
  const [dl] = await Promise.all([c.waitForEvent('download'), c.click('[data-act=lostget]')]); const csv = fs.readFileSync(await dl.path(), 'utf8');
  ok('la lista trae el producto y la cantidad', /FLAVOR 0020/.test(csv) && /"4"/.test(csv)); await c.click('[data-act=losthide]'); await c.waitForTimeout(300); ok('Entendido lo quita', !(await c.locator('[data-lost]').count()));

  // Pallet: falló por internet, se cierra la página, al abrirla sigue sola
  const KEY = 'k'.repeat(40), U = 'https://script.google.com/macros/s/LABTEST123/exec', G = makeGas(fs.readFileSync(__dirname + '/../../pallet/apps-script.gs', 'utf8'), KEY);
  const ctx = await br.newContext({ ...devices['Galaxy S9+'] }), p = await ctx.newPage(); let caido = true;
  await p.route(U, async r => caido ? r.abort() : r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(G.post ? G.post(JSON.parse(r.request().postData())) : {}) }));
  await p.goto(BASE + 'pallet/'); await p.evaluate(([u, k]) => { localStorage.setItem('pallet.cfg', JSON.stringify({ u, k })); }, [U, KEY]);
  await p.evaluate(() => new Promise((res, rej) => { const q = indexedDB.databases().then(d => { const r = indexedDB.open(d[0].name); r.onsuccess = () => { const db = r.result, st = db.objectStoreNames[0], t = db.transaction(st, 'readwrite');
    t.objectStore(st).put({ id: '1', n: 1, doc: '18849', titulo: '18849', sub: 'videos', name: 'Pallet 1.mp4', mime: 'video/mp4', size: 3, blob: new Blob(['abc']), st: null, ok: false, err: 'Sin internet o Google no responde.' }); t.oncomplete = res; t.onerror = rej; }; }); }));
  let llamadas = 0; p.on('request', r => { if (r.url() === U) llamadas++; });
  await p.reload(); await p.waitForTimeout(2500); ok('Pallet: al abrir la página sigue subiendo solo', llamadas > 0, llamadas + ' intentos');
  await br.close();
})();
