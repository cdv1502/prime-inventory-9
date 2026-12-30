// Prime Audit · «Llegó sin P.O.»: alguien trae mercancía y todavía no existe la P.O. Suma a nuestro stock al guardar.
// Cuando el jefe hace la P.O. o el Bill, aquí se pregunta si es la misma, para no sumarla dos veces. No escribe en Zoho ni en PI9.
import { errTxt } from './simple.js';
import { pdfDe } from './papel.js';

const K = 'audit.llegada.';
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16));
const num = v => String(+Number(v).toFixed(2)), total = L => +L.reduce((a, l) => a + Number(l.qty || 0), 0).toFixed(2);

// La hoja para imprimir: carta, en inglés, blanco y negro y sin fondos oscuros.
export function hojasLlegada(x) {
  const S = 200 / 72, W = 612, A = 792, IZ = 54, DE = 558, P = []; let cx, y;
  const letra = (n, b) => { cx.font = `${b ? 'bold ' : ''}${n * S}px Arial, Helvetica, sans-serif`; }, pon = (t, a, b) => cx.fillText(t, a * S, b * S), raya = (b, g = 1) => cx.fillRect(IZ * S, b * S, (DE - IZ) * S, g * S);
  const parte = (t, ancho) => { const L = []; let l = ''; for (let w of String(t).split(/\s+/)) { while (cx.measureText(w).width > ancho * S) { let k = w.length - 1; while (k > 1 && cx.measureText(w.slice(0, k)).width > ancho * S) k--; if (l) { L.push(l); l = ''; } L.push(w.slice(0, k)); w = w.slice(k); }
    const m = l ? l + ' ' + w : w; if (cx.measureText(m).width > ancho * S) { L.push(l); l = w; } else l = m; } if (l) L.push(l); return L; };
  const columnas = () => { letra(10, true); pon('#', IZ, y); pon('PRODUCT', IZ + 28, y); cx.textAlign = 'right'; pon('BOXES', DE, y); cx.textAlign = 'left'; raya(y + 6, 1.2); y += 8; };
  const hoja = () => { const c = document.createElement('canvas'); c.width = Math.round(W * S); c.height = Math.round(A * S); cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height); cx.fillStyle = '#000'; cx.textBaseline = 'alphabetic'; P.push(c); y = 66; };
  const fecha = new Date(x.at).toLocaleString('en-US', { timeZone:'America/New_York', month:'long', day:'numeric', year:'numeric', hour:'numeric', minute:'2-digit' }).replace(/\u202f/g, ' ');
  hoja(); letra(20, true); pon(x.titulo ? 'Goods received' : 'Goods received without P.O.', IZ, y); y += 28;
  for (const [t, v] of [['Brought by:', x.quien], ['Date:', fecha], ['P.O.:', x.titulo || 'Not made yet']]) { letra(12, true); pon(t, IZ, y); letra(12, false); for (const l of parte(v, 380)) { pon(l, IZ + 80, y); y += 18; } }
  y += 14; columnas();
  x.lineas.forEach((l, i) => {
    letra(12, false); const L = parte(l.name + (l.item_id ? '' : ' (not in Zoho)'), 400), h = 15 * L.length + 9;
    if (y + h > A - 90) { hoja(); letra(11, true); pon(`${parte(x.quien, 330)[0]} (continued)`, IZ, y); y += 24; columnas(); letra(12, false); }
    pon(String(i + 1), IZ, y + 16); L.forEach((t, j) => pon(t, IZ + 28, y + 16 + 15 * j));
    letra(14, true); cx.textAlign = 'right'; pon(num(l.qty), DE, y + 16); cx.textAlign = 'left'; y += h; raya(y, .4);
  });
  letra(13, true); pon('Total boxes', IZ + 28, y + 22); cx.textAlign = 'right'; pon(num(total(x.lineas)), DE, y + 22); cx.textAlign = 'left';
  if (P.length > 1) P.forEach((c, i) => { cx = c.getContext('2d'); letra(10, false); cx.textAlign = 'right'; pon(`Page ${i + 1} of ${P.length}`, DE, A - 34); cx.textAlign = 'left'; });
  return P;
}

