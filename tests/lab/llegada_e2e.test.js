// «Llegó sin P.O.», de punta a punta: la página REAL contra una copia LOCAL (Postgres). Datos inventados. Nunca Supabase ni Zoho.
// Prepara la base "lle" (ver README):  node tests/lab/serve.js "$PWD" 8099 &   LAB_DB=lle NODE_PATH=<carpeta con pg> node tests/lab/llegada_e2e.test.js
const { chromium, devices } = require('playwright'), { Pool } = require('pg');
const db = new Pool({ host:'localhost', user:'postgres', password:process.env.PGPASSWORD || 'lab', database:process.env.LAB_DB || 'lle' }), OUT = process.env.FOTOS || '';
const UID = '00000000-0000-0000-0000-000000000001', SB = 'https://atjrwishikmvbjnvwnrs.supabase.co';
let mal = 0; const ok = (n, c, i = '') => { if (!c) mal++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
async function rpc(fn, a) { const c = await db.connect(); try { await c.query('begin'); await c.query('select set_config($1,$2,true)', ['lab.uid', UID]); await c.query('set local role authenticated'); const k = Object.keys(a);
  const r = await c.query(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')}) r`, k.map(x => typeof a[x] === 'object' && a[x] && x !== 'items' ? JSON.stringify(a[x]) : a[x])); await c.query('commit'); return [200, r.rows[0].r]; } catch (e) { await c.query('rollback'); return [400, { message:e.message }]; } finally { c.release(); } }
const q = async (s, p) => { const c = await db.connect(); try { await c.query('select set_config($1,$2,false)', ['lab.uid', UID]); return (await c.query(s, p)).rows; } finally { c.release(); } }, hay = async i => (await q('select public.hay($1) h', [i]))[0].h;
(async () => {
  const br = await chromium.launch(), errs = []; let pierde = false, red = true;
  const abre = async o => { const cx = await br.newContext(o), pg = await cx.newPage(); pg.setDefaultTimeout(9000); pg.on('pageerror', e => { errs.push(e.message); console.log('ERROR EN LA PÁGINA', e.stack); });
    await pg.route(SB + '/**', async r => { const z = r.request(), p = new URL(z.url()).pathname, h = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'*' }; if (!red) return r.abort('internetdisconnected'); if (z.method() === 'OPTIONS') return r.fulfill({ status:200, headers:h });
      const j = (s, b) => r.fulfill({ status:s, contentType:'application/json', headers:h, body:JSON.stringify(b) }); if (!p.startsWith('/rest/v1/rpc/')) return j(200, []);
      const b = z.postDataJSON(), [s, x] = await rpc(p.split('/').pop(), b); if (pierde && b.op === 'guardar') { pierde = false; return r.abort('internetdisconnected'); } return j(s, x); });
    await pg.addInitScript(() => { localStorage.setItem('audit.session', JSON.stringify({ access:'tok', exp:9e9 })); window.TX = []; const f = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { window.TX.push(String(t)); return f.call(this, t, ...a); }; window.print = () => { window.IMP = (window.IMP || 0) + 1; }; });
    await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop'); return pg; };
  const T = async (pg, s = '#m') => (await pg.textContent(s)).replace(/\s+/g, ' '), foto = async (pg, n) => { if (OUT) await pg.screenshot({ path:`${OUT}/${n}.png` }); };
  const compras = async pg => { await pg.click('nav [data-t="lista"]'); await pg.click('[data-ir="tab:llegadas"]'); await pg.waitForSelector('[data-nueva]'); await pg.waitForTimeout(900); };
  const pon = async (pg, b, n, c) => { await pg.fill('#pq', b); await pg.click(n ? `#pres .ro:has-text("${n}")` : '#txt'); await pg.waitForTimeout(80); await pg.keyboard.type(String(c)); };
  const pg = await abre({ ...devices['Galaxy S9+'] }); await compras(pg); await foto(pg, '1_compras');
  await pg.click('[data-nueva]'); await pg.click('#fin'); ok('sin nombre no guarda', /Escribe quién/.test(await T(pg, '#est')));
  await pg.fill('#lq0', 'Rimon'); await pon(pg, 'item 11', 'ITEM 11', 3); await pon(pg, 'item 12', 'ITEM 12', 3); await pon(pg, 'cosa nueva', '', 2); await foto(pg, '2_anotar');
  await compras(pg); ok('salir sin guardar no lo pierde, y no suma', /sin terminar/.test(await T(pg, '#lsp')) && await hay(11) === '20'); await pg.click('[data-ll="nueva"]'); await pg.waitForSelector('[data-l] input');
  ok('sigue con lo escrito', await pg.inputValue('#lq0') === 'Rimon' && await pg.locator('#plin [data-l]').count() === 3);
  red = false; await pg.click('#fin'); await pg.waitForSelector('#est .err'); ok('sin internet: avisa', /Sin internet/i.test(await T(pg, '#est')), await T(pg, '#est')); red = true;
  pierde = true; await pg.click('#fin'); await pg.waitForFunction(() => document.querySelector('#fin')?.disabled === false && document.querySelector('#est .err')); await pg.click('#fin'); await pg.waitForSelector('#lpdf');
  ok('se cortó la respuesta: una sola llegada', (await q('select count(*)::int n from audit.llegada'))[0].n === 1 && await hay(11) === '23' && await hay(12) === '23'); await foto(pg, '3_guardado');
  await pg.click('#lpdf'); await pg.waitForSelector('#hojas img'); const tx = await pg.evaluate(() => window.TX.join('|')); ok('hoja: quién, productos, cajas y total', /Goods received without P\.O\.\|/.test(tx) && /Rimon/.test(tx) && /ITEM 11\|3/.test(tx) && /cosa nueva \(not in Zoho\)\|2/.test(tx) && /Total boxes\|8/.test(tx), tx);
  if (OUT) require('fs').writeFileSync(OUT + '/hoja.png', Buffer.from((await pg.getAttribute('#hojas img', 'src')).split(',')[1], 'base64')); await foto(pg, '4_imprimir');
  await pg.click('#pr'); await pg.waitForTimeout(200); ok('imprime', await pg.evaluate(() => window.IMP) === 1);
  const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('#bj')]); const f = await dl.path(); ok('baja el PDF', /^Received from Rimon \d{4}-\d\d-\d\d\.pdf$/.test(dl.suggestedFilename()) && require('fs').readFileSync(f).subarray(0, 5).toString() === '%PDF-', dl.suggestedFilename()); if (OUT) require('fs').copyFileSync(f, OUT + '/hoja.pdf');
  await pg.click('#vf'); await pg.waitForSelector('#lco'); await pg.click('#lco'); await pg.fill('#plin [data-l="1"] input', '4'); await pg.click('#fin'); await pg.waitForSelector('#lpdf'); ok('corregir', await hay(12) === '24');
  await q(`select public.bill('bx','01999','PO-01400',public.li('{"11":3,"12":3}'),now()-interval '1 minute')`); await q('update public.pwc_items set synced_at=now()');
  await compras(pg); await pg.waitForSelector('#lsp [data-du]'); ok('aparece la P.O. y pregunta', /¿PO-01400 \(PROVEEDOR\) es lo que trajo Rimon\?.*ITEM 12: trajo 4, la P\.O\. dice 3/.test(await T(pg, '#lsp')), await T(pg, '#lsp')); await foto(pg, '5_pregunta');
  await pg.click('#noll [data-ya]'); await pg.click('#noll [data-s]').catch(() => {}); await pg.waitForSelector('#noll .err'); ok('«Ya llegó» sin contestar: no suma', /Primero dime si esto es lo que trajo Rimon/.test(await T(pg, '#noll')) && await hay(11) === '23', await T(pg, '#noll'));
  await pg.click('#lsp [data-si]'); await pg.waitForFunction(() => !document.querySelector('#lsp [data-du]') && /Ya tienen P/.test(document.querySelector('#lsp')?.textContent)); await pg.waitForTimeout(500);
  ok('es la misma: no suma otra vez y ya no falta', await hay(11) === '23' && await hay(12) === '24' && !/01999/.test(await T(pg, '#noll')), await T(pg, '#noll')); await pg.click('#lsp summary'); await foto(pg, '6_con_po');
  await pg.click('#lsp [data-ll]'); await pg.waitForSelector('#lpdf'); ok('dice la diferencia', /PO-01400 no dice lo mismo.*ITEM 12: trajeron 4, PO-01400 dice 3/.test(await T(pg)), await T(pg)); await foto(pg, '7_diferencia');
  // P.O. sin Bill, desde su propia pantalla.
  await q(`select public.lleg('{"13":5}','Mike')`); await q(`insert into audit.po_status(po_id,po_number,vendor,po_date,order_status,billed_status,received_status,qty_total,observed_at,zoho_modified) values('py','PO-01401','MIKE INC',current_date,'issued','to_be_billed','to_be_received',7,now(),now())`);
  await q(`insert into audit.po_lineas(po_id,lineas,leida_at,zoho_modified) select 'py','[{"k":"a#1","item_id":"10013","name":"ITEM 13","pedido":7}]',now(),zoho_modified from audit.po_status where po_id='py'`);
  await compras(pg); await pg.click('#r [data-po="PO-01401"]'); await pg.waitForSelector('#m [data-du]'); ok('la P.O. también pregunta al abrirla', /trajo Mike/.test(await T(pg)) && !(await pg.$('#pl'))); await pg.click('#m [data-si]'); await pg.waitForSelector('#pl');
  ok('empieza con lo que trajo', /Vinieron 5, faltan 2/.test(await T(pg, '#pl')), await T(pg, '#pl')); await pg.click('#pl [data-c="todo"]'); await pg.click('#pok'); await pg.waitForFunction(() => /Guardado ✓/.test(document.querySelector('#pok')?.textContent || '')); ok('llegan las otras 2', await hay(13) === '27', await hay(13));
  const lap = await abre({ viewport:{ width:1366, height:768 } }); await compras(lap); await foto(lap, '8_laptop'); await lap.click('[data-nueva]'); await foto(lap, '9_laptop_nueva');
  await compras(pg); await pg.click('#lsp summary'); await pg.click('#lsp [data-ll]:has-text("Rimon")'); await pg.click('#lbo'); await pg.click('#lbo'); await pg.waitForSelector('[data-nueva]'); ok('borrar', await hay(11) === '20', await hay(11));
  ok('sin errores en la página', !errs.length, errs.join(' | ')); await br.close(); await db.end(); console.log(mal ? `${mal} MAL` : 'TODO BIEN'); process.exit(mal ? 1 : 0);
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
