// PI9 sin internet: contar con la red caída, cerrar la app, volver → se manda UNA vez (sin duplicar), y el total queda bien.
const { chromium, devices } = require('playwright'); const { make, install } = require('./fake.js');
let pass = 0, fail = 0; const ok = (n, c, i = '') => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
(async () => {
  const S = make(); const br = await chromium.launch(); const ctx = await br.newContext({ ...devices['Galaxy S9+'] });
  let pg = await ctx.newPage(); const errs = []; const watch = p => { p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.dismiss()); };
  watch(pg); await install(pg, S, { email: 'counter@lab' }); await pg.goto('http://localhost:8099/');
  await pg.fill('#email', 'counter@lab'); await pg.fill('#pw', 'pw'); await pg.selectOption('#dev', 'S23'); await pg.click('[data-act=login]'); await pg.waitForSelector('.prog');
  // Se cae la red
  await ctx.setOffline(true);
  await pg.fill('#q', 'FLAVOR 0007'); await pg.waitForTimeout(200); await pg.click('[data-open=R7]');
  await pg.fill('#qty', '4'); await pg.click('[data-act=add]'); await pg.click('[data-act=ok]'); await pg.waitForTimeout(800);
  ok('sin red: guarda en el teléfono (Total 4)', /Total: 4/.test(await pg.textContent('main')), (await pg.textContent('main')).slice(0, 200));
  await pg.fill('#qty', '6').catch(() => {}); await pg.click('[data-act=add]').catch(() => {}); await pg.click('[data-act=ok]').catch(() => {}); await pg.waitForTimeout(800);
  ok('sin red: segundo conteo suma (Total 10)', /Total: 10/.test(await pg.textContent('main')));
  ok('nada llegó a la central todavía', S.entries.length === 0);
  // Cierra la app sin red y la abre otra vez
  await pg.close(); pg = await ctx.newPage(); watch(pg); await install(pg, S, { email: 'counter@lab' });
  await pg.goto('http://localhost:8099/').catch(() => {}); // sin red el servidor local también "falla": se prueba al volver la red
  await ctx.setOffline(false); await pg.goto('http://localhost:8099/'); await pg.waitForSelector('.prog', { timeout: 15000 });
  await pg.click('[data-act=sync]').catch(() => {}); await pg.waitForTimeout(2500);
  const r7 = S.entries.filter(e => e.ref === 'R7');
  ok('al volver la red: llegan los 2 conteos, una sola vez', r7.length === 2 && r7.reduce((s, e) => s + e.qty, 0) === 10, JSON.stringify(r7.map(e => e.qty)));
  await pg.click('[data-act=sync]').catch(() => {}); await pg.waitForTimeout(1500);
  ok('sincronizar otra vez no duplica', S.entries.filter(e => e.ref === 'R7').length === 2);
  await pg.click('[data-filter=todo]').catch(() => {}); await pg.fill('#q', 'FLAVOR 0007'); await pg.waitForTimeout(200); await pg.click('[data-open=R7]');
  ok('total en el teléfono sigue 10', /Total: 10/.test(await pg.textContent('main')));
  ok('sin errores JS', !errs.length, errs.join(' | '));
  console.log(`\n${pass}/${pass + fail} PASS`); await br.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