export function crearLlegada({ $, esc, nn, pl, when, rpc, fotos, ir }) {
  const pide = (op, p = {}) => rpc('audit_llegada', { op, p });
  const lee = k => { try { return JSON.parse(localStorage.getItem(K + k)); } catch { return null; } }, olvida = k => localStorage.removeItem(K + k);
  const mal = (el, e) => { if (el?.isConnected) el.innerHTML = `<p class="err">${esc(typeof e === 'string' ? e : errTxt(e))}</p>`; };
  const deQue = L => L.slice(0, 4).map(l => `${nn(l.qty)} ${esc(l.name)}`).join(' · ') + (L.length > 4 ? ` · y ${L.length - 4} más` : '');
  // Segundo toque para lo que cuesta deshacer.
  const seguro = (b, fn) => { b.onclick = () => { if (!b.dataset.s) { b.dataset.s = b.textContent; b.textContent = '¿Seguro? Toca otra vez'; setTimeout(() => { if (b.isConnected && b.dataset.s) { b.textContent = b.dataset.s; delete b.dataset.s; } }, 5000); return; } fn(); }; };
  let ultima = Promise.resolve(null);

  // ---- «¿Esta P.O. es lo que trajo Rimon?» ----
  const preguntas = D => D.map((d, i) => `<div class="warnbox" data-du="${i}" style="margin-bottom:12px"><div style="font-weight:700;font-size:16px">¿${esc(d.titulo)}${d.vendor ? ` (${esc(d.vendor)})` : ''} es lo que trajo ${esc(d.quien)}?</div><div class="m">Lo anotaste: ${when(d.at)}</div>
      ${d.lineas.map(l => `<div style="margin-top:6px"><b>${esc(l.name)}</b>: trajo ${nn(l.trajo)}, ${/^Bill/.test(d.titulo) ? 'el Bill' : 'la P.O.'} dice ${nn(l.dice)}</div>`).join('')}
      <div class="two"><button class="sb ok" data-si>Sí, es la misma</button><button class="sb" data-no>No, es otra</button></div><div class="m" style="margin-top:8px">Si es la misma, no se suma otra vez.</div><div data-e></div></div>`).join('');
  const responde = (el, D, luego) => el.querySelectorAll('[data-du]').forEach(c => { const d = D[c.dataset.du];
    const va = op => async () => { c.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try { await pide(op, { id:d.id, destino:d.destino }); if (op === 'es') localStorage.removeItem('audit.po.' + d.destino.slice(3)); if (el.isConnected) luego(); }
      catch (e) { c.querySelectorAll('button').forEach(b => { b.disabled = false; }); mal(c.querySelector('[data-e]'), e); } };
    c.querySelector('[data-si]').onclick = va('es'); c.querySelector('[data-no]').onclick = va('no'); });
  // Al abrir una P.O. o un Bill. Contesta true si hay que esperar la respuesta. Si no se puede leer, la central igual no deja sumar dos veces.
  async function pregunta(el, destino, luego) {
    let D; try { D = (await pide('lista', { destino }))?.dudas || []; } catch { return false; }
    if (!D.length || !el.isConnected) return false;
    el.innerHTML = preguntas(D); responde(el, D, luego); return true;
  }

  // ---- Arriba en Compras (P.O.) ----
  async function seccion(el, recarga, vuelta = 0) {
    if (!vuelta) el.innerHTML = '<button class="sb go2 big" data-nueva style="margin:0 0 12px">📦 Llegó sin P.O.</button><div data-l></div>';
    el.querySelector('[data-nueva]').onclick = () => ir('llegada', 'nueva');
    const c = el.querySelector('[data-l]'); let X;
    ultima = pide('lista'); ultima.catch(() => {});
    try { X = await ultima; } catch { if (c.isConnected) c.innerHTML = '<p class="err">No pude leer lo que llegó sin P.O. Prueba en un momento.</p>'; return; }
    if (!c.isConnected || !X) return;
    const D = X.dudas || [], A = (X.llegadas || []).filter(x => !x.viva), H = (X.llegadas || []).filter(x => x.viva), b = lee('nueva');
    const fila = (x, t) => `<button class="ro" data-ll="${x.id}"><span class="g"><span class="t">${esc(x.quien)}</span><span class="m">${esc(when(x.at))} · ${deQue(x.lineas)}</span>${t}</span><span class="x">›</span></button>`;
    c.innerHTML = `${preguntas(D)}${b?.lineas?.length || b?.quien ? '<div class="lst"><button class="ro" data-ll="nueva"><span class="g"><span class="t">Tienes una llegada sin terminar</span><span class="m">Todavía no suma</span></span><span class="x">›</span></button></div>' : ''}
      ${A.length ? `<h2 class="gt"><span class="pt p2"></span>Llegó y falta la P.O.<em>${A.length}</em></h2><div class="lst">${A.map(x => fila(x, `<span class="tg y">${x.dias < 1 ? 'Desde hoy' : `Hace ${pl(x.dias, 'día', 'días')}`}</span>`)).join('')}</div>` : ''}
      ${H.length ? `<details class="lst otros"><summary class="ro"><span class="g"><span class="t">Ya tienen P.O.</span><span class="m">Últimos 14 días</span></span><b class="q">${H.length}</b><span class="x">›</span></summary>${H.map(x => fila(x, `<span class="tg ${x.dif?.length ? 'y' : 'g'}">${esc(x.titulo)}${x.dif?.length ? ' no dice lo mismo' : ''}</span>`)).join('')}</details>` : ''}`;
    responde(c, D, recarga);
    c.querySelectorAll('[data-ll]').forEach(z => { z.onclick = () => ir('llegada', z.dataset.ll); });
    // P.O. nuevas del jefe que Audit no ha leído: se piden a Zoho y se vuelve a mirar.
    if (X.leer?.length && vuelta < 4) {
      await Promise.all(X.leer.map(po => rpc('audit_po_recibo', { op:'leer', p:{ po } }).catch(() => {})));
      await new Promise(z => setTimeout(z, 2500)); if (!c.isConnected) return;
      await Promise.all(X.leer.map(po => rpc('audit_po_recibo', { op:'ver', p:{ po } }).catch(() => {}))); if (c.isConnected) seccion(el, recarga, vuelta + 1);
    }
  }
  // Quién trajo ya esa P.O. (para la lista «Por llegar»).
  const trajo = async () => { try { return new Map(((await ultima)?.llegadas || []).filter(x => x.viva && /^PO-/i.test(x.titulo || '')).map(x => [x.titulo.toUpperCase(), x.quien])); } catch { return new Map(); } };

  // ---- Una llegada ----
  async function pantalla(n) {
    const m = $('#m'); m.innerHTML = '<div id="r">Cargando…</div>'; const r = $('#r');
    if (n === 'nueva') return editar(lee('nueva') || { k:'nueva', req:uuid(), quien:'', nota:'', lineas:[] });
    let x; try { x = (await pide('ver', { id:Number(n) }))?.llegadas?.[0]; } catch (e) { mal(r, e); return; }
    if (!r.isConnected) return; if (!x) { r.innerHTML = '<p class="help">Esta llegada se borró.</p>'; return; }
    const b = lee(x.id); if (b) { if (b.rev === x.rev) return editar(b); olvida(x.id); }
    ver(x);

    function editar(b) {
      let aparte = false;
      const guarda = () => { try { localStorage.setItem(K + b.k, JSON.stringify(b)); } catch { /* sin espacio: sigue en pantalla */ } };
      r.innerHTML = `<div class="card"><label class="t" for="lq0">¿Quién lo trajo?</label><input id="lq0" type="text" maxlength="80" autocomplete="off" placeholder="Nombre" value="${esc(b.quien)}" style="width:100%;margin-top:8px"></div>
        <input id="pq" type="search" placeholder="Busca un producto para agregarlo" autocomplete="off" style="width:100%"><div id="pres"></div><div id="plin"></div>
        <div class="card" style="margin-top:12px"><label class="t" for="lno">Nota <span class="m">(si hace falta)</span></label><textarea id="lno" rows="2" maxlength="500" style="width:100%;margin-top:8px;font:inherit">${esc(b.nota || '')}</textarea></div>
        <p class="help">Al guardar, estas cajas se suman a tu stock en Audit. No cambia Zoho ni el conteo de PI9.</p>
        <p style="margin:14px 2px"><button class="link" id="fuera">${b.id ? 'No guardar estos cambios' : 'Borrar lo que escribí'}</button></p><div id="est"></div><div style="height:80px"></div><button class="fijo" id="fin">Guardar</button>`;
      $('#lq0').oninput = () => { b.quien = $('#lq0').value; guarda(); }; $('#lno').oninput = () => { b.nota = $('#lno').value; guarda(); };
      const lineas = foco => {
        $('#plin').innerHTML = b.lineas.length ? `<h2 class="gt">Lo que trajo<em>${b.lineas.length}</em></h2><div class="lst">${b.lineas.map((l, i) => `<div class="ro" data-l="${i}">${fotos.hueco(l.item_id, l.name)}<span class="g"><span class="t">${esc(l.name)}</span>${l.item_id ? '' : '<span class="m">No está en Zoho: se anota, pero no suma</span>'}<button class="link" data-q style="min-height:36px">Quitar</button></span><input type="number" inputmode="decimal" min="0" step="any" value="${l.qty ?? ''}" placeholder="Cajas" aria-label="Cajas de ${esc(l.name)}" style="width:92px;text-align:center;font-size:19px;font-weight:750"></div>`).join('')}</div>` : '<p class="help" style="margin-top:14px">Todavía no hay productos.</p>';
        fotos.pinta($('#plin'));
        $('#plin').querySelectorAll('[data-l]').forEach(f => { const i = +f.dataset.l, inp = f.querySelector('input'); inp.oninput = () => { b.lineas[i].qty = inp.value === '' ? null : Number(inp.value); guarda(); }; f.querySelector('[data-q]').onclick = () => { b.lineas.splice(i, 1); guarda(); lineas(); }; if (foco === i) inp.focus(); });
      };
      const agrega = it => { const mismo = l => it.item_id ? l.item_id === it.item_id : !l.item_id && l.name.toLowerCase() === it.name.toLowerCase(); let i = b.lineas.findIndex(mismo); if (i < 0) i = b.lineas.push({ item_id:it.item_id || null, name:it.name, qty:null }) - 1; guarda(); $('#pq').value = ''; $('#pres').innerHTML = ''; lineas(i); };
      let t, z = 0; const q = $('#pq');
      q.oninput = () => { clearTimeout(t); const y = ++z; if (q.value.trim().length < 2) $('#pres').innerHTML = ''; t = setTimeout(async () => {
        const v = q.value.replace(/\s+/g, ' ').trim(); if (v.length < 2) return; let xs = [], er = ''; try { xs = await rpc('audit_pedidos', { op:'buscar', p:{ q:v } }) || []; } catch (e) { er = errTxt(e); }
        if (y !== z || !q.isConnected) return;
        $('#pres').innerHTML = `${er ? `<p class="err">${esc(er)}</p>` : ''}${xs.length ? `<div class="lst" style="margin-top:8px">${xs.map((i, j) => `<button class="ro" data-o="${j}">${fotos.hueco(i.item_id, i.name)}<span class="g"><span class="t">${esc(i.name)}</span></span><span class="x">›</span></button>`).join('')}</div>` : er ? '' : '<p class="help">No está en Zoho.</p>'}<p style="margin:10px 2px"><button class="link" id="txt">Agregar «${esc(v)}» escrito a mano</button></p>`;
        fotos.pinta($('#pres')); $('#pres').querySelectorAll('[data-o]').forEach(o => { o.onclick = () => agrega(xs[+o.dataset.o]); }); $('#txt').onclick = () => agrega({ name:v.slice(0, 120) });
      }, 300); };
      seguro($('#fuera'), () => { olvida(b.k); if (b.id) pantalla(b.id); else ir('llegadas'); });
      $('#fin').onclick = async () => {
        const f = $('#fin'), no = t => { mal($('#est'), t); $('#est').scrollIntoView({ block:'center' }); }; if (f.disabled) return;
        if (!b.quien.trim()) { no('Escribe quién lo trajo.'); return; } if (!b.lineas.length) { no('Agrega al menos un producto.'); return; }
        const s = b.lineas.find(l => !(Number(l.qty) > 0)); if (s) { no(`Escribe cuántas cajas de ${s.name}.`); return; }
        // Ya dijo que esto regresó con un crédito: se pregunta una vez, para no sumarlo dos veces.
        if (!b.id && !aparte) { f.disabled = true; const ya = await rpc('audit_devolucion', { op:'choca', p:{ items:b.lineas.map(l => l.item_id).filter(Boolean) } }).catch(() => []); if (!f.isConnected) return; f.disabled = false;
          if (ya?.length) { aparte = true; no(`Ya dijiste que regresaron ${ya.map(x => `${nn(x.vuelve)} ${x.name} (crédito ${x.number})`).join(', ')}. Si son las mismas cajas, no las anotes aquí. Si son otras, toca Guardar otra vez.`); return; } }
        f.disabled = true; f.textContent = 'Guardando…'; const mando = JSON.stringify(b);
        try { const x = (await pide('guardar', { req:b.req, id:b.id, rev:b.rev, quien:b.quien, nota:b.nota, lineas:b.lineas })).llegadas[0];
          if (JSON.stringify(b) === mando) olvida(b.k); else { olvida(b.k); Object.assign(b, { k:x.id, id:x.id, rev:x.rev }); guarda(); if (r.isConnected) editar(b); return; }
          if (r.isConnected) { ver(x, '✓ Guardado. Ya suma en tu stock.'); scrollTo(0, 0); } }
        catch (e) { if (f.isConnected) { f.disabled = false; f.textContent = 'Guardar'; no(e); } }
      };
      lineas();
    }

    function ver(x, aviso = '') {
      r.innerHTML = `${aviso ? `<p class="help pos">${esc(aviso)}</p>` : ''}<div class="card"><div class="t" style="font-size:20px">${esc(x.quien)}</div><div class="m">${esc(when(x.at))} · ${nn(total(x.lineas))} cajas</div>
          <span class="tg ${x.viva ? 'g' : 'y'}">${x.viva ? esc(x.titulo) : x.destino ? `${esc(x.titulo)} ya no está en Zoho` : 'Falta la P.O.'}</span>${x.nota ? `<div class="m" style="margin-top:6px">Nota: ${esc(x.nota)}</div>` : ''}</div>
        ${x.viva && x.dif?.length ? `<div class="warnbox" style="margin-bottom:12px"><b>${esc(x.titulo)} no dice lo mismo</b>${x.dif.map(d => `<div style="margin-top:6px"><b>${esc(d.name)}</b>: trajeron ${nn(d.trajo)}, ${esc(x.titulo)} dice ${nn(d.dice)}</div>`).join('')}</div>` : ''}
        <div class="lst">${x.lineas.map(l => `<div class="ro">${fotos.hueco(l.item_id, l.name)}<span class="g"><span class="t">${esc(l.name)}</span>${l.item_id ? '' : '<span class="m">No está en Zoho: todavía no suma. Cuando tu jefe lo cree, toca Corregir y búscalo.</span>'}</span><b class="q">${nn(l.qty)}</b></div>`).join('')}</div>
        ${x.viva ? '' : '<p class="help">Cuando tu jefe haga la P.O., Audit te pregunta si es esta. Así no se suma dos veces.</p>'}
        <button class="sb go2 big" id="lpdf">🖨️ PDF para imprimir</button><button class="sb big" id="lco">Corregir</button>${x.destino ? `<button class="sb big" id="lso">${esc(x.titulo)} no era de esta llegada</button>` : ''}
        <div id="est"></div><p style="margin:18px 2px;text-align:center"><button class="link" id="lbo">Borrar esta llegada</button></p>`;
      fotos.pinta(r);
      const hace = (op, luego) => async () => { try { await pide(op, { id:x.id }); if (r.isConnected) luego(); } catch (e) { mal($('#est'), e); } };
      $('#lpdf').onclick = () => ir('imprimir', 'LL-' + x.id);
      $('#lco').onclick = () => { editar({ k:x.id, id:x.id, rev:x.rev, req:uuid(), quien:x.quien, nota:x.nota || '', lineas:structuredClone(x.lineas) }); scrollTo(0, 0); };
      if ($('#lso')) seguro($('#lso'), hace('soltar', () => pantalla(x.id)));
      seguro($('#lbo'), hace('borrar', () => ir('llegadas')));
    }
  }

  // Para la pantalla de imprimir.
  async function arma(id) {
    const x = (await pide('ver', { id:Number(id) }))?.llegadas?.[0]; if (!x) throw new Error('Esta llegada se borró.');
    if (!x.viva) x.titulo = null;
    const H = hojasLlegada(x), dia = new Date(x.at).toLocaleDateString('en-CA', { timeZone:'America/New_York' });
    return { x:{ doc:{ number:x.titulo || 'Sin P.O.', party:x.quien } }, H, enEspera:false, aviso:x.nota ? 'Tu nota no sale en la hoja.' : '',
      pdf:new File([pdfDe(H)], `Received from ${x.quien} ${dia}${x.titulo ? ' ' + x.titulo : ''}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim(), { type:'application/pdf' }) };
  }
  return { seccion, pregunta, pantalla, arma, trajo };
}
