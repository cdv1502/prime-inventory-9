// Audit · Inventario en Buscar: nuestro número, lo libre, lo que dice Zoho, filtros y de dónde sale cada número. La página REAL contra una copia LOCAL (tests/lab/sql/inventario_pantalla.sql). Ver README. Nunca usa Supabase ni Zoho.
const { chromium, devices } = require('playwright');
const { Pool } = require('pg'); const UID = '00000000-0000-0000-0000-000000000001', URLS = 'https://atjrwishikmvbjnvwnrs.supabase.co', OUT = process.env.FOTOS || '';
const db = new Pool({ host:'localhost', user:'postgres', password:process.env.PGPASSWORD || 'lab', database:process.env.LAB_DB || 'inv' }); db.on('connect', c => c.query(`select set_config('lab.uid','${UID}',false)`));
let mal = 0; const ok = (n, c, i = '') => { if (!c) mal++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
const rpc = async (fn, a) => { const c = await db.connect(), k = Object.keys(a); try { await c.query('begin'); await c.query('set local role authenticated');
  const r = await c.query(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')}) r`, k.map(x => typeof a[x] === 'object' && a[x] !== null && x !== 'items' ? JSON.stringify(a[x]) : a[x])); await c.query('commit'); return [200, r.rows[0].r]; } catch (e) { await c.query('rollback'); return [400, { message:e.message }]; } finally { c.release(); } };
const COLOR = ['#1B7F5C', '#7A3E9D', '#D14B6B', '#2F6FB7', '#C2562D', '#6B4A2B', '#D99A2B', '#3B3B3B'];
const dibujo = i => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><rect width="160" height="160" fill="#fff"/><rect x="28" y="22" width="104" height="116" rx="8" fill="${COLOR[i % 8]}"/><rect x="38" y="62" width="84" height="38" fill="#fff"/></svg>`;
(async () => {
  const br = await chromium.launch(), errs = [], rpcMal = []; let modo = 'si';
  const abre = async (disp, dsf) => { const cx = await br.newContext({ ...disp, ...(dsf ? { deviceScaleFactor:dsf } : {}) }), pg = await cx.newPage(); pg.setDefaultTimeout(8000);
    pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));
    await pg.route(URLS + '/**', async r => { const rq = r.request(), p = new URL(rq.url()).pathname, cab = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'*' }, j = (s, b) => r.fulfill({ status:s, contentType:'application/json', headers:cab, body:JSON.stringify(b) });
      if (rq.method() === 'OPTIONS') return r.fulfill({ status:200, headers:cab });
      if (p.endsWith('/object/sign/pi9-fotos')) return j(200, rq.postDataJSON().paths.map(x => ({ path:x, signedURL:`/object/sign/pi9-fotos/${x}?token=t` })));
      if (p.includes('/object/sign/pi9-fotos/')) return r.fulfill({ status:200, contentType:'image/svg+xml', headers:cab, body:dibujo(+(p.match(/(\d+)-[tm]\.jpg/) || [0, 0])[1]) });
      if (!p.startsWith('/rest/v1/rpc/')) return j(200, []);
      const fn = p.split('/').pop(), b = rq.postDataJSON(); if (fn === 'audit_inventario' && (modo === 'no' || (modo === 'sinzoho' && b.op === 'zoho'))) return j(500, { message:'canceling statement due to statement timeout' });
      const [s, x] = await rpc(fn, b); if (s !== 200) rpcMal.push(`${fn} ${b.op || ''}: ${x.message}`); return j(s, x); });
    await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access:'tok', exp:9e9 }))); await pg.reload(); await pg.waitForSelector('.stop'); return pg; };
  const pg = await abre(devices['Galaxy S9+'], 2), T = async (s = '#m', p = pg) => (await p.textContent(s)).replace(/\s+/g, ' ').trim();
  const foto = async (n, p = pg, full) => { if (OUT) { await p.waitForTimeout(400); await p.screenshot({ path:`${OUT}/${n}.png`, fullPage:!!full }); } }, ancho = (p = pg) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const entra = async (p = pg) => { await p.click('nav [data-t="documento"]'); await p.waitForSelector('#inv .lst'); }, F = async (n, p = pg) => T(`#inv [data-pn="${n}"]`, p), cu = (p = pg) => p.$$eval('#inv [data-i]', B => B.length);

  await entra(); await pg.waitForSelector('[data-fi="mal"]'); await foto('1_inventario');
  ok('Entra directo a la lista, con lo que hay', await T('#inv .gt') === 'Inventario41 productos', await T('#inv .gt')); ok('Nada se sale', await ancho());
  ok('Zoho dice 2 y aquí hay 3: manda Audit, y lo de Zoho sale marcado', /Zoho dice 2, y debería decir 3 ?3›$/.test(await F('AL 250G MINT')), await F('AL 250G MINT'));
  ok('Una orden por preparar: dice cuántas quedan libres', /16 libres, 4 de una orden ?Zoho dice 16 \(normal: hay algo en proceso\) ?20›$/.test(await F('ADALYA 50G LOVE 66')), await F('ADALYA 50G LOVE 66'));
  ok('Igual en los dos: no dice nada de más', await F('DUD RAQASA') === 'DUD RAQASA20›', await F('DUD RAQASA'));
  ok('Ya va en un ajuste', /Ya va en el ajuste/.test(await F('STARLIGHT COCONUT-72')), await F('STARLIGHT COCONUT-72'));
  ok('Contado como nuevo, sin producto en Zoho', /Todavía no sale en Zoho ?3›$/.test(await F('JARRA NUEVA')), await F('JARRA NUEVA'));
  await pg.click('[data-fi="mal"]'); ok('Filtro «Zoho está mal»: solo esos', await cu() === 2 && /Zoho mal 2/.test(await T('#inv .bar')), await T('#inv')); await foto('2_zoho_mal');
  await pg.click('[data-fi="todo"]'); ok('Todo: también los que están en 0', await T('#inv .gt') === 'Inventario61 productos', await T('#inv .gt')); ok('De 60 en 60', await cu() === 60); await pg.click('[data-mas]'); ok('Ver más', await cu() === 61); await pg.click('[data-fi="hay"]');
  await pg.fill('#q', 'adalya love'); await pg.waitForFunction(() => document.querySelectorAll('#inv [data-i]').length === 1); ok('Al escribir se filtra solo', /LOVE 66/.test(await T('#inv .lst'))); await foto('3_buscar');
  // De dónde sale
  await pg.click('#inv [data-i]'); await pg.waitForSelector('#ficha'); let t = await T('#ficha'); ok('El producto dice de dónde sale', /Según Audit hay16 libres, 4 de una orden20/.test(t) && /Contaste/.test(t) && /Sigue aquí · T1CLIENTE · falta prepararla4/.test(t), t);
  await pg.click('#atras'); await pg.waitForSelector('#inv .lst'); ok('← Atrás vuelve a lo que buscaba', await pg.inputValue('#q') === 'adalya love' && await cu() === 1);
  await pg.fill('#q', 'tanya foil'); await pg.waitForFunction(() => /TANYA/.test(document.querySelector('#inv .lst')?.textContent) && document.querySelectorAll('#inv [data-i]').length === 1); await pg.click('#inv [data-i]'); await pg.waitForSelector('#ficha'); t = await T('#ficha');
  ok('Conteo + llegó − salió', /Según Audit hay21/.test(t) && /Contaste.*20.*Llegó · B-9.*\+6.*Salió · V1CLIENTE.*−5/.test(t), t); await foto('4_producto');
  await pg.click('#ficha [data-dn="INV-V1"]'); await pg.waitForSelector('#sim .card'); ok('Toca una salida: abre la factura, sin la lista debajo', await T('#tit') === 'Factura V1' && !(await pg.$('#inv .lst'))); await pg.click('#atras'); await pg.waitForSelector('#ficha');
  await entra(); await pg.fill('#q', 'jarra nueva'); await pg.waitForFunction(() => document.querySelectorAll('#inv [data-i]').length === 1); await pg.click('#inv [data-i]'); await pg.waitForSelector('#ficha'); await pg.waitForTimeout(300); ok('Producto sin Zoho: se abre bien', /Según Audit hay3/.test(await T()) && /todavía no creó/.test(await T()), await T());
  // El buscador de siempre
  await entra(); await pg.fill('#q', 'V1'); await pg.press('#q', 'Enter'); await pg.waitForTimeout(700); ok('Enter busca facturas y la lista se quita', !(await pg.isVisible('#inv')) && (await T('#r')).length > 10, await T());
  await pg.fill('#q', 'cliente'); await pg.click('#b'); await pg.waitForSelector('#r [data-fa]'); ok('Buscar un cliente sigue igual', /Facturas de ese cliente/.test(await T('#r')));
  await pg.fill('#q', 'mint'); await pg.click('#b'); await pg.waitForSelector('#r [data-i]'); ok('Buscar un producto enseña el número de Audit', /debería decir 3 ?3›/.test(await T('#r')), await T('#r'));
  await pg.fill('#q', ''); await pg.waitForSelector('#inv .lst'); ok('Al borrar, vuelve la lista', await pg.isVisible('#inv') && await T('#r') === '');
  await pg.fill('#q', '18846'); await pg.waitForFunction(() => /toca Buscar/.test(document.querySelector('#inv').textContent)); ok('Un número no es un producto: dice qué hacer', true);
  // Lejos en la lista
  await entra(); await pg.click('[data-fi="todo"]'); await pg.click('[data-mas]'); const y = await pg.evaluate(() => { document.querySelectorAll('#inv [data-i]')[60].scrollIntoView(); return scrollY; }); await pg.evaluate(() => document.querySelectorAll('#inv [data-i]')[60].click()); await pg.waitForSelector('#ficha'); await pg.click('#atras'); await pg.waitForSelector('#inv .lst'); await pg.waitForTimeout(600); ok('← Atrás vuelve al mismo lugar', Math.abs(await pg.evaluate(() => scrollY) - y) < 60 && await cu() === 61, `${await pg.evaluate(() => scrollY)} ${y} ${await cu()}`);
  // El jefe borra, sube y rehace: el número no cambia
  await db.query("update audit.docs set status='deleted' where doc_id in ('v1','b9'); update public.pwc_items set stock_on_hand=99 where zoho_id='10012'"); await entra(); await pg.fill('#q', 'tanya foil'); await pg.waitForFunction(() => document.querySelectorAll('#inv [data-i]').length === 1); await pg.waitForTimeout(500); ok('El jefe borra la factura y la compra: aquí siguen 21', /21›$/.test(await T('#inv .lst')), await T('#inv .lst'));
  // Si la central falla
  modo = 'sinzoho'; await entra(); await pg.waitForTimeout(700); ok('Si no se puede comparar con Zoho: la lista sale igual, sin acusar', await cu() > 0 && !(await pg.$('[data-fi="mal"]')) && !/debería/.test(await T('#inv')));
  modo = 'no'; await pg.click('nav [data-t="hoy"]'); await entra(); await pg.waitForSelector('#inv .warnbox'); ok('Sin respuesta: lo último que leyó, y lo dice', /No pude actualizar/.test(await T('#inv')) && await cu() > 0);
  const otro = await abre(devices['Galaxy S5']); await otro.click('nav [data-t="documento"]'); await otro.waitForSelector('#inv .err'); ok('Sin nada leído: lo dice', /No pude leer el inventario/.test(await T('#inv', otro))); modo = 'si';
  await entra(otro); ok('Teléfono chico: nada se sale', await ancho(otro)); const lap = await abre({ viewport:{ width:1366, height:768 } }); await entra(lap); await lap.waitForSelector('[data-fi="mal"]'); ok('Laptop: nada se sale', await ancho(lap)); await foto('5_laptop', lap);
  t = await T('#inv', lap); ok('Sin palabras raras', !/undefined|null|NaN|\[object/.test(t), t); ok('Sin errores en la página', !errs.length, errs.join(' | ')); ok('Sin fallos de la base', !rpcMal.length, [...new Set(rpcMal)].join(' | '));
  console.log(mal ? `\n${mal} FALLARON` : '\nTODO PASÓ'); await br.close(); await db.end(); process.exit(mal ? 1 : 0);
})().catch(e => { console.log('FAIL se detuvo:', e.message.slice(0, 600), e.stack.split('\n').filter(x => /inventario_e2e/.test(x)).join('\n')); process.exit(1); });
