// PI9: informe, Excel y "Diferencias" comparan con Zoho + lo que se movió antes de contar (la misma base que el archivo de Zoho).
const { chromium } = require('playwright');
const { make, install } = require('./fake.js');
let bad = 0; const ok = (name, cond, info = '') => { if (!cond) bad++; console.log(cond ? 'PASS' : 'FAIL', name, info); };
(async () => {
  const S = make(), browser = await chromium.launch();
  const it = n => S.cut.find(x => x.item_ref === 'R' + n), stock = (n, z) => { it(n).zoho_stock = z; };
  // R5: Zoho 10, vendió 3 antes de contar, contó 7 → cuadra. R6: Zoho 5, vendió 2, contó 5 → sobran 2 (antes salía MATCH).
  // R7: Zoho 141.6, contó 87 → -54.6 sin decimales raros. R8: sin movimientos, faltan 4. R9: en la lista, pero sin producto en Zoho.
  stock(5, 10); stock(6, 5); stock(7, 141.6); stock(8, 9); it(9).zoho_id = null; it(9).zoho_stock = null;
  S.moves = [['R5', -3], ['R6', -2]].map(([item_ref, ajuste_antes]) => ({ item_ref, ajuste_antes, sin_decidir: 0 }));
  S.camp.mode = 'official';
  const p = await (await browser.newContext({ viewport: { width: 1366, height: 800 }, acceptDownloads: true })).newPage();
  p.on('pageerror', e => ok('sin error de JS', false, e.message)); await install(p, S, { email: 'owner@lab' });
  await p.goto('http://localhost:8099/');
  await p.fill('#email', 'owner@lab'); await p.fill('#pw', 'pw'); await p.click('[data-act=login]'); await p.waitForSelector('.prog'); await p.waitForTimeout(500);
  for (const [n, q] of [[5, 7], [6, 5], [7, 87], [8, 5], [9, 1]]) { await p.fill('#q', 'FLAVOR 000' + n); await p.waitForTimeout(200); await p.click(`[data-open=R${n}]`);
    await p.fill('#qty', String(q)); await p.click('[data-act=add]'); await p.click('[data-act=ok]'); await p.waitForTimeout(600); }
  await p.fill('#q', ''); await p.click('[data-filter=dif]'); await p.waitForTimeout(300);
  const dif = await p.locator('.list [data-open]').evaluateAll(x => x.map(e => e.dataset.open)), txt = await p.textContent('.list');
  ok('Diferencias: solo R7, R8 y R6, de mayor a menor', dif.join() === 'R7,R8,R6', dif.join());
  ok('Diferencias: muestra +2 y -54.6', txt.includes('+2') && txt.includes('-54.6') && !/54\.\d{3}/.test(txt));
  await p.click('[data-open=R6]'); ok('La ficha dice lo que se movió', /Zoho al corte: 5 .*se movió -2 antes de contarlo/.test(await p.textContent('.icard')));
  await p.click('[data-tab=report]'); await p.waitForSelector('table.rep'); await p.waitForTimeout(400);
  const m = await p.textContent('main');
  ok('Informe: SHORTAGE 2, SURPLUS 1, MATCH 1, NEW 1', /SHORTAGE \(2\)/.test(m) && /SURPLUS \(1\)/.test(m) && /MATCH \(1\)/.test(m) && /NEW ITEMS FOUND IN COUNT \(1\)/.test(m));
  ok('Archivo de Zoho: las mismas 3 líneas que el informe', /3 líneas/.test(m));
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  const get = async act => { const [d] = await Promise.all([p.waitForEvent('download'), p.click(`[data-act=${act}]`)]); return require('fs').readFileSync(await d.path()); };
  const csv = (await get('zohocsv')).toString();
  ok('CSV: -54.6 limpio', csv.includes(',-54.6,') && !csv.includes('New Quantity on Hand') && !csv.includes('54.59'));
  const x = await get('xlsx'); if (process.env.XLSX) require('fs').writeFileSync(process.env.XLSX, x);
  ok('Excel se descarga', x.length > 3000);
  // Zoho cambió R6 sin documento: hoy tiene 5, igual a lo contado. Ya no hay nada que ajustar.
  S.cuadre = { estado: 'esperando', campana: { id: S.camp.id }, aprobado_at: null, productos: [['R7', 87, -54.6], ['R8', 5, -4]].map(([item_ref, contado, dif]) => ({ item_ref, contado, dif, estado: 'shortage' })) };
  ok('Sin cuadre: pide recalcular', /No se pudo comparar con lo que Zoho tiene hoy/.test(m));
  await p.click('[data-act=loadreport]'); await p.waitForTimeout(700); const m2 = await p.textContent('main');
  ok('Con cuadre: 2 líneas, SURPLUS 0 y aviso de R6', /2 líneas/.test(m2) && /SURPLUS \(0\)/.test(m2) && /Zoho cambió 1 producto contado sin factura/.test(m2) && /0006: ajuste 0 \(sin esta corrección saldría \+2\)/.test(m2));
  const csv2 = (await get('zohocsv')).toString(); ok('CSV sin R6', !csv2.includes('FLAVOR 0006') && csv2.trim().split('\r\n').length === 3);
  // Segundo conteo de R8: ahora cuadra y sale de la lista.
  await p.click('[data-act=godiff]'); await p.waitForTimeout(300); await p.click('[data-open=R8]'); await p.click('[data-act=recount]'); await p.fill('#rqty', '9'); await p.click('[data-act=okrecount]'); await p.waitForTimeout(900);
  ok('Después del reconteo, R8 ya no sale', !(await p.locator('.list [data-open]').evaluateAll(l => l.map(e => e.dataset.open))).includes('R8'));
  // Al abrir la app, la lista de Diferencias ya sabe lo de R6 sin pasar por el informe.
  S.cuadre.productos.pop(); await p.reload(); await p.waitForSelector('[data-filter=dif]'); await p.waitForTimeout(1200); await p.click('[data-filter=dif]'); await p.waitForTimeout(300);
  const d3 = await p.locator('.list [data-open]').evaluateAll(l => l.map(e => e.dataset.open)); ok('Al abrir de nuevo: solo R7', d3.join() === 'R7', d3.join());
  await browser.close(); console.log(bad ? `${bad} FALLAS` : 'TODO BIEN'); process.exit(bad ? 1 : 0);
})();
