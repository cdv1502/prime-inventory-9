// Audit · Órdenes sin factura (Sales Orders en Draft / sin facturar): conectar con un código de Zoho, lista por orden y por producto,
// y el aviso dentro de "Buscar producto".
// node tests/lab/serve.js "$PWD" 8099 &   luego   node tests/lab/ordenes.test.js
const { chromium, devices } = require('playwright'); const fs = require('fs'); const { makeGas } = require('./gas.js');
const KEY = 'k'.repeat(40), U = 'https://script.google.com/macros/s/LABTEST123/exec';
const G = makeGas(fs.readFileSync(require('path').join(__dirname, '../../') + 'pallet/apps-script.gs', 'utf8'), KEY);
const ok = (n, c, i = '') => console.log(c ? 'PASS' : 'FAIL', n, i);
const ESTADO = { ultima: { fin: new Date().toISOString() }, alertas: 1, documentos: 1, sin_marcar: 0, no_cuadra: 0, casos_abiertos: 0, llegadas_sin_marcar: 0 };
const LISTA = [{ so_id: 'inv:2', number: 'INV-18850', so_date: '2026-12-21', status: 'factura_draft', customer: 'X', cajas: 1, lineas: [{ name: 'DUD RAQASA', pendiente: 1, saldo: 0 }] }, { so_id: '1', number: 'SO-09020', so_date: '2026-12-18', status: 'draft', invoiced_status: 'not_invoiced', customer: 'BFG DISTRIBUTION', cajas: 3, papeles: 1, sin_drive: [{ id: 99, path: 'so/1/111.jpg' }],
  lineas: [{ item_id: '9', name: 'DUD RAQASA', qty: 2, pendiente: 2, saldo: 0 }, { item_id: '7', name: 'MYA QT', qty: 3, pendiente: 3, saldo: 5 }] }];
