// Peso de las pallets, de punta a punta: Anibal en Pallet y Christian en Audit (páginas reales), con las funciones reales en una copia LOCAL ("pes").
// Google simulado, datos inventados. Ver README. Nunca usa Supabase, Drive ni Zoho.
const { chromium, devices } = require('playwright'); const { Pool } = require('pg'); const fs = require('fs'), path = require('path'); const { makeGas } = require('./gas.js');
const KEY = 'k'.repeat(40), U = 'https://script.google.com/macros/s/LABTEST123/exec', UID = '00000000-0000-0000-0000-000000000001', OUT = process.env.FOTOS || '';
const G = makeGas(fs.readFileSync(path.join(__dirname, '../../pallet/apps-script.gs'), 'utf8'), KEY);
const db = new Pool({ host:'localhost', user:'postgres', password:process.env.PGPASSWORD || 'lab', database:process.env.LAB_DB || 'pes' }); db.on('connect', c => c.query(`select set_config('lab.uid','${UID}',false)`));
let mal = 0; const ok = (n, c, i = '') => { if (!c) mal++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); }; const sleep = ms => new Promise(r => setTimeout(r, ms));
const vid = { name:'V.mp4', mimeType:'video/mp4', buffer:Buffer.alloc(200000, 7) }, cab = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'*' };
(async () => {
  const c0 = await db.connect(); await c0.query('set session_replication_role=replica');
  await c0.query(`insert into pi9.members(user_id,display_name,role) values ('${UID}','Titular','owner') on conflict do nothing`);
  await c0.query("insert into audit.docs(kind,doc_id,number,doc_date,status,party,zoho_created,refs) values ('inv','p1','INV-18901',current_date,'draft','OPENDOOR DISTRIBUTION',now(),'SO-09101'),('inv','p2','INV-18902',current_date,'sent','KING OUTLET',now(),'SO-09102')");
  await c0.query('set session_replication_role=origin'); c0.release();
  const br = await chromium.launch(), errs = []; let red = 'si', llamadas = 0;
  const tel = async d => { const cx = await br.newContext({ ...d, permissions:['clipboard-read', 'clipboard-write'] }), p = await cx.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', e => errs.push(e.stack));
    await cx.route(U, r => { const b = JSON.parse(r.request().postData()); r.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(G.doPost(JSON.stringify(b))) }).catch(() => {}); });
    await cx.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async r => { const rq = r.request(), fn = new URL(rq.url()).pathname.split('/').pop(), j = (b, s = 200) => r.fulfill({ status:s, contentType:'application/json', headers:cab, body:JSON.stringify(b) }).catch(() => {});
      if (rq.method() === 'OPTIONS') return r.fulfill({ status:200, headers:cab });
      const b = rq.postDataJSON();
      if (fn === 'read-number') { llamadas++; if (red === 'no') return r.abort();
        if (red === 'vieja') return j({ ordenes:[] }); // central sin instalar
        const x = (await db.query("select public.audit_numero('pallet_pesos',$1) r", [JSON.stringify({ cambios:b.cambios })])).rows[0].r;
        if (red === 'pierde') { red = 'si'; return r.abort(); } // se guardó, pero el teléfono no se enteró
        const O = (await db.query('select audit.pallet_ordenes() r')).rows[0].r, md = String(b.doc || '').match(/^(so )?(\d{2,7})$/); // igual que read-number
        const v = md ? (await db.query("select public.audit_numero('verificar',$1) r", [JSON.stringify(md[1] ? { so:md[2] } : { factura:md[2] })])).rows[0].r : null;
        return j({ ordenes:O, pesar:x.pesar, nombre:(v?.factura || v?.so)?.party }); }
      if (fn === 'audit_pallet') { try { return j((await db.query('select public.audit_pallet($1,$2) r', [b.op, JSON.stringify(b.p)])).rows[0].r); } catch (e) { return j({ message:e.message }, 400); } }
      if (fn === 'audit_read' && b.op === 'documento') { const d = (await db.query('select kind,doc_id,number,status,party,refs,doc_date::text from audit.docs where number=$1', ['INV-' + (b.p?.q || '').replace(/\D/g, '')])).rows[0]; return j(d ? { doc:d, lineas:[], eventos:[], evidencias:[], historia:[] } : null); }
      const R = { audit_read:[], audit_extras:[], audit_revisar:[], audit_prep:{ por_preparar:[], esperando:[], sin_papel:[] }, audit_simple:{ hechas:[], deshechas:[] }, audit_guardian:{ casos:[], movs:[], hoy:'2026-12-30', desde:'2026-12-30' }, audit_entrega:{ 'INV-18901':'Houston, TX' } };
      return j(R[fn] ?? null); });
    return p; };
  const foto = async (p, n) => { if (OUT) { await sleep(250); await p.screenshot({ path:`${OUT}/${n}.png` }); } };
  const uno = async s => Object.values((await db.query(s)).rows[0] || {})[0], T = async (p, s = '#app') => (await p.textContent(s)).replace(/\s+/g, ' ');
  const cola = p => p.waitForFunction(() => !JSON.parse(localStorage.getItem('pallet.pesos') || '{"cola":[]}').cola.length).then(() => true, () => false);
  const A = await tel({ ...devices['Galaxy S9+'], ...(OUT ? { deviceScaleFactor:2 } : {}) });
  await A.goto('http://localhost:8099/pallet/#c=' + Buffer.from(JSON.stringify({ u:U, k:KEY })).toString('base64').replace(/=+$/, '')); await A.click('#nomok');
  const abre = async n => { if (await A.$('#num') === null) await A.waitForSelector('#num'); await A.fill('#num', n); await A.click('#seguir'); await A.waitForSelector('#rec', { state:'attached' }); };
  const graba = async n => { await A.setInputFiles('#fil', vid); await A.waitForFunction(k => new RegExp(`Grabar pallet ${k}`).test(document.body.textContent), n + 1); };

  ok('sin nada que pesar no hay botón', !await A.$('#bpesar'));
  await abre('18901'); await graba(1); await graba(2); await graba(3);
  ok('sale «Falta pesar: 3 pallets» mientras graba', /Falta pesar: 3 pallets/.test(await T(A, '#pesar')), await T(A, '#pesar'));
  ok('número escrito a mano: sale el cliente arriba y el número debajo', /OPENDOOR DISTRIBUTION\s*Invoice 18901/.test(await T(A)), await T(A)); await foto(A, '7_abierta');
  await A.click('#fin'); await A.waitForSelector('#num'); ok('sigue después de Terminar envío', /Falta pesar: 3/.test(await T(A, '#pesar')));
  ok('llega a la central', await cola(A)); await A.reload(); await A.waitForSelector('#bpesar'); ok('sigue después de cerrar la app', /Falta pesar: 3/.test(await T(A, '#pesar'))); await foto(A, '1_falta_pesar');

  await A.click('#bpesar'); await A.waitForSelector('[data-p="3"]'); ok('una sola orden: entra directo, con el nombre', /OPENDOOR DISTRIBUTION\s*Invoice 18901/.test(await T(A)));
  await A.fill('[data-p="2"]', '920'); await A.reload(); await A.click('#bpesar'); ok('lo escrito sin guardar no se pierde', await A.inputValue('[data-p="2"]') === '920');
  await foto(A, '2_poner_peso'); await A.click('#gp'); ok('guarda uno y dice cuáles faltan', /Todavía falta: Pallet 1, 3/.test(await T(A)), await T(A));
  await A.fill('[data-p="1"]', '85'); await A.click('#gp'); ok('85 lb: pregunta', /¿Seguro\?.*85 lb/.test(await T(A, '#ge')) && await uno("select count(*)::int from audit.pallet_peso where n=1") === 0);
  await A.fill('[data-p="1"]', '850'); await A.click('#gp'); await cola(A); ok('corrige y guarda', await uno("select lb from audit.pallet_peso where n=1") === 850);
  // Audit
  const C = await tel({ ...devices['Galaxy S9+'], ...(OUT ? { deviceScaleFactor:2 } : {}) });
  await C.goto('http://localhost:8099/audit/'); await C.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access:'tok', exp:9e9 })));
  const hoy = async () => { await C.goto('http://localhost:8099/audit/'); await C.waitForSelector('.stop'); await sleep(500); return T(C, '#truck'); };
  ok('Audit: no avisa si falta una', !await hoy());
  const fac = async () => { await C.click('nav [data-t="documento"]'); await C.fill('#q', '18901'); await C.click('#b'); await C.waitForSelector('#pesos .t'); return T(C, '#pesos'); };
  let f = await fac(); ok('la factura dice cuál falta', /850 lb.*920 lb.*Falta pesar: Pallet 3\./.test(f), f);
  // Sin internet
  red = 'no'; await A.fill('[data-p="3"]', '610'); await A.click('#gp'); await A.waitForSelector('text=Gracias ANIBAL'); ok('sin internet: guarda en el teléfono', await uno('select count(*)::int from audit.pallet_peso') === 2 && !/Falta pesar/.test(await T(A, '#pesar')));
  red = 'pierde'; await A.reload(); await sleep(700); await A.reload(); ok('vuelve la red (y se pierde una respuesta): llega una vez', await cola(A) && await uno('select sum(lb)::int from audit.pallet_peso') === 2380);
  let h = await hoy(); ok('Audit: lista para pedir truck, con ciudad y total', /Lista para pedir truck.*18901 · OPENDOOR DISTRIBUTION.*Houston, TX.*Pallet 1.*850 lb.*Pallet 3.*610 lb.*3 pallets.*2,380 lb/.test(h), h); await foto(C, '3_audit_hoy');
  await C.click('[data-c]'); const cp = await C.evaluate(() => navigator.clipboard.readText()); ok('Copiar', cp === '18901 · OPENDOOR DISTRIBUTION\nPallet 1: 850 lb\nPallet 2: 920 lb\nPallet 3: 610 lb\nTotal: 3 pallets, 2,380 lb', cp);
  ok('nada se sale de la pantalla', await C.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && await A.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // Anibal corrige mientras Christian tiene la pantalla abierta
  await A.click('#bpesar'); await A.waitForSelector('[data-pe]'); await A.click('[data-pe="18901"]'); await A.fill('[data-p="3"]', '640'); await A.click('#gp'); await cola(A);
  await C.click('[data-ok]'); await C.waitForFunction(() => /2,410 lb/.test(document.querySelector('#truck').textContent)).then(() => ok('peso cambiado: no marca pedido, enseña el nuevo', true), () => ok('peso cambiado: no marca pedido, enseña el nuevo', false));
  await C.click('[data-ok]'); await C.waitForFunction(() => !document.querySelector('#truck').textContent); ok('Ya pedí el truck: se quita', !await hoy());
  f = await fac(); ok('la factura guarda pesos y «Truck pedido»', /2,410 lb.*Truck pedido/.test(f), f); await foto(C, '4_audit_factura');
  await A.click('#bpesar'); await A.click('[data-pe="18901"]'); await A.fill('[data-p="1"]', '870'); await A.click('#gp'); await cola(A);
  h = await hoy(); ok('corregido después de pedir: avisa', /Un peso cambió.*2,430 lb/.test(h), h); await C.click('[data-ok]'); await sleep(300);

  // Pesar antes de terminar, delivery, y pallet que no existe
  await abre('18902'); await graba(1); await graba(2);
  await A.click('#bpesar'); await A.fill('[data-p="1"]', '700'); await A.click('#gp'); await A.click('details summary'); await A.click('#men1'); ok('quita la pallet que no existe y pregunta si son todas', /¿Es 1 pallet en total\?/.test(await T(A)) && !await A.$('[data-p="2"]'), await T(A)); await foto(A, '5_son_todas');
  ok('«lb» cabe dentro del cuadro', await A.evaluate(() => { const c = document.querySelector('.pe').closest('.card').getBoundingClientRect(); return [...document.querySelectorAll('.pe > *')].every(e => e.getBoundingClientRect().right <= c.right - 8); }));
  await A.click('#sonall'); await A.waitForSelector('#num'); await cola(A); h = await hoy(); ok('confirmar = terminar el envío', /18902 · KING OUTLET.*700 lb/.test(h) && !/18901/.test(h), h);
  await abre('777'); await graba(1); await graba(2); await A.click('#fin'); await A.click('#bpesar'); await A.click('details summary'); await A.click('#nose'); await cola(A); ok('delivery: se quita del botón', !/Falta/.test(await T(A, '#pesar')) && !/777/.test(await hoy()));
  // Botones con el nombre, dos órdenes del mismo cliente
  await db.query("set session_replication_role=replica; insert into audit.docs(kind,doc_id,number,doc_date,status,party,zoho_created,refs) values ('inv','p3','INV-18903',current_date,'draft','KING OUTLET',now(),'SO-09103'),('inv','p4','INV-18904',current_date,'draft','PRICE MART WHOLESALE & CASH AND CARRY OF NEW JERSEY',now(),'SO-09104'); set session_replication_role=origin");
  for (const n of ['INV-18903', 'INV-18904']) await db.query('select public.audit_pallet($1,$2)', ['empezar', { number:n }]);
  await A.reload(); await A.waitForSelector('[data-o="18904"]'); ok('el botón trae el nombre y el número', /KING OUTLET\s*18903/.test(await T(A, '[data-o="18903"]'))); await foto(A, '8_botones');
  await A.click('[data-o="18903"]'); await A.waitForSelector('#rec', { state:'attached' }); await graba(1); await A.click('#fin'); await A.waitForSelector('[data-o="18904"]'); await A.click('[data-o="18904"]'); await A.waitForSelector('#rec', { state:'attached' }); await graba(1); await A.click('#fin'); await A.waitForSelector('#num'); await A.click('#bpesar'); await A.waitForSelector('[data-pe="18904"]');
  ok('la lista para pesar trae nombre y número', /KING OUTLET\s*Invoice 18903/.test(await T(A, '[data-pe="18903"]'))); await foto(A, '9_lista'); ok('un nombre largo no se sale', await A.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await A.click('[data-pe="18903"]'); await A.click('details summary'); await A.click('#nose'); await A.waitForSelector('#num'); await A.click('#bpesar'); await A.click('details summary'); await A.click('#nose'); // la que queda entra directo
  await A.waitForSelector('#num'); await cola(A);
  // Subiendo un video mientras escribe
  await abre('778'); await graba(1); await A.click('#bpesar'); await A.fill('[data-p="1"]', '45'); await sleep(2500); ok('la subida no borra lo que escribe', await A.inputValue('[data-p="1"]') === '45');
  await A.click('#vol'); red = 'vieja'; await A.click('#fin'); await sleep(600); ok('central sin instalar: nada se pierde', await A.evaluate(() => JSON.parse(localStorage.getItem('pallet.pesos')).cola.length) === 1); red = 'si'; await A.reload(); ok('y se manda después', await cola(A));
  const L = await tel({ viewport:{ width:1366, height:768 } }); await L.goto('http://localhost:8099/audit/'); await L.evaluate(() => localStorage.setItem('audit.session', JSON.stringify({ access:'tok', exp:9e9 }))); await L.reload(); await L.waitForSelector('#truck .card'); await foto(L, '6_laptop');
  ok('sin repetir llamadas sin fin', llamadas < 60, String(llamadas)); ok('sin errores JS', !errs.length, errs.join(' | '));
  await br.close(); await db.end(); process.exit(mal ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
