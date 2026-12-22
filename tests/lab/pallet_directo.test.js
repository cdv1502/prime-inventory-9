// Pallet: subida directa teléfono → Drive con cortes, dos órdenes a la vez y botones de órdenes. Google simulado.
// node tests/lab/serve.js "$PWD" 8099 &   node tests/lab/pallet_directo.test.js
const { chromium, devices } = require('playwright'); const fs = require('fs'), path = require('path'); const { makeGas } = require('./gas.js');
const KEY = 'k'.repeat(40), U = 'https://script.google.com/macros/s/LABTEST123/exec';
const G = makeGas(fs.readFileSync(path.join(__dirname, '../../') + 'pallet/apps-script.gs', 'utf8'), KEY);
const mon = G.root.createFolder(new Date().toLocaleString('en-CA', { timeZone:'America/New_York' }).slice(0, 7));
for (const n of ['18851', '18859']) { const f = mon.createFolder(n); f.createFolder('videos'); f.createFolder('invoice'); }
let pass = 0, fail = 0; const ok = (n, c, i = '') => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const vids = num => Object.values(G.files).filter(f => G.folders[f.parent]?.name === 'videos' && G.folders[G.folders[f.parent].parent]?.name === num).sort((a, b) => a.name.localeCompare(b.name));
const mk = (mb, b) => { const buf = Buffer.alloc(Math.round(mb * 1048576)); for (let i = 0; i < buf.length; i++) buf[i] = (i * 31 + b) & 255; return buf; };
const vid = buf => ({ name:'VID.mp4', mimeType:'video/mp4', buffer:buf });
const igual = (f, b) => !!f && Buffer.compare(Buffer.from(f.bytes), b) === 0;
const red = { lento:0, pierde:0, corta:0, directos:0, relevo:0 };
let ORD = [{ n:'18851', fin:false, ini:true, prueba:false }, { n:'18859', fin:false, ini:true, prueba:false }];
(async () => {
  const br = await chromium.launch(), ctx = await br.newContext({ ...devices['Galaxy S9+'] }), errs = [];
  await ctx.route(U, r => { const pd = JSON.parse(r.request().postData()); if (pd.a === 'chunk') red.relevo++; if (pd.origin) pd.origin = 'https://cdv1502.github.io';
    r.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(G.doPost(JSON.stringify(pd))) }).catch(() => {}); });
  // Drive de verdad: acepta pedazos, contesta 308 con lo que llegó, y 200 cuando está completo.
  await ctx.route('https://up/**', async r => {
    const q = r.request(), cab = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'*', 'access-control-allow-methods':'PUT', 'access-control-expose-headers':'Range' };
    if (q.method() === 'OPTIONS') return r.fulfill({ status:200, headers:cab });
    red.directos++; const cuerpo = q.postDataBuffer() || Buffer.alloc(0);
    if (red.corta > 0 && cuerpo.length) { red.corta--; return r.abort('connectionreset'); }
    if (red.lento) await sleep(red.lento);
    const g = G.ctx.UrlFetchApp.fetch(q.url(), { headers:{ 'Content-Range':q.headers()['content-range'] }, payload:cuerpo }), x = { status:g.getResponseCode(), range:g.getAllHeaders().Range, body:g.getContentText() };
    if (red.pierde > 0 && cuerpo.length) { red.pierde--; return r.abort('connectionreset'); } // Drive sí lo recibió; el teléfono no se enteró
    r.fulfill({ status:x.status, headers:{ ...cab, ...(x.range ? { Range:x.range } : {}) }, contentType:'application/json', body:x.body || '' }).catch(() => {});
    red.luego?.(); red.luego = null;
  });
  await ctx.route('**/functions/v1/read-number', r => r.fulfill({ status:200, contentType:'application/json', headers:{ 'access-control-allow-origin':'*', 'access-control-allow-headers':'*' }, body:JSON.stringify({ ordenes:ORD }) }));
  const abre = async (u = 'http://localhost:8099/pallet/') => { const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message)); await p.goto(u); return p; };
  const listo = p => p.waitForFunction(() => /Ya puedes apagar/.test(document.querySelector('#estado')?.textContent || ''), null, { timeout:60000 }).then(() => true, () => false);
  let pg = await abre('http://localhost:8099/pallet/#c=' + Buffer.from(JSON.stringify({ u:U, k:KEY })).toString('base64').replace(/=+$/, ''));
  await pg.click('#nomok');
  await pg.waitForSelector('[data-o="18851"]'); ok('salen las dos órdenes como botones', await pg.locator('[data-o]').count() === 2);
  await pg.click('[data-o="18851"]'); await pg.waitForSelector('#rec', { state:'attached' });
  ok('abre el envío correcto', /Invoice 18851/.test(await pg.textContent('#app')));
  const A1 = mk(20, 1), A2 = mk(9, 2), B1 = mk(11, 3), B2 = mk(3, 4);
  // La primera vez sube directo sin problemas; después, cortes del wifi a mitad de la subida.
  red.lento = 700; red.luego = () => { red.corta = 2; red.pierde = 1; };
  await pg.setInputFiles('#fil', vid(A1)); await pg.waitForFunction(() => /Grabar pallet 2/.test(document.body.textContent));
  await pg.setInputFiles('#fil', vid(A2)); await pg.waitForFunction(() => /Grabar pallet 3/.test(document.body.textContent));
  ok('avisa que no apague la pantalla', /no apagues la pantalla/.test(await pg.textContent('#estado')));
  // Termina la primera y abre la segunda mientras la primera todavía sube
  await pg.click('#fin'); await pg.waitForSelector('[data-o="18859"]');
  ok('mientras sube, sigue el aviso', /no apagues/.test(await pg.textContent('#estado')));
  ok('la que no ha terminado Christian sigue en la lista', await pg.locator('[data-o="18851"]').count() === 1);
  await pg.click('[data-o="18859"]'); await pg.waitForSelector('#rec', { state:'attached' });
  await pg.setInputFiles('#fil', vid(B1)); await pg.waitForFunction(() => /Grabar pallet 2/.test(document.body.textContent));
  await sleep(900); await pg.close(); // se cierra la app a mitad de todo
  await sleep(300); pg = await abre(); await pg.waitForFunction(() => /Invoice 18859/.test(document.body.textContent), null, { timeout:10000 });
  ok('al volver sigue en la segunda orden, pallet 2', /Grabar pallet 2/.test(await pg.textContent('#app')));
  await pg.setInputFiles('#fil', vid(B2)); await pg.waitForFunction(() => /Grabar pallet 3/.test(document.body.textContent));
  // Pantalla apagada en medio de un pedazo
  await sleep(500); await pg.evaluate(() => { const v = s => { Object.defineProperty(document, 'visibilityState', { value:s, configurable:true }); document.dispatchEvent(new Event('visibilitychange')); }; v('hidden'); setTimeout(() => v('visible'), 400); });
  ok('todo termina de subir', await listo(pg), await pg.textContent('#app'));
  const a = vids('18851'), b = vids('18859');
  ok('primera orden: 2 videos, completos, sin repetir', a.length === 2 && igual(a[0], A1) && igual(a[1], A2), a.map(x => x.name + ':' + x.bytes.length).join());
  ok('segunda orden: 2 videos, completos, sin repetir', b.length === 2 && igual(b[0], B1) && igual(b[1], B2), b.map(x => x.name + ':' + x.bytes.length).join());
  ok('un corte de wifi no lo manda al camino lento', red.relevo === 0 && red.directos > 6, JSON.stringify(red));
  // El último pedazo llega a Drive pero la respuesta se pierde
  red.lento = 0; red.pierde = 1; const B3 = mk(2, 5); await pg.setInputFiles('#fil', vid(B3)); await pg.waitForFunction(() => /Grabar pallet 4/.test(document.body.textContent));
  await listo(pg); ok('respuesta perdida al final: un solo video', vids('18859').length === 3 && igual(vids('18859')[2], B3), vids('18859').map(x => x.name).join());
  // Doble toque en Terminar, y la orden se va de la lista cuando Christian también terminó
  ORD = ORD.map(o => ({ ...o, fin:true })); await pg.click('#fin', { clickCount:2 }); await pg.waitForSelector('#num', { state:'attached' }); await sleep(800);
  ok('terminadas por los dos: ya no salen', await pg.locator('[data-o]').count() === 0, await pg.textContent('#ords'));
  ok('sin errores JS', !errs.length, errs.join(' | '));
  console.log(`\n${pass}/${pass + fail} PASS`); await br.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
