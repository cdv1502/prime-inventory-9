// PI9 · fotos de producto (lab.27): foto en la lista, foto grande, modo "escribiendo" con teclado, foto de internet por aprobar, cambiar foto.
// Uso: node tests/lab/serve.js "$PWD" 8099 &  luego  node tests/lab/fotos.test.js   (SHOTS=/carpeta para guardar capturas)
const { chromium, devices } = require('playwright');
const { make, install } = require('./fake.js');
const BASE = 'http://localhost:8099/';
const R = []; const ok = (name, cond, info = '') => { R.push([cond ? 'PASS' : 'FAIL', name, info]); console.log(cond ? 'PASS' : 'FAIL', name, info); };
const SHOTS = process.env.SHOTS; const PICS = process.env.PICS ? JSON.parse(process.env.PICS) : null;
(async () => {
  const S = make();
  // Algunos productos con foto de Zoho; uno sin foto y con foto de internet por aprobar.
  S.pics = {}; S.picFiles = {};
  for (let i = 0; i < 1443; i += 2) S.pics['Z' + i] = `zoho/Z${i}-D${i}`;
  if (PICS) PICS.forEach(([name, file], k) => { const c = S.cut[k]; c.name = name; S.pics[c.zoho_id] = `zoho/${c.zoho_id}-D`; S.picFiles[`zoho/${c.zoho_id}-D-t.jpg`] = file; S.picFiles[`zoho/${c.zoho_id}-D-m.jpg`] = file; });
  delete S.pics.Z0; S.cands = { Z0: { url: 'http://localhost:8099/tests/lab/test.jpg', page: 'https://example.com/p' } };
  const browser = await chromium.launch();
  const mk = async (email, opts) => { const ctx = await browser.newContext({ ...opts }); const page = await ctx.newPage(); const ref = { email };
    page.on('pageerror', e => ok('sin error JS (' + email + ')', false, e.message)); await install(page, S, ref); await page.goto(BASE); return page; };
  const login = async (p, email) => { await p.fill('#email', email); await p.fill('#pw', 'pw'); if (await p.locator('#dev').count()) await p.selectOption('#dev', 'S23'); await p.click('[data-act=login]'); await p.waitForSelector('.prog'); await p.waitForTimeout(700); };

  // --- Contador en teléfono
  const c = await mk('counter@lab', devices['Galaxy S9+']); await login(c, 'counter@lab');
  const imgs = await c.locator('.list .item .lt img').count();
  ok('lista: fotos chicas al lado de los productos', imgs > 50, imgs + ' fotos');
  ok('lista: producto sin foto muestra 📦', (await c.locator('.list .item').first().locator('.lt span').count()) === 1);
  ok('contador no ve "Fotos por aprobar"', !(await c.locator('[data-filter=fotos]').count()));
  if (SHOTS) await c.screenshot({ path: SHOTS + '/1_lista.png' });
  await c.click('[data-open=R2]'); await c.waitForTimeout(600);
  ok('detalle: foto grande lista (se ve al cerrar el teclado)', (await c.locator('.icard img.bigph').count()) === 1);
  // al abrir, el cursor va a la cantidad: en teléfono entra el modo "escribiendo"
  ok('modo escribiendo al enfocar cantidad', await c.evaluate(() => document.body.classList.contains('typing')));
  ok('modo escribiendo: se ve producto chico, pregunta y número', await c.locator('.mini').isVisible() && await c.locator('#qty').isVisible() && await c.locator('label[for=qty]').isVisible());
  ok('modo escribiendo: foto grande y registros ocultos', !(await c.locator('.icard').isVisible()) && !(await c.locator('.regs').isVisible()));
  await c.fill('#qty', '12'); await c.waitForTimeout(100);
  ok('aviso "Vas a agregar 12"', /Vas a agregar 12 .*total 12/.test(await c.textContent('#qtyprev')), await c.textContent('#qtyprev'));
  ok('botón dice "Agregar 12"', (await c.textContent('#addbtn')).trim() === 'Agregar 12');
  const box = await c.locator('#qty').boundingBox();
  ok('el número queda arriba (no lo tapa un teclado de ~45% de pantalla)', box.y + box.height < 740 * 0.55, 'y=' + Math.round(box.y));
  if (SHOTS) { await c.evaluate(() => { const k = document.createElement('div'); k.id = 'fakekb'; k.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:45vh;background:#2b2f36;color:#fff;display:flex;align-items:center;justify-content:center;font:20px sans-serif;z-index:99'; k.textContent = 'teclado numérico'; document.body.appendChild(k); }); await c.screenshot({ path: SHOTS + '/3_escribiendo.png' }); await c.evaluate(() => document.getElementById('fakekb').remove()); }
  const pb = await c.locator('#qtyprev').boundingBox();
  ok('botón "✓ Agregar 12" queda arriba del teclado', pb && pb.y + pb.height < 740 * 0.55 && /Agregar 12/.test(await c.textContent('#qtyprev')), pb && 'abajo=' + Math.round(pb.y + pb.height));
  if (SHOTS) await c.screenshot({ path: SHOTS + '/7_agregar_arriba.png' });
  await c.click('#qtyprev'); await c.waitForTimeout(200);
  ok('confirmación visible en modo escribiendo', await c.locator('[data-act=ok]').isVisible());
  const cb = await c.locator('.confirm.pop').boundingBox();
  ok('confirmación sale ARRIBA (no la tapa el teclado)', cb && cb.y < 30 && cb.y + cb.height < 740 * 0.55, cb && `y=${Math.round(cb.y)} alto=${Math.round(cb.height)}`);
  if (SHOTS) await c.screenshot({ path: SHOTS + '/5_confirmar_arriba.png' });
  await c.waitForTimeout(2500);
  ok('la confirmación se queda hasta tocar Confirmar', await c.locator('.confirm.pop [data-act=ok]').isVisible());
  await c.click('[data-act=ok]'); await c.waitForTimeout(600);
  await c.evaluate(() => document.activeElement?.blur()); await c.evaluate(() => document.body.classList.remove('typing'));
  ok('teclado cerrado: vuelve la foto grande', await c.locator('.icard img.bigph').isVisible());
  if (SHOTS) { await c.evaluate(() => scrollTo(0, 0)); await c.screenshot({ path: SHOTS + '/2_detalle.png' }); }

  // --- Titular en laptop: foto de internet por aprobar y cambiar foto
  const o = await mk('owner@lab', { viewport: { width: 1366, height: 860 } }); await login(o, 'owner@lab');
  ok('titular ve "Fotos por aprobar (1)"', /Fotos por aprobar \(1\)/.test(await o.textContent('.chips')));
  await o.click('[data-filter=fotos]'); await o.waitForTimeout(200);
  ok('filtro muestra 1 producto', (await o.locator('.list .item').count()) === 1);
  await o.click('[data-open=R0]'); await o.waitForTimeout(400);
  ok('tarjeta "¿Es este producto?" con foto', await o.locator('.cand img').isVisible());
  if (SHOTS) await o.screenshot({ path: SHOTS + '/4_aprobar.png' });
  await o.click('[data-act=picyes]'); await o.waitForTimeout(500);
  ok('aprobar llama pic_decide ok=true', JSON.stringify(S.decided) === '[["Z0",true]]', JSON.stringify(S.decided));
  ok('mensaje de aprobada', /aprobada/.test(await o.textContent('.detail')));
  await o.click('[data-filter=todo]'); await o.fill('#q', 'FLAVOR 0004'); await o.waitForTimeout(200); await o.click('[data-open=R4]'); await o.waitForTimeout(300);
  ok('titular ve botón para cambiar foto', await o.locator('#zphoto').count() === 1);
  await o.setInputFiles('#zphoto', __dirname + '/test.jpg'); await o.waitForTimeout(1200);
  const up = S.uploads.filter(u => u.includes('/pi9-fotos/pic/Z4-'));
  ok('sube grande y chica a pic/', up.length === 2 && up.some(u => u.endsWith('-m.jpg')) && up.some(u => u.endsWith('-t.jpg')), up.join(' '));
  ok('guarda la foto nueva (set_pic)', /^pic\/Z4-[0-9a-f]{8}$/.test(S.pics.Z4 || ''), S.pics.Z4);
  ok('mensaje foto cambiada', /Foto cambiada/.test(await o.textContent('.detail')));
  // contador no puede cambiar fotos
  await c.click('[data-act=back] >> visible=true').catch(() => {}); await c.waitForTimeout(200);
  ok('contador no ve botón cambiar foto', !(await c.locator('#zphoto').count()));
  // --- Teléfono que guardó la lista ANTES de que existieran las fotos (caso S25 del 21 dic): al abrir debe traerlas solas.
  const saved = S.pics; S.pics = {};
  const v = await mk('owner@lab', devices['Galaxy S9+']); await login(v, 'owner@lab');
  ok('lista vieja sin fotos (antes)', (await v.locator('.list .item .lt img').count()) === 0);
  S.pics = saved; await v.reload(); await v.waitForSelector('.prog'); await v.waitForTimeout(1500);
  const n2 = await v.locator('.list .item .lt img').count();
  ok('al reabrir la app aparecen las fotos sin tocar nada', n2 > 50, n2 + ' fotos');
  // --- Letrero "Zoho cambió N productos": se puede cerrar y vuelve solo si cambia el número.
  S.moves = Array.from({ length: 14 }, (_, k) => ({ ref: 'R' + k, sin_decidir: 0 }));
  await v.reload(); await v.waitForSelector('.prog'); await v.waitForTimeout(1200);
  ok('letrero muestra 14 productos', /Zoho cambió 14/.test(await v.textContent('header')));
  await v.click('[data-act=livehide]'); await v.waitForTimeout(300);
  ok('"Entendido" quita el letrero', !(await v.locator('.stalebox').count()));
  await v.reload(); await v.waitForSelector('.prog'); await v.waitForTimeout(1200);
  ok('sigue quitado al reabrir', !(await v.locator('.stalebox').count()));
  S.moves.push({ ref: 'R99', sin_decidir: 0 }); await v.reload(); await v.waitForSelector('.prog'); await v.waitForTimeout(1200);
  ok('vuelve si Zoho cambia otro producto', /Zoho cambió 15/.test(await v.textContent('header')));
  await browser.close();
  const f = R.filter(r => r[0] === 'FAIL').length; console.log(`\n${R.length - f}/${R.length} PASS`); process.exit(f ? 1 : 0);
})();
