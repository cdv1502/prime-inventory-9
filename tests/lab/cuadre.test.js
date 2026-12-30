// ¿Zoho quedó igual al conteo oficial? Aviso en Audit (Hoy + pantalla) y en PI9 (arriba, solo titular).
// node tests/lab/serve.js "$PWD" 8099 &   luego   node tests/lab/cuadre.test.js   (SHOTS=/carpeta guarda capturas)
const { chromium, devices } = require('playwright'); const { make, install } = require('./fake.js');
const ok = (n, c, i = '') => { console.log(c ? 'PASS' : 'FAIL', n, i); if (!c) process.exitCode = 1; };
const base = { campana: { id: 'c', name: 'Conteo oficial 2026', status: 'closed' }, contados: 1400, sin_contar: 2, con_dif: 63, borradores: 0, leyendo: 0, sin_zoho: 0, shortage: 0, surplus: 0, decidir: 0, zoho_at: '2027-01-04T15:00:00Z' };
const P = (name, estado, contado, movido, zoho, x = {}) => ({ item_ref: name, name, sku: 'SKU1', unit: 'MC', estado, contado, movido, zoho, debe_haber: contado + movido, dif: zoho == null ? null : contado + movido - zoho, contado_at: '2026-12-29T15:00:00Z', ajustado: 0, dif_conteo: 0, ...x });
const inv = (event_id, delta) => ({ event_id, kind: 'inv', doc_id: '7', number: 'INV-18900', party: 'BFG', delta, t: '2027-01-02T15:00:00Z' });
const FALTAN = { ...base, estado: 'faltan', ok: 1395, aprobado_at: '2027-01-04T14:00:00Z', ajustes: 'PI9-2026', shortage: 1, surplus: 1, decidir: 2, sin_zoho: 1, firma: 'f1', productos: [
  P('CLASSIC KILO MINT', 'shortage', 49, -3, 85, { dif_conteo: -39 }), P('ZEBRA RESIN TIP', 'surplus', 115, 0, 100, { dif_conteo: 88, ajustado: 73, ajustes: 'PI9-2026' }),
  P('TANYA A', 'decidir', 40, -20, 20, { preguntas: [inv(1, -20)] }), P('TANYA B', 'decidir', 10, -2, 8, { preguntas: [inv(2, -2)] }), P('MIRAGE <2013>', 'sin_zoho', 4, 0, null, { nuevo: true })] };
