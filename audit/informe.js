// Prime Audit · informe semanal para el jefe: qué corregir en Zoho. En inglés, muy simple y para impresora en blanco y negro.
// Solo cantidades: nunca dinero, precios ni pagos. Solo sale lo que Christian ya confirmó. Él lo revisa y lo manda; Audit no manda nada solo.
import { pdfDe } from './papel.js';
import { zohoAdjustmentCsv } from '../logic.js';
import { CONFIG } from '../config.js';

const S = 200 / 72, W = 612, H = 792, X = 40, AN = W - 80, PIE = 750; // puntos de una hoja carta
const TZ = 'America/New_York';
const dia = t => new Date(t).toLocaleDateString('en-US', { timeZone:TZ, month:'long', day:'numeric' });
const f2 = n => String(+Number(n || 0).toFixed(2));
const cajas = n => `${f2(n)} ${Math.abs(n) === 1 ? 'box' : 'boxes'}`;

// Lo que falta corregir + lo que ya va en un ajuste (X = audit_ajuste «ver»). Cada cosa sale en un solo lugar: factura, Bill, ajuste o producto por crear.
export function junta(D, X) {
  if (!X) return { ...D, stock:[], raras:D.raras.map(r => ({ ...r, solo:'x' })), nuevos:[], apagados:[], abiertos:[], otros:[], preguntas:[], sinAjuste:true };
  const en = new Map(X.abiertos.flatMap(a => a.lineas.map(l => [l.item_id, a.ref]))), off = new Set(X.apagados), doc = new Map(X.marcas.map(m => [m.item_id, m.number]));
  const compras = D.compras.map(c => ({ ...c, lineas:[...c.lineas] })), ya = new Set(compras.flatMap(c => c.lineas.map(l => l.item_id))), raras = [];
  for (const r of D.raras) {
    if (en.has(r.item_id)) continue;
    // Llegaron más de las que dice el Bill: se corrige el Bill.
    const b = X.bill_menos.find(b => b.item_id === r.item_id && Number(b.debe) - Number(b.ahora) === Number(r.cambio));
    if (b && !ya.has(r.item_id)) { const l = { item_id:r.item_id, name:r.name, ahora:b.ahora, debe:b.debe }, c = compras.find(c => c.number === b.number); if (c) c.lineas.push(l); else compras.push({ number:b.number, party:b.party, lineas:[l] }); continue; }
    raras.push({ ...r, doc:doc.get(r.item_id) });
  }
  const repite = new Map(X.repite.map(x => [x.number, x])), libre = s => !en.has(s.item_id) && !off.has(s.item_id);
  return { ...D, compras, stock:D.stock.filter(libre), raras:raras.filter(r => !off.has(r.item_id)), nuevos:X.nuevos,
    apagados:[...D.stock, ...raras].filter(s => off.has(s.item_id) && Number(s.cambio) > 0), abiertos:X.abiertos.filter(a => a.nuestro), otros:X.abiertos.filter(a => !a.nuestro),
    preguntas:D.no_llego.filter(l => repite.has(l.number)).map(l => ({ ...l, ...repite.get(l.number) })), no_llego:D.no_llego.filter(l => !repite.has(l.number)) };
}

