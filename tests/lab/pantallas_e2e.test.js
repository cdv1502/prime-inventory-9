// Audit · Pantallas: fotos, charcoal primero y grupos al preparar; «Alertas de Zoho» solo con lo raro; nombre en cada pantalla; un solo buscador.
// La página REAL contra una copia LOCAL de la base "pan" (copia + primera parte de simple.sql). Datos y fotos inventados. Ver README. Nunca usa Supabase ni Zoho.
const { chromium, devices } = require('playwright');
const { Pool } = require('pg'); const UID = '00000000-0000-0000-0000-000000000001', URLS = 'https://atjrwishikmvbjnvwnrs.supabase.co', OUT = process.env.FOTOS || '';
const db = new Pool({ host:'localhost', user:'postgres', password:process.env.PGPASSWORD || 'lab', database:process.env.LAB_DB || 'pan' }); db.on('connect', c => c.query(`select set_config('lab.uid','${UID}',false)`));
let mal = 0; const ok = (n, c, i = '') => { if (!c) mal++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
const uno = async (s, v) => { const r = (await db.query(s, v)).rows[0]; return r && Object.values(r)[0]; };
const rpc = async (fn, a) => { const c = await db.connect(), k = Object.keys(a); try { await c.query('begin'); await c.query('set local role authenticated');
  const r = await c.query(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')}) r`, k.map(x => typeof a[x] === 'object' && a[x] !== null && x !== 'items' ? JSON.stringify(a[x]) : a[x])); await c.query('commit'); return [200, r.rows[0].r]; } catch (e) { await c.query('rollback'); return [400, { message:e.message }]; } finally { c.release(); } };
const doc = (id, num, L, o = {}) => db.query("select public.audit_sync('ingest',jsonb_build_object('kind','inv','doc',jsonb_build_object('id',$1::text,'number',$2::text,'status',$3::text,'party',$4::text,'date',current_date,'refs',null,'created',$5::timestamptz,'modified',$6::timestamptz),'lines',$7::jsonb)), public.audit_sync('run','{\"fetched\":1}')",
  [id, num, o.st || 'sent', o.party || 'PRICE MART', new Date(Date.now() - 36e5), o.mod || new Date(Date.now() - 18e5), JSON.stringify(L.map(([i, n, q]) => ({ item_id:i, name:n, qty:q })))]);
// Nombres reales, en el orden en que vienen en la factura: el charcoal al final.
const F = [['2001', 'AL 250G DOUBLE APPLE', 4], ['2002', 'AL 250G MINT', 2], ['2003', 'AL KILO GRAPE', 6], ['2004', 'ADALYA 50G LOVE 66', 10], ['2005', 'ADALYA 50G BLUE MOON', 5], ['2006', 'ADALYA KILO LADY KILLER', 3], ['2007', 'TANYA FOIL 100PC', 8],
  ['2008', 'STARLIGHT COCONUT-72', 12], ['2009', 'FUMARI 100G WHITE GUMMI BEAR', 2], ['2010', 'FUMARI KILO LEMON MINT', 1], ['2011', 'ZEBRA CHARCOAL HOLDER', 3], ['2012', 'DUD RAQASA', 2], ['2013', 'COCONARA LARGE CHARCOAL', 20], ['2014', 'PRODUCTO NUEVO COCONUT 72PC', 5]];
const COLOR = ['#1B7F5C', '#2C9C6A', '#7A3E9D', '#D14B6B', '#2F6FB7', '#C2562D', '#8A95A3', '#6B4A2B', '#D99A2B', '#C7B72E', '', '#B23A3A', '#3B3B3B'];
const dibujo = (i, t) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><rect width="160" height="160" fill="#fff"/><rect x="28" y="22" width="104" height="116" rx="8" fill="${COLOR[i] || '#777'}"/><rect x="38" y="62" width="84" height="38" fill="#fff"/><text x="80" y="87" font-size="17" font-weight="700" font-family="Arial" text-anchor="middle" fill="#222">${t}</text></svg>`;

(async () => {
  for (const [i, n] of F) { await db.query("insert into public.pwc_items(zoho_id,sku,name,zoho_unit,stock_on_hand,synced_at,zoho_status) values ($1,'S'||$1,$2,'MC',50,now(),'active')", [i, n]); await db.query("insert into pi9.items(item_ref,zoho_id,sku,name,kind,count_unit,source) values ('I'||$1,$1,'S'||$1,$2,'eligible','MC','x')", [i, n]);
    if (!['2011', '2014'].includes(i)) await db.query('insert into pi9.item_photo(zoho_id,base) values ($1,$2)', [i, `items/${i}`]); }
  await db.query("insert into audit.carbon(item_id,name) values ('2008','STARLIGHT COCONUT-72'),('2013','COCONARA LARGE CHARCOAL')"); await db.query("insert into audit.stock_base(item_id,qty) values ('2004',50)");
  await doc('91', 'INV-301', F); await doc('92', 'INV-302', F.slice(0, 3), { party:'SIN CHARCOAL' }); await doc('93', 'INV-303', F.slice(5, 9), { party:'TIENDA LENTA' }); await doc('94', 'INV-304', F.slice(0, 2), { party:'TIENDA ANULADA' }); await doc('95', 'INV-305', F.slice(0, 2), { party:'TIENDA MARCADA' });
  await db.query("insert into audit.so_orders(so_id,number,so_date,status,customer,lines,lines_modified,zoho_modified,zoho_created) values ('991','SO-0991',current_date,'draft','HKAHSTORE',$1,now(),now(),now())", [JSON.stringify(F.slice(6, 9).map(([i, n, q]) => ({ item_id:i, name:n, sku:'', qty:q, qty_inv:0 })))]);
  const br = await chromium.launch(), errs = [], rpcMal = []; let fotos = 'si', firmas = 0;
  const abre = async (disp, dsf) => { const cx = await br.newContext({ ...disp, ...(dsf ? { deviceScaleFactor:dsf } : {}) }), pg = await cx.newPage(); pg.setDefaultTimeout(8000);
    pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));
    await pg.route(URLS + '/**', async r => { const rq = r.request(), p = new URL(rq.url()).pathname, cab = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'*' }, j = (s, b) => r.fulfill({ status:s, contentType:'application/json', headers:cab, body:JSON.stringify(b) });
      if (rq.method() === 'OPTIONS') return r.fulfill({ status:200, headers:cab });
      if (p.endsWith('/object/sign/pi9-fotos')) { firmas++; return j(200, rq.postDataJSON().paths.map(x => ({ path:x, signedURL:`/object/sign/pi9-fotos/${x}?token=t` }))); }
      if (p.includes('/object/sign/pi9-fotos/')) { if (/2012/.test(p)) return r.fulfill({ status:404, headers:cab, body:'' }); const i = +p.match(/20(\d\d)-/)[1] - 1; return r.fulfill({ status:200, contentType:'image/svg+xml', headers:cab, body:dibujo(i, F[i][1].split(' ')[0]) }); }
      if (!p.startsWith('/rest/v1/rpc/')) return j(200, []);
      const fn = p.split('/').pop(), b = rq.postDataJSON(); if (fn === 'audit_fotos' && fotos === 'no') return j(404, { message:'no existe' }); if (fn === 'audit_fotos' && fotos === 'lenta') return;
      const [s, x] = await rpc(fn, b); if (s !== 200) rpcMal.push(`${fn} ${b.op || ''}: ${x.message}`); return j(s, fn === 'audit_ordenes' && b.op === 'estado' ? { ...x, conectado:true } : x); });
    await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access:'tok', exp:9e9 }))); await pg.reload(); await pg.waitForSelector('.stop'); return pg; };
  const S9 = devices['Galaxy S9+'], pg = await abre(S9, 2);
  const T = async (s = '#m', p = pg) => (await p.textContent(s)).replace(/\s+/g, ' ').trim(), foto = async (n, p = pg, full) => { if (OUT) { await p.waitForTimeout(250); await p.screenshot({ path:`${OUT}/${n}.png`, fullPage:!!full }); } };
  const ancho = (p = pg) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), busca = async (q, p = pg) => { await p.click('nav [data-t="documento"]'); await p.fill('#q', q); await p.click('#b'); };
  const marca = async (n, p = pg) => { await busca(n, p); await p.waitForSelector('#sim .card'); await p.click('#mar'); await p.waitForSelector('#listo'); };
  const orden = (p = pg) => p.$$eval('#r .lst .gh, #r .lst .ro.ck', X => X.filter(x => !x.hidden).map(x => x.classList.contains('gh') ? '#' + x.firstChild.textContent.split(' ·')[0] : x.querySelector('.t').textContent.split(' ·')[0]).join(' '));

  // 1. Preparar como el papel
  await marca('301'); await pg.waitForFunction(() => document.querySelectorAll('#r .fo img').length === 11); const o = await orden();
  ok('Charcoal primero y después los grupos, con el número de la factura', o === '#CHARCOAL 8 13 14 #AL 250G 1 2 #AL KILO 3 #ADALYA 50G 4 5 #ADALYA KILO 6 #TANYA FOIL 7 #FUMARI 100G 9 #FUMARI KILO 10 #ZEBRA 11 #DUD 12', o);
  ok('El grupo dice cuántas cajas', /CHARCOAL · va primero\s*37 cajas/.test(await T('.gh.car')), await T('.gh.car')); ok('Sin foto o con la foto dañada: dibujo', (await pg.$$('#r .fo .i-package')).length === 3);
  ok('Título: Preparar la orden, con el número debajo', await T('#tit') === 'Preparar la orden' && /301/.test(await T('#r .card')), await T('#tit')); ok('Teléfono: nada se sale', await ancho()); await foto('1_preparar'); await foto('1_preparar_larga', pg, true);
  await pg.click('[data-fo="2013"]'); await pg.waitForSelector('.fogr img'); ok('Tocar la foto la enseña grande, sin marcar nada', /COCONARA LARGE/.test(await T('.fogr')) && !(await pg.$('.tick.si')) && !(await pg.$('#hoja'))); await foto('2_foto_grande'); await pg.click('.fogr .sb'); ok('Cerrar la quita', !(await pg.$('.fogr')));
  await pg.click('[data-ok="2013"]'); ok('El ✓ no mueve la lista', await orden() === o);
  await pg.fill('#mq', 'adalya 50'); ok('Buscar: solo sus grupos', await orden() === '#ADALYA 50G 4 5', await orden()); await pg.fill('#mq', '');
  await pg.click('[data-it="2008"]'); ok('La hoja de un producto tiene su foto', !!(await pg.waitForSelector('#hoja .fo img'))); await foto('3_hoja'); await pg.click('#h1'); ok('Marcar algo distinto no mueve la lista', await orden() === o, await orden());
  await pg.click('#mas1'); await pg.fill('#hb', 'fumari'); await pg.waitForSelector('#hres .opt .fo img'); ok('Agregar un producto: fotos en la búsqueda', (await pg.$$('#hres .opt .fo img')).length === 2); await foto('4_agregar'); await pg.click('#hno');
  await pg.click('#listo'); await pg.waitForSelector('#fs'); if (await pg.$('#stb')) await pg.click('#stb'); await pg.click('#fs'); await pg.waitForSelector('#sim #imp');
  ok('Se guarda cada producto con lo suyo, aunque la pantalla cambie el orden', await uno("select string_agg(x->>'item_id'||'='||(x->>'salio'),' ' order by x->>'item_id') from audit.dispatch, jsonb_array_elements(lineas) x where doc_id='91'") === F.map(([i, , q]) => `${i}=${i === '2008' ? 0 : q}`).join(' '));
  const f1 = firmas; await marca('302'); await pg.waitForSelector('#r .fo img'); ok('Las fotos ya vistas no se piden otra vez', firmas === f1, `${f1} → ${firmas}`); ok('Sin charcoal: empieza en el primer grupo', await orden() === '#AL 250G 1 2 #AL KILO 3', await orden());
  // La central no contesta o tarda: se prepara igual
  for (const [m, n] of [['no', 'no contesta'], ['lenta', 'tarda']]) { fotos = m; const p = await abre(S9), t0 = Date.now(); await marca('303', p); ok(`Si la central ${n}: abre pronto, con dibujos y charcoal por el nombre`, Date.now() - t0 < 5000 && await orden(p) === '#CHARCOAL 3 #ADALYA KILO 1 #TANYA FOIL 2 #FUMARI 100G 4' && (await p.$$('#r .fo .i-package')).length === 4, await orden(p));
    if (m === 'lenta') { await p.click('#listo'); await p.click('#fs'); await p.waitForSelector('#sim #imp'); ok('…y se guarda igual', await uno("select count(*)::int from audit.dispatch where doc_id='93'") === 1); } await p.context().close(); } fotos = 'si';
  // Una orden sin factura usa la misma pantalla
  await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:ordenes"]'); await pg.click('details.card:has-text("SO-0991") summary'); await foto('5_ordenes'); await pg.click('details.card:has-text("SO-0991") [data-mso]'); await pg.waitForSelector('#listo');
  ok('Orden sin factura: charcoal primero', await orden() === '#CHARCOAL 2 #FUMARI 100G 1 #TANYA FOIL 3', await orden());

  // 2. Un solo buscador
  await busca('adalya 50'); await pg.waitForSelector('#r [data-i] .fo img'); ok('Buscar un producto: con foto', (await pg.$$('#r [data-i]')).length === 2, await T('#r')); await foto('6_buscar');
  await pg.click('[data-i="2004"]'); await pg.waitForSelector('.hti .fo img'); await pg.waitForTimeout(500); ok('Página del producto: foto, nuestro stock e historia', await T('#tit') === 'Producto' && /ADALYA 50G LOVE 66/.test(await T()) && /Según Audit hay/.test(await T()) && !!(await pg.$('#rl')), await T()); await foto('7_producto');
  await pg.click('#atras'); await pg.waitForSelector('#r [data-i]'); ok('← Atrás vuelve a lo que buscó', await pg.inputValue('#q') === 'adalya 50');
  await busca('price mart'); await pg.waitForSelector('#r [data-fa]'); ok('Buscar un cliente: sus facturas', /301 · PRICE MART/.test(await T('#r')), await T('#r')); await pg.click('#r [data-fa]'); await pg.waitForSelector('#sim .card'); ok('…y abre la factura', await T('#tit') === 'Factura 301');
  await busca('<b>nada</b>'); await pg.waitForTimeout(700); ok('Si no existe, lo dice', /No encontré «<b>nada<\/b>»/.test(await T('#r')), await T('#r'));

  // 3. Alertas de Zoho
  const alertas = async (p = pg) => { await p.click('nav [data-t="mas"]'); await p.click('[data-ir="tab:alertas"]'); await p.waitForSelector('#alv'); };
  await marca('305'); await pg.click('[data-it="2002"]'); await pg.click('#h1'); await pg.click('#listo'); if (await pg.$('#stb')) await pg.click('#stb'); await pg.click('#fs'); await pg.waitForSelector('#sim #imp');
  await alertas(); let a = await T(); ok('Lo normal no sale; lo que ya marcó está aparte', /Nada raro desde el conteo/.test(a) && /Ya las sabes: falta que el jefe las corrija \(2\)/.test(a), a);
  await pg.click('details.mas summary'); a = await T(); ok('Palabras simples', /Factura 305/.test(a) && /Zoho dice 2, salió 0\. Zoho restó 2 de más/.test(a) && !/overdue|\binv\b|→/.test(a), a); await foto('8_alertas_sabidas');
  await doc('94', 'INV-304', F.slice(0, 2), { party:'TIENDA ANULADA', st:'void', mod:new Date() }); await db.query("update public.pwc_items set stock_on_hand=-3 where zoho_id='2009'"); await db.query("update audit.docs set status='draft', doc_date=current_date-4 where doc_id='92'");
  await alertas(); a = await T(); ok('Factura anulada: una tarjeta con sus productos', /El jefe borró: Factura 304/.test(a) && /DOUBLE APPLE ?Zoho sumó 4 cajas/.test(a), a); ok('Zoho en negativo y factura en Draft', /Zoho dice -3/.test(a) && /302 · SIN CHARCOAL ?Desde hace 4 días/.test(a), a); ok('Alertas: nada se sale', await ancho()); await foto('9_alertas', pg, true);
  ok('«Ocultar» ya no está en las tarjetas', !(await pg.$$eval('.al button', B => B.some(b => /ocultar/i.test(b.textContent))))); await pg.click('#alv'); await pg.waitForSelector('text=antes del conteo'); ok('Las de antes del conteo, aparte', /Ya no hay que hacer nada/.test(await T()) && /Ver las de ahora/.test(await T()));
  await pg.click('#dep'); await pg.waitForTimeout(300); ok('Limpiar productos sigue ahí', await T('#tit') === 'Limpiar productos');

  // 4. El nombre en todas las pantallas de Más
  await pg.click('nav [data-t="mas"]'); await foto('10_mas'); ok('Las 3 pantallas viejas ya no están', !(await pg.$('[data-ir="tab:clasico"],[data-ir="tab:producto"],[data-ir="tab:historia"]')));
  const TIT = { reporte:'Reporte para el jefe', hecho:'Lo que Audit hizo solo', conteo:'Conteo oficial', cuadre:'¿Zoho quedó igual al conteo?', ordenes:'Órdenes sin factura', agregados:'Agregados a mano', contar:'Productos para contar', casos:'Casos', alertas:'Alertas de Zoho', ocultos:'Productos ocultos', credito:'Crédito de la IA' }; const malT = [];
  ok('Más tiene justo esas pantallas', (await pg.$$eval('[data-ir^="tab:"]', B => B.map(b => b.dataset.ir.slice(4)).sort().join())) === Object.keys(TIT).sort().join());
  for (const k in TIT) { await pg.click('nav [data-t="mas"]'); await pg.click(`[data-ir="tab:${k}"]`); await pg.waitForTimeout(250); if (await T('#tit') !== TIT[k] || !(await pg.$('#atras')) || !(await ancho()) || !(await pg.$eval('#tit', e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom < innerHeight / 2; }))) malT.push(k); } ok('Cada una dice su nombre arriba y cabe en el teléfono', !malT.length, malT.join());
  ok('Hoy no necesita nombre', await (async () => { await pg.click('nav [data-t="hoy"]'); await pg.waitForSelector('.stop'); return !(await pg.$('#tit')); })());

  // 5. Pedidos de clientes, teléfono chico y laptop
  await pg.click('nav [data-t="lista"]'); await foto('11_ordenes'); const chico = await abre(devices['Galaxy S5']); await marca('302', chico); ok('Teléfono chico: nada se sale', await ancho(chico));
  const lap = await abre({ viewport:{ width:1366, height:768 } }); await marca('302', lap); await lap.waitForSelector('#r .fo img'); ok('Laptop: nada se sale', await ancho(lap)); await foto('12_laptop', lap);
  ok('Sin errores en la página', !errs.length, errs.join(' | ')); ok('Sin fallos de la base', !rpcMal.length, [...new Set(rpcMal)].join(' | '));
  console.log(mal ? `\n${mal} FALLARON` : '\nTODO PASÓ'); await br.close(); await db.end(); process.exit(mal ? 1 : 0);
})().catch(e => { console.log('FAIL se detuvo:', e.message.slice(0, 600), e.stack.split('\n').filter(x => /pantallas_e2e/.test(x)).join('\n')); process.exit(1); });
