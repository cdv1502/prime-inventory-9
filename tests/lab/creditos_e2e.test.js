// «¿Regresó la mercancía?» en Hoy y en el Guardián. La página REAL contra una copia LOCAL (tests/lab/sql/creditos_pantalla.sql). Ver README. Nunca usa Supabase ni Zoho.
const { chromium, devices } = require('playwright'), { Pool } = require('pg');
const UID = '00000000-0000-0000-0000-000000000001', SB = 'https://atjrwishikmvbjnvwnrs.supabase.co', OUT = process.env.FOTOS || '';
const db = new Pool({ host:'localhost', user:'postgres', password:process.env.PGPASSWORD || 'lab', database:process.env.LAB_DB || 'cre' }); db.on('connect', c => c.query(`select set_config('lab.uid','${UID}',false)`));
let mal = 0; const ok = (n, c, i = '') => { if (!c) mal++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
const rpc = async (fn, a) => { const c = await db.connect(), k = Object.keys(a); try { await c.query('begin'); await c.query('set local role authenticated');
  const r = await c.query(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')}) r`, k.map(x => typeof a[x] === 'object' && a[x] !== null && x !== 'items' ? JSON.stringify(a[x]) : a[x])); await c.query('commit'); return [200, r.rows[0].r]; } catch (e) { await c.query('rollback'); return [400, { message:e.message }]; } finally { c.release(); } };
const q = async s => (await db.query(s)).rows, hay = async i => Number((await q(`select public.hay(${i}) h`))[0].h);
(async () => {
  const br = await chromium.launch(), errs = []; let red = true;
  const abre = async disp => { const cx = await br.newContext(disp), pg = await cx.newPage(); pg.setDefaultTimeout(9000); pg.on('pageerror', e => errs.push(e.message));
    await pg.route(SB + '/**', async r => { const z = r.request(), p = new URL(z.url()).pathname, h = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'*' }, j = (s, b) => r.fulfill({ status:s, contentType:'application/json', headers:h, body:JSON.stringify(b) });
      if (z.method() === 'OPTIONS') return r.fulfill({ status:200, headers:h }); if (!p.startsWith('/rest/v1/rpc/')) return j(200, []); if (!red && /devolucion/.test(p)) return r.abort('internetdisconnected');
      const [s, x] = await rpc(p.split('/').pop(), z.postDataJSON()); return j(s, x); });
    await pg.addInitScript(() => localStorage.setItem('audit.session', JSON.stringify({ access:'tok', exp:9e9 }))); await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop'); return pg; };
  const pg = await abre(devices['Galaxy S9+']), T = async (s = '#m') => (await pg.textContent(s)).replace(/\s+/g, ' ').trim(), foto = async (n, p = pg, full) => { if (OUT) { await p.waitForTimeout(300); await p.screenshot({ path:`${OUT}/${n}.png`, fullPage:!!full }); } }, ancho = (p = pg) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const hoy = async () => { await pg.click('nav [data-t="hoy"]'); await pg.waitForSelector('#avisos [data-a="guardian:"]'); await pg.waitForTimeout(300); }, G = async () => { await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:guardian"]'); await pg.waitForSelector('[data-t2="noches"]'); };
  const C = id => `[data-cr="${id}"]`;

  // 1. Hoy
  await hoy(); let t = await T('#avisos'); ok('Hoy pregunta', /¿Regresó la mercancía\? CN-1029/.test(t) && /CLIENTE UNO/.test(t) && /DUD JELLY TIP ?Zoho sumó 3 cajas/.test(t) && /ZEBRA FOAMY HOSE WD-13 ?Zoho sumó 1 caja/.test(t), t);
  ok('Solo 2 en Hoy, y dice que hay más', await pg.locator('#avisos [data-cr]').count() === 2 && /Hay 1 créditos? más/.test(t), t); ok('Nada se sale', await ancho()); await foto('1_hoy', pg, true);
  ok('Sin contestar: no mueve el stock', await hay(1) === 20 && await hay(2) === 20);
  red = false; await pg.click(`${C('c1')} [data-si]`); await pg.waitForSelector(`${C('c1')} .err`); ok('Sin internet: avisa y deja repetir', /No se guardó/.test(await T(C('c1'))) && await pg.isEnabled(`${C('c1')} [data-si]`) && await hay(1) === 20); red = true;
  await pg.click(`${C('c1')} [data-si]`); await pg.waitForSelector(`${C('c1')} [data-a2]`); ok('Sí: suma', /Sumé 4 cajas/.test(await T(C('c1'))) && await hay(1) === 23 && await hay(2) === 21, await T(C('c1'))); await foto('2_si');
  await hoy(); ok('Al volver a Hoy ya no pregunta por ese', !(await pg.$(C('c1'))));
  // 2. Solo una parte
  await G(); t = await T(); ok('El Guardián pregunta los otros', /CN-1030/.test(t) && /CN-1031/.test(t) && /CLIENTE <b>TRES<\/b>/.test(t), t); await foto('3_guardian', pg, true);
  await pg.click(`${C('c2')} [data-pa]`); await pg.click(`${C('c2')} [data-g]`); ok('Parte: vacío no guarda', /Escribe cuántas/.test(await T(C('c2')))); await pg.fill(`${C('c2')} [data-v]`, '7'); await pg.click(`${C('c2')} [data-g]`); ok('Parte: más que el crédito no', /No pueden volver más/.test(await T(C('c2')))); await pg.fill(`${C('c2')} [data-v]`, '4'); await foto('4_parte'); ok('Parte: nada se sale', await ancho());
  await pg.click(`${C('c2')} [data-g]`); await pg.waitForFunction(() => /CN-1030 sumó cajas que no regresaron/.test(document.querySelector('#m').textContent)); t = await T('.al[data-caso="credito"]:has-text("CN-1030")'); ok('Suma 4; Zoho tiene 2 de más', await hay(3) === 24 && /Zoho tiene 2 de más/.test(t) && !/undefined|NaN/.test(t), t); await foto('5_no_volvio', pg, true);
  // 3. Ya estaba en «Llegó sin P.O.»
  const antes = await hay(4); await pg.click(`${C('c3')} [data-si]`); await pg.waitForSelector(`${C('c3')} [data-mi]`); ok('Pregunta si son las mismas de Rimon', /Rimon.*2 AL KILO TWO APPLE/.test(await T(C('c3'))) && await hay(4) === antes, await T(C('c3'))); await foto('6_llego_sin_po');
  await pg.click(`${C('c3')} [data-mi]`); await pg.waitForFunction(() => !document.querySelector('[data-cr]')); ok('Las mismas: no suma dos veces', antes === 22 && await hay(4) === 22, `${antes} ${await hay(4)}`);
  // 4. Lo contestado y deshacer
  await pg.waitForSelector('#devs'); await pg.click('#devs summary'); t = await T('#devs'); ok('Lista de créditos', /CN-1029 · CLIENTE UNO ?Sí regresó/.test(t) && /Volvieron 4 de 6/.test(t), t); await foto('7_lista', pg, true);
  await pg.click('#devs [data-cx="c1"]'); await pg.waitForSelector(C('c1')); ok('Cambiar mi respuesta: resta y vuelve a preguntar', await hay(1) === 20); await pg.click(`${C('c1')} [data-no]`); await pg.waitForFunction(() => /CN-1029 sumó cajas que no regresaron/.test(document.querySelector('#m').textContent)); ok('No: no suma', await hay(1) === 20 && await hay(2) === 20);
  // 5. Informe, historia del producto, buscar y anotar una llegada
  await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:reporte"]'); await pg.waitForFunction(() => /CN-1029/.test(document.querySelector('#m').textContent)).catch(() => {}); ok('Sale en el informe', /Crédito CN-1029: no regresó/.test(await T()), (await T()).slice(0, 900)); await foto('8_informe', pg, true);
  await pg.click('nav [data-t="lista"]'); await pg.click('[data-ir="tab:llegadas"]'); await pg.click('[data-nueva]'); await pg.fill('#lq0', 'Mike'); await pg.fill('#pq', 'classic kilo'); await pg.click('#pres .ro:has-text("CLASSIC KILO")'); await pg.waitForTimeout(80); await pg.keyboard.type('4');
  await pg.click('#fin'); await pg.waitForSelector('#est .err'); ok('Anotar lo mismo a mano: avisa antes', /Ya dijiste que regresaron 4 CLASSIC KILO DOUBLE APPLE \(crédito CN-1030\)/.test(await T('#est')) && await hay(3) === 24, await T('#est')); await foto('9_aviso_llegada'); await pg.click('#fin'); await pg.waitForSelector('#lpdf'); ok('Segundo toque: guarda', await hay(3) === 28);
  const chico = await abre(devices['Galaxy S5']); await q(`update audit.devolucion set deshecho_at=now() where doc_id='c1' and deshecho_at is null`).catch(() => {}); await q('select audit.guardian_revisa()'); await chico.click('nav [data-t="hoy"]'); await chico.waitForSelector(C('c1')).catch(() => {}); ok('Teléfono chico: nada se sale', !!(await chico.$(C('c1'))) && await ancho(chico)); await foto('10_chico', chico);
  ok('Sin errores en la página', !errs.length, errs.join(' | ')); console.log(mal ? `${mal} MAL` : 'TODO BIEN'); await br.close(); await db.end(); process.exit(mal ? 1 : 0);
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
