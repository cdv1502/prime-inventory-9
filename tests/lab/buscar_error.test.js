// Audit · "🔍 Buscar el error" de un producto: pistas por reglas + leer papeles con IA (Audit o Drive) solo al tocar.
// node tests/lab/serve.js "$PWD" 8099 &   luego   node tests/lab/buscar_error.test.js
const { chromium, devices } = require('playwright');
const ok = (n, c, i = '') => console.log(c ? 'PASS' : 'FAIL', n, i);
const ESTADO = { ultima: { fin: new Date().toISOString() }, alertas: 1, documentos: 1, sin_marcar: 0, no_cuadra: 0, casos_abiertos: 0, llegadas_sin_marcar: 0 };
const GAS = 'https://script.google.com/macros/s/LAB/exec';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
(async () => {
  const br = await chromium.launch(); const ctx = await br.newContext({ ...devices['Galaxy S9+'] }); const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  const S = { slip: [], subidas: 0, guardado: [], marcados: [], status: [] };
  const IA = {};
  const pistas = () => [
    { orden: 1, tipo: 'devolucion', efecto: 'estante_menos', titulo: 'Devolución CN-980 (ARGUILA DEPOT, 2026-08-03): Zoho sumó +2', detalle: 'Si no regresó…', docs: ['CN-980', 'INV-18334'], qty: 2 },
    { orden: 3, tipo: 'sin_factura', efecto: 'estante_menos', titulo: 'SO-09019 (Hkahstore): 5 sin factura', detalle: '¿Ya salió?', docs: ['SO-09019'], qty: 5 },
    { orden: 7, tipo: 'cuentas', efecto: 'ok', titulo: 'Cuentas de Zoho: … debería quedar 0, Zoho dice 0', detalle: 'Zoho no tiene errores de suma.', docs: [] },
    ...[['INV-18849', 2, false, 'SO-09018'], ['INV-18846', 1, true, ''], ['INV-18831', 3, false, 'SO-08953']].map(([n, q, papel, refs]) => ({
      orden: 8, tipo: 'reciente', efecto: IA[n] ? (IA[n].salio < q ? 'estante_mas' : 'ok') : 'revisar', titulo: `${n}: ${q}`, detalle: papel ? 'Tiene papel' : 'Sin papel',
      docs: [n], papel, marcada: false, number: n, doc_id: 'D' + n, refs, qty: q, ia: IA[n] || null })),
  ];
  await pg.route(GAS, async r => {
    const b = JSON.parse(r.request().postData()), j = x => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(x) });
    if (b.a === 'nuevos') return j({ ok: true, files: [] });
    if (b.a === 'status') { S.status.push(b.docs); const d = b.docs[0];
      if (d.id === 'INV-18849') return j({ ok: true, docs: { [d.id]: { found: true, papeles: 1, files: [{ id: 'F1', name: 's.png', mime: 'image/png' }] } } });
      if (d.id === 'INV-18334') return j({ ok: true, docs: { [d.id]: { found: !S.sin334 } } });
      return j({ ok: true, docs: { [d.id]: { found: true, papeles: 0, files: [] } } }); }
    if (b.a === 'bajar') return j({ ok: true, mime: 'image/png', data: PNG });
    if (b.a === 'marcar') { S.marcados.push(b.id); return j({ ok: true }); }
    return j({ ok: false, error: 'ACCION' });
  });
  await pg.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async r => {
    const q = r.request(), p = new URL(q.url()).pathname, j = (b, s = 200) => r.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (p === '/rest/v1/rpc/audit_read') { const b = q.postDataJSON();
      if (b.op === 'estado') return j(ESTADO);
      if (b.op === 'documento') return j({ doc: { kind: 'inv', doc_id: 'D' + b.p.q, number: b.p.q, refs: '' }, lineas: [], eventos: [], evidencias: [] });
      return j([]); }
    if (p === '/rest/v1/rpc/audit_write') { S.subidas++; return j({ ok: true }); }
    if (p.startsWith('/storage/v1/object/audit-evidence/')) return j({ Key: 'x' });
    if (p === '/rest/v1/rpc/audit_conteo') return j({ campana: null });
    if (p === '/rest/v1/rpc/audit_ordenes' || p === '/rest/v1/rpc/audit_drive_atrasados') return j(p.endsWith('atrasados') ? [] : null);
    if (p === '/rest/v1/rpc/audit_credito') return j({ queda: 4.5, cargado: 5, gasto_7d: 0 });
    if (p === '/rest/v1/rpc/audit_pistas') return j(pistas());
    if (p === '/rest/v1/rpc/audit_pistas_ia') { const b = q.postDataJSON().p; S.guardado.push(b); IA[b.number] = { salio: b.salio === '' ? null : b.salio, nota: b.nota }; return j({ ok: true }); }
    if (p === '/functions/v1/audit-read-slip') { const b = q.postDataJSON(); S.slip.push(b);
      const salio = b.doc_id === 'DINV-18849' ? 0 : 1;
      return j({ lineas: [{ pos: 1, item_id: '9', name: 'DUD RAQASA', facturado: b.doc_id === 'DINV-18849' ? 2 : 1, estado: salio ? 'check' : 'sin_check', salio, nota: salio ? '' : 'Sin check' },
        { pos: 2, item_id: '7', name: 'OTRO', facturado: 5, estado: 'check', salio: 5, nota: '' }], paginas: 1, costo_usd: 0.006 }); }
    if (p === '/rest/v1/rpc/audit_historia') {
      const b = q.postDataJSON(), item = { item_id: '9', name: 'DUD RAQASA', sku: 'RAQASA', saldo: 0 };
      if (b.op === 'buscar') return j([item]);
      return j({ item, job: { started_at: 'x', finished_at: 'y' }, docs: [{ kind: 'inv', number: 'INV-18849', doc_date: '2026-12-20', status: 'paid', party: '101', qty: 2 }],
        totales: { pedido_po: 0, recibido_po: 0, llego_bills: 150, vendido: 152, en_draft: 0, devuelto: 2, ajustes: 0 } });
    }
    return j({ message: 'no mock ' + p }, 404);
  });
  await pg.goto('http://localhost:8099/audit/');
  await pg.evaluate(u => { localStorage.setItem('audit.session', JSON.stringify({ access: 'tok-o', exp: 9e9 })); localStorage.setItem('pallet.cfg', JSON.stringify({ u, k: 'k' })); }, GAS);
  await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop'); await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:clasico"]'); await pg.waitForSelector('[data-a="historia:"]', { timeout: 10000 });
  await pg.click('[data-a="historia:"]'); await pg.fill('#q', 'raqasa'); await pg.click('#b');
  await pg.waitForSelector('[data-i]'); await pg.click('[data-i]');
  await pg.waitForSelector('#be', { timeout: 10000 });
  ok('botón Buscar el error en la historia', true);
  await pg.click('#be'); await pg.waitForSelector('#pzest');
  let t = (await pg.textContent('#pz')).replace(/\s+/g, ' ');
  ok('pregunta cuántas hay en el estante', /¿Cuántas cajas ves en el estante\?/.test(t) && /Escribe el número/.test(t), t.slice(0, 160));
  ok('el detalle queda escondido en Ver todo', await pg.$('#pz details.mas') !== null && !(await pg.isVisible('text=Cuentas de Zoho')));
  ok('botón de IA simple con costo: 3 papeles ~$0.03, máx $0.12, quedan $4.50', /Revisar 3 papeles con IA · ~\$0\.03/.test(t) && /\$0\.12/.test(t) && /\$4\.50/.test(t), t.slice(-300));
  await pg.fill('#pzest', '0'); await pg.click('#pzok');
  t = (await pg.textContent('#pzv')).replace(/\s+/g, ' ');
  ok('estante 0 = Zoho 0 → cuadra, avisa 3 invoices sin revisar', /El estante cuadra/.test(t) && /3 invoices sin marcar/.test(t), t);
  await pg.fill('#pzest', '3'); await pg.click('#pzok');
  t = (await pg.textContent('#pzv')).replace(/\s+/g, ' ');
  ok('estante 3 → sobran 3; no culpa a la devolución', /Sobran 3 cajas/.test(t) && !/CN-980/.test(t), t);
  await pg.fill('#pzest', '0'); await pg.click('#pzok');
  ok('no llama a la IA sin tocar', S.slip.length === 0);
  await pg.click('#iago');
  await pg.waitForSelector('text=Listo.', { timeout: 20000 });
  const log = (await pg.textContent('#ialog')).replace(/\s+/g, ' ');
  ok('INV-18849 sin papel en Audit → lo trae de Drive y lo sube', S.status.some(d => d[0].id === 'INV-18849' && d[0].files && d[0].alt.includes('SO-09018')) && S.subidas >= 1 && S.marcados.includes('F1'), JSON.stringify(S.status));
  ok('INV-18831 sin papel en Drive → lo dice y no gasta IA', /INV-18831: no hay papel en Drive/.test(log) && !S.slip.some(b => b.doc_id === 'DINV-18831'), log);
  ok('IA con foco en el producto (item_id)', S.slip.length === 2 && S.slip.every(b => b.item_id === '9'), JSON.stringify(S.slip));
  ok('resultado: 18849 salió 0 de 2, 18846 salió 1 de 1', /INV-18849: salió 0 de 2/.test(log) && /INV-18846: salió 1 de 1/.test(log), log);
  ok('guarda lo leído para no pagar dos veces', S.guardado.length === 2 && S.guardado.find(g => g.number === 'INV-18849').salio === 0);
  await pg.waitForFunction(() => /Faltan/.test(document.querySelector('#pzv')?.textContent || ''), null, { timeout: 8000 });
  t = (await pg.textContent('#pzv')).replace(/\s+/g, ' ');
  ok('después de leer: 18849 no salió → deberían haber 2 → Faltan 2', /Faltan 2 cajas/.test(t) && /deberían haber 2/.test(t) && /INV-18849/.test(t), t);
  ok('sospechoso #1 = CN-980 (mismo número) con acción', /Lo más probable:\s*Devolución CN-980.*coincide.*Pregunta si esa devolución regresó/.test(t), t);
  ok('máximo 3 sospechosos', (await pg.$$('.pzs li')).length <= 3);
  ok('recuerda el número del estante', await pg.inputValue('#pzest') === '0');
  ok('el botón de IA ahora solo ofrece lo que falta (1 papel)', /Revisar 1 papel con IA/.test(await pg.textContent('#pz')));
  // Marcar a mano si salió o no (solo para este cálculo).
  ok('lista de invoices: 18849 ❌ y 18846 ✅ ya marcadas por lo leído', await pg.$('.pzi[data-n="INV-18849"] [data-s="no"].on') !== null && await pg.$('.pzi[data-n="INV-18846"] [data-s="si"].on') !== null);
  await pg.click('.pzi[data-n="INV-18849"] [data-s="si"]');
  await pg.waitForFunction(() => /cuadra/.test(document.querySelector('#pzv')?.textContent || ''));
  ok('marco 18849 "Salió" → cuadra y se guarda', S.guardado.at(-1).number === 'INV-18849' && S.guardado.at(-1).salio === 2 && S.guardado.at(-1).costo === 0);
  await pg.click('.pzi[data-n="INV-18831"] [data-s="no"]');
  await pg.waitForFunction(() => /Faltan 3/.test(document.querySelector('#pzv')?.textContent || ''));
  ok('marco 18831 "No salió" → Faltan 3 (deberían haber 3)', /deberían haber 3/.test(await pg.textContent('#pzv')));
  await pg.click('.pzi[data-n="INV-18831"] [data-s="si"]'); await pg.click('.pzi[data-n="INV-18849"] [data-s="no"]');
  await pg.waitForFunction(() => /Faltan 2/.test(document.querySelector('#pzv')?.textContent || ''));
  ok('se puede cambiar de opinión', true);
  // "No es esto": descarta un sospechoso y se puede volver a poner.
  await pg.click('.pzs [data-no^="devolucion:"]');
  let v = (await pg.textContent('#pzv')).replace(/\s+/g, ' ');
  ok('No es esto → CN-980 sale de la lista y queda en Descartados', !/Lo más probable:\s*Devolución CN-980/.test(v) && /Descartados \(1\)/.test(v), v);
  await pg.click('#pzv details summary'); await pg.click('[data-si^="devolucion:"]');
  v = (await pg.textContent('#pzv')).replace(/\s+/g, ' ');
  ok('Volver a poner → CN-980 regresa primero', /Lo más probable:\s*Devolución CN-980/.test(v), v);
  // Atrás: de una factura vuelve a la historia del producto (abierta), y el botón atrás del teléfono vuelve a Hoy.
  await pg.click('.pzs [data-d="CN-980"]');
  await pg.waitForFunction(() => document.querySelector('nav .on')?.dataset.t === 'documento');
  ok('abre el documento con botón ← Atrás', await pg.isVisible('#atras'));
  await pg.click('#atras');
  await pg.waitForSelector('text=Debería quedar', { timeout: 10000 });
  ok('← Atrás vuelve a la historia del mismo producto', /DUD RAQASA/.test(await pg.textContent('#r')) && await pg.inputValue('#q') === 'raqasa');
  await pg.goBack();
  await pg.waitForSelector('[data-a="historia:"]', { timeout: 10000 });
  ok('atrás del teléfono vuelve a la pantalla anterior (no sale de la app)', pg.url().startsWith('http://localhost:8099/audit/') && await pg.evaluate(() => document.body.dataset.t) === 'clasico');
  // La venta original (INV-18334) no tiene carpeta en Drive → la devolución se descarta sola.
  S.sin334 = true;
  await pg.click('[data-a="historia:"]'); await pg.fill('#q', 'raqasa'); await pg.click('#b'); await pg.waitForSelector('[data-i]'); await pg.click('[data-i]');
  await pg.waitForSelector('#be'); await pg.click('#be'); await pg.waitForSelector('#pzv .pzv');
  v = (await pg.textContent('#pzv')).replace(/\s+/g, ' ');
  ok('CN-980 sin carpeta de INV-18334 → descartada con explicación', !/Lo más probable:\s*Devolución/.test(v) && /INV-18334 no tiene carpeta en Drive/.test(await pg.innerHTML('#pzv')), v);
  ok('sin errores de página', !errs.length, errs.join(' | '));
  await br.close();
})();
