// Audit · Guardián de Zoho: la línea de Hoy, los avisos, «Ya lo sé» y la foto de cada noche. La página REAL contra una copia LOCAL (tests/lab/sql/guardian_pantalla.sql). Ver README. Nunca usa Supabase ni Zoho.
const { chromium, devices } = require('playwright');
const { Pool } = require('pg'); const UID = '00000000-0000-0000-0000-000000000001', URLS = 'https://atjrwishikmvbjnvwnrs.supabase.co', OUT = process.env.FOTOS || '';
const db = new Pool({ host:'localhost', user:'postgres', password:process.env.PGPASSWORD || 'lab', database:process.env.LAB_DB || 'gua' }); db.on('connect', c => c.query(`select set_config('lab.uid','${UID}',false)`));
let mal = 0; const ok = (n, c, i = '') => { if (!c) mal++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
const rpc = async (fn, a) => { const c = await db.connect(), k = Object.keys(a); try { await c.query('begin'); await c.query('set local role authenticated');
  const r = await c.query(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')}) r`, k.map(x => typeof a[x] === 'object' && a[x] !== null && x !== 'items' ? JSON.stringify(a[x]) : a[x])); await c.query('commit'); return [200, r.rows[0].r]; } catch (e) { await c.query('rollback'); return [400, { message:e.message }]; } finally { c.release(); } };
(async () => {
  const br = await chromium.launch(), errs = [], rpcMal = []; let modo = 'si';
  const abre = async (disp, dsf) => { const cx = await br.newContext({ ...disp, ...(dsf ? { deviceScaleFactor:dsf } : {}) }), pg = await cx.newPage(); pg.setDefaultTimeout(8000);
    pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));
    await pg.route(URLS + '/**', async r => { const rq = r.request(), p = new URL(rq.url()).pathname, cab = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'*' }, j = (s, b) => r.fulfill({ status:s, contentType:'application/json', headers:cab, body:JSON.stringify(b) });
      if (rq.method() === 'OPTIONS') return r.fulfill({ status:200, headers:cab }); if (!p.startsWith('/rest/v1/rpc/')) return j(200, []);
      const fn = p.split('/').pop(), b = rq.postDataJSON(); if (fn === 'audit_guardian' && (modo === 'no' || (modo === 'lento' && b.op === 'ver'))) return j(500, { message:'canceling statement due to statement timeout' });
      const [s, x] = await rpc(fn, b); if (s !== 200) rpcMal.push(`${fn} ${b.op || ''}: ${x.message}`); return j(s, x); });
    await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access:'tok', exp:9e9 }))); await pg.reload(); await pg.waitForSelector('.stop'); return pg; };
  const pg = await abre(devices['Galaxy S9+'], 2), T = async (s = '#m', p = pg) => (await p.textContent(s)).replace(/\s+/g, ' ').trim();
  const foto = async (n, p = pg, full) => { if (OUT) { await p.waitForTimeout(300); await p.screenshot({ path:`${OUT}/${n}.png`, fullPage:!!full }); } }, ancho = (p = pg) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const hoy = async (p = pg) => { await p.click('nav [data-t="hoy"]'); await p.waitForSelector('#avisos [data-a="guardian:"]'); return T('#avisos', p); }, abreG = async (p = pg) => { await p.click('[data-a="guardian:"]'); await p.waitForSelector('[data-t2="noches"]'); return T('#m', p); };

  // 1. Hoy
  let t = await hoy(); ok('Hoy: una línea con los raros', /5 cosas raras por mirar/.test(t) && /Desde ayer: 5 movimientos\. 1 bien, 3 raros, 1 por marcar\./.test(t), t);
  ok('No sale dos veces lo mismo: el cuadro de «¿Zoho cuadra?» no está en Hoy', !(await pg.$('#avisos [data-a^="cuadre"]'))); await foto('1_hoy');
  // 2. El guardián
  t = await abreG(); ok('Título', await T('#tit') === 'Guardián de Zoho'); await foto('2_guardian'); await foto('2_guardian_larga', pg, true); ok('Nada se sale', await ancho());
  ok('La compra que repite lo que salió', /¿Compra que no llegó\? PO-0501/.test(t) && /Suma justo lo que salió en la 501 \(CLIENTE\): 23 cajas\. También trae otras 18 cajas: THREE KING 33MM HALF CHARCOAL 8, THREE KING 40MM HALF CHARCOAL 10\./.test(t), t);
  ok('Lo agregado a mano que no está en la factura', /La factura 501 no dice lo que salió/.test(t) && /La factura dice 0, salieron 1\. Zoho tiene 1 de más/.test(t), t);
  ok('El Bill trae menos', /El Bill 01969 trae menos de lo que llegó/.test(t) && /dice 10, llegaron 13\. Zoho tiene 3 de menos/.test(t), t);
  ok('No cuadra, y hasta cuándo estuvo bien', /No cuadran y no sé por qué/.test(t) && /DUD RAQASA ?Zoho tiene 2 de menos\. Estaba bien hasta el \d+ de \w+/.test(t), t);
  ok('Nombre cambiado', /Cambió el nombre de un producto/.test(t) && /Antes se llamaba STARLIGHT COCONUT-72/.test(t), t); ok('Sin palabras raras', !/undefined|null|NaN|overdue|\[object/.test(t), t);
  ok('La compra va primero', await pg.$eval('.al', e => e.dataset.caso) === 'repite');
  await pg.click('#movs summary'); t = await T('#movs'); ok('Lista de movimientos', /Compra PO-0501 · PROVEEDOR ?Raro/.test(t) && /Factura 503 · CLIENTE ?Por preparar/.test(t) && /Factura 502 · CLIENTE ?Bien/.test(t), t); await foto('3_movimientos', pg, true);
  // 3. Ya lo sé
  await pg.click('[data-caso="repite"] [data-ya]'); await pg.waitForSelector('#sab'); ok('«Ya lo sé» la guarda aparte', await T('.stop b') === '4' && !!(await pg.$('#sab [data-caso="repite"]')) && (await pg.$$('[data-caso="repite"]')).length === 1);
  await pg.click('[data-caso="nombre"] [data-ya]'); await pg.waitForFunction(() => document.querySelector('.stop b').textContent === '3'); t = await hoy(); ok('Hoy también lo sabe', /3 cosas raras por mirar/.test(t) && /2 bien, 2 raros, 1 por marcar/.test(t), t);
  await abreG(); await pg.click('#sab summary'); await foto('4_ya_las_sabes', pg, true); await pg.click('#sab [data-caso="repite"] [data-ya]'); await pg.waitForFunction(() => document.querySelector('.stop b').textContent === '4'); ok('«Volver a avisar»', !!(await pg.$('.al[data-caso="repite"]')) && !(await pg.$('#sab [data-caso="repite"]')));
  // 4. Ir y volver
  await pg.click('[data-caso="marca"] [data-dn="INV-501"]'); await pg.waitForSelector('#sim .card'); ok('Abre la factura', await T('#tit') === 'Factura 501'); await pg.click('#atras'); await pg.waitForSelector('[data-t2]'); ok('← Atrás vuelve al guardián', await T('#tit') === 'Guardián de Zoho');
  for (const [k, n] of [['alertas', 'Antes del conteo'], ['depurar', 'Limpiar productos'], ['ocultos', 'Productos ocultos']]) { await pg.click(`[data-t2="${k}"]`); await pg.waitForTimeout(350); ok(`Abre «${n}»`, await T('#tit') === n && await ancho()); if (k === 'alertas') ok('…y dice que ya no hay que hacer nada', /Ya no hay que hacer nada/.test(await T())); await pg.click('#atras'); await pg.waitForSelector('[data-t2]'); }
  // 5. Foto de cada noche
  await pg.click('[data-t2="noches"]'); await pg.waitForSelector('#fl .lst'); t = await T(); ok('La última noche: lo que no cuadraba', await T('#tit') === 'Foto de cada noche' && /DUD RAQASA ?Zoho decía 18, debía decir 20/.test(t) && (await pg.$$('#fd option')).length === 2, t); await foto('5_noches', pg, true); ok('Nada se sale', await ancho());
  await pg.selectOption('#fd', { index:1 }); await pg.waitForFunction(() => /todo cuadraba/.test(document.querySelector('#fl').textContent)); ok('La noche anterior todo cuadraba', true);
  await pg.fill('#fq', 'raqasa'); await pg.waitForSelector('#fl .lst'); ok('Buscar un producto en esa noche', /DUD RAQASA ?Zoho decía 20\. Estaba bien\./.test(await T('#fl')), await T('#fl'));
  await pg.fill('#fq', '<b>x</b>'); await pg.waitForFunction(() => /No encontré/.test(document.querySelector('#fl').textContent)); ok('Si no existe, lo dice', /«<b>x<\/b>»/.test(await T('#fl')));
  // 6. Si la central tarda o no contesta
  modo = 'lento'; await hoy(); t = await abreG(); ok('Si tarda: enseña lo último que vio', /Esto es lo último que vi/.test(t) && /PO-0501/.test(t), t);
  modo = 'no'; await pg.click('nav [data-t="hoy"]'); await pg.waitForTimeout(900); ok('Si no contesta: Hoy sigue igual, sin la línea', !!(await pg.$('.stop')) && !(await pg.$('[data-a="guardian:"]'))); await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:guardian"]'); await pg.waitForSelector('#r .err'); ok('…y el guardián lo dice', /No pude revisar Zoho/.test(await T())); modo = 'si';
  // 7. Todo bien
  await db.query("insert into audit.guardian_visto(clave) select clave from audit.guardian_casos() on conflict do nothing"); t = await hoy(); ok('Todo visto: verde', /Zoho está bien/.test(t), t); await foto('6_hoy_bien'); await abreG(); await foto('7_guardian_bien');
  const chico = await abre(devices['Galaxy S5']); await hoy(chico); await db.query('delete from audit.guardian_visto'); await abreG(chico); ok('Teléfono chico: nada se sale', await ancho(chico)); const lap = await abre({ viewport:{ width:1366, height:768 } }); await hoy(lap); await abreG(lap); ok('Laptop: nada se sale', await ancho(lap)); await foto('8_laptop', lap);
  ok('Sin errores en la página', !errs.length, errs.join(' | ')); ok('Sin fallos de la base', !rpcMal.length, [...new Set(rpcMal)].join(' | '));
  console.log(mal ? `\n${mal} FALLARON` : '\nTODO PASÓ'); await br.close(); await db.end(); process.exit(mal ? 1 : 0);
})().catch(e => { console.log('FAIL se detuvo:', e.message.slice(0, 600), e.stack.split('\n').filter(x => /guardian_e2e/.test(x)).join('\n')); process.exit(1); });
