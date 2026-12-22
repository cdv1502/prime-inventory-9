// Audit · Hoy: cuadro "Crédito de la IA" (verde / amarillo / rojo), botón Recargar, "Ya recargué" y "Corregir saldo".
// node tests/lab/serve.js "$PWD" 8099 &   luego   node tests/lab/credito.test.js
const { chromium, devices } = require('playwright');
const ok = (n, c, i = '') => console.log(c ? 'PASS' : 'FAIL', n, i);
const ESTADO = { ultima: { fin: new Date().toISOString() }, alertas: 1, documentos: 1, sin_marcar: 0, no_cuadra: 0, casos_abiertos: 0, llegadas_sin_marcar: 0 };
(async () => {
  const br = await chromium.launch(); const ctx = await br.newContext({ ...devices['Galaxy S9+'] }); const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  const S = { cargado: 5, gastado: 0.3, error: false, calls: [] };
  await pg.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async r => {
    const q = r.request(), p = new URL(q.url()).pathname, j = (b, s = 200) => r.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (p === '/rest/v1/rpc/audit_read') return j(q.postDataJSON().op === 'estado' ? ESTADO : []);
    if (p === '/rest/v1/rpc/audit_conteo') return j({ campana: null });
    if (p === '/rest/v1/rpc/audit_credito') {
      const b = q.postDataJSON(); S.calls.push(b);
      if (b.op === 'recarga') S.cargado += b.p.monto;
      if (b.op === 'ajuste') S.cargado += b.p.monto - (S.cargado - S.gastado);
      return j({ cargado: S.cargado, gastado: S.gastado, queda: +(S.cargado - S.gastado).toFixed(2), gasto_7d: S.gastado, error_saldo: S.error });
    }
    return j({ message: 'no mock ' + p }, 404);
  });
  await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access: 'tok-o', exp: 9e9 })));
  const ver = async () => { await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop'); await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:clasico"]'); await pg.waitForSelector('.credito', { timeout: 10000 }); return pg.$eval('.credito', e => ({ cls: e.className, t: e.textContent.replace(/\s+/g, ' ') })); };
  let c = await ver();
  ok('verde con $4.70', /\bok\b/.test(c.cls) && /\$4\.70 de \$5\.00/.test(c.t), c.t.slice(0, 90));
  ok('botón Recargar va a la página de saldo', await pg.$eval('.credito a.go', a => a.href === 'https://platform.claude.com/settings/billing' && a.target === '_blank'));
  S.gastado = 3.8; c = await ver();
  ok('amarillo con $1.20', /amarillo/.test(c.cls) && /Queda poco/.test(c.t), c.t.slice(0, 90));
  S.gastado = 4.7; c = await ver();
  ok('rojo con $0.30', /rojo/.test(c.cls) && /Recarga ya/.test(c.t), c.t.slice(0, 90));
  S.gastado = 1; S.error = true; c = await ver();
  ok('rojo si la IA dijo "sin saldo"', /rojo/.test(c.cls) && /no hay saldo/.test(c.t));
  S.error = false;
  await pg.click('#crya'); await pg.fill('#crm', '10'); await pg.click('#crok'); await pg.waitForTimeout(800);
  c = await pg.$eval('.credito', e => e.textContent.replace(/\s+/g, ' '));
  ok('Ya recargué $10 → $14.00 de $15.00', /\$14\.00 de \$15\.00/.test(c), c.slice(0, 90));
  await pg.click('#craj'); await pg.fill('#crm', '12.5'); await pg.click('#crok'); await pg.waitForTimeout(800);
  c = await pg.$eval('.credito', e => e.textContent.replace(/\s+/g, ' '));
  ok('Corregir saldo a $12.50', /\$12\.50 de/.test(c) && S.calls.some(x => x.op === 'ajuste' && x.p.monto === 12.5), c.slice(0, 90));
  await pg.click('#crya'); await pg.click('#crok'); await pg.waitForTimeout(300);
  ok('vacío no se guarda', /Escribe un número/.test(await pg.textContent('#crst')));
  ok('sin errores de página', !errs.length, errs.join(' | '));
  await br.close();
})();
