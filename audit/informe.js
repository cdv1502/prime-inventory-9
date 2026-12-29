// Prime Audit · informe semanal para el jefe: qué corregir en Zoho. En inglés, muy simple y para impresora en blanco y negro.
// Solo cantidades: nunca dinero, precios ni pagos. Solo sale lo que Christian ya confirmó. Él lo revisa y lo manda; Audit no manda nada solo.
import { pdfDe } from './papel.js';

const S = 200 / 72, W = 612, H = 792, X = 40, AN = W - 80, PIE = 750; // puntos de una hoja carta
const TZ = 'America/New_York';
const dia = t => new Date(t).toLocaleDateString('en-US', { timeZone:TZ, month:'long', day:'numeric' });
const f2 = n => String(+Number(n || 0).toFixed(2));
const cajas = n => `${f2(n)} ${Math.abs(n) === 1 ? 'box' : 'boxes'}`;

// Datos → cuadros. quita = lo que él sacó del informe; pone = lo raro que él quiso agregar.
export function cuadros(D, quita = new Set(), pone = new Set()) {
  const C = [], va = k => !quita.has(k);
  for (const f of D.facturas) if (va('f:' + f.number)) C.push({ k:'f:' + f.number, tit:`${f.number} · ${f.party || ''}`, cab:['Now', '', 'Change to'], an:[.56, .15, .07, .22],
    filas:f.lineas.map(l => ({ name:l.name, sub:l.en_lugar ? `We sent this instead of ${l.en_lugar}` : '', c:[Number(l.ahora) ? f2(l.ahora) : 'not there', '→', Number(l.debe) === 0 ? 'DELETE' : Number(l.ahora) ? f2(l.debe) : `ADD ${f2(l.debe)}`], tacha:Number(l.ahora) > 0 })),
    pie:[f.salio ? `This order shipped on ${dia(f.salio)}.` : '', f.draft ? 'This invoice is still a Draft. Fix it first, then click Mark As Sent.' : ''].filter(Boolean).join(' ') });
  for (const f of D.compras) if (va('c:' + f.number)) C.push({ k:'c:' + f.number, tit:`BILL ${f.number} · ${f.party || ''}`, cab:['Now', '', 'Change to'], an:[.56, .15, .07, .22],
    filas:f.lineas.map(l => ({ name:l.name, c:[Number(l.ahora) ? f2(l.ahora) : 'not there', '→', Number(l.ahora) ? f2(l.debe) : `ADD ${f2(l.debe)}`], tacha:Number(l.ahora) > 0 })), pie:'This is what came to the warehouse.' });
  const por = s => s.motivo === 'bayonne' ? `Came from Bayonne for ${s.number}` : s.motivo === 'contado' ? `We counted ${f2(s.contado)} on ${dia(s.at)}` : s.motivo === 'factura' ? `${s.number} shipped different` : 'Zoho does not match our count';
  const st = [...D.stock.map((s, i) => ({ ...s, k:`s:${s.motivo}:${s.number || ''}:${s.item_id}` })).filter(s => va(s.k)), ...D.raras.filter(r => pone.has('r:' + r.item_id)).map(r => ({ ...r, motivo:'otro' }))];
  if (st.length) C.push({ k:'stock', tit:'STOCK ONLY: please do not change any invoice', cab:['Why', 'Stock change'], an:[.42, .36, .22], filas:st.map(s => ({ name:s.name, c:[por(s), Number(s.cambio) > 0 ? `ADD ${f2(s.cambio)}` : `TAKE OUT ${f2(-s.cambio)}`] })), pie:'' });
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
  t(n ? `${n} ${n === 1 ? 'thing' : 'things'} to fix in Zoho` : 'Nothing to fix in Zoho this week', X, y + 8, 24, { b:true }); y += 32;
  t(`${new Date(D.at).toLocaleDateString('en-US', { timeZone:TZ, month:'long', day:'numeric', year:'numeric' })} · From: Christian, Warehouse`, X, y, 11); y += 16;
  if (D.zoho_at) { t(`We looked at Zoho on ${new Date(D.zoho_at).toLocaleString('en-US', { timeZone:TZ, month:'long', day:'numeric', hour:'numeric', minute:'2-digit' })}. If you fixed something after that, thank you, please skip it.`, X, y, 11); y += 20; }
  let num = 0;
  for (const c of C) {
    const w = c.an.map(a => a * AN), xs = w.map((_, i) => X + w.slice(0, i).reduce((a, b) => a + b, 0)), pie = c.pie ? parte(c.pie, 11, false, AN - 20) : [];
    const F = c.filas.map(f => { const L = parte(f.name, 12.5, true, w[0] - 16), B = f.sub ? parte(f.sub, 10, false, w[0] - 16) : [], M = f.c.map((s, i) => i < f.c.length - 1 && s.length > 14 ? parte(s, 10.5, false, w[i + 1] - 12) : [s]);
      return { ...f, L, B, M, h:Math.max(28, L.length * 15 + B.length * 12.5 + 12, ...M.map(m => m.length * 13 + 12)) }; });
    const cab = sigue => { const hc = 26; caja(X, y, AN, hc, '#000'); t(`${c.info ? '' : num + '.  '}${c.tit}${sigue ? ' (continued)' : ''}`, X + 9, y + hc / 2 + .5, 13, { b:true, max:AN - 18, color:'#fff' }); y += hc;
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

export function crearInforme({ $, esc, nn, pl, when, rpc }) {
  return async function informe() {
    const m = $('#m'); m.innerHTML = '<div id="r" class="noprint"><p class="help">Buscando qué falta corregir en Zoho…</p></div><div id="hojas"></div>';
    const aqui = () => m.isConnected && $('#hojas') && document.body.dataset.t === 'reporte';
    let D; try { D = await rpc('audit_informe', { p:{ dias:7 } }); if (!D?.facturas) throw new Error('La central no contestó.'); }
    catch (e) { if (aqui()) { $('#r').innerHTML = `<div class="card bad"><div class="t">No pude preparar el informe</div><div class="m">${esc(/fetch|network/i.test(e.message) ? 'Sin internet. Prueba cuando vuelva la señal.' : e.message)}</div><button class="sb go2 big" id="ot">Probar otra vez</button></div>`; $('#ot').onclick = informe; } return; }
    const quita = new Set(), pone = new Set(); let pdf = null, arma = 0;
    const fila = (k, t, s, on) => `<label class="ro" style="cursor:pointer"><input type="checkbox" data-k="${esc(k)}" ${on ? 'checked' : ''} style="width:24px;height:24px;flex:none"><span class="g"><span class="t">${esc(t)}</span><span class="m">${esc(s)}</span></span></label>`;
    const lineas = L => L.slice(0, 3).map(l => l.name).join(', ') + (L.length > 3 ? ` y ${L.length - 3} más` : '');
    const motivo = s => s.motivo === 'bayonne' ? `Se trajo de Bayonne (${s.number})` : s.motivo === 'contado' ? `La contaste el ${when(s.at)}` : `${s.number}: solo stock, sin tocar la factura`;
    const cambio = n => Number(n) > 0 ? `sumar ${nn(n)}` : `quitar ${nn(-n)}`;
    const L = [...D.facturas.map(f => fila('f:' + f.number, `${f.number} · ${f.party || ''}`, lineas(f.lineas) + (f.draft ? ' · sigue en Draft' : ''), true)),
      ...D.compras.map(f => fila('c:' + f.number, `Bill ${f.number} · ${f.party || ''}`, lineas(f.lineas), true)),
      ...D.stock.map(s => fila(`s:${s.motivo}:${s.number || ''}:${s.item_id}`, `${s.name}: ${cambio(s.cambio)}`, motivo(s), true)),
      ...D.no_llego.map(l => fila('n:' + l.number, `${l.po || 'Bill ' + l.number} · no ha llegado`, lineas(l.lineas), true))];
    $('#r').innerHTML = `<div class="card"><div class="t" id="irs"></div><div class="m">Está en inglés y solo lleva lo que ya confirmaste. Revísalo abajo antes de mandarlo.<br>Zoho leído: ${when(D.zoho_at)}</div>
        <button class="sb go2 big" id="ws">Mandar por WhatsApp</button><button class="sb big" id="pr">Imprimir</button><div id="wst"></div></div>
      ${L.length ? `<h2 class="gt">Qué lleva<em>${L.length}</em></h2><p class="help">Quita el ✓ de lo que no quieras mandar.</p><div class="lst">${L.join('')}</div>` : ''}
      ${D.raras.length ? `<h2 class="gt">No cuadran y no sé por qué<em>${D.raras.length}</em></h2><p class="help">No van en el informe. Si sabes que es un error de Zoho, pon el ✓.</p><div class="lst">${D.raras.map(r => fila('r:' + r.item_id, r.name, `Zoho dice ${nn(r.zoho)}. Según Audit debe decir ${nn(r.debe)}: ${cambio(r.cambio)}`, false)).join('')}</div>` : ''}<h2 class="gt">Así sale</h2>`;
    const dibuja = () => { const id = ++arma, C = cuadros(D, quita, pone), P = hojas(D, C), n = C.filter(c => !c.info).length; if (id !== arma || !aqui()) return;
      $('#irs').textContent = n ? `${pl(n, 'cosa', 'cosas')} para corregir en Zoho` : 'Nada para corregir en Zoho 👍';
      $('#hojas').replaceChildren(...P.map((c, i) => { const im = new Image(); im.alt = `Informe semanal, página ${i + 1}`; im.src = c.toDataURL('image/png'); return im; }));
      pdf = new File([pdfDe(P)], `Zoho fixes ${new Date(D.at).toLocaleDateString('en-US', { timeZone:TZ, month:'short', day:'numeric', year:'numeric' }).replace(',', '')}.pdf`, { type:'application/pdf' }); $('#wst').innerHTML = ''; };
    dibuja();
    $('#r').querySelectorAll('[data-k]').forEach(i => i.onchange = () => { const k = i.dataset.k, Z = k.startsWith('r:') ? pone : quita; if (i.checked === k.startsWith('r:')) Z.add(k); else Z.delete(k); dibuja(); });
    $('#pr').onclick = async () => { await Promise.all([...document.querySelectorAll('#hojas img')].map(i => i.decode().catch(() => {}))); print(); };
    // Él elige WhatsApp, el contacto, y envía.
    $('#ws').onclick = async () => {
      if (navigator.canShare?.({ files:[pdf] })) try { await navigator.share({ files:[pdf] }); return; } catch (e) { if (e.name === 'AbortError') return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(pdf); a.download = pdf.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      if ($('#wst')) $('#wst').innerHTML = `<p class="help">Lo guardé en Descargas: <b>${esc(pdf.name)}</b>. Adjúntalo en WhatsApp.</p>`;
    };
  };
}
