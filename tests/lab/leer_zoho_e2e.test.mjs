// «Leer Zoho ahora», de punta a punta: la página REAL, la función audit-sync REAL y una copia LOCAL (Postgres). Zoho es inventado.
// Prepara la base "lz" (ver README):  node tests/lab/serve.js "$PWD" 8099 &   LAB_DB=lz NODE_PATH=<carpeta con pg> node tests/lab/leer_zoho_e2e.test.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), { chromium, devices } = require('playwright'), { Pool } = require('pg');
const db = new Pool({ host:'localhost', user:'postgres', password:process.env.PGPASSWORD || 'lab', database:process.env.LAB_DB || 'lz' }), OUT = process.env.FOTOS || '';
const UID = '00000000-0000-0000-0000-000000000001', SB = 'https://atjrwishikmvbjnvwnrs.supabase.co';
let mal = 0; const ok = (n, c, i = '') => { if (!c) mal++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
async function rpc(fn, a, rol = 'authenticated') { const c = await db.connect(); try { await c.query('begin'); await c.query('select set_config($1,$2,true)', ['lab.uid', UID]); if (rol) await c.query('set local role ' + rol); const k = Object.keys(a);
  const r = await c.query(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')}) r`, k.map(x => typeof a[x] === 'object' && a[x] && x !== 'items' ? JSON.stringify(a[x]) : a[x])); await c.query('commit'); return [200, r.rows[0].r]; } catch (e) { await c.query('rollback'); return [400, { message:e.message }]; } finally { c.release(); } }
const q = async (s, p) => (await db.query(s, p)).rows;

// ---- Zoho inventado + la función real ----
const K = 'k'.repeat(40), real = globalThis.fetch, Z = { so:[], inv:[], po:[], caido:false, pedidos:[] }; let fn;
globalThis.Deno = { env:{ get:k => ({ SUPABASE_URL:'http://sb', PWC_SYNC_KEY:K }[k] || 'x') }, serve:f => { fn = f; } };
const R = (b, s = 200) => new Response(JSON.stringify(b), { status:s });
globalThis.fetch = async (u, o = {}) => {
  u = String(u);
  if (u.startsWith('http://sb')) { const [s, b] = await rpc(u.split('/').pop(), JSON.parse(o.body), null); return R(b, s); }
  if (u.includes('/oauth/')) return R({ access_token:'t' });
  if (!u.startsWith('https://www.zohoapis.com/')) return real(u, o);
  Z.pedidos.push(`${o.method || 'GET'} ${u}`); if (Z.caido) return R({ code:9, message:'down' }, 500);
  const [, k, id] = u.match(/v1\/(\w+)(?:\/(\d+))?\?/), pg = { page_context:{ has_more_page:false } };
  if (k === 'salesorders') return id ? R({ code:0, salesorder:Z.so.find(x => x.salesorder_id === id) }) : R({ code:0, salesorders:Z.so, ...pg });
  if (k === 'invoices') return id ? R({ code:0, invoice:Z.inv.find(x => x.invoice_id === id) }) : R({ code:0, invoices:u.includes('Status.Draft') ? [] : Z.inv, ...pg });
  if (k === 'purchaseorders') return R({ code:0, purchaseorders:Z.po, ...pg });
  return R({ code:0, [k]:[], ...pg });
};
await import('../../supabase/functions/audit-sync/index.ts');
// Lo que hace pg_net: toma lo pedido, llama a la función y guarda la respuesta.
let hecho = 0, frena = false; const cartero = setInterval(async () => { if (frena) return; frena = true; try { for (const p of await q('select * from net.pedidos where id > $1 order by id', [hecho])) { hecho = p.id;
  const r = await fn(new Request('http://f/', { method:'POST', headers:{ 'x-pwc-key':K }, body:JSON.stringify(p.body) })); await new Promise(s => setTimeout(s, 1500)); await q('insert into net._http_response(id,status_code,content) values($1,$2,$3)', [p.id, r.status, await r.text()]); } } finally { frena = false; } }, 300);

const ahora = () => new Date().toISOString().slice(0, 19) + '+0000', hoy = new Date().toLocaleDateString('sv-SE');
const so = (id, n, c) => ({ salesorder_id:id, salesorder_number:n, date:hoy, order_status:'confirmed', invoiced_status:'not_invoiced', customer_name:c, created_time:ahora(), last_modified_time:ahora(), line_items:[{ item_id:'1005', name:'ITEM 5', sku:'S5', quantity:4, quantity_invoiced:0 }] });
const br = await chromium.launch(), errs = []; let red = true, sinSql = false;
const abre = async o => { const cx = await br.newContext(o), pg = await cx.newPage(); pg.setDefaultTimeout(9000); pg.on('pageerror', e => { errs.push(e.message); console.log('ERROR EN LA PÁGINA', e.stack); });
  await pg.route(SB + '/**', async r => { const z = r.request(), p = new URL(z.url()).pathname, h = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'*' }; if (!red) return r.abort('internetdisconnected'); if (z.method() === 'OPTIONS') return r.fulfill({ status:200, headers:h });
    const j = (s, b) => r.fulfill({ status:s, contentType:'application/json', headers:h, body:JSON.stringify(b) }); if (!p.startsWith('/rest/v1/rpc/')) return j(200, []);
    const f = p.split('/').pop(); if (sinSql && f === 'audit_leer_zoho') return j(404, { message:'Could not find the function' }); const [s, x] = await rpc(f, z.postDataJSON()); return j(s, x); });
  await pg.addInitScript(() => localStorage.setItem('audit.session', JSON.stringify({ access:'tok', exp:9e9 })));
  await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop'); return pg; };
const T = async (pg, s = '#m') => (await pg.textContent(s)).replace(/\s+/g, ' '), foto = async (pg, n) => { if (OUT) await pg.screenshot({ path:`${OUT}/${n}.png` }); };
const listo = (pg, t) => pg.waitForFunction(x => new RegExp(x).test(document.querySelector('#lz')?.textContent || ''), t), pasan = () => q(`update audit.lectura set pedido_at=pedido_at-interval '2 minutes', enviado_at=enviado_at-interval '2 minutes'`);
const mandadas = async () => (await q('select count(*)::int n from net.pedidos'))[0].n;
try {
  const pg = await abre({ ...devices['Galaxy S9+'] });
  await q(`create or replace function auth.role() returns text language sql as $$select 'service_role'$$`);
  Z.so.push(so('9040', 'SO-09040', 'VIEJA')); Z.so[0].last_modified_time = new Date(Date.now() - 36e5).toISOString(); await rpc('audit_so', { op:'save', p:{ sos:[{ id:'9040', number:'SO-09040', date:hoy, status:'confirmed', invoiced:'not_invoiced', customer:'VIEJA', created:ahora(), modified:Z.so[0].last_modified_time }] } }, null); await q(`select audit_sync('run','{"fetched":0}')`);

  await q(`insert into vault.secrets(id,name) values(gen_random_uuid(),'zoho_so_refresh')`); await q(`create or replace view vault.decrypted_secrets as select id, name, 'inventado'::text decrypted_secret from vault.secrets`); // permiso de Sales Orders

  // Su caso: busca la orden de Bayonne y no aparece.
  await pg.click('nav [data-t="documento"]'); await pg.fill('#q', '9041'); await pg.click('#b'); await pg.waitForSelector('#lz [data-lz]'); ok('no aparece: ofrece leer Zoho', /No encontré/.test(await T(pg, '#r'))); await foto(pg, '1_no_aparece');
  Z.so.unshift(so('9041', 'SO-09041', 'BAYONNE WAREHOUSE'));
  await pg.evaluate(() => { const b = document.querySelector('[data-lz]'); b.click(); b.click(); document.querySelector('[data-lz]').click(); }); await pg.waitForSelector('[data-lz][disabled]'); ok('avisa que está leyendo', /Tarda cerca de medio minuto/.test(await T(pg, '#lz'))); await foto(pg, '2_leyendo');
  await pg.waitForSelector('[data-sso="SO-09041"]'); ok('aparece sola, sin buscar otra vez', /SO-09041 · BAYONNE WAREHOUSE/.test(await T(pg, '#r')) && /4 cajas/.test(await T(pg, '#r')), await T(pg, '#r')); ok('tres toques: una sola lectura', await mandadas() === 1, await mandadas()); await foto(pg, '3_aparece');
  await pg.click('[data-sso]'); await pg.waitForFunction(() => /ITEM 5/.test(document.querySelector('#m')?.textContent)); ok('se abre para prepararla', /BAYONNE/.test(await T(pg)));

  // Desde Órdenes, con una factura y una P.O. nuevas.
  await pasan(); await pg.click('nav [data-t="lista"]'); await listo(pg, 'Leer Zoho ahora'); await pg.waitForSelector('#r .gt'); ok('arriba dice cuándo se leyó', /Zoho leído .*\d+:\d\d/.test(await T(pg, '#st')), await T(pg, '#st')); ok('sin avisos de más', !/no se pudo/.test(await T(pg, '#lz')), await T(pg, '#lz')); await foto(pg, '4_ordenes');
  Z.inv.push({ invoice_id:'777', invoice_number:'INV-18950', date:hoy, status:'sent', customer_name:'CLIENTE NUEVO', created_time:ahora(), last_modified_time:ahora(), line_items:[{ item_id:'1006', name:'ITEM 6', quantity:2 }] });
  Z.po.push({ purchaseorder_id:'555', purchaseorder_number:'PO-01450', vendor_name:'ADALYA', date:hoy, order_status:'issued', billed_status:'to_be_billed', received_status:'to_be_received', total_ordered_quantity:5, last_modified_time:new Date(Date.now() + 1000).toISOString() });
  await q(`insert into audit.po_status(po_id,po_number,vendor,po_date,order_status,billed_status,zoho_modified) values('1','PO-01449','X',current_date,'issued','billed',now()-interval '1 hour')`);
  await pg.click('[data-lz]'); await listo(pg, 'Entró o cambió'); const t = await T(pg, '#lz'); ok('dice qué entró, y nada viejo', /Factura INV-18950.*CLIENTE NUEVO.*P\.O\. PO-01450.*ADALYA/.test(t) && !/0904|01449/.test(t), t);
  await pg.waitForFunction(() => /CLIENTE NUEVO/.test(document.querySelector('#r')?.textContent)); ok('la lista de abajo se pone al día', true); await foto(pg, '5_entro');
  await pg.click('[data-lz]'); await listo(pg, 'se acaba de leer'); ok('otro toque enseguida: dice cuánto falta', /en \d+ segundos/.test(await T(pg, '#lz')) && await mandadas() === 2); await foto(pg, '6_espera');
  await pg.click('nav [data-t="hoy"]'); await pg.click('nav [data-t="lista"]'); await listo(pg, 'INV-18950'); await pg.click('[data-nv="0"]'); await pg.waitForFunction(() => /18950/.test(document.querySelector('#tit')?.textContent)); ok('al volver sigue ahí, y se abre', true);

  // Nada nuevo, Zoho caído, sin internet, y salir a otra pantalla mientras lee.
  await pasan(); await pg.click('nav [data-t="lista"]'); await pg.click('[data-lz]'); await pg.click('[data-ir="tab:llegadas"]'); await listo(pg, 'nada nuevo'); ok('cambió de pantalla y terminó igual', true); await foto(pg, '7_compras_nada_nuevo');
  await pasan(); Z.caido = true; await pg.click('[data-lz]'); await listo(pg, 'No pude leer Zoho'); ok('Zoho caído: lo dice, y deja probar', !(await pg.$('[data-lz][disabled]'))); Z.caido = false;
  await pasan(); red = false; await pg.click('[data-lz]'); await listo(pg, 'Revisa el internet'); ok('sin internet: no se pidió', await mandadas() === 4, await mandadas()); red = true;
  await pg.click('[data-lz]'); await pg.waitForSelector('[data-lz][disabled]'); red = false; await pg.waitForTimeout(3500); red = true; await listo(pg, 'nada nuevo'); ok('se cortó el internet a la mitad: termina igual', true);

  // Sin el SQL instalado, todo sigue como hoy.
  sinSql = true; const p2 = await abre({ viewport:{ width:1366, height:768 } }); await p2.click('nav [data-t="lista"]'); await p2.waitForSelector('#r .gt'); await p2.waitForTimeout(500); ok('sin el SQL, no hay botón y la pantalla sigue igual', !(await p2.$('[data-lz]')) && /Por preparar/.test(await T(p2, '#r'))); sinSql = false;
  await p2.click('nav [data-t="mas"]'); await p2.click('[data-ir="tab:ordenes"]'); await p2.waitForSelector('[data-lz]'); await p2.waitForSelector('#l details'); await foto(p2, '8_laptop'); ok('también en Órdenes sin factura', /SO-09041/.test(await T(p2, '#l')));
  ok('a Zoho solo GET', Z.pedidos.length > 20 && Z.pedidos.every(x => x.startsWith('GET '))); ok('sin errores en la página', !errs.length, errs.join(' | '));
} catch (e) { mal++; console.log('FAIL', e.stack); }
clearInterval(cartero); await br.close(); await db.end(); console.log(mal ? `${mal} MAL` : 'TODO BIEN'); process.exit(mal ? 1 : 0);