const PROD = [{ item_id: '9', name: 'DUD RAQASA', pendiente: 2, saldo: 0, ordenes: [{ number: 'SO-09020', customer: 'BFG DISTRIBUTION', so_date: '2026-12-18', status: 'draft', pendiente: 2 }] }];
(async () => {
  const br = await chromium.launch(); const ctx = await br.newContext({ ...devices['Galaxy S9+'] }); const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  const S = { conectado: false, code: null, error: null, polls: 0, ex: [] };
  await pg.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async r => {
    const q = r.request(), p = new URL(q.url()).pathname, j = (b, s = 200) => r.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (p === '/rest/v1/rpc/audit_read') { const b = q.postDataJSON(); return j(b.op === 'estado' ? ESTADO : []); }
    if (p === '/rest/v1/rpc/audit_conteo') return j({ campana: null });
    if (p === '/rest/v1/rpc/audit_credito') return j(null);
    if (p.startsWith('/storage/v1/object/audit-evidence/')) { (S.up ||= []).push(p); return j({ Key: p }); }
    if (p.startsWith('/storage/v1/object/sign/audit-evidence/') && q.method() === 'POST') return j({ signedURL: '/object/sign/audit-evidence/' + p.split('/audit-evidence/')[1] + '?token=x' });
    if (p.startsWith('/storage/v1/object/sign/audit-evidence/')) return r.fulfill({ status: 200, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(__dirname + '/test.jpg') });
    if (p === '/rest/v1/rpc/audit_write') { const b = q.postDataJSON(); if (b.op === 'evidencia_drive') { (S.drv ||= []).push(...b.p.ids); return j({ ok: true }); }
      (S.ev ||= []).push(b.p); return j({ id: 200 + S.ev.length, ...b.p }); }
    if (p === '/rest/v1/rpc/audit_items') return j([{ item_id: '55', name: 'KAR 250 SHEBA' }]);
    if (p === '/rest/v1/rpc/audit_extras') { const b = q.postDataJSON();
      if (b.op === 'agregar') { S.ex.push({ id: S.ex.length + 1, kind: b.p.kind, number: b.p.number, item_id: b.p.item_id, name: 'KAR 250 SHEBA', qty: b.p.qty, nota: b.p.nota, en_zoho: false, factura: null, created_at: new Date().toISOString() }); S.agregar = b.p; return j(S.ex.at(-1)); }
      if (b.op === 'quitar') { S.ex = S.ex.filter(x => String(x.id) !== String(b.p.id)); return j({ ok: true }); }
      if (b.op === 'pendientes') return j({ n: S.ex.filter(x => !x.en_zoho).length });
      return j(S.ex); }
    if (p === '/rest/v1/rpc/audit_ordenes') {
      const b = q.postDataJSON();
      if (b.op === 'codigo') { S.code = b.p.code; return j({ ok: true }); }
      if (b.op === 'estado') { if (S.code && ++S.polls >= 2) { if (S.code === 'malo'.padEnd(30, 'x')) S.error = 'Zoho no aceptó el código (invalid_code).'; else S.conectado = true; S.code = null; }
        return j({ conectado: S.conectado, ordenes: S.conectado ? 1 : 0, sin_lineas: 0, error: S.error, esperando: !!S.code }); }
      if (b.op === 'lista') return j(LISTA);
      if (b.op === 'marcar') { S.marcar = b.p; const m = { number: "SO-09020", estado: 'falto', marked_at: new Date().toISOString(), aplicado_inv: null, nota: b.p.nota, lineas: b.p.lineas };
        LISTA[1].marca = m; return j(m); }
      if (b.op === 'producto') return j(b.p.q && !/raqasa/i.test(b.p.q) ? [] : PROD);
    }
    return j({ message: 'no mock ' + p }, 404);
  });
  await pg.route(U, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(G.doPost(r.request().postData())) }));
  await pg.goto('http://localhost:8099/audit/'); await pg.evaluate(([u, k]) => { localStorage.setItem('audit.session', JSON.stringify({ access: 'tok-o', exp: 9e9 })); localStorage.setItem('pallet.cfg', JSON.stringify({ u, k })); }, [U, KEY]);
  await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop'); await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:clasico"]'); await pg.waitForSelector('[data-a="ordenes:"]', { timeout: 10000 });
  ok('Hoy: cuadro pide el paso de Zoho', /Falta un paso/.test(await pg.textContent('[data-a="ordenes:"]')));
  await pg.click('[data-a="ordenes:"]'); await pg.waitForSelector('#code');
  ok('guía con Self Client y scope de solo lectura', /Self Client/.test(await pg.textContent('#r')) && /salesorders\.READ/.test(await pg.textContent('#scp')) && !/(CREATE|UPDATE|DELETE|ALL)/.test(await pg.textContent('#scp')));
  await pg.click('#ok'); ok('vacío no se manda', /Pega el código/.test(await pg.textContent('#cst')));
  await pg.fill('#code', 'malo'.padEnd(30, 'x')); await pg.click('#ok'); await pg.waitForSelector('#cst .err', { timeout: 15000 });
  ok('código malo → mensaje claro', /no aceptó/.test(await pg.textContent('#cst')));
  S.error = null; S.polls = 0;
  await pg.fill('#code', '1000.abcdef0123456789abcdef0123456789'); await pg.click('#ok');
  await pg.waitForSelector('details.card', { timeout: 15000 });
  const t = await pg.textContent('#l');
  ok('conectado → lista con SO en Draft y factura en Draft', /SO-09020/.test(t) && /SO en Draft/.test(t) && /INV-18850[^]*Factura en Draft/.test(t) && /BFG/.test(t), t.replace(/\s+/g, ' ').slice(0, 120));
  // Marcar la SO antes de que exista la factura.
  ok('factura en Draft: botón para abrirla', await pg.$('[data-fac="INV-18850"]') !== null);
  await pg.click('details.card:has-text("SO-09020") summary'); await pg.click('[data-mso="1"]');
  await pg.click('.pzi[data-it="9"] [data-s="no"]'); await pg.fill('.pzi[data-it="7"] input', '2'); await pg.fill('.sonota', 'faltó raqasa');
  await pg.click('#soguardar'); await pg.waitForSelector('text=Guardado');
  ok('guarda: RAQASA 0, MYA 2, con nota', S.marcar?.so_id === '1' && S.marcar.lineas.find(l => l.item_id === '9').salio === 0 && S.marcar.lineas.find(l => l.item_id === '7').salio === 2 && S.marcar.nota === 'faltó raqasa', JSON.stringify(S.marcar));
  await pg.waitForFunction(() => /Marcada: faltó algo/.test(document.querySelector('#l')?.textContent || ''), null, { timeout: 5000 });
  ok('la lista dice "Marcada: faltó algo · pasa sola a la factura"', /pasa sola a la factura/.test(await pg.textContent('#l')));
  await pg.click('[data-mso="1"]');
  ok('al cambiar, vuelve con lo marcado (RAQASA 0)', await pg.inputValue('.pzi[data-it="9"] input') === '0' && await pg.inputValue('.pzi[data-it="7"] input') === '2');
  await pg.click('#socancel'); await pg.waitForTimeout(300);
  // Subir el papel a la SO (sin factura todavía).
  await pg.setInputFiles('details.card:has-text("SO-09020") .sopap input', __dirname + '/test.jpg');
  await pg.waitForSelector('text=Subido (1 página)', { timeout: 15000 });
  ok('papel subido a la SO: so/<so_id>/… y evidencia kind so', S.up?.[0]?.includes('/audit-evidence/so/1/') && S.ev?.[0]?.kind === 'so' && S.ev[0].doc_id === '1' && S.ev[0].tipo === 'escaneo', JSON.stringify(S.ev));
  ok('dice que pasa sola a la factura', /2 páginas subidas · pasan solas a la factura/.test(await pg.textContent('details.card:has-text("SO-09020") .sopap')));
  const enDrive = Object.values(G.files).filter(f => /^Papel SO-09020/.test(f.name));
  const carpeta = f => { const inv = G.folders[f.parent]; return inv.name + '<' + G.folders[inv.parent].name; };
  ok('copia en Drive: la página vieja + la nueva, en pallets → "so 09020" → invoice', enDrive.length === 2 && enDrive.every(f => carpeta(f) === 'invoice<so 09020'), enDrive.map(f => f.name + ' @ ' + carpeta(f)).join(', '));
  ok('marcadas como copiadas (99 y la nueva), sin re-importar', S.drv?.includes(99) && S.drv.includes(201) && enDrive.every(f => String(f.desc).length > 0), JSON.stringify(S.drv));
  // Agregado a mano: salió algo que no está en la orden.
  await pg.click('details.card:has-text("SO-09020") [data-xa]'); await pg.fill('details.card:has-text("SO-09020") .xq', 'kar');
  await pg.click('details.card:has-text("SO-09020") .opt'); await pg.fill('details.card:has-text("SO-09020") .xc', '2'); await pg.click('details.card:has-text("SO-09020") .xok');
  await pg.waitForSelector('text=Falta que el jefe lo ponga');
  ok('agrega KAR 250 SHEBA +2 a la SO-09020', S.agregar?.kind === 'so' && S.agregar.number === 'SO-09020' && S.agregar.item_id === '55' && S.agregar.qty === 2, JSON.stringify(S.agregar));
  await pg.click('[data-v="p"]'); await pg.waitForTimeout(400);
  const t2 = (await pg.textContent('#l')).replace(/\s+/g, ' ');
  ok('por producto: Zoho dice 0, sin factura 2, quedaría −2', /Zoho dice 0/.test(t2) && /sin factura 2/.test(t2) && /quedaría -2|quedaría −2/.test(t2), t2.slice(0, 160));
  await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('.stop'); await pg.click('nav [data-t="mas"]'); await pg.click('[data-ir="tab:clasico"]'); await pg.waitForSelector('[data-a="ordenes:"]');
  ok('Hoy: cuadro de agregados sin poner en Zoho', /Agregados a mano sin poner en Zoho: 1/.test((await pg.textContent('[data-a="agregados:"]')).replace(/\s+/g, ' ')));
  await pg.click('[data-a="agregados:"]'); await pg.waitForSelector('text=KAR 250 SHEBA');
  ok('lista de agregados', /SO-09020/.test(await pg.textContent('#r')) && /Falta que el jefe/.test(await pg.textContent('#r')));
  await pg.click('#atras'); await pg.waitForSelector('[data-a="ordenes:"]');
  ok('Hoy: cuadro con 1 orden', /Órdenes sin factura: 1/.test((await pg.textContent('[data-a="ordenes:"]')).replace(/\s+/g, ' ')));
  await pg.click('[data-a="producto:"]'); await pg.fill('#q', 'raqasa'); await pg.click('#b'); await pg.waitForTimeout(500);
  ok('Buscar producto muestra lo pedido sin factura', /Pedido en órdenes sin factura/.test(await pg.textContent('#r')));
  ok('sin errores de página', !errs.length, errs.join(' | '));
  await br.close();
})();
