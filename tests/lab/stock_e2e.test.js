// Audit: aviso de stock al preparar, «En Zoho pero no ha llegado» y «Productos para contar». Página REAL contra una copia LOCAL de la base, con datos inventados.
// Base "est": copia + primera parte de simple.sql (hasta «== A. Marcar») + principio de stock.sql (hasta «== 1. Salidas»). Ver README. Nunca usa Supabase ni Zoho.
const { chromium, devices } = require('playwright');
const { Pool } = require('pg'); const db = new Pool({ host:'localhost', user:'postgres', password:process.env.PGPASSWORD || 'lab', database:process.env.LAB_DB || 'est' });
const UID = '00000000-0000-0000-0000-000000000001', URLS = 'https://atjrwishikmvbjnvwnrs.supabase.co', OUT = process.env.FOTOS || '';
let mal = 0; const ok = (n, c, i = '') => { if (!c) mal++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
const como = async (sql, v, rol) => { const c = await db.connect(); try { await c.query('begin'); await c.query('select set_config($1,$2,true)', ['lab.uid', UID]); if (rol) await c.query('set local role authenticated'); const r = await c.query(sql, v); await c.query('commit'); return r.rows; } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); } };
const uno = async (s, v) => { const r = (await como(s, v))[0]; return r && Object.values(r)[0]; };
const rpc = async (fn, a) => { const k = Object.keys(a); try { return [200, (await como(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')}) r`, k.map(x => typeof a[x] === 'object' && a[x] !== null && x !== 'items' ? JSON.stringify(a[x]) : a[x]), true))[0].r]; } catch (e) { return [400, { message:e.message }]; } };
const fact = (id, num, lin, party) => como('select public.fact($1,$2,null,$3,public.li($4),$5,$3)', [id, num, new Date(Date.now() - 36e5), JSON.stringify(lin), 'sent']).then(() => como('update audit.docs set party=$1 where doc_id=$2', [party, id]));
const bill = (id, num, po, lin, dias) => como("select public.bill($1,$2,$3,public.li($4),now()-make_interval(days=>$5))", [id, num, po, JSON.stringify(lin), dias]);
const hay = i => uno('select public.hay($1)', [i]);

(async () => {
  const br = await chromium.launch(), errs = [], rpcMal = []; let red = true, stock = 'si';
  const cx = await br.newContext({ ...devices['Galaxy S9+'] }), pg = await cx.newPage(); pg.setDefaultTimeout(8000);
  pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));
  await pg.route(URLS + '/**', async r => { if (!red) return r.abort('internetdisconnected'); const rq = r.request(), p = new URL(rq.url()).pathname, cab = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'*' };
    if (rq.method() === 'OPTIONS') return r.fulfill({ status:200, headers:cab }); const j = (s, b) => r.fulfill({ status:s, contentType:'application/json', headers:cab, body:JSON.stringify(b) });
    if (!p.startsWith('/rest/v1/rpc/')) return j(200, []);
    const fn = p.split('/').pop(), b = rq.postDataJSON();
    if (fn === 'audit_stock' && stock === 'no') return j(404, { message:'no existe' }); if (fn === 'audit_stock' && stock === 'corta') return r.abort('internetdisconnected'); if (fn === 'audit_stock' && stock === 'lenta') return; // nunca contesta
    const [s, x] = await rpc(fn, b); if (s !== 200) rpcMal.push(`${fn} ${b.op || ''}: ${x.message}`); return j(s, x); });
  const T = async (s = '#m') => (await pg.textContent(s)).replace(/\s+/g, ' '), foto = async n => { if (OUT) await pg.screenshot({ path:`${OUT}/${n}.png` }); };
  const entra = async () => { await pg.goto('about:blank'); await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop'); await pg.waitForTimeout(500); };
  const marca = async n => { await pg.click('nav [data-t="documento"]'); await pg.fill('#q', n); await pg.click('#b'); await pg.waitForSelector('#sim .card'); await pg.click('#mar'); await pg.waitForSelector('#listo'); };
  const av = i => pg.textContent(`[data-st="100${i}"]`), ancho = () => pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const porContar = () => uno("select coalesce(string_agg(substr(item_id,4)||tipo||trim_scale(salio)||'/'||trim_scale(nuestro),' ' order by item_id::bigint),'') from audit.por_contar where cerrado_at is null");

  await fact('9001', 'INV-201', { 1:5, 2:3, 3:25, 4:2 }, 'TIENDA UNO'); await fact('9002', 'INV-202', { 5:5 }, 'TIENDA DOS'); await fact('9003', 'INV-203', { 6:30 }, 'TIENDA TRES'); await fact('9004', 'INV-204', { 7:30 }, 'TIENDA CUATRO'); await fact('9005', 'INV-205', { 9:30 }, 'TIENDA CINCO');
  await bill('b1', 'B-1', 'PO-01391', { 11:4, 12:2 }, 1); await bill('b2', 'B-2', 'PO-01380', { 13:3 }, 5); await bill('b3', 'B-3', 'PO-01381', { 14:3 }, 5); await bill('b4', 'B-4', 'PO-01382', { 15:6 }, 1);
  await como("insert into audit.po_status(po_id,po_number,vendor,order_status,billed_status) select 'p'||g,'PO-0'||g,'PROVEEDOR','issued','billed' from unnest(array['1391','1380','1381','1382']) g"); await como("insert into audit.po_lineas(po_id,lineas) values('p1382','[{\"k\":\"a\",\"item_id\":\"10015\",\"name\":\"ITEM 15\",\"pedido\":6}]')");
  const pi9 = JSON.stringify(await como('select * from pi9.lines order by 1')), zoho = JSON.stringify(await como('select zoho_id,stock_on_hand from public.pwc_items order by 1'));

  await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access:'tok', exp:9e9 }))); await entra();
  ok('Hoy: «En Zoho pero no ha llegado» con los días', /En Zoho pero no ha llegado\s*La más vieja lleva 5 días\s*4/.test(await T()), await T()); ok('Hoy: sin «Productos para contar» si no hay', !/Productos para contar/.test(await T()));

  // 1. Aviso al preparar
  await marca('INV-201'); ok('Sin tocar nada: ningún aviso', !/Según Audit/.test(await T('#r')));
  await pg.click('[data-ok="1001"]'); ok('Salió y hay: sin aviso', !(await av(1)).trim(), await av(1));
  await pg.click('[data-ok="1003"]'); ok('Marca que salió y no hay tantas', /solo hay 20/.test(await av(3)), await av(3));
  await pg.click('[data-it="1002"]'); await pg.click('#h1'); await pg.waitForTimeout(200); ok('Marca que no salió y sí hay', /hay 20\. Búscalo otra vez/.test(await av(2)), await av(2)); ok('No se sale de la pantalla', await ancho()); await foto('audit_1_marcar');
  await pg.click('#listo'); await pg.waitForSelector('#stc'); ok('Antes de terminar: caja con los dos', /No cuadra con nuestro stock/.test(await T('#stc')) && /ITEM 2/.test(await T('#stc')) && /ITEM 3/.test(await T('#stc')) && !/ITEM 1\b/.test(await T('#stc')), await T('#stc')); await pg.$eval('#stc', e => e.scrollIntoView({ block:'center' })); await foto('audit_2_caja');
  await pg.click('#stv'); await pg.waitForSelector('#listo'); ok('«Volver a mirar» vuelve a la lista', true);
  await pg.click('#listo'); await pg.click('#stb'); ok('«Está bien así» lo acepta', /✓ Está bien así/.test(await T('#stc')));
  await pg.click('#fs'); await pg.waitForSelector('#sim #imp'); await pg.waitForTimeout(500);
  ok('Se guarda como siempre', await uno("select public.ult('9001')") === 'falto 1=5,2=0,3=25,4=2', await uno("select public.ult('9001')")); ok('Quedan 2 productos para contar', await porContar() === '2hay0/20 3no_hay25/20', await porContar());
  await marca('INV-202'); await pg.click('#listo'); await pg.waitForSelector('#fs'); ok('Orden normal: sin caja', !(await pg.$('#stc'))); await pg.click('#fs'); await pg.waitForSelector('#sim #imp'); ok('Orden normal: nada para contar', !/(^| )5/.test(await porContar()));
  // La ayuda falla: todo sigue
  stock = 'no'; await marca('INV-203'); await pg.click('#listo'); await pg.waitForSelector('#fs'); ok('Si la central no contesta: sin aviso', !(await pg.$('#stc'))); await pg.click('#fs'); await pg.waitForSelector('#sim #imp'); ok('…y la orden se guarda igual', await uno("select public.ult('9003')") === 'completo 6=30', await uno("select public.ult('9003')"));
  stock = 'lenta'; let t0 = Date.now(); await marca('INV-204'); ok('Si tarda: la lista abre pronto', Date.now() - t0 < 5000, Date.now() - t0);
  stock = 'si'; await marca('INV-204'); await pg.click('#listo'); await pg.waitForSelector('#stc'); stock = 'corta'; await pg.click('#fs'); await pg.waitForSelector('#sim #imp'); await pg.waitForTimeout(400);
  ok('Se corta el internet al anotar: la orden se guardó', /7=30/.test(await uno("select public.ult('9004')")) && !/(^| )7/.test(await porContar())); stock = 'si'; await entra(); await pg.waitForTimeout(500); ok('…y se anota al volver a Hoy', /7no_hay30\/20/.test(await porContar()), await porContar());
  await marca('INV-205'); await pg.click('[data-ok="1009"]'); red = false; await pg.click('#listo'); await pg.click('#fs'); await pg.waitForSelector('#fst .err'); ok('Sin internet: lo dice y no se pierde', /Sin internet/.test(await T('#fst')), await T('#fst')); red = true; await pg.click('#fs'); await pg.waitForSelector('#sim #imp'); await pg.waitForTimeout(400); ok('Vuelve el internet: se guarda una vez', await uno("select count(*)::int from audit.dispatch where doc_id='9005'") === 1);

  // 2. En Zoho pero no ha llegado
  await entra(); await foto('audit_3_hoy'); await pg.click('[data-ir="tab:llegadas"]'); await pg.waitForSelector('[data-ll]'); ok('Lista en Compras: 4, con cajas', (await pg.$$('[data-ll]')).length === 4 && /PO-01391/.test(await T('#noll')), await T('#noll')); ok('Compras: no se sale de la pantalla', await ancho()); await foto('audit_4_no_llego');
  const card = po => pg.locator('[data-ll]', { hasText:po }), quedan = async n => { await pg.waitForFunction(k => document.querySelectorAll('[data-ll]').length === k, n); };
  ok('Antes de marcar no está en nuestro stock', await hay(11) === '20', await hay(11));
  await card('PO-01391').locator('[data-ya]').click(); ok('«Ya llegó» pide confirmar', /¿Llegó todo/.test(await card('PO-01391').textContent())); await card('PO-01391').locator('[data-c]').click(); await card('PO-01391').locator('[data-ya]').click(); await card('PO-01391').locator('[data-s]').click(); await quedan(3); ok('Al confirmar entra a nuestro stock', await hay(11) + ' ' + await hay(12) === '24 22', await hay(11) + ' ' + await hay(12));
  await card('PO-01380').locator('[data-ya]').click(); ok('Contado después del Bill: pregunta si ya estaban', /¿Estas cajas ya estaban aquí cuando contaste\?/.test(await card('PO-01380').textContent())); await card('PO-01380').scrollIntoViewIfNeeded(); await foto('audit_5_ya_estaban'); await card('PO-01380').locator('[data-s]').click(); await quedan(2); ok('Ya estaban: no se suma dos veces', await hay(13) === '20', await hay(13));
  await card('PO-01381').locator('[data-ya]').click(); await card('PO-01381').locator('[data-n]').click(); await card('PO-01381').locator('[data-s]').click(); await quedan(1); ok('Llegaron después: se suma', await hay(14) === '23', await hay(14));
  await card('PO-01382').locator('[data-inc]').click(); await pg.waitForFunction(() => document.body.dataset.t === 'recibir'); await pg.waitForTimeout(600); ok('«Llegó incompleto» abre la P.O.', /PO-01382/.test(await T()) && /ITEM 15/.test(await T()), await T());
  await como(`insert into audit.po_recibo(req,po_id,po_number,lineas,at) values(gen_random_uuid(),'p1382','PO-01382','[{"k":"a","item_id":"10015","name":"ITEM 15","pedido":6,"llego":4}]',now())`); await bill('b5', 'B-5', 'PO-09999', { 16:1 }, 0);
  await entra(); await pg.click('[data-ir="tab:llegadas"]'); await quedan(2); ok('Incompleta: sigue con lo que falta', /Llegaron 4 de 6/.test(await card('PO-01382').textContent()) && /Ya llegó lo que faltaba/.test(await card('PO-01382').textContent()) && await hay(15) === '24', await T('#noll')); await foto('audit_7_incompleta');
  await card('PO-01382').locator('[data-ya]').click(); await card('PO-01382').locator('[data-s]').click(); await quedan(1); ok('Llegó lo que faltaba: queda en 6', await hay(15) === '26', await hay(15));
  await card('B-5').locator('[data-inc]').click(); await pg.waitForFunction(() => document.body.dataset.t === 'documento'); await pg.waitForTimeout(500); ok('P.O. que Audit no conoce: abre el Bill', /B-5/.test(await T('#r')), await T());

  // 2b. Fue directo al cliente (caso 18856: 4 salieron de aquí y 6 fueron directo)
  await fact('9006', 'INV-206', { 21:10, 22:1 }, 'FAST WAY'); await rpc('audit_simple', { op:'guardar', p:(await uno("select public.pantalla('9006','{\"21\":4,\"22\":0}')")) }); await bill('b6', 'B-6', 'PO-01391', { 21:6, 22:1 }, 0); await bill('b7', 'B-7', null, { 23:9 }, 0);
  await entra(); await pg.click('[data-ir="tab:llegadas"]'); await quedan(3); ok('Antes: la 206 sale con 2 faltantes', await uno("select public.inf('INV-206')") === '21:10>4, 22:1>0');
  await card('B-6').locator('[data-dir]').scrollIntoViewIfNeeded(); await foto('directo_1_boton'); await card('B-6').locator('[data-dir]').click(); await card('B-6').locator('[data-f]').first().waitFor(); ok('Pregunta la factura y propone la que cuadra', /206 · FAST WAY/.test(await card('B-6').textContent()) && (await card('B-6').locator('[data-f]').count()) === 2, await card('B-6').textContent()); ok('Directo: no se sale de la pantalla', await ancho()); await card('B-6').locator('[data-c]').scrollIntoViewIfNeeded(); await foto('directo_2_factura');
  await card('B-6').locator('[data-f="0"]').click(); await card('B-6').locator('[data-des]').waitFor(); await foto('directo_3_listo'); ok('Anotado: no suma y no es error del jefe', await hay(21) + ' ' + await hay(22) + ' ' + await uno("select public.inf('INV-206')") === '16 20 nada', await hay(21) + ' ' + await uno("select public.inf('INV-206')"));
  await card('B-6').locator('[data-des]').click(); await card('B-6').locator('[data-dir]').waitFor(); ok('Deshacer: vuelve como estaba', await hay(21) + await uno("select public.inf('INV-206')") === '1621:10>4, 22:1>0', await uno("select public.inf('INV-206')"));
  await card('B-6').locator('[data-dir]').click(); await card('B-6').locator('[data-f="0"]').click(); await card('B-6').locator('[data-des]').waitFor();
  await card('B-7').locator('[data-dir]').click(); await card('B-7').locator('[data-f]').waitFor(); ok('Sin factura que cuadre: lo dice', /No encontré una factura/.test(await card('B-7').textContent())); red = false; await card('B-7').locator('[data-f]').click(); await card('B-7').locator('.err').waitFor(); red = true; ok('Sin internet: lo dice y deja probar otra vez', /No se guardó/.test(await card('B-7').textContent()));
  await card('B-7').locator('[data-dir]').click(); await card('B-7').locator('[data-f]').click(); await card('B-7').locator('[data-des]').waitFor(); ok('Se guarda sin factura y no suma', await hay(23) === '20', await hay(23));
  await entra(); await pg.click('[data-ir="tab:llegadas"]'); await quedan(1); ok('Ya no salen en la lista', !/B-6|B-7/.test(await T('#noll')));

  // 3. Productos para contar
  await entra(); await pg.click('[data-ir="tab:contar"]'); await pg.waitForSelector('[data-pc]'); const n0 = (await pg.$$('[data-pc]')).length; ok('Lista para contar', n0 === 4 && /salieron 0 de 3, y según Audit había 20/.test(await T()), n0 + await T()); ok('Contar: no se sale de la pantalla', await ancho()); await foto('audit_6_contar');
  const pc = pg.locator('[data-pc]', { hasText:'ITEM 2' }).first(); await pc.locator('button').click(); ok('Vacío: pide el número', /Escribe cuántas/.test(await pc.textContent())); await pc.locator('input').fill('17'); await pc.locator('button').click(); await pg.waitForSelector('[data-pc] .pos'); ok('Lo contado es ahora nuestro número', await hay(2) === '17' && !/(^| )2hay/.test(await porContar()), await hay(2));
  await pg.click('nav [data-t="mas"]'); ok('También en Más', /Productos para contar/.test(await T()));

  ok('El conteo de PI9 y Zoho no cambian', pi9 === JSON.stringify(await como('select * from pi9.lines order by 1')) && zoho === JSON.stringify(await como('select zoho_id,stock_on_hand from public.pwc_items order by 1')));
  ok('Sin errores en la página', !errs.length, errs.join(' | ')); ok('Sin errores de la base', !rpcMal.length, rpcMal.join(' | '));
  await br.close(); await db.end(); console.log(mal ? `${mal} FALLAS` : 'TODO BIEN'); process.exit(mal ? 1 : 0);
})().catch(e => { console.error('SE CAYÓ', e); process.exit(1); });
