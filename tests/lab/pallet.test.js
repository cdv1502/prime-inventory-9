// Pallet a fondo: enlace, nombre, papel → número → invoice, envío abierto con varias pallets,
// cortes de internet, página cerrada a mitad de subida, SO / estimate, clave mala, Google caído.
const { chromium, devices } = require('playwright'); const fs = require('fs'), os = require('os'), path = require('path'); const { makeGas } = require('./gas.js');
const KEY = 'k'.repeat(40), U = 'https://script.google.com/macros/s/LABTEST123/exec';
const G = makeGas(fs.readFileSync(path.join(__dirname, '../../') + 'pallet/apps-script.gs', 'utf8'), KEY);
const mes = new Date().toLocaleString('en-CA', { timeZone: 'America/New_York' }).slice(0, 7);
const mon = G.root.createFolder(mes);
const f1 = mon.createFolder('18846'); f1.createFolder('videos'); f1.createFolder('invoice');
const fso = mon.createFolder('so 09014'); fso.createFolder('videos'); fso.createFolder('invoice');
let pass = 0, fail = 0; const ok = (n, c, i = '') => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const filesIn = (num, sub) => Object.values(G.files).filter(f => G.folders[f.parent]?.name === sub && G.folders[G.folders[f.parent].parent]?.name === num);
const mk = (n, mb, b) => { const p = path.join(os.tmpdir(), n); const buf = Buffer.alloc(Math.round(mb * 1024 * 1024)); for (let i = 0; i < buf.length; i++) buf[i] = (i * 31 + b) & 255; fs.writeFileSync(p, buf); return { p, buf }; };
const net = { caido: 0, perderRespuesta: 0, lento: 0, llamadas: [] };
(async () => {
  const br = await chromium.launch(); const ctx = await br.newContext({ ...devices['Galaxy S9+'] }); let pg = await ctx.newPage();
  const errs = [];
  await ctx.route(U, async r => {
    const pd = JSON.parse(r.request().postData()); net.llamadas.push(pd.a);
    if (net.caido > 0) { net.caido--; return r.abort('internetdisconnected'); }
    const res = G.doPost(r.request().postData());
    if (pd.a === 'chunk' && net.lento) await sleep(net.lento);
    if (pd.a === 'chunk' && net.perderRespuesta > 0) { net.perderRespuesta--; return r.abort('connectionreset'); } // Google lo recibió, el teléfono no se enteró
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(res) }).catch(() => {});
  });
  await ctx.route('https://atjrwishikmvbjnvwnrs.supabase.co/functions/v1/read-number', r => { const b = r.request().postDataJSON();
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b.pallet?.k === KEY ? { factura: '18846', so: '09015', estimate: null, cliente: 'KING OUTLET', legible: true, verificacion: { tipo: 'factura', existe: true, cliente_ok: true, conflicto: false } } : { error: 'no' }) }); });
  const watch = p => p.on('pageerror', e => errs.push(e.message));
  watch(pg);
  const link = 'http://localhost:8099/pallet/#c=' + Buffer.from(JSON.stringify({ u: U, k: KEY })).toString('base64').replace(/=+$/, '');
  await pg.goto(link); await pg.waitForSelector('#nom', { timeout: 10000 });
  ok('enlace conecta y pregunta el nombre (ANIBAL por defecto)', (await pg.inputValue('#nom')) === 'ANIBAL');
  ok('la clave no queda en la barra', !pg.url().includes('#c='));
  await pg.click('#nomok'); await pg.waitForSelector('#num', { state: 'attached' });
  // QR
  await pg.click('summary'); await pg.waitForSelector('#qr svg', { timeout: 5000 }).catch(() => {});
  ok('QR para otro teléfono = mismo enlace', (await pg.locator('#qr svg').count()) === 1 && (await pg.textContent('#lnk')) === link);
  await pg.click('summary');
  // 1) Papel → número → foto a invoice
  await pg.setInputFiles('#foto', __dirname + '/paper.jpg'); await pg.waitForSelector('#scanv:not([hidden])', { timeout: 15000 });
  await pg.click('#scok'); await pg.waitForFunction(() => /Leí|No pude|err/.test(document.querySelector('#iam').textContent), null, { timeout: 15000 });
  ok('papel → número 18846 comprobado', (await pg.inputValue('#num')) === '18846' && /comprobado/.test(await pg.textContent('#iam')));
  await pg.click('#seguir'); await pg.waitForSelector('#rec', { state: 'attached' });
  ok('pantalla: envío abierto Invoice 18846, botón Grabar pallet 1', /Invoice 18846/.test(await pg.textContent('#app')) && /Grabar pallet 1/.test(await pg.textContent('#app')));
  ok('sin "Terminar envío" antes de grabar', (await pg.locator('#fin').count()) === 0);
  // 2) Pallet 1 normal (5 MB)
  const v1 = mk('p1.mp4', 5, 1); await pg.setInputFiles('#fil', v1.p);
  await pg.waitForFunction(() => /Grabar pallet 2/.test(document.body.textContent), null, { timeout: 5000 });
  ok('aviso "¿Hay otra pallet?" para ANIBAL', /ANIBAL, pallet 1 guardada/.test(await pg.textContent('#app')));
  // 3) Pallet 2 (9 MB) con corte: Google recibe el 1er pedazo pero la respuesta se pierde, y luego 2 intentos sin internet
  net.perderRespuesta = 1; net.caido = 0;
  const v2 = mk('p2.mp4', 9, 2); await pg.setInputFiles('#fil', v2.p);
  setTimeout(() => { net.caido = 2; }, 2500);
  await pg.waitForFunction(() => (document.querySelector('#qs')?.textContent.match(/✅ En Drive/g) || []).length >= 3, null, { timeout: 90000 }).catch(() => {});
  let vids = filesIn('18846', 'videos');
  const byName = n => vids.find(f => f.name.startsWith(`Pallet ${n} · 18846 · `));
  ok('pallet 1 en pallets/mes/18846/videos, idéntica', byName(1) && Buffer.compare(Buffer.from(byName(1).bytes), v1.buf) === 0, vids.map(v => v.name).join());
  ok('pallet 2 llegó completa e idéntica pese al corte', byName(2) && Buffer.compare(Buffer.from(byName(2).bytes), v2.buf) === 0);
  ok('cada pallet una sola vez (sin duplicados)', vids.length === 2, vids.map(v => v.name).join());
  ok('se usó "offset" para seguir donde quedó', net.llamadas.includes('offset'));
  const pap = filesIn('18846', 'invoice');
  ok('foto del papel en 18846/invoice', pap.length === 1 && /^Escaneo pág 1 · 18846 · .*\.jpg$/.test(pap[0].name), pap.map(p => p.name).join());
  ok('nombre del video: "Pallet N · 18846 · fecha hora.mp4"', /^Pallet 1 · 18846 · \d{4}-\d\d-\d\d \d\d\.\d\d\.mp4$/.test(byName(1)?.name || ''), byName(1)?.name);
  // 4) Página cerrada a mitad de la pallet 3 (13 MB, lento) → se vuelve a abrir y sigue sola
  net.lento = 1500;
  const v3 = mk('p3.mp4', 13, 3); await pg.setInputFiles('#rec', v3.p);
  await pg.waitForFunction(() => /Subiendo… [1-9]\d?%/.test(document.querySelector('#qs')?.textContent || ''), null, { timeout: 30000 }).catch(() => {});
  ok('pide no apagar la pantalla mientras sube', /no apagues la pantalla/.test(await pg.textContent('#app')));
  await pg.close(); net.lento = 0;
  pg = await ctx.newPage(); watch(pg); await pg.goto('http://localhost:8099/pallet/');
  await pg.waitForFunction(() => /Grabar pallet 4/.test(document.body.textContent), null, { timeout: 10000 }).catch(() => {});
  ok('al volver a abrir: sigue en 18846 y ofrece pallet 4', /Grabar pallet 4/.test(await pg.textContent('#app')));
  await pg.waitForFunction(() => !/Subiendo…|Esperando/.test(document.querySelector('#qs')?.textContent || ''), null, { timeout: 60000 }).catch(() => {});
  vids = filesIn('18846', 'videos');
  ok('pallet 3 terminó sola después de cerrar la página, idéntica', byName(3) && Buffer.compare(Buffer.from(byName(3).bytes), v3.buf) === 0, vids.map(v => v.name + ':' + v.bytes.length).join());
  ok('sigue sin duplicados (3 videos)', vids.length === 3);
  // 5) Terminar envío
  await pg.click('#fin'); await pg.waitForSelector('#num', { state: 'attached' });
  ok('Terminar envío: gracias con 3 pallets', /Envío Invoice 18846 terminado con 3 pallets/.test(await pg.textContent('#app')));
  // 6) SO 9014 → carpeta existente "so 09014"
  await pg.click('[data-k="so"]'); await pg.fill('#num', '9014'); await pg.click('#seguir'); await pg.waitForSelector('#rec', { state: 'attached' });
  const v4 = mk('so.mp4', 1, 4); await pg.setInputFiles('#fil', v4.p);
  await pg.waitForFunction(() => /✅ En Drive/.test(document.querySelector('#qs')?.textContent || '') && !/Subiendo…|Esperando/.test(document.querySelector('#qs').textContent), null, { timeout: 30000 }).catch(() => {});
  ok('SO 9014 → pallets/mes/so 09014/videos', filesIn('so 09014', 'videos').length === 1);
  // 7) "cambiar" con envío abierto pide confirmar
  await pg.click('#cambiar'); ok('"cambiar" con envío abierto avisa a ANIBAL', /ANIBAL, el envío SO 09014 sigue abierto/.test(await pg.textContent('#cambia')));
  await pg.click('#finya'); await pg.waitForSelector('#num', { state: 'attached' });
  // 8) Estimate nuevo → crea "est 777" con videos + invoice
  await pg.click('[data-k="est"]'); await pg.fill('#num', '777'); await pg.click('#seguir'); await pg.waitForSelector('#rec', { state: 'attached' });
  const v5 = mk('e.mov', 0.5, 5); await pg.setInputFiles('#fil', { name: 'IMG_0001.MOV', mimeType: 'video/quicktime', buffer: v5.buf });
  await pg.waitForFunction(() => !/Subiendo…|Esperando/.test(document.querySelector('#qs')?.textContent || 'x'), null, { timeout: 30000 }).catch(() => {});
  const e = filesIn('est 777', 'videos');
  ok('Estimate 777 nuevo → crea "est 777" con su video .mov', e.length === 1 && /\.mov$/.test(e[0].name) && e[0].mime === 'video/quicktime', e.map(x => x.name).join());
  // 9) Google caído mucho rato → error visible con Reintentar, y Reintentar funciona
  net.caido = 50;
  const v6 = mk('p6.mp4', 0.3, 6); await pg.setInputFiles('#fil', v6.p);
  await pg.waitForSelector('[data-re]', { timeout: 150000 }).catch(() => {});
  ok('sin internet: avisa y ofrece Reintentar', (await pg.locator('[data-re]').count()) === 1, await pg.textContent('#qs'));
  net.caido = 0; await pg.click('[data-re]');
  await pg.waitForFunction(() => !/Subiendo…|Esperando|⚠️/.test(document.querySelector('#qs')?.textContent || ''), null, { timeout: 30000 }).catch(() => {});
  ok('Reintentar la sube', filesIn('est 777', 'videos').length === 2);
  // 10) Clave cambiada → pide conectar otra vez (no se queda colgado)
  await pg.evaluate(() => localStorage.setItem('pallet.cfg', JSON.stringify({ ...JSON.parse(localStorage.getItem('pallet.cfg')), k: 'x'.repeat(40) })));
  const v7 = mk('p7.mp4', 0.2, 7); await pg.setInputFiles('#fil', v7.p);
  await pg.waitForSelector('#u', { timeout: 20000 }).catch(() => {});
  ok('clave mala → pantalla de conectar con aviso', (await pg.locator('#u').count()) === 1 && /clave/i.test(await pg.textContent('#app')), await pg.textContent('#app'));
  ok('sin errores JS', !errs.length, errs.join(' | '));
  await pg.screenshot({ path: os.tmpdir() + '/pallet_end.png' });
  console.log(`\n${pass}/${pass + fail} PASS`);
  await br.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
