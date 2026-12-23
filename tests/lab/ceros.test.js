// PI9: Ceros por lote enseña solo lo que sigue sin contar.
const { chromium } = require('playwright');
const { make, install } = require('./fake.js');
let bad = 0; const ok = (name, cond, info = '') => { if (!cond) bad++; console.log(cond ? 'PASS' : 'FAIL', name, info); };
(async () => {
  const S = make(), browser = await chromium.launch();
  const mk = async () => { const p = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
    p.on('pageerror', e => ok('sin error de JS', false, e.message)); await install(p, S, { email: 'owner@lab' }); await p.goto('http://localhost:8099/');
    await p.fill('#email', 'owner@lab'); await p.fill('#pw', 'pw'); await p.click('[data-act=login]'); await p.waitForSelector('.prog'); await p.waitForTimeout(500); return p; };
  const contar = async (p, n, q) => { await p.click('[data-tab=count]'); await p.fill('#q', 'FLAVOR 000' + n); await p.waitForTimeout(200); await p.click(`[data-open=R${n}]`);
    await p.fill('#qty', String(q)); await p.click('[data-act=add]'); await p.click('[data-act=ok]'); await p.waitForTimeout(800); };
  const buscar = async (p, q) => { await p.fill('#q', q); await p.waitForTimeout(250); };
  const ceros = () => S.entries.filter(e => e.op === 'zero').map(e => e.ref).sort().join();
  const o = await mk(), b = await mk();
  await contar(o, 5, 3);
  await o.click('[data-tab=assign]'); await o.waitForTimeout(800);
  await buscar(o, 'FLAVOR 000');
  const refs = () => o.locator('[data-sel]').evaluateAll(x => x.map(e => e.dataset.sel));
  const r1 = await refs();
  ok('el contado (R5) no sale; los demás sí', !r1.includes('R5') && r1.includes('R6') && r1.length > 3, r1.join());
  ok('dice cuántos ya contados no se muestran', /1 ya contados no se muestran/.test(await o.textContent('main')));
  if (process.env.SHOT) await o.screenshot({ path: process.env.SHOT });
  await buscar(o, 'FLAVOR 0005');
  ok('buscar uno ya contado: lista vacía con aviso', (await refs()).length === 0 && /0 sin contar · 1 ya contados/.test(await o.textContent('main')));
  await buscar(o, 'FLAVOR 000'); await o.click('[data-act=selall]');
  ok('Seleccionar visibles no incluye el contado', (await o.textContent('main')).includes(`${r1.length} seleccionados`));
  // Otro equipo cuenta R6 mientras está seleccionado aquí.
  await contar(b, 6, 2); await o.click('[data-act=sync]'); await o.waitForTimeout(1000);
  ok('lo que contó otro equipo sale de la lista y de la selección', !(await refs()).includes('R6') && (await o.textContent('main')).includes(`${r1.length - 1} seleccionados`));
  await o.click('[data-act=zerobatch]'); await o.fill('#creason', 'prueba lab'); await o.click('[data-act=okzero]'); await o.waitForTimeout(1200);
  const z = ceros(); ok('ceros guardados solo en los sin contar', z === r1.filter(r => r !== 'R6').sort().join(), z);
  ok('después de guardar ya no salen', (await refs()).length === 0);
  await browser.close(); console.log(bad ? `${bad} FALLAS` : 'TODO BIEN'); process.exit(bad ? 1 : 0);
})();
