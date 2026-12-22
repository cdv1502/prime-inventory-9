// Audit · Revisar cambios: el jefe corrige (o borra y rehace) una factura; Audit muestra solo las diferencias
// con lo que ya se sabe, con ✅ Aceptar y ✏️ Modificar. También el aviso del límite de Zoho en Hoy.
// node tests/lab/serve.js "$PWD" 8099 &   luego   node tests/lab/revisar.test.js
const { chromium, devices } = require('playwright');
const ok = (n, c, i = '') => console.log(c ? 'PASS' : 'FAIL', n, i);
const ESTADO = { ultima: { fin: new Date().toISOString() }, alertas: 1, documentos: 1, sin_marcar: 0, no_cuadra: 0, casos_abiertos: 0, llegadas_sin_marcar: 0 };
const L = [
  { item_id: 'S40', name: 'STARBUZZ 40MM', qty: 8, pos: 22, effect: -8 },
  { item_id: 'RS', name: 'RUBBES SMALL', qty: 1, pos: 31, effect: -1 },
  { item_id: 'CO', name: 'COCONARA', qty: 5, pos: 1, effect: -5 },
];
const DOC = { doc: { kind: 'inv', doc_id: '746342', number: 'INV-18844', party: 'BFG DISTRIBUTION', status: 'sent', doc_date: '2026-12-18', refs: 'SO-09014' }, lineas: L, eventos: [], evidencias: [] };
const REV = { doc_id: '746342', number: 'INV-18844', party: 'BFG DISTRIBUTION', refs: 'SO-09014', fuentes: ['papel leído con IA 21/12 07:25 pm'], reemplaza: ['705218'], iguales: 64,
  diffs: [
    { item_id: 'S40', name: 'STARBUZZ 40MM', pos: 22, zoho: 8, salio: 2, dudoso: true, nota: '🤖 "-8" junto a la cantidad' },
    { item_id: 'RS', name: 'RUBBES SMALL', pos: 31, zoho: 1, salio: 0, dudoso: false, nota: '🤖 Sin check' },
    { item_id: 'RL', name: 'RUBBES LARGE', pos: null, zoho: 0, salio: 1, dudoso: false, nota: '🤖 Check' },
  ] };
