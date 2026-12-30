// Audit: abrir una P.O. sin Bill y marcar lo que vino (central simulada).
const { chromium, devices } = require('playwright'); const T = require('os').tmpdir();
let bad = 0; const ok = (n, c, i = '') => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
const L = [['ADAL 250 BLUE MLN', 4], ['ADAL 250 CACTUS SPLASH', 5], ['ADAL 250 LOVE66', 45], ['ADAL 50 LOVE66', 15], ['ADAL KILO GUM MINT', 1]].map(([name, pedido], i) => ({ k: `${i}#1`, item_id: String(i), name, pedido }));
// P.O. con la forma real de Zoho (5 productos en 2 páginas): solo trae cantidad, sin precios.
const HOJA = f => `<style>body{font:9px Arial;margin:0}td,th{padding:6px 5px;vertical-align:top;border-bottom:1px solid #ccc;text-align:left}td{height:41px}.r{text-align:right}</style><h1 style="text-align:right">Purchase Order</h1><p style="text-align:right">Purchase Order# PO-01392</p><p>Prime Hookah<br>Vendor Address<br>ADALYA INC</p><table style="width:100%;border-collapse:collapse;margin-top:330px"><thead><tr><th style="width:20px">#</th><th colspan=2>Description</th><th class=r>Qty</th></tr></thead>${f.map(([n, q], i) => `<tr${i === 3 ? ' style="break-before:page"' : ''}><td>${i + 1}</td><td style="width:50px"></td><td>${n}</td><td class=r>${q.toFixed(2)}</td></tr>`).join('')}</table><p>Qty Items in Total 70.00</p>`;
(async () => {
  const br = await chromium.launch(), hp = await br.newPage(); await hp.setContent(HOJA(L.map(l => [l.name, l.pedido]))); const PDF = await hp.pdf({ format: 'A4', margin: { left: '36px', right: '36px', top: '36px', bottom: '40px' } });
  const cx = await br.newContext({ ...devices['Galaxy S9+'] }), pg = await cx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(e.message));
  const S = { polls: 0, marca: null, g: [], falla: false, otras: [], pdf: [], cambio: null, bill: false };
  await cx.route('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/*', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: require('fs').readFileSync((process.env.PDFJS || __dirname + '/node_modules/') + 'pdfjs-dist/build/' + r.request().url().split('/').pop()) }));
  await cx.addInitScript(() => { const f = CanvasRenderingContext2D.prototype.fillText; window.TX = []; CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { window.TX.push(String(t)); return f.call(this, t, ...a); }; });
  await cx.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async r => {
    const q = r.request(), u = new URL(q.url()).pathname, j = (x, s = 200) => r.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(x) });
    if (u.endsWith('/token')) return j({ access_token: 't', refresh_token: 'r', expires_at: Date.now() / 1000 + 3600, user: { email: 'o' } });
    const b = q.postDataJSON?.() || {};
    if (u.endsWith('audit-zoho-pdf')) { S.pdf.push(b); return r.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'X-Lineas', 'x-lineas': JSON.stringify((S.cambio || L).map(l => [l.item_id, l.pedido, 0])) }, body: PDF }); }
    if (u.endsWith('audit_po_por_llegar')) return j([{ po: 'PO-01392', vendor: 'ADALYA INC', date: '2026-12-27', borrador: false, cajas: 70, faltan: 70, marca: S.marca && { productos: 5, revisados: S.marca.lineas.filter(l => l.llego != null).length, distintos: S.marca.lineas.filter(l => l.llego != null && l.llego !== l.pedido).length } }]);
    if (u.endsWith('audit_po_recibo')) {
      const v = { po: 'PO-01392', vendor: 'ADALYA INC', date: '2026-12-27', lineas: L, leyendo: false, error: null, vieja: false, marca: S.marca, ahora: b.op === 'ver' ? S.ahora : null };
      if (b.op === 'guardar') { if (S.falla) return j({ message: 'Sin señal.' }, 500); S.g.push(b.p); S.marca = { id: S.g.length, at: new Date().toISOString(), nota: b.p.nota, lineas: L.map(l => ({ ...l, llego: b.p.lineas.find(x => x.k === l.k)?.llego ?? null })) }; return j({ ok: true, id: S.g.length }); }
      return j(S.polls++ < 2 ? { ...v, lineas: null, leyendo: true } : v);
    }
    if (u.endsWith('audit_read')) { if (b.op === 'estado') return j({ ultima: { fin: new Date() }, documentos: 1, alertas: 1, llegadas_sin_marcar: 0, po_por_recibir: 0 });
      if (b.op === 'documento') return j(S.bill ? { doc: { kind: 'bill', doc_id: 'b1', number: '2300', party: 'ADALYA INC', refs: 'PO-01392', doc_date: '2026-12-29', status: 'open' }, recibo: { po: 'PO-01392', zoho_rec: 'pendiente' }, despacho: S.desp, lineas: [...L.filter(l => l.item_id !== S.fuera).map(l => ({ item_id: l.item_id, name: l.name, qty: l.pedido })), { item_id: 's', name: 'SERVICE  AD 250G', qty: 54 }], eventos: [], historia: [], evidencias: [], no_cuadra: [] } : null); }
    else if (!/audit_(prep|revisar|conteo|cuadre|credito|entrega|simple|ordenes|pedidos|pallet)/.test(u)) S.otras.push(u + ':' + (b.op || ''));
    return j([]);
  });
  const abre = async () => { await pg.goto('http://localhost:8099/audit/'); await pg.waitForSelector('nav button'); await pg.waitForTimeout(400); await pg.click('nav [data-t="lista"]'); await pg.click('[data-ir="tab:llegadas"]'); await pg.waitForSelector('[data-po]'); };
  await pg.goto('http://localhost:8099/audit/'); await pg.fill('#em', 'o'); await pg.fill('#pw', 'x'); await pg.click('#bt'); await pg.waitForSelector('nav button');
  await abre(); await pg.click('[data-po="PO-01392"]'); await pg.waitForSelector('#pl', { timeout: 9000 });
  const card = n => pg.locator('#pl [data-l]', { hasText: n }), txt = s => pg.textContent(s);
  ok('al tocar la P.O. se abre con sus 5 productos', await pg.locator('#pl [data-l]').count() === 5);
  ok('empieza sin nada marcado y sin Guardar', /0 de 5 revisados/.test(await txt('#mn')) && await pg.isDisabled('#pok'));
  await card('BLUE MLN').locator('[data-c="todo"]').click(); ok('vino todo', /Completo/.test(await card('BLUE MLN').textContent()));
  await card('CACTUS').locator('[data-c="no"]').click(); ok('no vino', /No vino/.test(await card('CACTUS').locator('[data-e]').textContent()));
  await card('ADAL 250 LOVE66').locator('[data-c="otra"]').click(); ok('otra cantidad: sin número sigue sin revisar', /2 de 5/.test(await txt('#mn')));
  await card('ADAL 250 LOVE66').locator('input').fill('43'); ok('vinieron 43, faltan 2', /Vinieron 43, faltan 2/.test(await card('ADAL 250 LOVE66').textContent()));
  await card('KILO GUM').locator('[data-c="todo"]').click(); await card('KILO GUM').locator('[data-c="todo"]').click(); ok('tocar otra vez lo quita', /Sin revisar/.test(await card('KILO GUM').textContent()));
  await pg.fill('#pnota', 'Una caja rota'); await pg.fill('#pq', 'love 50'); ok('buscar', await pg.locator('#pl [data-l]:visible').count() === 1); await pg.fill('#pq', '');
  await pg.evaluate(() => scrollTo(0, 250)); await pg.screenshot({ path: T + '/po_recibir.png' });
  await abre(); await pg.click('[data-po]'); await pg.waitForSelector('#pl');
  ok('cerró sin guardar: sigue en el teléfono', /3 de 5/.test(await txt('#mn')) && await pg.inputValue('#pnota') === 'Una caja rota' && await card('ADAL 250 LOVE66').locator('input').inputValue() === '43' && !(await pg.isDisabled('#pok')));
  S.falla = true; await pg.click('#pok'); await pg.waitForSelector('#perr .err'); ok('sin internet: avisa y no pierde nada', /3 de 5/.test(await txt('#mn')) && !(await pg.isDisabled('#pok'))); S.falla = false;
  await pg.dblclick('#pok'); await pg.waitForFunction(() => /Guardado ✓/.test(document.querySelector('#pok')?.textContent || ''));
  ok('guarda una vez, solo lo revisado', S.g.length === 1 && JSON.stringify(S.g[0].lineas) === '[{"k":"0#1","llego":4},{"k":"1#1","llego":0},{"k":"2#1","llego":43}]' && S.g[0].base === 0, JSON.stringify(S.g));
  ok('resumen de lo que falta', /Falta: ADAL 250 CACTUS SPLASH \(5\), ADAL 250 LOVE66 \(2\)/.test(await txt('#est')), await txt('#est'));
  const guarda = async n => { const im = await pg.locator('#hojas img').evaluateAll(z => z.map(i => i.src)); im.forEach((x, i) => require('fs').writeFileSync(`${T}/${n}${i + 1}.png`, Buffer.from(x.split(',')[1], 'base64'))); return im.length; };
  await pg.click('#pim'); await pg.waitForSelector('#pr', { timeout: 15000 }).catch(async () => console.log(await txt('#r'))); const tx = await pg.evaluate(() => window.TX.join('|'));
  ok('imprime la original, 2 páginas, pide solo esa P.O.', await guarda('po_hoja') === 2 && JSON.stringify(S.pdf) === '[{"po":"PO-01392"}]', JSON.stringify(S.pdf));
  ok('marcas en inglés', /NOT RECEIVED/.test(tx) && /RECEIVED 43 OF 45/.test(tx) && (tx.match(/NOT CHECKED/g) || []).length === 2 && !/SHIPPED/.test(tx), tx.slice(-300));
  ok('avisa lo sin revisar', /2 productos sin revisar/.test(await txt('#r')));
  await pg.click('#vf'); await pg.waitForSelector('#pl'); ok('vuelve a la P.O.', true);
  S.cambio = L.map((l, i) => i ? l : { ...l, pedido: 9 }); await pg.click('#pim'); await pg.waitForSelector('#ot', { timeout: 15000 }); ok('si el jefe la cambió, no pone marcas', (await pg.locator('#hojas img').count()) === 0); S.cambio = null; await pg.click('#vf'); await pg.waitForSelector('#pl');
  await card('ADAL 50 LOVE66').locator('[data-c="otra"]').click(); await card('ADAL 50 LOVE66').locator('input').fill('16'); await card('KILO GUM').locator('[data-c="todo"]').click(); await pg.click('#pok'); await pg.waitForFunction(() => /Guardado ✓/.test(document.querySelector('#pok')?.textContent || ''));
  ok('sigue después y guarda encima', S.g.length === 2 && S.g[1].base === 1 && S.g[1].lineas.length === 5 && /Sobra: ADAL 50 LOVE66 \(1\)/.test(await txt('#est')));
  ok('con cambios guardados se puede imprimir', !(await pg.isDisabled('#pim')));
  await pg.click('nav [data-t="lista"]'); await pg.click('[data-ir="tab:llegadas"]'); await pg.waitForSelector('[data-po]'); ok('La lista dice Revisada', /5 de 5 revisados/.test(await txt('[data-po]')) && /Revisada/.test(await txt('[data-po]')) && /3 no vinieron/.test(await txt('[data-po]')), await txt('[data-po]'));
  await pg.click('nav button:has-text("Buscar")'); await pg.fill('#q', '01392'); await pg.click('#b'); await pg.waitForSelector('#r [data-po]'); await pg.click('#r [data-po]'); await pg.waitForSelector('#pl'); ok('también abre desde Buscar', true);
  S.bill = true; await pg.click('nav button:has-text("Buscar")'); await pg.fill('#q', '2300'); await pg.click('#b'); await pg.waitForSelector('#porec .card'); const c = await txt('#porec');
  ok('con el Bill: enseña lo que no coincide', /CACTUS SPLASH: el Bill dice 5, vinieron 0/.test(c) && /250 LOVE66: el Bill dice 45, vinieron 43/.test(c) && /50 LOVE66: el Bill dice 15, vinieron 16/.test(c) && !/BLUE MLN|SERVICE/.test(c) && /caja rota/.test(c), c);
  // Corregir desde el Bill.
  const bill = async () => { await pg.waitForSelector('#porec .card'); return txt('#porec'); };
  ok('Bill: botón para corregir', await pg.isVisible('#pcor')); await pg.click('#pcor'); await pg.waitForSelector('#pl'); ok('abre con lo guardado, sin cambios pendientes', await pg.isDisabled('#pok') && /Vinieron 43/.test(await card('250 LOVE66').textContent()));
  await card('250 LOVE66').locator('[data-c="todo"]').click(); await pg.click('#pok'); await pg.waitForFunction(() => /Guardado ✓/.test(document.querySelector('#pok')?.textContent || ''));
  const g = S.g[S.g.length - 1]; ok('guarda la corrección y lo demás queda igual', g.lineas.map(l => l.llego).join() === '4,0,45,16,1' && g.base === 2, JSON.stringify(g)); await pg.screenshot({ path: T + '/po_corrige.png' });
  await pg.goBack(); const c2 = await bill(); ok('vuelve al Bill y ya no sale ese', !/250 LOVE66/.test(c2) && /CACTUS SPLASH/.test(c2), c2); await pg.locator('#porec').screenshot({ path: T + '/po_bill.png' });
  // El Bill ya se marcó completo, y KILO GUM MINT no está en el Bill: es lo único que se enseña.
  S.fuera = '4'; S.desp = { estado: 'completo', marked_at: new Date(Date.now() + 1000).toISOString() }; S.ahora = { 0: 4, 1: 5, 2: 45, 3: 15 };
  const otra = async () => { await pg.click('nav button:has-text("Buscar")'); await pg.fill('#q', '2300'); await pg.click('#b'); }; await otra(); const c3 = await bill();
  ok('Bill ya marcado: solo lo que el Bill no trae', /KILO GUM MINT: el Bill dice 0, vinieron 1/.test(c3) && !/CACTUS|LOVE66/.test(c3), c3);
  await pg.click('#pcor'); await pg.waitForSelector('#pl'); ok('empieza con lo que vale hoy', /Completo/.test(await card('CACTUS').locator('[data-e]').textContent()) && /Completo/.test(await card('ADAL 50 LOVE66').locator('[data-e]').textContent()));
  await card('KILO GUM').locator('[data-c="no"]').click(); await pg.click('#pok'); await pg.waitForFunction(() => /Guardado ✓/.test(document.querySelector('#pok')?.textContent || '')); ok('corrige ese y no pierde lo que llegó después', S.g[S.g.length - 1].lineas.map(l => l.llego).join() === '4,5,45,15,0', JSON.stringify(S.g[S.g.length - 1]));
  S.marca.at = new Date(Date.now() - 5000).toISOString(); S.ahora = null; await otra(); await pg.waitForSelector('#dl', { state: 'attached' }); await pg.waitForTimeout(500); ok('Bill marcado y todo igual: no molesta', !(await pg.isVisible('#porec .card')));
  ok('no llama a ninguna función que cambie conteo o marcas', !S.otras.some(x => /pi9|audit_write/.test(x)), S.otras.join());
  ok('sin errores JS', !errs.length, errs.join(' | ')); await br.close(); console.log(bad ? `${bad} FALLAS` : 'TODO BIEN'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error('CRASH', e.message); process.exit(1); });
