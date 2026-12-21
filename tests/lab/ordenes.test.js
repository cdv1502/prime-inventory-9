// Audit · Órdenes sin factura (Sales Orders en Draft / sin facturar): conectar con un código de Zoho, lista por orden y por producto,
// y el aviso dentro de "Buscar producto".
// node tests/lab/serve.js "$PWD" 8099 &   luego   node tests/lab/ordenes.test.js
const { chromium, devices } = require('playwright');
const ok = (n, c, i = '') => console.log(c ? 'PASS' : 'FAIL', n, i);
const ESTADO = { ultima: { fin: new Date().toISOString() }, alertas: 1, documentos: 1, sin_marcar: 0, no_cuadra: 0, casos_abiertos: 0, llegadas_sin_marcar: 0 };
const LISTA = [{ so_id: 'inv:2', number: 'INV-18850', so_date: '2026-12-21', status: 'factura_draft', customer: 'X', cajas: 1, lineas: [{ name: 'DUD RAQASA', pendiente: 1, saldo: 0 }] }, { so_id: '1', number: 'SO-09020', so_date: '2026-12-18', status: 'draft', invoiced_status: 'not_invoiced', customer: 'BFG DISTRIBUTION', cajas: 3,
  lineas: [{ name: 'DUD RAQASA', pendiente: 2, saldo: 0 }, { name: 'MYA QT', pendiente: 1, saldo: 5 }] }];
const PROD = [{ item_id: '9', name: 'DUD RAQASA', pendiente: 2, saldo: 0, ordenes: [{ number: 'SO-09020', customer: 'BFG DISTRIBUTION', so_date: '2026-12-18', status: 'draft', pendiente: 2 }] }];
(async () => {
  const br = await chromium.launch(); const ctx = await br.newContext({ ...devices['Galaxy S9+'] }); const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  const S = { conectado: false, code: null, error: null, polls: 0 };
  await pg.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async r => {
    const q = r.request(), p = new URL(q.url()).pathname, j = (b, s = 200) => r.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (p === '/rest/v1/rpc/audit_read') { const b = q.postDataJSON(); return j(b.op === 'estado' ? ESTADO : []); }
    if (p === '/rest/v1/rpc/audit_conteo') return j({ campana: null });
    if (p === '/rest/v1/rpc/audit_credito') return j(null);
    if (p === '/rest/v1/rpc/audit_ordenes') {
      const b = q.postDataJSON();
      if (b.op === 'codigo') { S.code = b.p.code; return j({ ok: true }); }
      if (b.op === 'estado') { if (S.code && ++S.polls >= 2) { if (S.code === 'malo'.padEnd(30, 'x')) S.error = 'Zoho no aceptó el código (invalid_code).'; else S.conectado = true; S.code = null; }
        return j({ conectado: S.conectado, ordenes: S.conectado ? 1 : 0, sin_lineas: 0, error: S.error, esperando: !!S.code }); }
      if (b.op === 'lista') return j(LISTA);
      if (b.op === 'producto') return j(b.p.q && !/raqasa/i.test(b.p.q) ? [] : PROD);
    }
    return j({ message: 'no mock ' + p }, 404);
  });
  await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access: 'tok-o', exp: 9e9 })));
  await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('[data-a="ordenes:"]', { timeout: 10000 });
  ok('Hoy: cuadro pide el paso de Zoho', /Falta un paso/.test(await pg.textContent('[data-a="ordenes:"]')));
  await pg.click('[data-a="ordenes:"]'); await pg.waitForSelector('#code');
  ok('guía con Self Client y scope de solo lectura', /Self Client/.test(await pg.textContent('#r')) && /salesorders\.READ/.test(await pg.textContent('#scp')) && !/(CREATE|UPDATE|DELETE|ALL)/.test(await pg.textContent('#scp')));
  await pg.click('#ok'); ok('vacío no se manda', /Pega el código/.test(await pg.textContent('#cst')));
  await pg.fill('#code', 'malo'.padEnd(30, 'x')); await pg.click('#ok'); await pg.waitForSelector('#cst .err', { timeout: 15000 });
  ok('código malo → mensaje claro', /no aceptó/.test(await pg.textContent('#cst')));
  S.error = null; S.polls = 0;
  await pg.fill('#code', '1000.abcdef0123456789abcdef0123456789'); await pg.click('#ok');
  await pg.waitForSelector('details.card', { timeout: 15000 });
  const t = await pg.textContent('#l');
  ok('conectado → lista con SO en Draft y factura en Draft', /SO-09020/.test(t) && /SO en Draft/.test(t) && /INV-18850[^]*Factura en Draft/.test(t) && /BFG/.test(t), t.replace(/\s+/g, ' ').slice(0, 120));
  await pg.click('[data-v="p"]'); await pg.waitForTimeout(400);
  const t2 = (await pg.textContent('#l')).replace(/\s+/g, ' ');
  ok('por producto: Zoho dice 0, sin factura 2, quedaría −2', /Zoho dice 0/.test(t2) && /sin factura 2/.test(t2) && /quedaría -2|quedaría −2/.test(t2), t2.slice(0, 160));
  await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('[data-a="ordenes:"]');
  ok('Hoy: cuadro con 1 orden', /Órdenes sin factura: 1/.test((await pg.textContent('[data-a="ordenes:"]')).replace(/\s+/g, ' ')));
  await pg.click('[data-a="producto:"]'); await pg.fill('#q', 'raqasa'); await pg.click('#b'); await pg.waitForTimeout(500);
  ok('Buscar producto muestra lo pedido sin factura', /Pedido en órdenes sin factura/.test(await pg.textContent('#r')));
  ok('sin errores de página', !errs.length, errs.join(' | '));
  await br.close();
})();
