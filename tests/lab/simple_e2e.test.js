// Audit simple, de punta a punta: la página REAL contra una copia LOCAL de la base (Postgres), con datos inventados.
// Nunca usa Supabase ni Zoho. Prepara la base "e2e" (ver README) y luego:
//   node tests/lab/serve.js "$PWD" 8099 &   NODE_PATH=<carpeta con pg y pdfjs-dist> node tests/lab/simple_e2e.test.js
const { chromium, devices } = require('playwright'); const fs = require('fs'), path = require('path');
const { Pool } = require('pg'); const db = new Pool({ host:'localhost', user:'postgres', password:process.env.PGPASSWORD || 'lab', database:process.env.LAB_DB || 'e2e' });
const PJ = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'build'), OUT = process.env.FOTOS || '';
const UID = '00000000-0000-0000-0000-000000000001', URLS = 'https://atjrwishikmvbjnvwnrs.supabase.co';
let mal = 0; const ok = (n, c, i = '') => { if (!c) mal++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
const q = async (s, v) => (await db.query(s, v)).rows, uno = async (s, v) => { const r = (await q(s, v))[0]; return r && Object.values(r)[0]; };
// Un RPC como lo hace Supabase: con el permiso "authenticated" y la persona de la sesión.
async function rpc(fn, args) {
  const c = await db.connect();
  try { await c.query('begin'); await c.query('select set_config($1,$2,true)', ['lab.uid', UID]); await c.query('set local role authenticated');
    const k = Object.keys(args), r = await c.query(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')}) r`, k.map(x => typeof args[x] === 'object' && args[x] !== null ? JSON.stringify(args[x]) : args[x]));
    await c.query('commit'); return [200, r.rows[0].r]; } catch (e) { await c.query('rollback'); return [400, { message:e.message }]; } finally { c.release(); }
}
const fact = async (id, num, lin, o = {}) => { const c = await db.connect(); try { await c.query('select set_config($1,$2,false)', ['lab.uid', UID]);
  await c.query('select public.fact($1,$2,$3,$4,public.li($5),$6,$7)', [id, num, o.so || null, o.creado || new Date(Date.now() - 36e5), JSON.stringify(lin), o.st || 'sent', o.mod || new Date(Date.now() - 18e5)]); if (o.party) await c.query('update audit.docs set party=$1 where doc_id=$2', [o.party, id]); } finally { c.release(); } };
const ult = d => uno('select public.ult($1)', [d]), marcas = d => uno('select count(*)::int from audit.dispatch where kind=$1 and doc_id=$2', ['inv', d]);

(async () => {
  const br = await chromium.launch(), errs = [], rpcMal = [];
  // Invoice inventado con el mismo acomodo que el de Zoho (número, foto, descripción, Qty, Rate, Amount).
  const pdf = async (num, L) => { const p = await br.newPage(), pp = 12, H = []; for (let a = 0; a < L.length; a += pp) { const y0 = a ? 80 : 250;
      H.push(`<div class="p"><b style="left:380pt;top:60pt;font-size:16pt">COMMERCIAL INVOICE</b><i style="left:500pt;top:90pt"># ${num}</i>${L.slice(a, a + pp).map((l, i) => `<i style="left:52pt;top:${y0 + i * 42}pt">${l.pos}</i><i style="left:149pt;top:${y0 + i * 42}pt">${l.name} HOOKAH 6/CASE</i><i style="right:${612 - 448}pt;top:${y0 + i * 42}pt">${Number(l.qty).toFixed(2)}</i><i style="right:${612 - 508}pt;top:${y0 + i * 42}pt">10.00</i><i style="right:${612 - 579}pt;top:${y0 + i * 42}pt">1,0${10 + i}.00</i>`).join('')}</div>`); }
    await p.setContent(`<style>@page{size:612pt 792pt;margin:0}body{margin:0;font:8.5pt Arial}.p{position:relative;width:612pt;height:791pt;break-after:page}.p>*{position:absolute;font-style:normal;white-space:nowrap}</style>${H.join('')}`); const b = await p.pdf({ width:'8.5in', height:'11in', printBackground:true }); await p.close(); return b; };
  let red = true, lento = 0, zoho = 200;
  const tel = async dev => { const cx = await br.newContext({ ...devices[dev || 'Galaxy S9+'], ...(dev ? {} : {}) }); const pg = await cx.newPage();
    pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));
    await pg.route('https://cdn.jsdelivr.net/npm/pdfjs-dist**', r => r.fulfill({ contentType:'text/javascript', headers:{ 'access-control-allow-origin':'*' }, body:fs.readFileSync(path.join(PJ, r.request().url().split('/').pop())) }));
    await pg.route(URLS + '/**', async r => { if (!red) return r.abort('internetdisconnected'); const rq = r.request(), p = new URL(rq.url()).pathname, cab = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'*' };
      if (rq.method() === 'OPTIONS') return r.fulfill({ status:200, headers:cab });
      const j = (s, b) => r.fulfill({ status:s, contentType:'application/json', headers:cab, body:JSON.stringify(b) });
      if (p.startsWith('/rest/v1/rpc/')) { const fn = p.split('/').pop(), b = rq.postDataJSON(); if (lento && fn === 'audit_simple' && b.op !== 'ver') await new Promise(z => setTimeout(z, lento)); const [s, x] = await rpc(fn, b); if (s !== 200) rpcMal.push(`${fn} ${b.op || ''}: ${x.message}`); return j(s, x); }
      if (p.endsWith('/audit-zoho-pdf')) { if (zoho !== 200) return j(zoho, { error:'Zoho está ocupado. Prueba en un minuto.' }); const id = rq.postDataJSON().doc_id; const L = await q("select pos,name,qty from audit.doc_lines where kind='inv' and doc_id=$1 order by pos", [id]);
        return r.fulfill({ status:200, contentType:'application/pdf', headers:cab, body:await pdf(await uno('select number from audit.docs where doc_id=$1', [id]), L) }); }
      return j(200, []); });
    await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(() => { localStorage.setItem('audit.session', JSON.stringify({ access:'tok', exp:9e9 })); window.print = () => {}; });
    await pg.addInitScript(() => { window.print = () => { window.impreso = (window.impreso || 0) + 1; }; }); await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop'); return pg; };
  const T = async (pg, s = '#m') => (await pg.textContent(s)).replace(/\s+/g, ' '), foto = async (pg, n) => { if (OUT) await pg.screenshot({ path:`${OUT}/${n}.png` }); };
  const orden = async (pg, n) => { await pg.click('nav [data-t="lista"]'); await pg.waitForSelector('#r .gt'); if (!(await pg.$(`[data-ir="doc:${n}"]`))) { await pg.click('nav [data-t="documento"]'); await pg.fill('#q', n); await pg.click('#b'); } else await pg.click(`[data-ir="doc:${n}"]`); await pg.waitForSelector('#sim .card'); };
  const toca = async (pg, nombre) => { await pg.click(`[data-it]:has-text("${nombre}")`); await pg.waitForSelector('#h1'); };
  const fin = async (pg, b = '#fs') => { await pg.click('#listo'); await pg.waitForSelector(b); };
  const hecho = pg => pg.waitForSelector('#sim #imp');

  // ---- Datos inventados ----
  await fact('8001', 'INV-101', { 1:5, 2:3 }, { party:'TIENDA UNO' }); await fact('8002', 'INV-102', { 1:5, 2:3, 3:2, 4:1 }, { party:'TIENDA DOS' });
  await fact('8003', 'INV-103', { 5:5, 6:2 }, { party:'TIENDA TRES' }); await fact('8004', 'INV-104', { 7:4 }, { party:'TIENDA CUATRO', st:'draft' });
  await fact('8005', 'INV-105', Object.fromEntries([...Array(30)].map((_, i) => [i + 11, 2])), { party:'TIENDA GRANDE' });
  await fact('8006', 'INV-106', { 8:3 }, { party:'TIENDA RED' }); await fact('8007', 'INV-107', { 9:3 }, { party:'TIENDA CARBON' }); await fact('8008', 'INV-108', { 10:3 }, { party:'TIENDA DOBLE' });
  await db.query("select set_config('lab.uid',$1,false)", [UID]);
  await db.query("select audit_sync('ingest',jsonb_build_object('kind','bill','doc',jsonb_build_object('id','b9','number','B-9','status','open','party','PROVEEDOR','date',current_date,'refs','PO-09','created',now(),'modified',now()),'lines',li('{\"9\":3}')))");
  const conteo0 = JSON.stringify(await q('select * from pi9.lines order by 1')), zoho0 = JSON.stringify(await q('select zoho_id,stock_on_hand from public.pwc_items order by 1'));

  await db.query("insert into audit.entrega(kind,doc_id,number,city,state) values ('inv','8001','INV-101','BRONX','New York'),('inv','8002','INV-102','',''),('inv','8003','INV-103','Memphis','Tennessee')");
  const pg = await tel(); pg.setDefaultTimeout(8000); globalThis.PG = pg; let t = await T(pg);
  ok('Hoy: menú de 4 y por preparar', (await pg.$$('nav [data-t]')).length === 4 && /Por preparar/.test(t) && /TIENDA UNO/.test(t), t.slice(0, 300)); await foto(pg, '1_hoy');
  ok('Hoy: no se sale de la pantalla a los lados', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  ok('Entrega: ciudad y estado en Hoy', /TIENDA UNO\s*📍\s*Bronx, NY/.test(t) && /TIENDA DOS\s*Sin ciudad en Zoho/.test(t) && !/TIENDA RED\s*(📍|Sin)/.test(t), t.slice(0, 400));
  await pg.click('nav [data-t="lista"]'); await pg.waitForSelector('#r .gt'); ok('Entrega: también en Órdenes', /Bronx, NY/.test(await T(pg))); await foto(pg, 'lug_1'); await orden(pg, 'INV-101'); ok('Entrega: también dentro de la orden', /Bronx, NY/.test(await T(pg, '#r')));  await foto(pg, 'lug_2');
  // 1. Completa
  await orden(pg, 'INV-101'); await foto(pg, '2_factura'); await pg.click('#mar'); await fin(pg); ok('Completa: antes de terminar enseña lo que no tocó', /2 productos completos/.test(await T(pg))); await pg.click('#fs'); await hecho(pg);
  ok('Completa guardada', await ult('8001') === 'completo 1=5,2=3', await ult('8001'));
  // 2. Faltante, otra cantidad, cambio, agregado
  await orden(pg, 'INV-102'); await pg.click('#mar'); await toca(pg, 'ITEM 1'); await foto(pg, '3_opciones'); await pg.click('#h1');
  await toca(pg, 'ITEM 2'); await pg.click('#h2'); await pg.fill('#hq', '2'); await pg.click('#hok');
  await toca(pg, 'ITEM 3'); await pg.click('#h3'); await pg.fill('#hb', 'ITEM 45'); await pg.click('#hres .opt'); await pg.click('#hok');
  await pg.click('#mas1'); await pg.fill('#hb', 'ITEM 46'); await pg.click('#hres .opt'); await pg.fill('#hq', '4'); await pg.click('#hok'); await foto(pg, '4_marcar');
  await pg.reload(); await pg.waitForSelector('.stop'); await orden(pg, 'INV-102'); await pg.click('#mar'); await pg.waitForSelector('#listo');
  ok('Se cierra la app a medias: sigue donde se quedó', /Seguir · 4 cambios/.test(await T(pg, '#listo')), await T(pg, '#listo'));
  await fin(pg, '#fi'); await foto(pg, '5_revisar'); await pg.click('#fi'); await pg.waitForSelector('#hojas img', { timeout:20000 });
  ok('Faltó, otra cantidad y cambio', await ult('8002') === 'cambio 1=0,2=2,3=0>ITEM 45x2,4=1', await ult('8002'));
  ok('Agregado guardado una vez', await uno("select count(*)::int from audit.extras where number='INV-102' and qty=4") === 1);
  ok('Informe del jefe', await uno("select public.inf('INV-102')") === '1:5>0, 2:3>2, 3:2>0, 45:0>2, 46:0>4', await uno("select public.inf('INV-102')"));
  await pg.click('#pr'); await pg.waitForFunction(() => window.impreso === 1); ok('Imprimir abre la impresora', true);
  // WhatsApp: con «compartir» del teléfono, si él cancela, y sin «compartir» (lo descarga).
  const comparte = async (pg, modo) => { await pg.evaluate(m => { window.comp = null; navigator.canShare = () => m !== 'no'; navigator.share = async o => { if (m === 'cancela') throw new DOMException('x', 'AbortError'); const b = new Uint8Array(await o.files[0].arrayBuffer()); let s = ''; b.forEach(c => { s += String.fromCharCode(c); }); window.comp = { n:o.files[0].name, t:o.files[0].type, solo:Object.keys(o).join(), b:btoa(s) }; }; }, modo); await pg.click('#ws'); };
  const pdfOk = async (pg, foto) => { await pg.waitForFunction(() => window.comp); const c = await pg.evaluate(() => window.comp), b = Buffer.from(c.b, 'base64'); fs.writeFileSync('/tmp/wa.pdf', b); if (OUT) fs.writeFileSync(`${OUT}/${foto}.pdf`, b); return c; };
  await comparte(pg, 'si'); { const c = await pdfOk(pg, 'wa_terminada'); ok('WhatsApp: comparte un PDF con el número', /INV-102|102 missing items\.pdf$/.test(c.n) && c.t === 'application/pdf' && c.solo === 'files', c.n); }
  await comparte(pg, 'cancela'); await pg.waitForTimeout(300); ok('WhatsApp: si cancela no pasa nada', (await T(pg, '#wst')) === '');
  { const dl = pg.waitForEvent('download'); await comparte(pg, 'no'); ok('Sin compartir: lo descarga', /102 missing items\.pdf$/.test((await dl).suggestedFilename())); await pg.waitForSelector('#wst .help'); }
  if (OUT) { const h = await pg.$eval('#hojas img', i => i.src); fs.writeFileSync(`${OUT}/6_invoice.png`, Buffer.from(h.split(',')[1], 'base64')); fs.writeFileSync(`${OUT}/6_impreso.pdf`, await pg.pdf({ preferCSSPageSize:true, width:'8.5in', height:'11in' })); }
  // 3. Corregir y Deshacer
  await pg.click('#vf'); await hecho(pg); await pg.click('#mar'); await toca(pg, 'ITEM 1'); await pg.click('#h0'); await fin(pg); await pg.click('#fs'); await hecho(pg);
  ok('Corregir', await ult('8002') === 'cambio 1=5,2=2,3=0>ITEM 45x2,4=1', await ult('8002')); ok('Corregir no repite lo agregado', await uno("select count(*)::int from audit.extras where number='INV-102' and removed_at is null") === 1);
  await pg.click('#des'); await pg.waitForTimeout(100); ok('Deshacer pide otro toque', await marcas('8002') === 2); await pg.click('#des'); await pg.waitForFunction(() => /ITEM 1: pide 5, salió 0/.test(document.querySelector('#sim')?.textContent || '')); ok('Deshacer vuelve a la anterior', /1=0/.test(await ult('8002')));
  // 4. En espera → Ya llegó
  await orden(pg, 'INV-103'); await pg.click('#mar'); await toca(pg, 'ITEM 5'); await pg.click('#h4'); await pg.fill('#hq', '9'); await pg.click('#hok'); ok('No deja esperar más de lo que pide', /entre 1 y 5/.test(await T(pg, '#hst')));
  await pg.fill('#hq', '3'); await pg.click('#hok'); await fin(pg, '#espera'); ok('Con algo por llegar no ofrece imprimir', !(await pg.$('#fi'))); await pg.click('#espera'); await pg.waitForSelector('#lleg'); await foto(pg, '7_espera');
  ok('En espera: sin marca', await ult('8003') == null); await pg.click('nav [data-t="lista"]'); await pg.waitForSelector('text=Esperando mercancía'); await pg.waitForSelector('text=falta: ITEM 5'); ok('Órdenes dice qué falta', true); await foto(pg, '8_ordenes');
  await orden(pg, 'INV-103'); await pg.click('#wa'); await pg.waitForSelector('#hojas img', { timeout:20000 }); await foto(pg, 'wa_espera'); await comparte(pg, 'si'); await pdfOk(pg, 'wa_espera'); ok('WhatsApp en espera: no marca nada', await ult('8003') == null && await uno("select estado from audit.prep where number='INV-103'") === 'esperando');
  if (OUT) { const h = await pg.$eval('#hojas img', i => i.src); fs.writeFileSync(`${OUT}/wa_espera_hoja.png`, Buffer.from(h.split(',')[1], 'base64')); }
  await q("update audit.doc_lines set qty=qty+1 where kind='inv' and doc_id='8003' and item_id='1005'"); await pg.click('#vf'); await pg.waitForSelector('#wa'); await pg.click('#wa'); await pg.waitForSelector('#ot'); ok('Si el jefe cambió la factura, no la manda', /cambió esta factura/.test(await T(pg)));
  await q("update audit.doc_lines set qty=qty-1 where kind='inv' and doc_id='8003' and item_id='1005'"); await pg.click('#vf');
  await orden(pg, 'INV-103'); await pg.click('#lleg'); await pg.waitForSelector('#fs'); await pg.click('#fs'); await hecho(pg); ok('Ya llegó: sale completa', await ult('8003') === 'completo 5=5,6=2', await ult('8003'));
  await pg.click('#des'); await pg.click('#des'); await pg.waitForSelector('#asi'); ok('Deshacer devuelve la espera', await ult('8003') == null);
  // 5. Enviar así
  await pg.click('#asi'); await pg.waitForSelector('[data-md]'); await pg.click('#fs'); ok('Enviar así: obliga a elegir', /elige qué pasa/.test(await T(pg, '#fst')) && await marcas('8003') === 0);
  await pg.click('[data-md="despues"]'); await foto(pg, '9_enviar_asi'); await pg.click('#fi'); await pg.waitForSelector('#hojas img', { timeout:20000 }); ok('Se manda después', await ult('8003') === 'falto 5=2,6=2' && await uno("select public.inf('INV-103')") === 'nada', await ult('8003'));
  await pg.click('#vf'); await pg.waitForSelector('#rsal'); await pg.click('#rsal'); await pg.click('#rsal'); await pg.waitForFunction(() => !document.querySelector('#rsal') && document.querySelector('#imp')); ok('Ya salió lo que faltaba', await ult('8003') === 'completo 5=5,6=2', await ult('8003'));
  await pg.click('#des'); await pg.click('#des'); await pg.waitForSelector('#rnova'); await pg.click('#rnova'); await pg.click('#rnova'); await pg.waitForFunction(() => !document.querySelector('#rnova') && document.querySelector('#imp')); ok('Al final no se manda: va al informe', await uno("select public.inf('INV-103')") === '5:5>2', await uno("select public.inf('INV-103')"));
  // 6. Draft → factura → borrada y rehecha
  await orden(pg, 'INV-104'); ok('Draft avisado', /Draft|draft/i.test(await T(pg))); await pg.click('#mar'); await toca(pg, 'ITEM 7'); await pg.click('#h4'); await pg.fill('#hq', '1'); await pg.click('#hok'); await fin(pg, '#espera');
  await fact('8004', 'INV-104', { 7:4 }, { party:'TIENDA CUATRO', mod:new Date() }); await pg.click('#espera'); await pg.waitForSelector('#fst .err'); ok('Zoho cambió mientras marcaba: avisa y no guarda', /cambió esta factura/.test(await T(pg, '#fst')) && await uno("select count(*)::int from audit.prep where number='INV-104'") === 0);
  await orden(pg, 'INV-104'); await pg.click('#mar'); await toca(pg, 'ITEM 7'); await pg.click('#h4'); await pg.fill('#hq', '1'); await pg.click('#hok'); await fin(pg, '#espera'); await pg.click('#espera'); await pg.waitForSelector('#lleg');
  await db.query("update audit.docs set status='deleted' where doc_id='8004'"); await fact('8104', 'INV-104', { 7:4 }, { party:'TIENDA CUATRO', creado:new Date(), mod:new Date() });
  await orden(pg, 'INV-104'); await pg.waitForSelector('#lleg'); ok('Borrada y rehecha: sigue en espera', true); await pg.click('#lleg'); await pg.waitForSelector('#fs'); await pg.click('#fs'); await hecho(pg); ok('La marca queda en la nueva', await ult('8104') === 'completo 7=4' && await marcas('8004') === 0);
  // 7. Invoice de varias páginas, y Zoho ocupado
  await orden(pg, 'INV-105'); await pg.click('#mar'); await pg.waitForSelector('#mq'); await pg.fill('#mq', 'item 40'); await toca(pg, 'ITEM 40'); await pg.click('#h1'); zoho = 502; await fin(pg, '#fi'); await pg.click('#fi'); await pg.waitForSelector('#ot'); ok('Zoho ocupado: la marca ya está guardada', /Zoho está ocupado/.test(await T(pg)) && /40=0/.test(await ult('8005')));
  zoho = 200; await pg.click('#ot'); await pg.waitForFunction(() => document.querySelectorAll('#hojas img').length === 3, null, { timeout:20000 }); ok('30 productos en 3 páginas', true); if (OUT) { const h = await pg.$$eval('#hojas img', i => i.at(-1).src); fs.writeFileSync(`${OUT}/6b_ultima.png`, Buffer.from(h.split(',')[1], 'base64')); }
  // 8. Sin internet y doble toque
  await orden(pg, 'INV-106'); await pg.click('#mar'); await toca(pg, 'ITEM 8'); await pg.click('#h1'); await fin(pg); red = false; await pg.click('#fs'); await pg.waitForSelector('#fst .err'); ok('Sin internet: avisa y no pierde nada', /Sin internet/.test(await T(pg, '#fst')) && await marcas('8006') === 0);
  red = true; lento = 700; await pg.evaluate(() => { const b = document.querySelector('#fs'); b.click(); b.click(); b.click(); }); await hecho(pg); ok('Vuelve la señal y toca 3 veces: una marca', await marcas('8006') === 1 && await ult('8006') === 'falto 8=0');
  // La respuesta se pierde después de guardar: tocar otra vez no la repite
  await orden(pg, 'INV-108'); await pg.click('#mar'); await toca(pg, 'ITEM 10'); await pg.click('#h1'); await fin(pg); lento = 0; let corta = true;
  await pg.route(URLS + '/rest/v1/rpc/audit_simple', async r => { const b = r.request().postDataJSON(); if (corta && b.op === 'guardar') { corta = false; await rpc('audit_simple', b); return r.abort('connectionreset'); } return r.fallback(); });
  await pg.click('#fs'); await pg.waitForSelector('#fst .err'); await pg.click('#fs'); await hecho(pg); ok('Se corta justo después de guardar: una sola marca', await marcas('8008') === 1);
  // 9. Envío directo del proveedor
  await orden(pg, 'INV-107'); await pg.click('#mar'); await toca(pg, 'ITEM 9'); await pg.click('#h1'); await fin(pg); await pg.click('#fs'); ok('Directo: pregunta antes de guardar', /envío directo/.test(await T(pg, '#fst'))); await pg.click('[data-dr="si"]'); await pg.click('#fs'); await hecho(pg); ok('Directo: no es error', await uno("select public.inf('INV-107')") === 'nada' && await uno("select estado from audit.directo where inv_number='INV-107'") === 'si');
  // 10. Dos teléfonos a la vez
  await fact('8009', 'INV-109', { 12:3, 13:1 }, { party:'TIENDA DOS TEL' }); const p2 = await tel('Galaxy S5'); for (const p of [pg, p2]) { await orden(p, 'INV-109'); await p.click('#mar'); await p.waitForSelector('#listo'); } await toca(p2, 'ITEM 12'); await p2.click('#h1'); await fin(pg); await fin(p2); lento = 300; await Promise.all([pg.click('#fs'), p2.click('#fs')]); lento = 0;
  await pg.waitForTimeout(1500); const e1 = await pg.$('#fst .err'), e2 = await p2.$('#fst .err'); ok('Dos teléfonos: guarda uno y avisa al otro', await marcas('8009') === 1 && !!e1 !== !!e2, `${await marcas('8009')} ${!!e1} ${!!e2}`); ok('Teléfono chico: nada se sale', await p2.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // 11. Lo que Audit hizo solo
  await fact('8010', 'INV-110', { 14:3 }, { party:'TIENDA SOLA' }); await db.query("insert into audit.dispatch(kind,doc_id,number,estado,nota,lineas,zoho_modified_al_marcar,marked_at) select 'inv',doc_id,number,'completo','Cuadra con papel leído con IA (Audit lo revisó solo)','[{\"item_id\":\"10014\",\"name\":\"ITEM 14\",\"facturado\":3,\"salio\":3}]',zoho_modified,now() from audit.docs where doc_id='8010'");
  await pg.click('nav [data-t="mas"]'); await foto(pg, '10_mas'); await pg.click('[data-ir="tab:hecho"]'); await pg.waitForSelector('text=TIENDA SOLA'); await foto(pg, '11_hecho'); ok('Hecho solo: dice por qué', /Por qué:.*papel leído con IA/.test(await T(pg))); await pg.click('[data-doc="8010"]'); await pg.click('[data-doc="8010"]'); await pg.waitForSelector('text=Deshecha.'); ok('Hecho solo: Deshacer', await marcas('8010') === 0);
  // 11b. Se trajo de Bayonne: en espera, llega, 2 de 5 son de Bayonne; se corrige, se deshace, y sale en el conteo sin preguntar
  await db.query("insert into pi9.members(user_id,display_name,role) values ($1,'Titular','owner') on conflict do nothing", [UID]); await db.query("insert into pi9.items(item_ref,zoho_id,sku,name,kind,count_unit,source) select 'B15',zoho_id,sku,name,'eligible','MC','x' from public.pwc_items where zoho_id='10015' on conflict do nothing");
  await db.query('update public.pwc_items set synced_at=$1', [new Date(Date.now() - 36e5)]); await db.query("select pi9('open','{\"name\":\"Lab\",\"mode\":\"official\"}')");
  await fact('8011', 'INV-111', { 15:5, 16:1 }, { party:'TIENDA BAYONNE' }); const bay = () => uno("select string_agg(item_id||'='||qty,',') from audit.bayonne where number='INV-111'");
  await orden(pg, 'INV-111'); await pg.click('#mar'); await toca(pg, 'ITEM 15'); await pg.click('#h4'); await pg.fill('#hq', '5'); await pg.click('#hok'); await fin(pg, '#espera'); await pg.click('#espera'); await pg.waitForSelector('#lleg');
  await pg.click('#lleg'); await pg.waitForSelector('#volver'); await pg.click('#volver'); await toca(pg, 'ITEM 15'); await foto(pg, 'bay_1'); await pg.click('#h5'); await pg.fill('#hq', '9'); await pg.click('#hok'); ok('Bayonne: no más de lo que salió', /No pueden ser más/.test(await T(pg, '#hst')));
  await pg.fill('#hq', '2'); await foto(pg, 'bay_2'); await pg.click('#hok'); await foto(pg, 'bay_3'); await fin(pg, '#fi'); ok('Bayonne: se ve antes de terminar', /Salió 5 · 2 de Bayonne/.test(await T(pg)), await T(pg)); await foto(pg, 'bay_4');
  await pg.click('#fi'); await pg.waitForSelector('#hojas img', { timeout:20000 }); if (OUT) fs.writeFileSync(`${OUT}/bay_hoja.png`, Buffer.from((await pg.$eval('#hojas img', i => i.src)).split(',')[1], 'base64'));
  ok('Bayonne: sale completa, sin error para el jefe', await ult('8011') === 'completo 15=5,16=1' && await bay() === '10015=2' && await uno("select public.inf('INV-111')") === 'nada', `${await ult('8011')} ${await bay()}`);
  await pg.click('#vf'); await hecho(pg); await foto(pg, 'bay_5'); ok('Bayonne: se ve en la factura', /2 de Bayonne/.test(await T(pg, '#sim')));
  await pg.click('#mar'); await pg.waitForSelector('#listo'); ok('Bayonne: Corregir lo recuerda', /2 de Bayonne/.test(await T(pg))); await toca(pg, 'ITEM 15'); await pg.click('#h0'); await fin(pg); await pg.click('#fs'); await hecho(pg); ok('Bayonne: se puede quitar', await bay() == null);
  await pg.click('#des'); await pg.click('#des'); await pg.waitForFunction(() => /2 de Bayonne/.test(document.querySelector('#sim')?.textContent || '')); ok('Bayonne: Deshacer lo devuelve', await bay() === '10015=2');
  await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:hecho"]'); await pg.click('[data-v="mias"]'); await pg.waitForSelector('text=TIENDA BAYONNE'); ok('Bayonne: sale en lo hecho', /2 de Bayonne/.test(await T(pg)));
  await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:conteo"]'); await pg.waitForFunction(() => !/Cargando/.test(document.querySelector('#m').textContent)); const cb = await pg.evaluate(() => [...document.querySelectorAll('#r .card')].map(c => c.textContent.replace(/\s+/g, ' ')).find(t => /Bayonne/.test(t)) || ''); ok('Bayonne: el conteo lo explica', /2 de Bayonne/.test(cb), cb || (await T(pg)).slice(0, 300)); if (cb) { await pg.locator('.card:has-text("Bayonne")').first().scrollIntoViewIfNeeded(); await foto(pg, 'bay_6'); }
  // 11c. ✓ por producto para preparar sin papel: se recuerda, avisa lo que falta, sigue en espera y no cambia lo que se guarda
  await fact('8012', 'INV-112', { 17:2, 18:3, 19:4 }, { party:'TIENDA CHECK' }); const ck = n => pg.click(`.ro.ck:has-text("${n}") .tick`), nCk = () => pg.$$eval('.tick.si', b => b.length);
  await orden(pg, 'INV-112'); await pg.click('#mar'); await pg.waitForSelector('.tick'); ok('✓: empieza sin contador', (await T(pg, '#cta')) === ''); await ck('ITEM 17'); await ck('ITEM 18'); await ck('ITEM 18'); ok('✓: se pone y se quita', await nCk() === 1 && /1 de 3/.test(await T(pg, '#cta')), await T(pg, '#cta')); await foto(pg, 'ck_1');
  await toca(pg, 'ITEM 18'); await foto(pg, 'ck_2'); await pg.click('#h0'); ok('✓: también desde el producto', await nCk() === 2);
  await pg.reload(); await pg.waitForSelector('.stop'); await orden(pg, 'INV-112'); await pg.click('#mar'); await pg.waitForSelector('.tick'); ok('✓: se recuerda al cerrar la app', await nCk() === 2);
  await fin(pg); ok('✓: avisa lo que no revisó', /Sin ✓: ITEM 19/.test(await T(pg)), await T(pg)); await foto(pg, 'ck_3'); await pg.click('#volver');
  await toca(pg, 'ITEM 19'); await pg.click('#h4'); await pg.fill('#hq', '4'); await pg.click('#hok'); await foto(pg, 'ck_4'); await fin(pg, '#espera'); await pg.click('#espera'); await pg.waitForSelector('#lleg'); await pg.click('#lleg'); await pg.waitForSelector('#fs'); ok('✓: siguen después de la espera', !/Sin ✓/.test(await T(pg)));
  await pg.click('#volver'); ok('✓: todo revisado', /Los 3 productos están listos/.test(await T(pg, '#cta')) && await nCk() === 3, await T(pg, '#cta')); await fin(pg); await pg.click('#fs'); await hecho(pg);
  ok('✓: no cambia lo que se guarda', await ult('8012') === 'completo 17=2,18=3,19=4', await ult('8012')); await pg.click('#mar'); await pg.waitForSelector('.tick'); ok('✓: al terminar se limpia', await nCk() === 0);
  // 12. Pantallas de antes
  for (const a of ['reporte', 'conteo', 'cuadre', 'ordenes', 'agregados', 'casos', 'alertas', 'producto', 'historia', 'ocultos', 'clasico']) { await pg.click('nav [data-t="mas"]'); await pg.click(`[data-ir="tab:${a}"]`); await pg.waitForFunction(() => !/Cargando/.test(document.querySelector('#m')?.textContent || 'Cargando'), null, { timeout:8000 }).catch(() => {}); await pg.waitForTimeout(150); const x = await T(pg); ok(`Más → ${a} abre`, x.length > 20 && !/undefined|NaN/.test(x), x.slice(0, 150)); const ancho = await pg.evaluate(() => [...document.querySelectorAll('#app *')].filter(e => e.getBoundingClientRect().right > screen.width + 1 && getComputedStyle(e).position !== 'fixed').slice(0, 3).map(e => e.tagName + '.' + e.className + ' ' + e.textContent.slice(0, 40)).join(' | ')); ok(`Más → ${a} cabe en el teléfono`, await pg.evaluate(() => document.documentElement.scrollWidth <= screen.width), ancho); }
  await pg.goBack(); await pg.waitForSelector('#m .lst'); ok('Atrás del teléfono vuelve a Más', true);
  await pg.click('nav [data-t="lista"]'); await pg.click('[data-ir="tab:llegadas"]'); await pg.waitForTimeout(500); ok('Compras (P.O.) abre', await pg.evaluate(() => document.body.dataset.t === 'llegadas'));
  const lap = await tel('Desktop Chrome'); await lap.waitForTimeout(500); await foto(lap, '12_laptop'); await lap.click('nav [data-t="lista"]'); await lap.waitForSelector('.gt'); await orden(lap, 'INV-102'); await foto(lap, '13_laptop_factura'); ok('Laptop: nada se sale', await lap.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  // Copia del invoice con marcas en Drive, con el Apps Script real sobre un Drive simulado.
  { const gas = require('./gas.js').makeGas(fs.readFileSync(path.join(__dirname, '../../pallet/apps-script.gs'), 'utf8'), 'K'), GU = 'https://script.google.com/macros/s/LAB/exec'; let gred = true, corta = 0;
    const F = () => Object.values(gas.files), de = n => F().filter(f => f.name.startsWith(n + ' con marcas')), carpeta = f => { const a = gas.folders[f.parent], b = gas.folders[a.parent]; return `${gas.folders[b.parent].name}/${b.name}/${a.name}`; };
    const mes = new Date().toLocaleString('sv-SE', { timeZone:'America/New_York' }).slice(0, 7), M = gas.Folder(mes, gas.root.id), so = M.createFolder('so 09103'); so.createFolder('invoice'); so.createFolder('videos');
    await db.query("update audit.docs set refs='SO-09103' where doc_id='8003'"); // orden grabada con el número del SO: usa esa carpeta
    const conecta = async g => { await g.route(GU, async r => { const b = r.request().postData(), a = JSON.parse(b).a; if (!gred || (corta && a === 'chunk' && corta--)) return r.abort('internetdisconnected'); return r.fulfill({ contentType:'application/json', headers:{ 'access-control-allow-origin':'*' }, body:JSON.stringify(gas.doPost(b)) }); });
      await g.evaluate(u => { localStorage.setItem('pallet.cfg', JSON.stringify({ u, k:'K' })); localStorage.setItem('pallet.reg', u); }, GU); await g.reload(); await g.waitForSelector('.stop'); };
    const espero = await q("select t.number,t.doc_id from audit.dispatch t where t.kind='inv' and t.id=(select max(id) from audit.dispatch y where y.kind='inv' and y.doc_id=t.doc_id) and coalesce(t.nota,'') not like '%(Audit lo revisó solo)%' and not exists (select 1 from audit.evidence e where e.kind='inv' and e.doc_id=t.doc_id) and not exists (select 1 from audit.prep z where z.number=t.number and z.estado='esperando') and exists (select 1 from audit.docs d where d.kind='inv' and d.doc_id=t.doc_id and d.status not in ('void','deleted'))");
    await conecta(pg); await pg.waitForFunction(() => /Guardado en Drive|Falta guardar/.test(document.querySelector('#cop')?.textContent || '') && !/Guardando/.test(document.querySelector('#cop').textContent), null, { timeout:90000 }); await foto(pg, 'copia_1');
    const T0 = await T(pg, '#cop'); ok('Copia: las ya terminadas se guardan solas al abrir Hoy', espero.length > 5 && espero.every(x => de(x.number.replace('INV-', '')).length === 1) && F().length === espero.length, `${T0} | ${espero.map(x => x.number)} | ${F().map(f => f.name)}`);
    const u = de('101')[0]; ok('Copia: en mes/número/invoice, PDF y marcada para no volver a entrar', carpeta(u) === `${mes}/101/invoice` && u.mime === 'application/pdf' && u.bytes.slice(0, 5).toString() === '%PDF-' && /^Prime Audit ✓/.test(u.desc), carpeta(u) + u.desc);
    ok('Copia: usa la carpeta del SO si ya existe', carpeta(de('103')[0]) === `${mes}/so 09103/invoice`, carpeta(de('103')[0])); ok('Copia: Drive no la ofrece como papel nuevo', gas.doPost(JSON.stringify({ a:'nuevos', key:'K' })).files.length === 0);
    if (OUT) fs.writeFileSync(`${OUT}/copia_102.pdf`, de('102')[0].bytes);
    const n0 = F().length; await pg.reload(); await pg.waitForSelector('.stop'); await pg.waitForTimeout(1500); const otro = await tel(); otro.setDefaultTimeout(8000); await conecta(otro); await otro.waitForFunction(() => /Guardado en Drive/.test(document.querySelector('#cop')?.textContent || '')); ok('Copia: ni otra vez ni otro equipo la repiten', F().length === n0, F().length);
    await fact('8021', 'INV-121', { 11:2, 12:3 }, { party:'TIENDA COPIA' }); await pg.click('nav [data-t="hoy"]'); await pg.waitForSelector('.stop'); gred = false; await orden(pg, 'INV-121'); await pg.click('#mar'); await toca(pg, 'ITEM 12'); await pg.click('#h1'); await fin(pg); await pg.click('#fs'); await hecho(pg);
    await pg.waitForSelector('[data-cop] [data-cre]'); ok('Copia: sin Drive, la marca queda y lo avisa', /Falta guardarla en Drive/.test(await T(pg)) && await ult('8021') === 'falto 11=2,12=0', await T(pg, '[data-cop]')); await foto(pg, 'copia_2');
    gred = true; corta = 1; await pg.click('[data-cre]'); await pg.waitForFunction(() => /✓ Guardada/.test(document.querySelector('[data-cop]')?.textContent || ''), null, { timeout:20000 }); ok('Copia: probar otra vez, con un corte a la mitad, la guarda una vez', de('121').length === 1, de('121').length); await foto(pg, 'copia_3');
    await pg.click('#mar'); await toca(pg, 'ITEM 12'); await pg.click('#h0'); await fin(pg, '#fi'); await pg.click('#fi'); await pg.waitForSelector('#pr'); await pg.waitForFunction(() => /✓ Guardada/.test(document.querySelector('[data-cop]')?.textContent || '')); ok('Copia: al corregir e imprimir guarda la versión nueva', de('121').length === 2, de('121').map(f => f.name)); await foto(pg, 'copia_4');
    await fact('8022', 'INV-122', { 13:2 }, { party:'TIENDA ESPERA' }); await orden(pg, 'INV-122'); await pg.click('#mar'); await toca(pg, 'ITEM 13'); await pg.click('#h4'); await pg.fill('#hq', '1'); await pg.click('#hok'); await fin(pg, '#espera'); await pg.click('#espera'); await pg.waitForSelector('#wa'); await pg.click('#wa'); await pg.waitForSelector('#ws'); await pg.waitForTimeout(800); ok('Copia: en espera no se guarda nada', !de('122').length);
    const sinC = await tel(); await sinC.waitForTimeout(300); await orden(sinC, 'INV-121'); await hecho(sinC); ok('Copia: equipo sin conexión a Drive lo dice', /no está conectado a Drive/.test(await T(sinC, '#sim')), await T(sinC, '#sim')); }
  ok('Conteos de PI9 sin tocar', conteo0 === JSON.stringify(await q('select * from pi9.lines order by 1'))); ok('Existencias de Zoho sin tocar', zoho0 === JSON.stringify(await q('select zoho_id,stock_on_hand from public.pwc_items order by 1')));
  ok('Sin errores en la página', !errs.length, errs.join(' | ')); const raro = rpcMal.filter(x => !/cambió esta factura|otro teléfono/.test(x)); ok('Sin fallos de la base', !raro.length, [...new Set(raro)].join(' | '));
  console.log(mal ? `\n${mal} FALLARON` : '\nTODO PASÓ'); await br.close(); await db.end(); process.exit(mal ? 1 : 0);
})().catch(async e => { if (OUT) await globalThis.PG?.screenshot({ path:`${OUT}/fallo.png` }).catch(() => {}); console.log('FAIL se detuvo:', e.message.slice(0, 1200), e.stack.split('\n').filter(x => /simple_e2e/.test(x)).join('\n')); process.exit(1); });
