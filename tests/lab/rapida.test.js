// Audit rápida: Hoy y Órdenes no esperan por las cuentas largas (nuestro stock y preguntas del conteo), y «¿Zoho cuadra?» solo se pide si el Guardián no contesta.
// node tests/lab/serve.js "$PWD" 8099 &   luego   node tests/lab/rapida.test.js
const { chromium, devices } = require('playwright'); const LARGA = 3000;
const ok = (n, c, i = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); if (!c) process.exitCode = 1; };
(async () => {
  const br = await chromium.launch(), pg = await (await br.newContext({ ...devices['Galaxy S9+'] })).newPage(), errs = []; let P = [], guardian = true;
  pg.on('pageerror', e => errs.push(e.message));
  const R = { audit_read:[], audit_revisar:[], audit_prep:{ por_preparar:[], esperando:[], sin_papel:[] }, audit_simple:{ hechas:[], deshechas:[] }, audit_stock:{ no_llego:2, dias:4, por_contar:1 },
    audit_conteo:{ campana:{ id:'c', name:'Conteo', status:'open' }, productos:[{ item_ref:'I1', name:'P1', contado:4, movs:[{ event_id:1, kind:'inv', doc_id:'7', number:'INV-1', party:'X', delta:-2, t:'2026-12-30T15:00:00Z', final:null }] }] },
    audit_cuadre:{ estado:'faltan', campana:{ name:'Conteo' }, contados:9, shortage:1, surplus:0, decidir:0, leyendo:0, con_dif:1 } };
  await pg.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async r => {
    const fn = new URL(r.request().url()).pathname.split('/').pop(); P.push(fn);
    const j = (b, s = 200) => r.fulfill({ status:s, contentType:'application/json', headers:{ 'access-control-allow-origin':'*' }, body:JSON.stringify(b) }).catch(() => {});
    if (['audit_stock', 'audit_conteo', 'audit_cuadre'].includes(fn)) await new Promise(z => setTimeout(z, LARGA));
    if (fn === 'audit_guardian') return guardian ? j({ casos:[], movs:[], hoy:'2026-12-30', desde:'2026-12-30' }) : j({ message:'no' }, 500);
    return j(R[fn] ?? null); });
  await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access:'tok-o', exp:9e9 })));
  const abre = async () => { P = []; await pg.goto('http://localhost:8099/audit/'); const t = Date.now(); await pg.waitForSelector('.stop'); return Date.now() - t; };
  let ms = await abre(); ok('Hoy sale sin esperar las cuentas largas', ms < LARGA - 1000, ms + ' ms');
  await pg.waitForSelector('text=Zoho está bien', { timeout:1500 }).then(() => ok('el Guardián sale sin esperar al conteo', true), () => ok('el Guardián sale sin esperar al conteo', false));
  await pg.waitForSelector('#pasos >> text=En Zoho pero no ha llegado'); ok('después entra lo que no ha llegado, con su número', /no ha llegado.*4 días.*2.*Productos para contar.*1/s.test(await pg.textContent('#pasos')), await pg.textContent('#pasos'));
  await pg.waitForSelector('[data-a="conteo:"]'); ok('después entra la pregunta del conteo', true);
  ok('no pide «¿Zoho cuadra?» si el Guardián contesta', !P.includes('audit_cuadre'), P.join());
  await pg.click('#pasos [data-ir="tab:contar"]'); ok('la fila que entró después se puede tocar', await pg.evaluate(() => document.body.dataset.t) === 'contar');
  P = []; const t = Date.now(); await pg.click('nav [data-t="lista"]'); await pg.waitForSelector('text=Ver todas las facturas'); ms = Date.now() - t;
  ok('Órdenes no pide la cuenta del stock', !P.includes('audit_stock') && ms < LARGA - 1000, `${ms} ms ${P}`);
  await abre(); await pg.click('nav [data-t="mas"]'); await pg.waitForTimeout(LARGA * 2 + 500); ok('si cambia de pantalla antes, no pasa nada', !errs.length && !await pg.$('#pasos'), errs.join());
  guardian = false; await abre(); await pg.waitForSelector('.cuadre.faltan', { timeout:9000 }).then(() => ok('sin Guardián sí sale «¿Zoho cuadra?»', true), () => ok('sin Guardián sí sale «¿Zoho cuadra?»', false));
  ok('sin errores en la página', !errs.length, errs.join()); await br.close();
})();
