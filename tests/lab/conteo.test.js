// Audit · Conteo oficial: solo lo que hay que contestar, una vez por documento. Central simulada, datos inventados.
// node tests/lab/serve.js "$PWD" 8099 &   luego   node tests/lab/conteo.test.js   (SHOTS=/carpeta guarda capturas)
const { chromium, devices } = require('playwright');
const ok = (n, c, i = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); if (!c) process.exitCode = 1; };
const C1 = '2026-12-23T20:09:00Z', AJ = '2026-12-29T19:05:00Z', BI = '2026-12-29T23:50:00Z';
let id = 1; const mv = (kind, number, delta, t, x = {}) => ({ event_id:id++, kind, number, party:'PROVEEDOR', delta, t, contado_desde:C1, contado_hasta:C1, final:'despues', sugerido:'despues', respuesta:null, bayonne:false, ...x });
const q = { final:null, sugerido:'dudoso' }, prod = (name, contado, movs) => ({ item_ref:name, name, contado, zoho_corte:11, zoho_comparable:11, diferencia:contado - 11, movs });
const datos = aplicado => { id = 1; const aj = d => aplicado ? [mv('adj', 'PI9-1', d, AJ, { party:'Physical inventory count' })] : [];
  const P = [prod('MINT <250>', 13, [...aj(2), mv('bill', 'B-77', 2, BI, { ...q, po:'PO-0777', doc_id:'b' }), mv('inv', 'INV-900', -2, '2026-12-29T23:45:00Z', { party:'TIENDA' })]), prod('GRAPE 250', 16, [...aj(1), mv('bill', 'B-77', 1, BI, { ...q, po:'PO-0777', doc_id:'b' })]),
    prod('KIT 1', 252, [...aj(-10), mv('inv', 'INV-901', -5, '2026-12-29T23:55:00Z', { ...q, party:'TIENDA', doc_id:'i' })]), ...Array.from({ length:40 }, (_, i) => prod('ITEM ' + i, 11, [mv('inv', 'INV-8' + i, -1, '2026-12-22T15:00:00Z', { final:'antes' })])), prod('DE BAYONNE', 5, [mv('inv', 'INV-902', -2, AJ, { final:'antes', bayonne:true })])];
  return { campana:{ id:'c', name:'Conteo oficial', mode:'official', status:'open' }, productos:P, pendientes:3, por_facturar:[{ name:'HOSE X', diferencia:-1, pendiente:2, ordenes:'SO-1' }] }; };
