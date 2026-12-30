// Pone las marcas sobre el invoice ORIGINAL de Zoho (PDF): ✓ en lo que salió; línea gris, número grande y texto en lo que no.
// Pensado para impresora en blanco y negro. No cambia el PDF: dibuja cada página como imagen y pone las marcas encima.
// Si no encuentra cada producto con seguridad, no imprime nada con marcas (mejor nada que una marca en la línea equivocada).
const PDFJS = globalThis.PDFJS_LAB || 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
const NUM = /^-?[\d,]+\.\d+$/, aNum = s => Number(String(s).replace(/,/g, ''));
const igual = (a, b) => Math.abs(Number(a) - Number(b)) < 0.0051;
const f2 = n => String(+Number(n || 0).toFixed(2));

// Filas del invoice en una página: número de línea a la izquierda y al menos tres cantidades en la misma altura.
// izq = dónde empieza el nombre del producto: en la factura después de 140; en la Sales Order un poco antes.
// soloQty = la P.O. de Zoho no trae precios: la única cantidad es la que está alineada con el título "Qty".
export function filasDe(items, izq = 140, soloQty = false) {
  const F = [], tq = soloQty ? items.find(o => o.s === 'Qty' && items.some(d => d.s === 'Description' && Math.abs(d.y - o.y) < 4)) : null;
  for (const w of items) {
    if (!/^\d{1,3}$/.test(w.s) || w.x >= 60) continue;
    const cant = items.filter(o => Math.abs(o.y - w.y) < 4 && o.x > w.x + w.w && NUM.test(o.s)).sort((a, b) => a.x - b.x);
    if (tq && cant.length < 3) {
      const q = cant.filter(o => Math.abs(o.x + o.w - tq.x - tq.w) < 4); if (q.length !== 1) continue;
      F.push({ n:Number(w.s), y:w.y, h:w.h, qty:aNum(q[0].s), qx0:q[0].x, qx1:q[0].x + q[0].w, rx0:q[0].x + q[0].w, unidad:false, solo:true, x0:w.x, x1:q[0].x + q[0].w });
      continue;
    }
    if (cant.length < 3) continue;
    const q = cant[cant.length - 3], fin = cant[cant.length - 1]; // siempre: Qty, Rate, Amount
    F.push({ n:Number(w.s), y:w.y, h:w.h, qty:aNum(q.s), qx0:q.x, qx1:q.x + q.w, rx0:cant[cant.length - 2].x, unidad:items.some(o => Math.abs(o.x + o.w - q.x - q.w) < 3 && o.y > w.y + 6 && o.y < w.y + 16), x0:w.x, x1:fin.x + fin.w });
  }
  F.sort((a, b) => a.y - b.y);
  F.forEach((f, i) => {
    f.y1 = F[i + 1] ? F[i + 1].y - (f.solo ? 11 : 4) : f.y + (f.solo ? 42 : 38); // en la P.O. la raya va 11 puntos arriba del producto que sigue
    const desc = items.filter(o => o.x > izq && o.x + o.w < f.qx0 + 2 && o.y > f.y - 3 && o.y < f.y1 + (F[i + 1] ? 0 : 14)).sort((a, b) => a.y - b.y);
    const mia = []; for (const o of desc) if (!mia.length || o.y - mia[mia.length - 1].y < 16) mia.push(o); // en la última fila no toma el texto de abajo
    f.dx = mia.length ? Math.min(...mia.map(o => o.x)) : 145; f.db = mia.length ? Math.max(...mia.map(o => o.y + o.h)) : f.y + f.h;
    f.dr = mia.length ? Math.max(...mia.filter(o => o.y + o.h > f.db - 3).map(o => o.x + o.w)) : f.dx; f.desc = mia.map(o => o.s).join(' ').trim();
  });
  return F;
}
// Une cada producto de Audit con su línea (o líneas, si Zoho repite el producto). Devuelve Map fila → { salio, pide, l }.
export function empareja(filas, lineas) {
  const N = new Map(); for (const f of filas) { if (N.has(f.n)) return null; N.set(f.n, f); }
  for (let i = 1; i <= filas.length; i++) if (!N.has(i)) return null; // falta un número: el PDF no se leyó completo
  const pos = new Set(lineas.map(l => l.pos)), R = new Map();
  for (const l of lineas) {
    const f = N.get(l.pos); if (!f || R.has(f)) return null;
    const fs = [f];
    if (!igual(f.qty, l.qty)) {
      const mas = filas.filter(o => !pos.has(o.n) && o.desc === f.desc && !R.has(o));
      fs.push(...mas); if (!igual(fs.reduce((a, o) => a + o.qty, 0), l.qty)) return null;
    }
    R.set(f, null); fs.forEach(o => R.set(o, { l }));
  }
  return R;
}
// Busca dónde cabe la nota: debajo de todo el texto, o a la derecha, debajo del total. Mira los puntos de la imagen: nunca escribe sobre texto, líneas ni dibujos.
function huecoPara({ cx, it, H, W }, pie, letra) {
  const S = 200 / 72;
  for (const [x, px, alto] of [[50, 9.5, 13], [50, 8.5, 11], [310, 9.5, 13], [310, 8.5, 11], [310, 7.5, 9.5]]) {
    letra(cx, px); const an = Math.max(...pie.map(t => cx.measureText(t).width)) / S, al = alto * pie.length; if (x + an > W - 40) continue;
    const y0 = Math.max(...it.filter(t => t.y < H - 60 && t.x < x + an && t.x + t.w > x).map(t => t.y + t.h), 60) + 10;
    for (let y = y0; y + al < H - 40; y += 3) {
      const d = cx.getImageData((x - 4) * S, (y - 4) * S, (an + 8) * S, (al + 6) * S).data; let a = 255, b = 0;
      for (let i = 0; i < d.length; i += 4) { const l = d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11; if (l < a) a = l; if (l > b) b = l; }
      if (b - a < 24) return { x, y, px, alto };
    }
  }
  return null;
}
const cuantos = e => `${e.length} ITEM${e.length === 1 ? '' : 'S'}`;
// Lo que salió y no está en la hoja va ARRIBA de la primera página, en un cuadro de borde grueso y letra grande: el jefe no leyó el aviso cuando iba abajo.
// Fondo blanco: el negro gastaba mucha tinta (Christian, 29 dic).
// La hoja original se baja sin achicarla (a lo más un 5 %), así el cuadro no tapa nada y todo se lee. Con muchos productos, la lista va en la página 2.
function avisoArriba(P, extras, { S, letra, nueva, number, enEspera }) {
  const { c, H, W } = P[0], cabe = extras.length <= 8, X = 36, an = W - 72, alto = 19, cab = 44;
  const caja = (cx, y, L, titulo, sub) => {
    const t = (s, x, yy, px, max) => { letra(cx, px); while (px > 6 && cx.measureText(s).width > max * S) letra(cx, px -= .25); cx.fillText(s, x * S, yy * S); };
    cx.textBaseline = 'middle'; cx.textAlign = 'left'; cx.fillStyle = cx.strokeStyle = '#000';
    t(titulo, X + 10, y + 17, 21, an - 20); t(sub, X + 10, y + 35, 9.5, an - 20);
    if (L.length) { cx.lineWidth = 1.5 * S; cx.beginPath(); cx.moveTo(X * S, (y + cab) * S); cx.lineTo((X + an) * S, (y + cab) * S); cx.stroke(); }
    L.forEach((e, i) => { const m = y + cab + 5 + alto * (i + .5); cx.lineWidth = 1.2 * S; cx.strokeRect((X + 10) * S, (m - 5) * S, 10 * S, 10 * S); t(f2(e.qty), X + 30, m, 15, 50); t(e.name, X + 88, m, 12.5, an - 98); });
    const h = cab + (L.length ? 10 + alto * L.length : 0); cx.lineWidth = 4 * S; cx.strokeRect((X + 2) * S, (y + 2) * S, (an - 4) * S, (h - 4) * S); return h;
  };
  const titulo = `ADD ${extras.length === 1 ? 'THIS ITEM' : `THESE ${extras.length} ITEMS`} TO THE INVOICE`, va = extras.length === 1 ? (enEspera ? 'It is going' : 'It shipped') : (enEspera ? 'They are going' : 'They shipped');
  // Zoho hace hojas A4, y en papel carta la impresora las achica. Estas hojas se arman tamaño carta para que salgan completas de ancho.
  const n = nueva(true), h = caja(n.cx, 20, cabe ? extras : [], titulo, cabe ? `${va} with this order, but ${extras.length === 1 ? 'it is' : 'they are'} not in the list below.` : `${va} with this order, but they are not in the list below. See the next page.`);
  // Parte de la hoja que tiene algo escrito, para aprovechar el margen blanco.
  const usado = p => { const { width:w, height:z } = p.c, d = p.cx.getImageData(0, 0, w, z).data; let a = 0, b = z - 1;
    const vacia = y => { for (let i = y * w * 4, f = i + w * 4; i < f; i += 4) if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) return false; return true; };
    while (a < b && vacia(a)) a++; while (b > a && vacia(b)) b--; return [Math.max(0, a - 2), Math.min(z, b + 3)]; };
  const num = t => t.y > H - 60 && /^\d{1,3}$/.test(t.s); // el número de página
  // Hasta dónde hay productos o texto (sin el número de página ni el marco vacío).
  const hasta = p => (Math.max(0, ...p.it.filter(t => !num(t)).map(t => t.y + t.h), ...p.F.slice(-1).map(f => f.y1)) + 8) * S;
  const [a, b] = usado(P[0]);
  // Siempre a tamaño normal: lo que no quepa debajo del cuadro sigue en otra hoja, cortado entre dos productos.
  const { it, F } = P[0], y0 = Math.round(Math.max(a, (20 + h + 10) * S)), cupo = n.c.height - 18 * S - y0, fin = Math.min(b, hasta(P[0]));
  let corte = b, sigue = null, junta = 0, k = 1;
  if (fin - a <= cupo) corte = Math.min(b, a + cupo);
  else if (cupo / (fin - a) >= .95) { k = cupo / (fin - a); corte = fin; } // por un renglón no se gasta otra hoja
  else {
    const u = F[F.length - 1], abajo = u ? it.filter(t => t.y > u.y + 20 && t.y >= u.db + 4 && !num(t)).map(t => t.y - 6) : [];
    const puntos = [...F.map(f => f.y - 4), ...(u && abajo.length ? [Math.min(...abajo)] : [])].map(y => Math.round(y * S)).filter(y => y - a <= cupo && y > a);
    corte = puntos.length > 1 ? Math.max(...puntos) : a; // si no cabe ni un producto, el cuadro va solo y la hoja completa detrás
    const q = nueva(corte > a); q.cx.textBaseline = 'top'; q.cx.fillStyle = '#000'; if (number && corte > a) { letra(q.cx, 9.5); q.cx.fillText(`${number} (CONTINUED)`, X * S, 20 * S); }
    if (corte === a) q.cx.drawImage(c, 0, 0);
    else {
      const y1 = Math.round(38 * S), al = Math.round(fin - corte); q.cx.drawImage(c, 0, corte, c.width, al, 0, y1, c.width, al);
      // Si lo de la hoja que sigue cabe debajo, va en el mismo papel.
      const o = P[1]; if (o) { const [a2, b2] = usado(o), al2 = Math.round(Math.min(b2, hasta(o)) - a2), y2 = y1 + al + Math.round(6 * S); if (y2 + al2 <= q.c.height - 18 * S) { q.cx.drawImage(o.c, 0, a2, o.c.width, al2, 0, y2, o.c.width, al2); junta = 1; } }
    }
    sigue = q;
  }
  if (corte > a) { n.cx.imageSmoothingQuality = 'high'; n.cx.drawImage(c, 0, a, c.width, corte - a, c.width * (1 - k) / 2, y0, c.width * k, (corte - a) * k); }
  P[0] = { ...P[0], c:n.c, cx:n.cx }; if (sigue) P.splice(1, junta, sigue);
  if (!cabe) { const L = []; for (let i = 0; i < extras.length; i += 34) { const q = nueva(); caja(q.cx, 40, extras.slice(i, i + 34), titulo, `${number}${number ? ' · ' : ''}${va} with this order, but they are not in the list.`); L.push(q); } P.splice(1, 0, ...L); }
}
export async function hojasMarcadas(data, { lineas, marca, extras = [], directo = {}, pendiente = {}, bayonne = {}, number = '', enEspera = false, orden = false, recibo = false }) {
  const lib = await import(PDFJS + 'pdf.min.mjs'); lib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
  const pdf = await lib.getDocument({ data }).promise, S = 200 / 72, P = [], M = Object.fromEntries((marca || []).map(m => [m.item_id, m]));
  let texto = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const pg = await pdf.getPage(i), v1 = pg.getViewport({ scale:1 }), vp = pg.getViewport({ scale:S }), c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
    const it = (await pg.getTextContent()).items.filter(t => t.str?.trim()).map(t => { const [x, y] = v1.convertToViewportPoint(t.transform[4], t.transform[5]), h = Math.hypot(t.transform[2], t.transform[3]);
      return { s:t.str.trim(), x, y:y - h * .8, w:t.width, h }; });
    texto += ' ' + it.map(t => t.s).join(' ');
    await pg.render({ canvasContext:cx, viewport:vp }).promise;
    P.push({ c, cx, it, H:v1.height, W:v1.width, F:filasDe(it, orden || recibo ? 100 : 140, recibo) });
  }
  if (number && !texto.replace(/\s+/g, '').includes(number.replace(/\s+/g, ''))) throw new Error('Zoho mandó otro documento. No lo marqué.');
  const R = empareja(P.flatMap(p => p.F), lineas);
  if (!R) throw new Error(`No pude ubicar cada producto con seguridad en ${recibo ? 'esta P.O.' : orden ? 'esta orden' : 'este invoice'}, así que no puse marcas. Tu marca sí está guardada en Audit. Imprímelo desde Zoho y márcalo a mano.`);
  if (lineas.some(l => !M[l.item_id] || !igual(M[l.item_id].facturado, l.qty)) || (marca || []).some(m => !lineas.some(l => l.item_id === m.item_id)))
    throw new Error(`El jefe cambió esta ${recibo ? 'P.O.' : orden ? 'orden' : 'factura'} después de tu marca. Revísala primero y luego imprime.`);
  // Línea que el jefe escribió a mano en Zoho, sin elegir el producto: Audit no la recibe y Christian la agrega aparte. Si es la misma y con la misma
  // cantidad, lleva su ✓ en su línea y no se pide agregarla otra vez.
  const suelta = P.flatMap(p => p.F).filter(f => !R.get(f)), pal = s => String(s).toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean).map(w => w.replace(/^(\d+)G$/, '$1'));
  extras = extras.filter(e => {
    const f = M[e.item_id] || recibo ? [] : suelta.filter(o => igual(o.qty, e.qty) && pal(e.name).every(w => pal(o.desc).includes(w)));
    if (f.length !== 1 || extras.filter(o => o.item_id === e.item_id).length > 1) return true;
    suelta.splice(suelta.indexOf(f[0]), 1); R.set(f[0], { l:e }); M[e.item_id] = { salio:e.qty, facturado:e.qty }; lineas = [...lineas, e]; return false;
  });
  // Si un producto está en dos líneas, lo que salió se reparte de arriba a abajo.
  const queda = Object.fromEntries(lineas.map(l => [l.item_id, Number(M[l.item_id].salio)])), ult = {};
  for (const p of P) for (const f of p.F) if (R.get(f)) ult[R.get(f).l.item_id] = f;
  for (const p of P) for (const f of p.F) {
    const e = R.get(f); if (!e) continue;
    const id = e.l.item_id, m = M[id], sal = f === ult[id] ? queda[id] : Math.min(f.qty, queda[id]); queda[id] = +(queda[id] - sal).toFixed(3);
    const { cx } = p, t = (px, b = true) => { cx.font = `${b ? 'bold ' : ''}${px * S}px "DejaVu Sans", Verdana, Arial, sans-serif`; };
    const bien = igual(sal, f.qty) && !m.cambio_por && !m.sinRevisar;
    const notas = [];
    if (recibo) { // P.O.: lo que llegó del proveedor
      if (m.sinRevisar) notas.push('NOT CHECKED');
      else if (!bien) notas.push(sal > f.qty ? `RECEIVED ${f2(sal)} (ORDERED ${f2(f.qty)})` : sal === 0 ? 'NOT RECEIVED' : `RECEIVED ${f2(sal)} OF ${f2(f.qty)}`);
    } else if (enEspera) { // todavía no salió nada: dice qué se espera y cómo va a salir
      const w = f === ult[id] ? Number(m.espera) || 0 : 0;
      if (m.cambio_por && f === ult[id]) notas.push(`SENDING INSTEAD: ${m.cambio_por} — ${f2(m.cambio_qty)}`);
      if (w) notas.push(`WAITING FOR ${f2(w)}${sal ? ` · ${f2(sal)} READY` : ''}`);
      else if (!bien && !m.cambio_por) notas.push(sal > f.qty ? `SENDING ${f2(sal)} (ORDERED ${f2(f.qty)})` : m.espera ? 'WAITING' : sal === 0 ? 'NOT SENDING' : `SENDING ${f2(sal)} OF ${f2(f.qty)}`);
    } else if (m.cambio_por && f === ult[id]) notas.push(`SENT INSTEAD: ${m.cambio_por} — ${f2(m.cambio_qty)}`);
    else if (!bien) notas.push(sal > f.qty ? `SHIPPED ${f2(sal)} (ORDERED ${f2(f.qty)})` : sal === 0 ? 'NOT SHIPPED' : `SHIPPED ${f2(sal)} OF ${f2(f.qty)}`);
    if (Number(pendiente[id]) > 0 && f === ult[id]) notas[0] = `${notas[0] ? notas[0] + ' · ' : ''}${f2(pendiente[id])} TO SHIP LATER`;
    if (Number(bayonne[id]) > 0 && f === ult[id]) notas.push(`${f2(bayonne[id])} FROM BAYONNE`);
    if (directo[id]) notas.push(`SHIPPED DIRECT BY SUPPLIER (${directo[id]})`);
    if (!bien && !m.sinRevisar) { cx.save(); cx.globalCompositeOperation = 'multiply'; cx.fillStyle = '#d4d4d4'; cx.fillRect((f.x0 - 9) * S, (f.y - (f.solo ? 10 : 4)) * S, (f.x1 - f.x0 + 11) * S, (f.y1 - f.y + (f.solo ? 10 : 4)) * S); cx.restore(); }
    cx.fillStyle = '#000'; cx.strokeStyle = '#000'; cx.textBaseline = 'top';
    if (m.sinRevisar) { /* sin marca: solo la nota */ }
    else if (bien) { // ✓ en la misma línea que la cantidad, en el hueco antes del precio; si el precio es muy largo, a la izquierda de la cantidad
      const hueco = f.rx0 - f.qx1 - 8, k = hueco >= 9 ? Math.min(14, hueco) : 11, x = (hueco >= 9 ? f.qx1 + 4 + Math.min(5.4, (hueco - k) / 2) : f.qx0 - 4 - k) * S, y = (f.y + f.h * .5 - k * .37) * S, u = k * S / 15;
      cx.lineWidth = 2.4 * S * k / 14; cx.lineJoin = 'round'; cx.beginPath(); cx.moveTo(x, y + 6 * u); cx.lineTo(x + 5 * u, y + 11 * u); cx.lineTo(x + 15 * u, y); cx.stroke(); }
    else if (f.unidad) { // debajo de la cantidad dice CASE: el número va al lado, en el hueco antes del precio
      const hueco = f.rx0 - f.qx1 - 6; let px = 16; t(px); while (px > 7 && cx.measureText(f2(sal)).width > hueco * S) t(px -= .5);
      cx.textAlign = 'center'; cx.fillText(f2(sal), (f.qx1 + f.rx0) / 2 * S, (f.y + f.h / 2 - px * .42) * S); cx.textAlign = 'left'; }
    else { t(f2(sal).length > 3 ? 11 : 16); cx.textAlign = 'right'; cx.fillText(f2(sal), f.qx1 * S, (f.y + 13) * S); cx.textAlign = 'left'; }
    if (notas.length) {
      const s = notas.join(' · '); let px = 8.5, x = f.dx, y = f.db + 2.5, ancho = f.qx1 - 46 - x;
      if (y + 8.5 > f.y1) { x = f.dr + 6; y = f.db - 9; ancho = f.qx1 - 46 - x; if (ancho < 110) { x = f.qx1 + 6; y = f.y + 13; ancho = f.x1 - x; } } // sin espacio debajo del nombre
      t(px); while (px > 5 && cx.measureText(s).width > ancho * S) t(px -= .25);
      cx.fillText(s, x * S, y * S);
    }
  }
  const letra = (cx, px) => { cx.font = `bold ${px * S}px "DejaVu Sans", Verdana, Arial, sans-serif`; };
  const nueva = (carta = false) => { const c = document.createElement('canvas'); c.width = P[0].c.width; c.height = carta ? Math.min(P[0].c.height, Math.round(c.width * 11 / 8.5)) : P[0].c.height; const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height); return { c, cx, it:[], H:P[0].H, W:P[0].W }; };
  // Avisos cortos en un espacio en blanco de la última página. El de la orden en espera va en una hoja aparte si no cabe.
  const pie = [...(enEspera ? ['ORDER ON HOLD. NOTHING HAS SHIPPED YET.', 'Check = ready. Gray = waiting or changed.'] : []), ...(extras.length && P.length > 1 ? [`${cuantos(extras)} TO ADD: SEE THE TOP OF PAGE 1.`] : [])];
  if (pie.length) {
    let p = P[P.length - 1], h = huecoPara(p, pie, letra);
    if (!h && enEspera) { p = nueva(); P.push(p); h = { x:50, y:60, px:9.5, alto:13 }; if (number) pie.unshift(number); }
    if (h) { const { cx } = p; cx.fillStyle = '#000'; cx.textBaseline = 'top'; cx.textAlign = 'left'; letra(cx, h.px); pie.forEach((t, i) => { cx.fillText(t, h.x * S, (h.y + h.alto * i) * S); p.it.push({ s:t, x:h.x, y:h.y + h.alto * i, w:cx.measureText(t).width / S, h:h.px }); }); }
  }
  if (extras.length) avisoArriba(P, extras, { S, letra, nueva, number, enEspera });
  return P.map(p => p.c);
}