// Datos → cuadros. D = lo que devuelve junta(). quita = lo que él sacó del informe; pone = lo que él quiso agregar.
export function cuadros(D, quita = new Set(), pone = new Set()) {
  const C = [], va = k => !quita.has(k);
  for (const f of D.facturas) if (va('f:' + f.number)) C.push({ k:'f:' + f.number, tit:`${f.number} · ${f.party || ''}`, cab:['Now', '', 'Change to'], an:[.56, .15, .07, .22],
    filas:f.lineas.map(l => ({ name:l.name, sub:l.en_lugar ? `We sent this instead of ${l.en_lugar}` : '', c:[Number(l.ahora) ? f2(l.ahora) : 'not there', '→', Number(l.debe) === 0 ? 'DELETE' : Number(l.ahora) ? f2(l.debe) : `ADD ${f2(l.debe)}`], tacha:Number(l.ahora) > 0 })),
    pie:[f.salio ? `This order shipped on ${dia(f.salio)}.` : '', f.draft ? 'This invoice is still a Draft. Fix it first, then click Mark As Sent.' : ''].filter(Boolean).join(' ') });
  for (const f of D.compras) if (va('c:' + f.number)) C.push({ k:'c:' + f.number, tit:`BILL ${f.number} · ${f.party || ''}`, cab:['Now', '', 'Change to'], an:[.56, .15, .07, .22],
    filas:f.lineas.map(l => ({ name:l.name, c:[Number(l.ahora) ? f2(l.ahora) : 'not there', '→', Number(l.ahora) ? f2(l.debe) : `ADD ${f2(l.debe)}`], tacha:Number(l.ahora) > 0 })), pie:'This is what came to the warehouse.' });
  if (D.apagados.some(s => va('a:' + s.item_id))) C.push({ k:'apagados', tit:'TURNED OFF IN ZOHO, BUT WE HAVE IT', cab:['First', 'Then'], an:[.5, .28, .22],
    filas:D.apagados.filter(s => va('a:' + s.item_id)).map(s => ({ name:s.name, c:['Mark as Active', `ADD ${f2(s.cambio)}`] })), pie:'' });
  const nv = D.nuevos.filter(x => va('p:' + x.ref));
  if (nv.length) C.push({ k:'nuevos', tit:'NOT IN ZOHO YET: please create', cab:['Unit', 'Quantity'], an:[.62, .16, .22], filas:nv.map(x => ({ name:x.name, c:[x.unit === 'MC' ? 'CASE' : x.unit || '', `ADD ${f2(x.qty)}`] })),
    pie:'Please use this exact name. It is the name printed on the box. If you already made it with another name, please tell us that name.' });
  // El ajuste va en un archivo: el jefe solo toca un botón. Si además lo suma a mano, queda dos veces.
  for (const a of D.abiertos) if (pone.has('j:' + a.ref)) C.push({ k:'j:' + a.ref, tit:'STOCK ADJUSTMENT: only click Convert to Adjusted', cab:['Change'], an:[.74, .26],
    filas:a.lineas.map(l => ({ name:l.name, c:[`${Number(l.qty) > 0 ? '+' : '−'}${f2(Math.abs(l.qty))}`] })), pie:`In Zoho: Inventory Adjustments, open ${a.ref}, click Convert to Adjusted. Please do not change these products by hand.${a.descripcion ? ` Why: ${a.descripcion}` : ''}` });
  for (const l of D.preguntas) if (pone.has('n:' + l.number)) C.push({ k:'n:' + l.number, info:true, tit:`QUESTION: what is ${l.po || 'Bill ' + l.number} for?`, cab:['Zoho added'], an:[.74, .26],
    filas:l.lineas.map(y => ({ name:y.name, c:[cajas(y.falta)] })), pie:`We have not received these boxes. ${f2(l.cajas)} of them are the same products and quantities that shipped on ${l.inv}.` });
  const nl = D.no_llego.filter(l => va('n:' + l.number));
  if (nl.length) C.push({ k:'no_llego', info:true, tit:'IN ZOHO, BUT NOT HERE YET: nothing to change', cab:['Document', 'Not here', 'Days'], an:[.5, .24, .16, .1],
    filas:nl.flatMap(l => l.lineas.map(y => ({ name:y.name, c:[l.po || `Bill ${l.number}`, cajas(y.falta), l.dias < 1 ? 'today' : f2(l.dias)] }))), pie:'If any of these boxes are not coming, please tell us.' });
  return C;
}