(async () => {
  const br = await chromium.launch(), errs = [], S = { x:datos(true), resp:[], falla:false };
  const cx = await br.newContext({ ...devices['Galaxy S9+'] }), pg = await cx.newPage(); pg.on('pageerror', e => errs.push(e.message)); pg.setDefaultTimeout(8000);
  await pg.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async r => { const rq = r.request(), p = new URL(rq.url()).pathname, j = (b, s = 200) => r.fulfill({ status:s, contentType:'application/json', headers:{ 'access-control-allow-origin':'*' }, body:JSON.stringify(b) });
    if (p === '/rest/v1/rpc/audit_read') return j(rq.postDataJSON().op === 'despachos' ? [] : { ultima:{ fin:new Date().toISOString() }, alertas:1, documentos:1 });
    if (p === '/rest/v1/rpc/audit_conteo') return j(S.x);
    if (p === '/rest/v1/rpc/audit_cuadre') { const b = rq.postDataJSON(); if (b.op !== 'responder') return j({ estado:'sin_conteo' }); if (S.falla) return j({ message:'sin red' }, 500); S.resp.push(b.p);
      for (const y of S.x.productos) for (const m of y.movs) if (b.p.event_ids.includes(m.event_id)) { m.respuesta = b.p.cuando; m.final = b.p.cuando; } return j({ ok:true }); }
    return j(null); });
  const T = async s => (await pg.textContent(s)).replace(/\s+/g, ' ').trim(), foto = async (n, full = true) => { if (process.env.SHOTS) await pg.screenshot({ path:`${process.env.SHOTS}/${n}.png`, fullPage:full }); };
  const entra = async () => { await pg.goto('about:blank'); await pg.goto('http://localhost:8099/audit/'); await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:conteo"]'); }, abre = async () => { await entra(); await pg.waitForSelector('#ccab .t'); }, N = () => pg.$$eval('#cpq > [data-pq]', x => x.length);
  await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access:'tok-o', exp:9e9 })));
  await pg.goto('about:blank'); await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('[data-a="conteo:"]'); ok('Hoy: cuenta preguntas, no movimientos', /Conteo: 2 preguntas cortas/.test(await T('[data-a="conteo:"]')), await T('[data-a="conteo:"]'));
  await pg.click('[data-a="conteo:"]'); await pg.waitForSelector('#ccab .t');
  let x = await T('#r'); ok('2 preguntas, una por documento', await N() === 2 && /2 preguntas para ti/.test(x), x.slice(0, 300)); ok('Dice que el jefe aplicó el conteo', /El jefe ya aplicó el conteo en Zoho \(/.test(x));
  ok('Bill: junta los 2 productos y dice la P.O.', /ya estaban aquí\?.*MINT <250>.*Contaste 13.*GRAPE 250.*PO-0777 · Bill B-77/.test(x), x); ok('Factura: otra pregunta', /ya se habían ido\?.*KIT 1.*Factura 901/.test(x));
  ok('No pregunta por el ajuste del jefe', !/PI9-1/.test(x)); ok('Ya aplicado: no sale el aviso de órdenes sin factura', !/HOSE X/.test(x)); ok('La lista larga está cerrada', !/ITEM 5/.test(x)); await foto('1_preguntas');
  ok('Nada se sale del ancho', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await pg.click('[data-pq="0"] [data-lu]'); ok('Dejar para después: queda 1 y no se guarda nada', await N() === 1 && /1 pregunta para ti/.test(await T('#ccab')) && /Dejadas para después \(1\)/.test(await T('#cpq')) && !S.resp.length); await foto('2_despues');
  await abre(); ok('Sigue para después al volver a entrar', await N() === 1);
  await pg.click('#cpq details summary'); await pg.click('#cpq details [data-lu]'); ok('Volver a preguntarme', await N() === 2);
  S.falla = true; await pg.click('[data-pq="0"] [data-r="despues"]'); await pg.waitForSelector('[data-pq="0"] .err'); ok('Sin red: lo dice y deja contestar otra vez', !(await pg.$('[data-pq="0"] [data-r]:disabled'))); S.falla = false;
  await pg.click('[data-pq="0"] [data-r="despues"]'); await pg.waitForSelector('#cdes'); ok('Una respuesta para los 2 productos', S.resp[0].event_ids.length === 2 && S.resp[0].cuando === 'despues' && await N() === 1, JSON.stringify(S.resp));
  await pg.click('#cdes'); await pg.waitForFunction(() => document.querySelectorAll('#cpq > [data-pq]').length === 2); ok('Deshacer', S.resp[1].cuando === null);
  await pg.click('[data-pq="0"] [data-uno]'); await pg.waitForSelector('[data-sep] [data-pq]'); ok('No es igual para todas: una por producto', (await pg.$$('[data-sep] [data-pq]')).length === 2);
  await pg.click('[data-sep] [data-pq="0"] [data-r="antes"]'); await pg.waitForSelector('#cdes'); ok('Guarda solo ese producto', S.resp[2].event_ids.length === 1 && S.resp[2].cuando === 'antes'); ok('El otro se sigue preguntando', await N() === 2);
  await pg.click('[data-pq="0"] [data-r="despues"]'); await pg.waitForFunction(() => document.querySelectorAll('#cpq > [data-pq]').length === 1); await pg.click('[data-pq="0"] [data-r="despues"]'); await pg.waitForFunction(() => /No tienes que contestar nada/.test(document.querySelector('#ccab').textContent)); ok('Al final: nada que contestar', await N() === 0); await foto('3_listo');
  await pg.click('#ctodo > summary'); await pg.waitForSelector('#cl .card'); ok('Lista: 20 y el resto buscando', (await pg.$$('#cl .card')).length === 20 && /24 productos más/.test(await T('#cl')), await T('#cl'));
  await pg.fill('#cq', 'mint'); x = await T('#cl'); ok('Buscar un producto; el ajuste explicado y sin botón', /MINT <250>.*El jefe aplicó el conteo.*Sumó 2\. No hay que contestar nada/.test(x) && (await pg.$$('#cl [data-ev]')).length === 2, x); await foto('4_lista');
  await pg.click('#cl [data-ev]'); await pg.waitForSelector('#cdes'); ok('Cambiar una respuesta, y la búsqueda sigue abierta', S.resp.at(-1).cuando === 'despues' && await pg.inputValue('#cq') === 'mint' && (await pg.$$('#cl .card')).length === 1, JSON.stringify(S.resp.at(-1)));
  await pg.fill('#cq', 'bayonne'); ok('Bayonne: sin botón', /No salieron de tu estante/.test(await T('#cl')) && !(await pg.$('#cl [data-ev]')));
  S.x = datos(false); await abre(); x = await T('#r'); ok('Antes de aplicar: sí avisa de órdenes sin factura', /1 producto está en órdenes sin factura/.test(x) && !/El jefe ya aplicó/.test(x), x.slice(0, 300));
  S.x = { campana:null }; await entra(); await pg.waitForSelector('#r .help'); ok('Sin conteo', /Todavía no hay ningún conteo/.test(await T('#r')));
  ok('Sin errores de página', !errs.length, errs.join(' | ')); await br.close();
})().catch(e => { console.error(e); process.exit(1); });