(async () => {
  const br = await chromium.launch(); const ctx = await br.newContext({ ...devices['Galaxy S9+'] }); const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message + ' @ ' + (e.stack || '').split('\n').slice(1, 3).join(' ')));
  const S = { zoho: { llamadas: 640, limite: false, pausa: 'presupuesto' }, aceptado: null, revisada: false };
  await pg.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async r => {
    const q = r.request(), p = new URL(q.url()).pathname, j = (b, s = 200) => r.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (p === '/rest/v1/rpc/audit_read') { const b = q.postDataJSON(); if (b.op === 'documento') return j(b.p.q === 'INV-18844' ? { ...DOC, despacho: S.aceptado ? { estado: 'falto', marked_at: new Date().toISOString() } : null } : null); return j(b.op === 'estado' ? ESTADO : []); }
    if (p === '/rest/v1/rpc/audit_revisar') {
      const b = q.postDataJSON();
      if (b.op === 'zoho') return j(S.zoho);
      if (b.op === 'lista') return j(S.revisada ? [] : [REV]);
      if (b.op === 'ver') return j(S.revisada ? null : REV);
      if (b.op === 'aceptar') { S.aceptado = b.p; S.revisada = true; return j({ estado: 'falto' }); }
    }
    if (p === '/rest/v1/rpc/audit_directo' && q.postDataJSON().p.ver) return j(S.directo?.si ? [{ item_id: 'CL', name: 'COCONARA LARGE CHARCOAL', qty: 80, po: 'PO-01387', bill: 'PD18759075' }] : []);
    if (p === '/rest/v1/rpc/audit_directo') { S.directo = q.postDataJSON().p; REV.diffs = REV.diffs.filter(v => !v.directo); return j({ guardados: 1 }); }
    if (p === '/rest/v1/rpc/audit_conteo') return j({ campana: null });
    if (/audit_(cuadre|credito)$/.test(p)) return j(null);
    if (/audit_simple$/.test(p)) return j(q.postDataJSON().op === 'ver' ? { directo: {}, directo_si: {}, extras: [], pend: {} } : { hechas: [], deshechas: [] });
    if (/audit_prep$/.test(p)) return j(q.postDataJSON().op === 'ver' ? { pendiente: null, lineas: [] } : { por_preparar: [], esperando: [], sin_papel: [] });
    if (/audit_extras$/.test(p)) return j(q.postDataJSON().op === 'lista' ? [] : { n: 0 });
    if (/audit_ordenes$/.test(p)) return j({ conectado: true, ordenes: 0 });
    return j([]);
  });
  await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access: 'tok-o', exp: 9e9 })));
  await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop', { timeout: 10000 }); await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:clasico"]'); await pg.waitForSelector('.tiles');
  const txt = async s => (await pg.textContent(s)).replace(/\s+/g, ' ');
  ok('Hoy: aviso de pausa por presupuesto', /usó su parte de consultas a Zoho hoy \(640\)/.test(await txt('#r')));
  ok('Hoy: tarjeta "Facturas para revisar: 1"', /Facturas para revisar: 1/.test(await txt('#r')));
  await pg.click('[data-a="revisar:"]'); await pg.waitForSelector('[data-d="INV-18844"]');
  const lt = await txt('#r');
  ok('Lista: dice que la borró y la rehizo + 3 diferencias', /borró y la hizo de nuevo/.test(lt) && /3 diferencias/.test(lt) && /64 productos cuadran/.test(lt), lt.slice(0, 160));
  await pg.click('[data-d="INV-18844"]'); await pg.waitForSelector('#rvok');
  const ct = await txt('#rev');
  ok('Factura: tarjeta solo con las 3 diferencias', (await pg.$$('#rev tr')).length === 4 && /RUBBES LARGE/.test(ct) && /no está en Zoho/.test(ct));
  ok('Aceptar bloqueado hasta elegir en ❓', await pg.$eval('#rvok', b => b.disabled) && /Elige cuánto salió/.test(await txt('#rvst')));
  // Modificar: abre «Marcar» con los valores ya puestos; ← Atrás vuelve a la factura.
  await pg.click('#rvmod'); await pg.waitForSelector('#listo'); const mt = await txt('#r');
  ok('Modificar: ya trae Starbuzz 2 y Rubbes small 0', /STARBUZZ 40MM\s*La factura pide 8 · Salió 2/.test(mt) && /RUBBES SMALL\s*La factura pide 1 · Salió 0/.test(mt), mt.slice(0, 300));
  ok('Modificar: trae lo que salió fuera de la factura', /También salió\s*1\s*RUBBES LARGE/.test(mt) && /Seguir · 3 cambios/.test(mt), mt.slice(-200));
  ok('Modificar: avisa de lo que tiene ❓', /no está seguro de: STARBUZZ 40MM/.test(mt));
  await pg.click('#atras'); await pg.waitForSelector('#rvok');
  // Aceptar: elegir 8 (Zoho) en Starbuzz y aceptar.
  await pg.click('[data-rp="0"][data-q="8"]');
  ok('Elegir en ❓ desbloquea Aceptar', !(await pg.$eval('#rvok', b => b.disabled)) && (await txt('[data-rv="0"]')) === '8');
  await pg.click('#rvok'); await pg.waitForTimeout(1200);
  ok('Aceptar manda lo elegido (8, 0, +1 fuera de factura)', S.aceptado?.doc_id === '746342' && S.aceptado.salio.S40 === 8 && S.aceptado.salio.RS === 0 && S.aceptado.salio.RL === 1, JSON.stringify(S.aceptado));
  ok('Después de aceptar: la tarjeta desaparece', !(await pg.$('#rvok')) && /Marcado/.test(await txt('#r')));
  // Límite de Zoho: aviso rojo.
  S.zoho = { llamadas: 2000, limite: true, pausa: 'limite' };
  await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:clasico"]'); await pg.waitForSelector('.tiles');
  const h = await txt('#r');
  ok('Hoy: aviso rojo de límite de Zoho', /llegó a su límite de consultas de hoy/.test(h) && !/Facturas para revisar/.test(h));
  // Envío directo del proveedor (caso 18846: carbón con P.O. del mismo día).
  S.revisada = false; S.directo = null;
  REV.diffs.push({ item_id: 'CL', name: 'COCONARA LARGE CHARCOAL', pos: 109, zoho: 80, salio: 0, dudoso: false, nota: '🤖 Sin check',
    directo: { po: 'PO-01387', bill: 'PD18759075', vendor: 'master sales (coconara)', qty: 80, estado: null } });
  await pg.click('nav button[data-t="documento"]'); await pg.fill('#q', 'INV-18844'); await pg.click('#b'); await pg.waitForSelector('[data-dir]');
  ok('Directo: aviso con la P.O. y Aceptar bloqueado', /PO-01387/.test(await txt('#rev')) && /proveedor directo/.test(await txt('#rev')) && await pg.$eval('#rvok', b => b.disabled));
  await pg.click('[data-dir="PO-01387"][data-si="1"]'); await pg.waitForTimeout(800);
  ok('Directo: Sí manda los productos de esa P.O.', S.directo?.si === true && S.directo.items.join() === 'CL', JSON.stringify(S.directo));
  await pg.click('#b'); await pg.waitForSelector('#dirok .t');
  ok('Directo confirmado: la factura lo muestra como envío directo', /Envío directo del proveedor · PO-01387/.test(await txt('#dirok')) && /no es un faltante/.test(await txt('#dirok')));
  ok('sin errores de página', !errs.length, errs.join(' | '));
  await br.close();
})();
