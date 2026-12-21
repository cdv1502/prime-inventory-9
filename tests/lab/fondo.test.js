// PI9 · fondo blanco automático (lab.31): el titular toma foto de un producto sobre un estante y se sube con fondo blanco.
// Uso: node tests/lab/serve.js "$PWD" 8099 &  luego  ORT_DIST=/ruta/onnxruntime-web/dist node tests/lab/fondo.test.js
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const { make, install } = require('./fake.js');
const BASE = 'http://localhost:8099/';
const ORT = process.env.ORT_DIST; const OUT = process.env.OUT;
const R = []; const ok = (n, c, i = '') => { R.push(c); console.log(c ? 'PASS' : 'FAIL', n, i); };
(async () => {
  const S = make(); S.pics = {}; S.picFiles = {};
  // Dos productos nuevos con fotos de antes: una en estante (se convierte) y una ya blanca (no se toca).
  const P1 = 'new/11111111-1111-4111-8111-111111111111.jpg', P2 = 'new/22222222-2222-4222-8222-222222222222.jpg';
  S.picFiles[P1] = __dirname + '/estante.jpg'; S.picFiles[P2] = __dirname + '/blanca.jpg';
  const nw = (ref, name, photo) => ({ item_ref: ref, name, kind: 'eligible', count_unit: 'MC', zoho_status: 'new_in_count', added_by: 'x', photo });
  S.cut.push(nw('NEW-aaa', 'MIRAGE GR 2009', P1), nw('NEW-bbb', 'KM GROMMETS', P2));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Galaxy S9+'] }); const p = await ctx.newPage();
  p.on('console', m => console.log('console:', m.text().slice(0, 200))); p.on('requestfailed', q => console.log('reqfail', q.url().slice(0, 120), q.failure()?.errorText));
  p.on('pageerror', e => ok('sin error JS', false, e.message));
  await install(p, S, { email: 'owner@lab' });
  if (ORT) await p.route('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/**', r => {
    const f = path.join(ORT, path.basename(new URL(r.request().url()).pathname));
    r.fulfill({ body: fs.readFileSync(f), contentType: f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript', headers: { 'access-control-allow-origin': '*' } }); });
  const bodies = {};
  await p.route('**/storage/v1/object/pi9-fotos/pic/**', r => { bodies[r.request().url()] = r.request().postDataBuffer(); r.fallback(); });
  await p.goto(BASE);
  await p.fill('#email', 'owner@lab'); await p.fill('#pw', 'pw'); if (await p.locator('#dev').count()) await p.selectOption('#dev', 'S23');
  await p.click('[data-act=login]'); await p.waitForSelector('.prog'); await p.waitForTimeout(500);
  await p.waitForFunction(() => /fotos? de productos nuevos ahora con fondo blanco/.test(document.body.innerText), null, { timeout: 60000 }).catch(() => {});
  const c1 = S.cut.find(x => x.item_ref === 'NEW-aaa').photo, c2 = S.cut.find(x => x.item_ref === 'NEW-bbb').photo;
  ok('foto vieja en estante → convertida sola (sin botón)', c1 !== P1 && /^new\/[0-9a-f-]{36}\.jpg$/.test(c1), c1);
  ok('foto que ya era blanca no se toca', c2 === P2);
  ok('aviso "1 foto … con fondo blanco"', /1 foto de productos nuevos ahora con fondo blanco/.test(await p.evaluate(() => document.body.innerText)));
  await p.reload(); await p.waitForSelector('.prog'); await p.waitForTimeout(4000);
  ok('no se repite al reabrir', S.cut.find(x => x.item_ref === 'NEW-aaa').photo === c1 && !/ahora con fondo blanco/.test(await p.evaluate(() => document.body.innerText)));
  // Producto nuevo: tocar "Crear y contar" enseguida de tomar la foto (antes se creaba SIN foto)
  await p.click('[data-act=newitem]'); await p.fill('#nname', 'JAR PROFESOR CROC 100ML');
  await p.setInputFiles('#nphoto', __dirname + '/estante.jpg'); await p.click('[data-act=oknew]');
  await p.waitForFunction(() => /Producto nuevo creado/.test(document.body.innerText), null, { timeout: 60000 }).catch(() => {});
  const jar = S.cut.find(x => x.name === 'JAR PROFESOR CROC 100ML');
  ok('producto nuevo creado rápido igual guarda la foto', !!jar?.photo, jar?.photo);
  await p.click('[data-act=back] >> visible=true').catch(() => {}); await p.waitForTimeout(300);
  await p.fill('#q', 'JAR PROFESOR'); await p.waitForTimeout(1500);
  ok('producto nuevo muestra su foto en la lista (no 📦)', (await p.locator('.list .item .lt img').count()) === 1);
  await p.fill('#q', 'FLAVOR 0004'); await p.waitForTimeout(200); await p.click('[data-open=R4]'); await p.waitForTimeout(300);
  await p.evaluate(() => document.activeElement?.blur()); await p.evaluate(() => document.body.classList.remove('typing'));
  ok('casilla "Fondo blanco" marcada por defecto', await p.locator('.wbgchk').isChecked());
  const t0 = Date.now();
  await p.setInputFiles('#zphoto', __dirname + '/estante.jpg');
  for (let k = 0; k < 6; k++) { await p.waitForTimeout(5000); const t = await p.evaluate(() => [...document.querySelectorAll('.okmsg,.err')].map(e => e.textContent).join(' | ')); console.log('aviso:', t); if (/Foto cambiada|No se pudo/.test(t)) break; }
  await p.waitForFunction(() => /Foto cambiada|No se pudo/.test(document.body.innerText || ''), null, { timeout: 60000 });
  const msg = await p.evaluate(() => document.body.innerText);
  ok('foto subida', /Foto cambiada/.test(msg), Math.round((Date.now() - t0) / 1000) + ' s');
  ok('fondo blanco aplicado (sin aviso de falla)', !/No se pudo poner fondo blanco/.test(msg));
  const m = Object.entries(bodies).find(([u]) => u.endsWith('-m.jpg'));
  ok('se subió la foto grande', !!m);
  if (m) {
    if (OUT) fs.writeFileSync(OUT, m[1]);
    // las esquinas deben ser blancas
    const corners = await p.evaluate(async b64 => { const bl = await (await fetch('data:image/jpeg;base64,' + b64)).blob(); const im = await createImageBitmap(bl);
      const c = new OffscreenCanvas(im.width, im.height), x = c.getContext('2d'); x.drawImage(im, 0, 0);
      return [[2, 2], [im.width - 3, 2], [2, im.height - 3], [im.width - 3, im.height - 3]].map(([a, b]) => Math.min(...x.getImageData(a, b, 1, 1).data.slice(0, 3))); }, m[1].toString('base64'));
    ok('esquinas blancas', corners.every(v => v > 235), JSON.stringify(corners));
  }
  // apagar la casilla: la próxima foto va tal cual
  await p.uncheck('.wbgchk'); ok('casilla se recuerda', await p.evaluate(() => localStorage.getItem('pi9.whitebg')) === '0');
  await browser.close(); const f = R.filter(x => !x).length; console.log(`\n${R.length - f}/${R.length} PASS`); process.exit(f ? 1 : 0);
})();