const CUADRA = { ...base, estado: 'cuadra', ok: 1400, aprobado_at: '2027-01-04T14:00:00Z', firma: 'f2', productos: [] };
const shot = async (pg, n) => { if (process.env.SHOTS) await pg.screenshot({ path: `${process.env.SHOTS}/${n}.png` }); };
(async () => {
  const br = await chromium.launch(); const ctx = await br.newContext({ ...devices['Galaxy S9+'], permissions: ['clipboard-read', 'clipboard-write'] });
  const errs = []; const A = { cu: { ...base, estado: 'esperando', ok: 84, shortage: 33, surplus: 30, borradores: 1, productos: [] }, resp: [] };
  const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push(e.message));
  await pg.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async r => {
    const q = r.request(), p = new URL(q.url()).pathname, j = (b, s = 200) => r.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (p === '/rest/v1/rpc/audit_read') return j(q.postDataJSON().op === 'despachos' ? [] : { ultima: { fin: new Date().toISOString() }, alertas: 1, documentos: 1 });
    if (p === '/rest/v1/rpc/audit_conteo') return j({ campana: null });
    if (p === '/rest/v1/rpc/audit_cuadre') { const b = q.postDataJSON(); if (b.op === 'responder') { A.resp.push(b.p);
      A.cu = b.p.cuando ? { ...FALTAN, decidir: 0, productos: FALTAN.productos.filter(x => x.estado !== 'decidir') } : FALTAN; return j({ ok: true }); } return j(A.cu); }
    return j(null);
  });
  const t = async s => (await pg.textContent(s)).replace(/\s+/g, ' ');
  await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access: 'tok-o', exp: 9e9 })));
  const hoy = async () => { await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop'); await pg.waitForSelector('.cuadre'); return t('.cuadre'); };
  await pg.goto('http://localhost:8099/audit/'); await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:cuadre"]'); await pg.waitForSelector('.cuadre');
  let x = await t('.cuadre'); ok('Más → ¿Zoho quedó igual?: ajuste en Draft, 33 shortage y 30 surplus', /Draft/.test(x) && /33 con shortage/.test(x) && /30 con surplus/.test(x), x);
  A.cu = FALTAN; x = await hoy(); ok('Hoy: faltan 2 productos, en rojo', /faltan 2 productos/.test(x) && await pg.$('.cuadre.faltan') !== null, x); await shot(pg, 'audit_hoy_faltan');
  await pg.click('.cuadre'); await pg.waitForSelector('[data-g]'); x = await t('#r');
  ok('Shortage: Zoho 85, debe 46, contó 49 − 3', /Zoho dice 85 · debe decir 46/.test(x) && /Contaste 49.*− 3 que salieron después/.test(x) && /no ajustó este producto/.test(x), x.slice(0, 400)); await shot(pg, 'audit_cuadre_faltan');
  await pg.click('#cucopia'); await pg.waitForSelector('text=Copiada'); const cl = await pg.evaluate(() => navigator.clipboard.readText());
  ok('lista en inglés para el jefe', /CLASSIC KILO MINT \(SKU SKU1\): Zoho 85, should be 46 \(adjust -39\)/.test(cl) && /ZEBRA RESIN TIP.*should be 115 \(adjust \+15\)/.test(cl) && !/TANYA/.test(cl), cl);
  await pg.click('[data-g="surplus"]'); await pg.waitForSelector('text=ZEBRA RESIN TIP'); ok('Surplus: dice lo que el jefe ajustó', /El jefe ajustó \+73 \(PI9-2026\) y la diferencia del conteo era \+88/.test(await t('#r')));
  await pg.click('[data-g="sin_zoho"]'); await pg.waitForSelector('text=MIRAGE <2013>'); ok('nuevo que no está en Zoho', true);
  await pg.click('[data-g="decidir"]'); await pg.waitForSelector('[data-r]'); await shot(pg, 'audit_cuadre_decidir');
  ok('una sola pregunta por factura, con sus 2 productos', await pg.$$eval('[data-r]', b => b.length) === 2 && /¿estas cajas ya se habían ido\?.*TANYA A.*Contaste 40.*20.*TANYA B.*2/.test(await t('#r')), await t('#r'));
  await pg.click('[data-r="despues"]'); await pg.waitForSelector('#cudes'); ok('respuesta guardada para los 2', JSON.stringify(A.resp[0]) === '{"event_ids":[1,2],"cuando":"despues"}');
  await pg.click('#cudes'); await pg.waitForSelector('[data-r]'); ok('deshacer la borra', A.resp[1].cuando === null);
  A.cu = CUADRA; x = await hoy(); ok('Hoy: todo cuadra, en verde', /Todo cuadra/.test(x) && /1400 productos revisados/.test(x) && /2 productos sin contar/.test(x), x); await shot(pg, 'audit_hoy_cuadra');
  await pg.goto('about:blank'); await pg.goto('http://localhost:8099/audit/#cuadre'); await pg.waitForSelector('.cuadre'); ok('enlace desde PI9 abre la pantalla directo', await pg.$('#atras') !== null && /Todo cuadra/.test(await t('#r')));
  await pg.click('#atras'); await pg.waitForSelector('.stop'); ok('← Atrás vuelve a Hoy', true);

  for (const [email, titular] of [['owner@lab', true], ['counter@lab', false]]) {
    const c2 = await br.newContext({ ...devices['Galaxy S9+'] }), p2 = await c2.newPage(); p2.on('pageerror', e => errs.push(e.message));
    const S = make(); S.cuadre = FALTAN; await install(p2, S, { email });
    const abrir = async () => { await p2.goto('http://localhost:8099/'); await p2.waitForSelector('header .sync.ok', { timeout: 15000 }); await p2.waitForTimeout(600); };
    await p2.goto('http://localhost:8099/'); await p2.fill('#email', email); await p2.fill('input[type=password]', 'pw'); if (await p2.$('#dev')) await p2.selectOption('#dev', { index: 1 }); await p2.click('[data-act="login"]');
    await p2.waitForSelector('nav'); await abrir();
    if (!titular) { ok('PI9 contador: no ve el aviso', await p2.$('[data-cuadre]') === null); await c2.close(); continue; }
    ok('PI9 titular: aviso con lo que falta', /1 con shortage · 1 con surplus · 2 por decidir/.test(await p2.textContent('[data-cuadre="faltan"]'))); await shot(p2, 'pi9_faltan');
    await p2.click('[data-act="cuhide"]'); await p2.waitForSelector('[data-cuadre]', { state: 'detached' }); await abrir(); ok('PI9: Entendido lo quita y no vuelve', await p2.$('[data-cuadre]') === null);
    S.cuadre = CUADRA; await abrir(); ok('PI9: vuelve a avisar cuando ya cuadra', /Todo cuadra/.test(await p2.textContent('[data-cuadre="cuadra"]'))); await shot(p2, 'pi9_cuadra');
    S.camp = null; await abrir().catch(() => {}); ok('PI9: también con la campaña cerrada', await p2.$('[data-cuadre="cuadra"]') !== null); await c2.close();
  }
  ok('sin errores de página', !errs.length, errs.join(' | '));
  await br.close();
})().catch(e => { console.error(e); process.exit(1); });
