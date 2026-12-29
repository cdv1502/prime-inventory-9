// PI9: aviso al poner 0 un producto que tiene cajas apartadas para una orden en espera (caso GIDEY 18859). Nunca bloquea.
const { chromium } = require('playwright');
const { make, install } = require('./fake.js');
let bad = 0; const ok = (name, cond, info = '') => { if (!cond) bad++; console.log(cond ? 'PASS' : 'FAIL', name, cond ? '' : info); };
(async () => {
  const S = make(), browser = await chromium.launch();
  S.apart = { Z5: [{ number: 'INV-18859', party: 'GIDEY', qty: 14 }], Z6: [{ number: 'INV-18859', party: 'GIDEY', qty: 1 }], Z8: [{ number: 'INV-1', party: 'A <b>', qty: 2 }, { number: 'SO-2', party: 'B', qty: 3 }] };
  const mk = async (S, em = 'owner@lab') => { const c = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 }), p = await c.newPage(); p.setDefaultTimeout(8000);
    p.on('pageerror', e => ok('sin error de JS', false, e.message)); await install(p, S, { email: em }); await p.goto('http://localhost:8099/');
    await p.fill('#email', em); await p.fill('#pw', 'pw'); await p.click('[data-act=login]'); await p.waitForSelector('.prog'); await p.waitForTimeout(700); return p; };
  const abre = async (p, n) => { await p.goto('about:blank'); await p.goto('http://localhost:8099/'); await p.waitForSelector('#q'); await p.waitForTimeout(500); await p.fill('#q', 'FLAVOR 000' + n); await p.waitForTimeout(250); await p.click(`[data-open=R${n}]`); await p.waitForSelector('#qty'); };
  const T = async (p, s = 'main') => (await p.textContent(s)).replace(/\s+/g, ' ');
  const foto = (p, n) => process.env.FOTOS && p.screenshot({ path: `${process.env.FOTOS}/${n}.png` });
  const de = r => S.entries.filter(e => e.ref === r).map(e => e.op + ':' + (e.qty ?? '')).join();
  const p = await mk(S);
  await abre(p, 5); ok('dice que hay cajas apartadas', /Hay 14 cajas apartadas para 18859 \(GIDEY\)\. También se cuentan/.test(await T(p, '[data-apart]')), await T(p));
  await p.click('[data-act=zero]'); ok('0: aviso fuerte con 3 salidas', /Ojo antes de poner 0/.test(await T(p, '.pop')) && (await p.locator('.pop button').count()) === 3); await foto(p, 'pi9_aviso_cero');
  await p.keyboard.press('Enter'); await p.waitForTimeout(300); ok('0: Enter no lo guarda sin querer', de('R5') === '', de('R5'));
  if (!await p.$('.pop')) await p.click('[data-act=zero]');
  await p.click('[data-act=apcount]'); ok('Contar esas 14: pide confirmar', /¿Agregar 14/.test(await T(p, '.pop'))); await p.click('[data-act=ok]'); await p.waitForTimeout(700); ok('quedan contadas 14', de('R5') === 'count:14', de('R5'));
  await p.click('[data-act=recount]'); await p.fill('#rqty', '3'); await p.click('[data-act=okrecount]'); await p.waitForTimeout(300);
  ok('Reconteo por debajo de lo apartado: pregunta antes', /¿Las contaste\?/.test(await T(p, '.recount')) && de('R5') === 'count:14', de('R5')); ok('Reconteo: no borra lo escrito', await p.inputValue('#rqty') === '3', await p.inputValue('#rqty')); await foto(p, 'pi9_reconteo');
  await p.click('[data-act=okrecount]'); await p.waitForTimeout(700); ok('Reconteo: deja guardar', /void/.test(de('R5')) && /count:3/.test(de('R5')), de('R5'));
  await p.click('[data-act=recount]'); await p.fill('#rqty', '20'); await p.click('[data-act=okrecount]'); await p.waitForTimeout(700); ok('Reconteo de 14 o más: sin pregunta', /count:20/.test(de('R5')), de('R5'));
  await abre(p, 6); await p.click('[data-act=zero]'); ok('una sola caja, bien dicho', /Hay 1 caja apartada/.test(await T(p, '.pop')) && /Contar esa caja/.test(await T(p, '.pop'))); await p.click('.pop [data-act=ok]'); await p.waitForTimeout(700); ok('«No están, es 0» guarda el 0 (no bloquea)', de('R6') === 'zero:0', de('R6'));
  await abre(p, 7); ok('producto normal: sin aviso', !(await p.$('[data-apart]'))); await p.click('[data-act=zero]'); ok('producto normal: pregunta de siempre', /buscaste y no hay ninguno/.test(await T(p, '.pop'))); await p.keyboard.press('Enter'); await p.waitForTimeout(700); ok('producto normal: Enter guarda como antes', de('R7') === 'zero:0', de('R7'));
  await abre(p, 8); ok('dos órdenes: suma y nombra las dos', /Hay 5 cajas apartadas para 1 \(A <b>\) y SO-2 \(B\)/.test(await T(p, '[data-apart]')), await T(p, '[data-apart]'));
  // Ceros por lote
  await p.goto('about:blank'); await p.goto('http://localhost:8099/'); await p.waitForSelector('[data-tab=assign]'); await p.waitForTimeout(500); await p.click('[data-tab=assign]'); await p.fill('#q', 'FLAVOR 000'); await p.waitForTimeout(300); await p.click('[data-act=selall]'); await p.click('[data-act=zerobatch]');
  ok('Ceros por lote: avisa y lo deja fuera', /1 tiene cajas apartadas .*no se pondrá en 0: AL 50G FLAVOR 0008/.test(await T(p)), await T(p)); await foto(p, 'pi9_lote');
  await p.fill('#creason', 'prueba lab'); await p.click('[data-act=okzero]'); await p.waitForTimeout(1200); ok('Ceros por lote: el apartado sigue sin contar, los demás en 0', de('R8') === '' && de('R9') === 'zero:0', de('R8') + '|' + de('R9'));
  // Sin internet: usa lo último que leyó
  await p.context().setOffline(true); await p.click('[data-tab=count]'); await p.fill('#q', 'FLAVOR 0008'); await p.waitForTimeout(300); await p.click('[data-open=R8]'); ok('sin internet: el aviso sigue', !!(await p.$('[data-apart]')));
  // Contador y central sin la función nueva
  const c = await mk(S, 'counter@lab'); await abre(c, 8); ok('Anibal también lo ve', !!(await c.$('[data-apart]')));
  const S2 = make(); S2.sinApart = true; const v = await mk(S2); await abre(v, 5); await v.click('[data-act=zero]'); await v.click('[data-act=ok]'); await v.waitForTimeout(700);
  ok('si la central no contesta: todo como antes, sin error', S2.entries.length === 1 && !(await v.$('.err')), JSON.stringify(S2.entries));
  await browser.close(); console.log(bad ? `${bad} FALLAS` : 'TODO BIEN'); process.exit(bad ? 1 : 0);
})();