// Dibuja las hojas. Un cuadro que no cabe sigue en la hoja que viene, con su título otra vez.
export function hojas(D, C) {
  const P = []; let cx, y;
  const letra = (px, b) => { cx.font = `${b ? 'bold ' : ''}${px * S}px Arial, "Liberation Sans", Helvetica, sans-serif`; };
  const t = (s, x, yy, px, { b = false, max = AN, al = 'left', color = '#000' } = {}) => { letra(px, b); while (px > 6.5 && cx.measureText(s).width > max * S) letra(px -= .25, b); cx.fillStyle = color; cx.textAlign = al; cx.textBaseline = 'middle'; cx.fillText(s, x * S, yy * S); return cx.measureText(s).width / S; };
  const parte = (s, px, b, max) => { letra(px, b); const L = ['']; for (const w of String(s).split(' ')) { const z = L[L.length - 1] ? L[L.length - 1] + ' ' + w : w; if (cx.measureText(z).width <= max * S || !L[L.length - 1]) L[L.length - 1] = z; else L.push(w); } return L; };
  const caja = (x, yy, w, h, fill) => { if (fill) { cx.fillStyle = fill; cx.fillRect(x * S, yy * S, w * S, h * S); } cx.strokeStyle = '#000'; cx.lineWidth = .8 * S; cx.strokeRect(x * S, yy * S, w * S, h * S); };
  const nueva = () => { const c = document.createElement('canvas'); c.width = Math.round(W * S); c.height = Math.round(H * S); cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height); P.push(c); y = 40; };
  nueva();
  const n = C.filter(c => !c.info).length;
  t(n ? `${n} ${n === 1 ? 'thing' : 'things'} to fix in Zoho` : 'Nothing to fix in Zoho', X, y + 8, 24, { b:true }); y += 32;
  t(`${new Date(D.at).toLocaleDateString('en-US', { timeZone:TZ, month:'long', day:'numeric', year:'numeric' })} · From: Christian, Warehouse`, X, y, 11); y += 16;
  if (D.zoho_at) { t(`We looked at Zoho on ${new Date(D.zoho_at).toLocaleString('en-US', { timeZone:TZ, month:'long', day:'numeric', hour:'numeric', minute:'2-digit' })}. If you fixed something after that, thank you, please skip it.`, X, y, 11); y += 20; }
  let num = 0;
  for (const c of C) {
    const w = c.an.map(a => a * AN), xs = w.map((_, i) => X + w.slice(0, i).reduce((a, b) => a + b, 0)), pie = c.pie ? parte(c.pie, 11, false, AN - 20) : [];
    const F = c.filas.map(f => { const L = parte(f.name, 12.5, true, w[0] - 16), B = f.sub ? parte(f.sub, 10, false, w[0] - 16) : [], M = f.c.map((s, i) => i < f.c.length - 1 && s.length > 14 ? parte(s, 10.5, false, w[i + 1] - 12) : [s]);
      return { ...f, L, B, M, h:Math.max(28, L.length * 15 + B.length * 12.5 + 12, ...M.map(m => m.length * 13 + 12)) }; });
    const cab = sigue => { const hc = 26; cx.lineWidth = 2 * S; cx.strokeRect(X * S, y * S, AN * S, hc * S); t(`${c.info ? '' : num + '.  '}${c.tit}${sigue ? ' (continued)' : ''}`, X + 9, y + hc / 2 + .5, 13, { b:true, max:AN - 18 }); y += hc;
      caja(X, y, AN, 19, '#e4e4e4'); t('Product', X + 9, y + 10, 10.5, { b:true }); c.cab.forEach((s, i) => s && t(s, xs[i + 1] + w[i + 1] / 2, y + 10, 10.5, { b:true, al:'center', max:w[i + 1] - 4 })); y += 19; };
    if (!c.info) num++;
    const alto = pie.length * 14 + (pie.length ? 10 : 0), total = 45 + F.reduce((a, f) => a + f.h, 0) + alto;
    // Entero si cabe en una hoja; si no, al menos el título con su primer producto.
    if (y + (total < PIE - 60 ? total : 45 + F[0].h) > PIE) nueva();
    cab(false);
    F.forEach((f, i) => {
      if (y + f.h + (i === F.length - 1 ? alto : 0) > PIE) { nueva(); cab(true); }
      caja(X, y, AN, f.h); let yy = y + (f.h - f.L.length * 15 - f.B.length * 12.5) / 2 + 8;
      for (const s of f.L) { t(s, X + 9, yy, 12.5, { b:true, max:w[0] - 14 }); yy += 15; } yy -= 1; for (const s of f.B) { t(s, X + 9, yy, 10, { max:w[0] - 14 }); yy += 12.5; }
      f.M.forEach((m, j) => { const ult = j === f.M.length - 1, cxx = xs[j + 1] + w[j + 1] / 2, y0 = y + f.h / 2 - (m.length - 1) * 6.5 + .5;
        m.forEach((s, z) => { const px = ult && !c.info ? 15 : m.length > 1 ? 10.5 : 12.5, an = t(s, cxx, y0 + z * 13, px, { b:ult && !c.info, al:'center', max:w[j + 1] - 8 }); if (j === 0 && f.tacha) { cx.lineWidth = 1.4 * S; cx.beginPath(); cx.moveTo((cxx - an / 2 - 3) * S, y0 * S); cx.lineTo((cxx + an / 2 + 3) * S, y0 * S); cx.stroke(); } }); });
      y += f.h; });
    if (pie.length) { caja(X, y, AN, alto, '#f3f3f3'); pie.forEach((s, i) => t(s, X + 9, y + 12 + i * 14, 11, { max:AN - 16 })); y += alto; }
    y += 14;
  }
  P.forEach((c, i) => { cx = c.getContext('2d'); t(`Page ${i + 1} of ${P.length}`, W / 2, 772, 10, { al:'center' }); });
  return P;
}

