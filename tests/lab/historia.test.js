// Audit · Historia de un producto: buscar, leer de Zoho, totales (llegó vs vendido) y lista de documentos.
// node tests/lab/serve.js "$PWD" 8099 &   luego   node tests/lab/historia.test.js
const { chromium, devices } = require('playwright');
const ok = (n, c, i = '') => console.log(c ? 'PASS' : 'FAIL', n, i);
const ESTADO = { ultima: { fin: new Date().toISOString() }, alertas: 1, documentos: 1, sin_marcar: 0, no_cuadra: 0, casos_abiertos: 0, llegadas_sin_marcar: 0 };
(async () => {
  const br = await chromium.launch(); const ctx = await br.newContext({ ...devices['Galaxy S9+'] }); const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  const S = { leido: false, polls: 0, leer: 0 };
  await pg.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async r => {
    const q = r.request(), p = new URL(q.url()).pathname, j = (b, s = 200) => r.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (p === '/rest/v1/rpc/audit_read') return j(q.postDataJSON().op === 'estado' ? ESTADO : []);
    if (p === '/rest/v1/rpc/audit_conteo') return j({ campana: null });
    if (p === '/rest/v1/rpc/audit_credito' || p === '/rest/v1/rpc/audit_ordenes') return j(null);
    if (p === '/rest/v1/rpc/audit_historia') {
      const b = q.postDataJSON();
      if (b.op === 'buscar') return j([{ item_id: '9', name: 'DUD RAQASA', sku: 'RAQASA', saldo: 0 }]);
      if (b.op === 'leer') { S.leer++; return j({ ok: true }); }
      if (b.op === 'ver') {
        const item = { item_id: '9', name: 'DUD RAQASA', sku: 'RAQASA', saldo: 0 };
        if (!S.leer) return j({ item, job: null, docs: [], totales: {} });
        if (++S.polls < 2) return j({ item, job: { started_at: 'x', finished_at: null }, docs: [], totales: {} });
        return j({ item, job: { started_at: 'x', finished_at: 'y' }, docs: [
          { kind: 'po', number: 'PO-01043', doc_date: '2025-12-02', status: 'received', party: 'SLK', qty: 70, rec: 70 },
          { kind: 'bill', number: 'WHSU5353814', doc_date: '2026-01-28', status: 'overdue', party: 'SLK', qty: 70 },
          { kind: 'bill', number: 'WHSU5668010', doc_date: '2026-04-20', status: 'overdue', party: 'SLK', qty: 80 },
          { kind: 'cn', number: 'CN-980', doc_date: '2026-08-03', status: 'closed', party: 'ARGUILA', qty: 2 },
          { kind: 'inv', number: 'INV-18849', doc_date: '2026-12-20', status: 'paid', party: '101', qty: 2 }],
          totales: { pedido_po: 70, recibido_po: 70, llego_bills: 150, vendido: 150, en_draft: 0, devuelto: 2, ajustes: 0 } });
      }
    }
    return j({ message: 'no mock ' + p }, 404);
  });
  await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access: 'tok-o', exp: 9e9 })));
  await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop'); await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:clasico"]'); await pg.waitForSelector('[data-a="historia:"]', { timeout: 10000 });
  ok('Hoy tiene el botón Historia de un producto', true);
  await pg.click('[data-a="historia:"]'); await pg.fill('#q', 'raqasa'); await pg.click('#b');
  await pg.waitForSelector('[data-i]'); await pg.click('[data-i]');
  await pg.waitForSelector('text=Debería quedar', { timeout: 15000 });
  ok('sin datos → pide leer de Zoho (una vez)', S.leer === 1, String(S.leer));
  const t = (await pg.textContent('#r')).replace(/\s+/g, ' ');
  ok('totales llegó / vendido / devoluciones', /Llegó \(Bills\)\s*150/.test(t) && /Vendido \(facturas\)\s*150/.test(t) && /Devoluciones de clientes\s*2/.test(t), t.slice(0, 200));
  ok('debería quedar 2 vs Zoho 0 → diferencia -2', /vendido\)\s*2\s*Zoho dice hoy\s*0/.test(t) && /Diferencia[^]*?-2/.test(t), t.slice(150, 330));
  await pg.click('details.mas summary');
  ok('lista de documentos con factura clicable', await pg.$('[data-d="INV-18849"]') !== null);
  ok('sin errores de página', !errs.length, errs.join(' | '));
  await br.close();
})();