// Un PDF con las páginas marcadas, para mandarlo por WhatsApp como los papeles escaneados de siempre.
export function pdfDe(hojas) {
  const te = new TextEncoder(), T = [], X = []; let n = 0;
  const pon = b => { const u = typeof b === 'string' ? te.encode(b) : b; T.push(u); n += u.length; }, obj = (i, ...b) => { X[i] = n; pon(`${i} 0 obj\n`); b.forEach(pon); pon('\nendobj\n'); };
  pon('%PDF-1.4\n'); obj(1, '<</Type/Catalog/Pages 2 0 R>>');
  obj(2, `<</Type/Pages/Count ${hojas.length}/Kids[${hojas.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`);
  hojas.forEach((c, i) => {
    const k = 3 + i * 3, w = +(c.width * .36).toFixed(2), h = +(c.height * .36).toFixed(2), d = `q ${w} 0 0 ${h} 0 0 cm /I Do Q`; // 200 puntos por pulgada → 72
    const b = atob(c.toDataURL('image/jpeg', .85).split(',')[1]), J = new Uint8Array(b.length); for (let z = 0; z < b.length; z++) J[z] = b.charCodeAt(z);
    obj(k, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Resources<</XObject<</I ${k + 1} 0 R>>>>/Contents ${k + 2} 0 R>>`);
    obj(k + 1, `<</Type/XObject/Subtype/Image/Width ${c.width}/Height ${c.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${J.length}>>stream\n`, J, '\nendstream');
    obj(k + 2, `<</Length ${d.length}>>stream\n${d}\nendstream`);
  });
  const x0 = n; pon(`xref\n0 ${X.length}\n0000000000 65535 f \n${X.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${X.length}/Root 1 0 R>>\nstartxref\n${x0}\n%%EOF`);
  return new Blob(T, { type:'application/pdf' });
}