// El archivo, con el mismo formato que Zoho aceptó el 29 de diciembre.
export const csvAjuste = f => '\ufeff' + zohoAdjustmentCsv(f.lineas.map(l => [f.fecha, 'Draft', f.ref, 'Physical inventory count', f.descripcion, Number(l.qty), '', l.name, l.sku || '', '', l.unit || '', CONFIG.zohoAccount, '', '']));

export function crearInforme({ $, esc, nn, pl, when, rpc }) {
  return async function informe() {
    const m = $('#m'); m.innerHTML = '<div id="r" class="noprint"><p class="help">Buscando qué falta corregir en Zoho…</p></div><div id="hojas"></div>';
    const aqui = () => m.isConnected && $('#hojas') && document.body.dataset.t === 'reporte';
    let D, X; try { [D, X] = await Promise.all([rpc('audit_informe', { p:{ dias:7 } }), rpc('audit_ajuste', { op:'ver', p:{} }).catch(() => null)]); if (!D?.facturas) throw new Error('La central no contestó.'); D = junta(D, X); }
    catch (e) { if (aqui()) { $('#r').innerHTML = `<div class="card bad"><div class="t">No pude preparar el informe</div><div class="m">${esc(/fetch|network/i.test(e.message) ? 'Sin internet. Prueba cuando vuelva la señal.' : e.message)}</div><button class="sb go2 big" id="ot">Probar otra vez</button></div>`; $('#ot').onclick = informe; } return; }
    const quita = new Set(), pone = new Set(D.abiertos.filter(a => a.estado === 'draft').map(a => 'j:' + a.ref)), elige = new Set(D.stock.map(s => s.item_id)); let pdf = null, arma = 0;
    const fila = (k, t, s, on) => `<label class="ro" style="cursor:pointer"><input type="checkbox" data-k="${esc(k)}" ${on ? 'checked' : ''} style="width:24px;height:24px;flex:none"><span class="g"><span class="t">${esc(t)}</span><span class="m">${esc(s)}</span></span></label>`;
    const lineas = L => L.slice(0, 3).map(l => l.name).join(', ') + (L.length > 3 ? ` y ${L.length - 3} más` : '');
    const motivo = s => s.motivo === 'bayonne' ? `Se trajo de Bayonne (${s.number})` : s.motivo === 'credito' ? `Crédito ${s.number}: no regresó` : s.motivo === 'contado' ? `La contaste el ${when(s.at)}` : `${s.number}: solo stock, sin tocar la factura`;
    const cambio = n => Number(n) > 0 ? `sumar ${nn(n)}` : `quitar ${nn(-n)}`;
    const L = [...D.facturas.map(f => fila('f:' + f.number, `${f.number} · ${f.party || ''}`, lineas(f.lineas) + (f.draft ? ' · sigue en Draft' : ''), true)),
      ...D.compras.map(f => fila('c:' + f.number, `Bill ${f.number} · ${f.party || ''}`, lineas(f.lineas), true)),
      ...D.apagados.map(s => fila('a:' + s.item_id, s.name, `Está apagado en Zoho: activarlo y ${cambio(s.cambio)}`, true)),
      ...D.nuevos.map(x => fila('p:' + x.ref, x.name, `No está en Zoho: crearlo con ${nn(x.qty)}`, true)),
      ...D.preguntas.map(l => fila('n:' + l.number, `Pregunta: ¿para qué es la ${l.po || 'Bill ' + l.number}?`, `Suma otra vez ${nn(l.cajas)} cajas que salieron en la ${String(l.inv).replace('INV-', '')}. Pon el ✓ si quieres preguntarle.`, false)),
      ...D.no_llego.map(l => fila('n:' + l.number, `${l.po || 'Bill ' + l.number} · no ha llegado`, lineas(l.lineas), true))];
    const caja = (id, name, s, on) => `<label class="ro" style="cursor:pointer"><input type="checkbox" data-aj="${esc(id)}" ${on ? 'checked' : ''} style="width:24px;height:24px;flex:none"><span class="g"><span class="t">${esc(name)}</span><span class="m">${esc(s)}</span></span></label>`;
    const raras = D.raras.filter(r => !r.doc && !r.solo), otras = D.raras.filter(r => r.doc || r.solo);
    const archivo = a => `<div class="card"><div class="t">${esc(a.ref)}</div>${a.descripcion ? `<div class="m">En Zoho dirá: «${esc(a.descripcion)}»</div>` : ''}<div class="m" style="margin-top:8px">${a.lineas.map(l => `${esc(l.name)}: <b>${cambio(l.qty)}</b>`).join('<br>')}</div>
      ${a.estado === 'draft' ? '<div class="m" style="margin-top:8px">✓ Ya está en Zoho, en Draft. Falta que tu jefe toque <b>Convert to Adjusted</b>.</div>' : `<div class="m" style="margin-top:8px">Todavía no está en Zoho.</div><button class="sb go2 big" data-baja="${esc(a.ref)}">Bajar el archivo</button><button class="link" style="display:block;margin:8px 0" data-quita="${esc(a.ref)}">No lo voy a usar</button>`}
      <label class="m" style="display:flex;gap:10px;align-items:center;margin-top:10px;cursor:pointer"><input type="checkbox" data-k="${esc('j:' + a.ref)}" ${a.estado === 'draft' ? 'checked' : ''} style="width:24px;height:24px;flex:none">Decirlo en el informe</label><div data-e></div></div>`;
    const ajuste = D.sinAjuste ? '<h2 class="gt">Ajuste para Zoho</h2><p class="err">No pude leer los ajustes. Abre el informe otra vez en un momento.</p>'
      : `<h2 class="gt">Ajuste para Zoho</h2>${D.abiertos.map(archivo).join('')}
      ${D.otros.length ? `<p class="help">En Zoho también hay ${pl(D.otros.length, 'ajuste', 'ajustes')} en Draft que no ${D.otros.length === 1 ? 'salió' : 'salieron'} de aquí: ${D.otros.map(a => esc(a.ref || 'sin número')).join(', ')}.</p>` : ''}
      ${D.stock.length ? `<p class="help">Esto no se arregla en ninguna factura.</p><div class="lst">${D.stock.map(s => caja(s.item_id, `${s.name}: ${cambio(s.cambio)}`, motivo(s), true)).join('')}</div>` : ''}
      ${raras.length ? `<p class="help">No cuadran y no sé por qué. Pon el ✓ solo si estás seguro de lo que hay.</p><div class="lst">${raras.map(r => caja(r.item_id, `${r.name}: ${cambio(r.cambio)}`, `Zoho dice ${nn(r.zoho)}. Según Audit debe decir ${nn(r.debe)}.`, false)).join('')}</div>` : ''}
      ${D.stock.length || raras.length ? `<button class="sb go2 big" id="haz"></button>${X.fresco ? '' : `<p class="help">Ahora no se puede: el stock de Zoho es de ${when(X.stock_at)}. Se lee de lunes a viernes, de 9:00 AM a 5:30 PM.</p>`}<div id="hze"></div>` : D.abiertos.length ? '' : '<p class="help">Nada que ajustar 👍</p>'}`;
    $('#r').innerHTML = `<div class="card"><div class="t" id="irs"></div><div class="m">Está en inglés y solo lleva lo que ya confirmaste. Revísalo abajo antes de mandarlo.<br>Zoho leído: ${when(D.zoho_at)}</div>
        <button class="sb go2 big" id="ws">Mandar por WhatsApp</button><button class="sb big" id="pr">Imprimir</button><div id="wst"></div></div>
      ${L.length ? `<h2 class="gt">Qué lleva<em>${L.length}</em></h2><p class="help">Quita el ✓ de lo que no quieras mandar.</p><div class="lst">${L.join('')}</div>` : ''}
      ${otras.length ? `<h2 class="gt">Falta que lo revises<em>${otras.length}</em></h2><div class="lst">${otras.map(r => `<div class="ro"><span class="g"><span class="t">${esc(r.name)}</span><span class="m">${r.doc ? `Se arregla en la factura ${esc(String(r.doc).replace('INV-', ''))}. Confírmala en «Para revisar» y sale en el informe.` : `Zoho dice ${nn(r.zoho)}. Según Audit debe decir ${nn(r.debe)}.`}</span></span></div>`).join('')}</div>` : ''}
      ${ajuste}<h2 class="gt">Así sale el informe</h2>`;
    const dibuja = () => { const id = ++arma, C = cuadros(D, quita, pone), P = hojas(D, C), n = C.filter(c => !c.info).length; if (id !== arma || !aqui()) return;
      $('#irs').textContent = n ? `${pl(n, 'cosa', 'cosas')} para corregir en Zoho` : 'Nada para corregir en Zoho 👍';
      $('#hojas').replaceChildren(...P.map((c, i) => { const im = new Image(); im.alt = `Informe semanal, página ${i + 1}`; im.src = c.toDataURL('image/png'); return im; }));
      pdf = new File([pdfDe(P)], `Zoho fixes ${new Date(D.at).toLocaleDateString('en-US', { timeZone:TZ, month:'short', day:'numeric', year:'numeric' }).replace(',', '')}.pdf`, { type:'application/pdf' }); $('#wst').innerHTML = ''; };
    dibuja();
    $('#r').querySelectorAll('[data-k]').forEach(i => i.onchange = () => { const k = i.dataset.k, mas = /^j:/.test(k) || D.preguntas.some(l => 'n:' + l.number === k), Z = mas ? pone : quita; if (i.checked === mas) Z.add(k); else Z.delete(k); dibuja(); });
    // Ajuste: la central pone las cantidades y guarda qué archivo salió.
    const guarda = f => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csvAjuste(f)], { type:'text/csv;charset=utf-8' })); a.download = `${f.ref}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
    const PASOS = '<b>Archivo guardado en Descargas.</b><br>1. En Zoho abre <b>Inventory Adjustments</b> e importa el archivo una sola vez.<br>2. Debe decir <b>0 skipped</b> y quedar en <b>Draft</b>.<br>3. Tu jefe toca <b>Convert to Adjusted</b>.';
    const boton = () => { const b = $('#haz'); if (b) { b.textContent = elige.size ? `Bajar ajuste para Zoho (${elige.size})` : 'Escoge qué ajustar'; b.disabled = !X.fresco || !elige.size; } }; boton();
    $('#r').querySelectorAll('[data-aj]').forEach(i => i.onchange = () => { if (i.checked) elige.add(i.dataset.aj); else elige.delete(i.dataset.aj); boton(); });
    if ($('#haz')) $('#haz').onclick = async () => { $('#haz').disabled = true; let f; try { f = await rpc('audit_ajuste', { op:'crear', p:{ items:[...elige] } }); } catch (e) { if (aqui()) { $('#hze').innerHTML = `<p class="err">${esc(e.message)}</p>`; boton(); } return; }
      guarda(f); if (!aqui()) return; await informe(); const c = $(`[data-baja="${f.ref}"]`)?.closest('.card'); if (c) { c.querySelector('[data-e]').innerHTML = `<p class="help">${PASOS}</p>`; c.scrollIntoView({ block:'center' }); } };
    $('#r').querySelectorAll('[data-baja]').forEach(b => b.onclick = async () => { const e = b.closest('.card').querySelector('[data-e]'); b.disabled = true; try { guarda(await rpc('audit_ajuste', { op:'bajar', p:{ ref:b.dataset.baja } })); e.innerHTML = `<p class="help">${PASOS}</p>`; } catch (x) { e.innerHTML = `<p class="err">${esc(x.message)}</p>`; } b.disabled = false; });
    $('#r').querySelectorAll('[data-quita]').forEach(b => b.onclick = async () => { if (!b.dataset.ok) { b.dataset.ok = 1; b.textContent = '¿Seguro? Bórralo también de Descargas. Toca otra vez para quitarlo'; return; }
      try { await rpc('audit_ajuste', { op:'quitar', p:{ ref:b.dataset.quita } }); if (aqui()) await informe(); } catch (x) { b.closest('.card').querySelector('[data-e]').innerHTML = `<p class="err">${esc(x.message)}</p>`; } });
    $('#pr').onclick = async () => { await Promise.all([...document.querySelectorAll('#hojas img')].map(i => i.decode().catch(() => {}))); print(); };
    // Él elige WhatsApp, el contacto, y envía.
    $('#ws').onclick = async () => {
      if (navigator.canShare?.({ files:[pdf] })) try { await navigator.share({ files:[pdf] }); return; } catch (e) { if (e.name === 'AbortError') return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(pdf); a.download = pdf.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      if ($('#wst')) $('#wst').innerHTML = `<p class="help">Lo guardé en Descargas: <b>${esc(pdf.name)}</b>. Adjúntalo en WhatsApp.</p>`;
    };
  };
}
