const { chromium, devices } = require('playwright');
const fs = require('fs');
const { make, install } = require('./fake.js');
const BASE = 'http://localhost:8099/';
const R = []; const ok = (name, cond, info = '') => { R.push([cond ? 'PASS' : 'FAIL', name, info]); console.log(cond ? 'PASS' : 'FAIL', name, info); };
const jpg = __dirname + '/test.jpg';
(async () => {
  const S = make();
  const browser = await chromium.launch();
  const mk = async (email, opts) => { const ctx = await browser.newContext({ ...opts, acceptDownloads: true }); const page = await ctx.newPage(); const ref = { email };
    page.on('pageerror', e => ok('no JS error (' + email + ')', false, e.message)); page.on('dialog', d => d.dismiss()); await install(page, S, ref); await page.goto(BASE); return page; };
  // --- counter on phone
  const c = await mk('counter@lab', devices['Galaxy S9+']);
  await c.fill('#email', 'counter@lab'); await c.fill('#pw', 'mala'); await c.selectOption('#dev', 'S23'); await c.click('[data-act=login]');
  await c.waitForSelector('.err'); ok('login con clave mala da error en español', /incorrectos/.test(await c.textContent('.err')));
  await c.fill('#pw', 'pw'); await c.click('[data-act=login]');
  await c.waitForSelector('.prog'); await c.waitForTimeout(500);
  ok('contador ve lista completa', (await c.textContent('.prog')).includes('de 1443'), await c.textContent('.prog'));
  ok('filtro Sin contar por defecto muestra 1443', (await c.locator('.list .item').count()) === 1443);
  const names = await c.locator('.list .item .n > div:first-child').allTextContents();
  ok('primero ABU SHANAB y último ZEBRA (no se corta)', names[0].includes('ABU SHANAB') && names[names.length - 1].includes('ZEBRA LAST'));
  ok('contador no ve "Diferencias"', !(await c.locator('[data-filter=dif]').count()));
  // --- owner on laptop counts R5 = 3
  const o = await mk('owner@lab', { viewport: { width: 1366, height: 800 } });
  await o.fill('#email', 'owner@lab'); await o.fill('#pw', 'pw'); await o.click('[data-act=login]'); await o.waitForSelector('.prog');
  await o.fill('#q', 'FLAVOR 0005'); await o.waitForTimeout(200); await o.click('[data-open=R5]');
  await o.fill('#qty', '3'); await o.click('[data-act=add]'); await o.click('[data-act=ok]'); await o.waitForTimeout(800);
  ok('titular guarda 3', /Total: 3/.test(await o.textContent('.detail')));
  // --- counter sees warning
  await c.click('[data-act=sync]'); await c.waitForTimeout(800);
  await c.fill('#q', 'FLAVOR 0005'); await c.waitForTimeout(200);
  ok('ya contado sale de "Sin contar"', (await c.locator('[data-open=R5]').count()) === 0);
  await c.click('[data-filter=todo]'); await c.click('[data-open=R5]'); await c.waitForTimeout(200);
  const w = await c.locator('.warnbox').first().textContent().catch(() => '');
  ok('aviso "Ya lo contó Christian (3)"', /Ya lo contó Christian \(3/.test(w), w);
  await c.fill('#qty', '2'); await c.click('[data-act=add]'); await c.waitForTimeout(200);
  ok('al confirmar repite el aviso de otro lugar', /otro lugar/.test(await c.textContent('.confirm')));
  await c.click('[data-act=ok]'); await c.waitForTimeout(1000);
  ok('total se suma = 5', /Total: 5/.test(await c.textContent('main')), (await c.textContent('main')).match(/Total: [^ ]+/)?.[0]);
  // counter tries to void Christian's line
  const btns = await c.locator('[data-void]').count();
  ok('contador NO ve Anular en el registro de otro', btns === 1, `ve ${btns} botones Anular`);
  if (btns > 1) { await c.locator('[data-void]').first().click(); await c.fill('#creason', 'prueba lab'); await c.click('[data-act=okfix]'); await c.waitForTimeout(1200);
    const t = (await c.textContent('main')).match(/Total: ([^ ]+)/)?.[1];
    ok('un registro rechazado no debe cambiar el total (sigue 5)', t === '5', 'total local = ' + t); }
  // --- new item with photo
  await c.click('[data-act=back] >> visible=true'); await c.fill('#q', 'tanya lab mini'); await c.waitForTimeout(200);
  ok('sin resultados sugiere ➕ Nuevo', /Nuevo/.test(await c.textContent('.list')));
  await c.click('[data-act=newitem]');
  ok('nombre se llena con la búsqueda', (await c.inputValue('#nname')) === 'TANYA LAB MINI');
  await c.setInputFiles('#nphoto', jpg); await c.waitForSelector('.thumb');
  await c.fill('#nnote', 'en la entrada'); await c.click('[data-act=oknew]'); await c.waitForTimeout(1200);
  ok('producto nuevo creado y abierto', /NUEVO/.test(await c.textContent('main')) && /creado/.test(await c.textContent('main')));
  ok('foto subida al crear', S.uploads.length === 1);
  await c.fill('#qty', '4'); await c.click('[data-act=add]'); await c.click('[data-act=ok]'); await c.waitForTimeout(800);
  await c.setInputFiles('#iphoto', jpg); await c.waitForTimeout(1200);
  ok('Cambiar foto (simulado)', /Foto guardada/.test(await c.textContent('main')));
  await c.click('[data-act=back] >> visible=true'); await c.click('[data-act=newitem]'); await c.fill('#nname', 'TANYA LAB MINI'); await c.click('[data-act=oknew]'); await c.waitForTimeout(800);
  ok('nombre repetido avisa "Ya existe"', /Ya existe/.test(await c.textContent('main')));
  await c.click('[data-act=cancelnew]');
  // counter tab Mi jornada
  await c.click('[data-tab=mine]'); await c.waitForTimeout(300);
  ok('Mi jornada sin pendientes', /Solo en este equipo\s*0/.test(await c.textContent('.stat')));
  // --- owner report
  await o.click('[data-act=sync]'); await o.waitForTimeout(600);
  // make a surplus too
  await o.fill('#q', 'FLAVOR 0012'); await o.waitForTimeout(200); await o.click('[data-open=R12]'); await o.fill('#qty', '9'); await o.click('[data-act=add]'); await o.click('[data-act=ok]'); await o.waitForTimeout(800);
  await o.click('[data-tab=report]'); await o.waitForSelector('[data-rc]'); await o.waitForTimeout(800);
  const chips = await o.locator('.chips [data-rc]').allTextContents();
  ok('informe: categorías', chips.some(x => x === 'NEW ITEMS FOUND IN COUNT (1)') && chips.some(x => /^SURPLUS \(1\)/.test(x)) && chips.some(x => /^MATCH \(1\)/.test(x)), chips.join(' | '));
  await o.click('[data-rc="NEW ITEMS FOUND IN COUNT"]');
  ok('NEW ITEMS muestra el producto con nota y foto', /TANYA LAB MINI/.test(await o.textContent('main')) && (await o.locator('main table img.thumb').count()) === 1);
  await o.click('[data-rc=SURPLUS]'); await o.waitForTimeout(200);
  ok('botón ¿Por qué no cuadra?', /Por qué no cuadra/.test(await o.textContent('main')));
  await o.click('[data-act=explain]'); await o.waitForTimeout(1200);
  ok('explicación aparece en la fila', (await o.locator('tr.explain').count()) >= 1, `filas: ${await o.locator('tr.explain').count()}`);
  // Zoho CSV
  const [dl] = await Promise.all([o.waitForEvent('download'), o.click('[data-act=zohocsv]')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8'); fs.writeFileSync(require('os').tmpdir() + '/zoho.csv', csv);
  const lines = csv.trim().split(/\r\n/);
  ok('CSV Zoho: nombre PRUEBA_NO_IMPORTAR', /^PRUEBA_NO_IMPORTAR_Zoho_ajuste_/.test(dl.suggestedFilename()), dl.suggestedFilename());
  ok('CSV Zoho: 15 columnas y 2 líneas (solo diferencias con Zoho ID)', lines[0].replace(/^\ufeff/, '').split(',').length === 15 && lines.length === 2, lines.length + ' líneas');
  ok('CSV Zoho: R5 Quantity Adjusted = 5-5 no sale; R12 = 9-5=+4', !csv.includes('FLAVOR 0005') && /FLAVOR 0012/.test(csv) && csv.split('\r\n').find(l => /0012/.test(l)).split(',')[6] === '4', lines.slice(1).join(' || '));
  ok('CSV Zoho: producto nuevo no va al ajuste', !/TANYA/.test(csv));
  ok('CSV Zoho: TRAINING - DO NOT IMPORT', /TRAINING - DO NOT IMPORT/.test(csv));
  const [x] = await Promise.all([o.waitForEvent('download'), o.click('[data-act=xlsx]')]);
  ok('Excel se descarga', /\.xlsx$/.test(x.suggestedFilename()) && fs.statSync(await x.path()).size > 3000);
  { const zb = fs.readFileSync(await x.path()).toString('latin1');
    ok('Excel: foto del producto nuevo va dentro (miniatura)', /xl\/media\/image\d+_1\.jpeg/.test(zb) && /xl\/drawings\/drawing\d+\.xml/.test(zb)); }
  // backups
  await o.click('[data-tab=admin]'); await o.waitForTimeout(300);
  const [b] = await Promise.all([o.waitForEvent('download'), o.click('[data-act=backup]')]);
  const bj = JSON.parse(fs.readFileSync(await b.path(), 'utf8'));
  ok('Respaldo JSON con todos los registros', bj.entries.length === S.entries.length, bj.entries.length + ' registros');
  await o.click('[data-act=listo]'); await o.waitForTimeout(500);
  ok('Revisión antes de empezar se muestra', (await o.locator('.listo .li').count()) > 4);
  fs.writeFileSync(require('os').tmpdir() + '/pi9_ui_results.json', JSON.stringify(R, null, 1));
  await c.screenshot({ path: require('os').tmpdir() + '/c_end.png' });
  await browser.close();
})().catch(e => { console.error('CRASH', e); process.exit(1); });
