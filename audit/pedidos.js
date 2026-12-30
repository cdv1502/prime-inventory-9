// Prime Audit · pedidos que Christian toma en el warehouse. Él agrega cada producto; nada se lee solo de un papel.
// Van aparte: no cambian facturas, marcas, conteos ni Zoho. Lo que no se ha guardado queda en este teléfono.
import { errTxt } from './simple.js';
import { pdfDe } from './papel.js';
import { crearCatalogo } from './catalogo.js';

const K = 'audit.pedido.', LARGO = 10, TANDA = 40; // con más productos que esto se manda en PDF
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16));
const clave = l => l.item_id || 'txt:' + l.name.trim().toLowerCase();
const huella = x => JSON.stringify([x.cliente, x.lineas.map(l => [clave(l), l.name, Number(l.pidio), Number(l.salio)])]);
const fecha = t => new Date(t).toLocaleString('en-US', { timeZone:'America/New_York', month:'numeric', day:'numeric', year:'numeric', hour:'numeric', minute:'2-digit' }).replace(/\u202f/g, ' ');

// El último mensaje que decía algo distinto. Si existe, lo que toca mandar es una actualización de ese.
const anterior = x => [...x.envios].reverse().find(e => huella(e) !== huella(x));
export const mandado = x => { const e = x.envios[x.envios.length - 1]; return e && huella(e) === huella(x) ? e : null; };

// Mensaje para el jefe, en inglés. *negrita* es de WhatsApp.
export function mensaje(x) {
  const n = v => String(Number(v)), nom = s => String(s).replace(/\*/g, ''), a = anterior(x), van = x.lineas.filter(l => Number(l.salio) > 0), no = x.lineas.filter(l => !Number(l.salio));
  const todo = [...(van.length ? ['', a ? '*FULL ORDER NOW*' : '*TAKEN*', ...van.map(l => `${n(l.salio)} - ${nom(l.name)}${Number(l.pidio) !== Number(l.salio) ? ` (ordered ${n(l.pidio)})` : ''}`)] : []),
    ...(no.length ? ['', '*NOT TAKEN*', ...no.map(l => `${n(l.pidio)} - ${nom(l.name)}`)] : [])];
  if (!a) return [`*ORDER: ${nom(x.cliente)}*`, fecha(x.creado), ...todo].join('\n');
  const antes = new Map(a.lineas.map(l => [clave(l), l])), ahora = new Map(x.lineas.map(l => [clave(l), l]));
  const mas = [], otra = [], menos = [];
  for (const l of van) { const v = Number(antes.get(clave(l))?.salio || 0); if (!v) mas.push(`${n(l.salio)} - ${nom(l.name)}`); else if (v !== Number(l.salio)) otra.push(`${nom(l.name)}: now ${n(l.salio)} (was ${n(v)})`); }
  for (const l of a.lineas) if (Number(l.salio) > 0 && !Number(ahora.get(clave(l))?.salio || 0)) menos.push(`${n(l.salio)} - ${nom(l.name)}`);
  const parte = (t, L) => L.length ? ['', `*${t}*`, ...L] : [];
  return [`*UPDATE TO ORDER: ${nom(x.cliente)}*`, `Same order from ${fecha(x.creado)}. Not a new order.`, ...(a.cliente !== x.cliente ? [`Customer name before: ${nom(a.cliente)}`] : []),
    ...parte('ADDED', mas), ...parte('CHANGED', otra), ...parte('REMOVED', menos), ...todo].join('\n');
}

// El mismo mensaje en hojas tamaño carta (blanco y negro), para los pedidos grandes. Las cantidades van en su columna.
export function hojasPedido(x) {
  const S = 200 / 72, W = 612, A = 792, IZ = 54, DE = 558, F = 'Arial, Helvetica, sans-serif', P = []; let cx, y;
  const letra = (n, b) => { cx.font = `${b ? 'bold ' : ''}${n * S}px ${F}`; };
  const pon = (t, a, b) => cx.fillText(t, a * S, b * S);
  const hoja = () => { const c = document.createElement('canvas'); c.width = Math.round(W * S); c.height = Math.round(A * S); cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height); cx.fillStyle = '#000'; cx.textBaseline = 'alphabetic'; P.push({ c, cx }); y = P.length > 1 ? 84 : 66; };
  const parte = (t, ancho) => { const L = []; let l = ''; for (let w of t.split(' ')) { while (cx.measureText(w).width > ancho * S) { let k = w.length - 1; while (k > 1 && cx.measureText(w.slice(0, k)).width > ancho * S) k--; if (l) { L.push(l); l = ''; } L.push(w.slice(0, k)); w = w.slice(k); }
    const m = l ? l + ' ' + w : w; if (cx.measureText(m).width > ancho * S) { L.push(l); l = w; } else l = m; } if (l) L.push(l); return L; };
  const cabe = h => { if (y + h > A - 60) hoja(); };
  hoja();
  mensaje(x).split('\n').forEach((t, i) => {
    if (!t) { y += 8; return; }
    const tit = t.match(/^\*(.+)\*$/), it = t.match(/^(\d+(?:\.\d+)?) - (.+)$/);
    if (i === 0) { letra(20, true); for (const l of parte(tit ? tit[1] : t, DE - IZ)) { pon(l, IZ, y); y += 25; } return; }
    if (tit) { cabe(56); letra(12, true); pon(tit[1], IZ, y + 14.5); cx.fillRect(IZ * S, (y + 20) * S, (DE - IZ) * S, 3); y += 22; return; }
    letra(12, false); const L = parte(it ? it[2] : t, DE - IZ - (it ? 62 : 8)), h = 15 * L.length + 7; cabe(h);
    if (it) { letra(13, true); cx.textAlign = 'right'; pon(it[1], IZ + 44, y + 15); cx.textAlign = 'left'; letra(12, false); }
    L.forEach((l, j) => pon(l, IZ + (it ? 60 : i > 1 ? 8 : 0), y + 15 + 15 * j)); y += h;
    if (it) { cx.fillStyle = '#bbb'; cx.fillRect(IZ * S, y * S, (DE - IZ) * S, 1); cx.fillStyle = '#000'; }
  });
  P.forEach((p, i) => { cx = p.cx; letra(10, false); if (P.length > 1) { cx.textAlign = 'right'; pon(`Page ${i + 1} of ${P.length}`, DE, A - 34); cx.textAlign = 'left'; } if (i) { letra(12, true); pon(`${parte(x.cliente, 330)[0]} · ${fecha(x.creado)} (continued)`, IZ, 58); } });
  return P.map(p => p.c);
}
const archivo = x => new File([pdfDe(hojasPedido(x))], `${x.cliente} order ${fecha(x.creado).split(',')[0]}${anterior(x) ? ' UPDATE' : ''}.pdf`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim(), { type:'application/pdf' });

export function crearPedidos(D) {
  const { $, esc, nn, pl, when, rpc, ir, fotos } = D, cat = crearCatalogo({ rpc });
  const llama = (op, p = {}) => rpc('audit_pedidos', { op, p });
  const lee = id => { try { return JSON.parse(localStorage.getItem(K + id)); } catch { return null; } };
  const guardaB = b => { try { localStorage.setItem(K + b.id, JSON.stringify(b)); } catch { /* sin espacio */ } };
  const olvida = id => localStorage.removeItem(K + id);
  const borradores = () => Object.keys(localStorage).filter(k => k.startsWith(K)).map(k => lee(k.slice(K.length))).filter(b => b?.id && (b.lineas.length || b.cliente));
  const pinta = h => { $('#r').innerHTML = h; };
  const mal = (s, e) => { if ($(s)) $(s).innerHTML = `<p class="err">${esc(typeof e === 'string' ? e : errTxt(e))}</p>`; };
  const cab = (x, extra = '') => `<div class="card"><div class="t" style="font-size:20px">${esc(x.cliente)}</div><div class="m">${esc(when(x.creado))}</div>${extra}</div>`;
  const cant = l => Number(l.salio) === Number(l.pidio) ? '' : Number(l.salio) ? `Pidió ${nn(l.pidio)} · Se lleva <b>${nn(l.salio)}</b>` : 'No se lo lleva';
  // Segundo toque para lo que cuesta deshacer.
  const seguro = (b, fn) => { b.onclick = () => { if (!b.dataset.s) { b.dataset.s = b.textContent; b.textContent = '¿Seguro? Toca otra vez'; setTimeout(() => { if (b.isConnected && b.dataset.s) { b.textContent = b.dataset.s; delete b.dataset.s; } }, 5000); return; } fn(); }; };

  // ---- Lista dentro de Órdenes ----
  async function datos() { try { return { L:await llama('lista') || [] }; } catch (e) { return { L:[], error:e }; } }
  function grupo(d) {
    const B = borradores(), enB = new Set(B.map(b => b.id)), ab = d.L.filter(x => x.estado === 'abierto' && !enB.has(x.id)), fa = d.L.filter(x => x.estado === 'facturado' && !enB.has(x.id));
    const tag = x => mandado(x) ? '<span class="tg g">✓ Mandado</span>' : x.envios.length ? '<span class="tg y">Falta mandar la actualización</span>' : '<span class="tg y">Falta mandarlo</span>';
    const f = (x, t) => `<button class="ro" data-ped="${esc(x.id)}"><span class="g"><span class="t">${esc(x.cliente || 'Sin nombre')}</span><span class="m">${esc(when(x.creado))} · ${pl(x.lineas.length, 'producto', 'productos')}</span>${t}</span><span class="x">›</span></button>`;
    const filas = B.map(b => f(b, '<span class="tg y">Sin terminar</span>')).join('') + ab.map(x => f(x, tag(x))).join('');
    return `<button class="sb go2 big" id="nped" style="margin:0 0 6px">+ Nuevo pedido</button>
      ${d.error ? `<div class="card bad"><div class="t">⚠️ No pude leer los pedidos</div><div class="m">${esc(errTxt(d.error))}</div></div>` : ''}
      ${filas ? `<h2 class="gt"><span class="pt p2"></span>Pedidos sin factura<em>${B.length + ab.length}</em></h2><div class="lst">${filas}</div>` : ''}
      ${fa.length ? `<details class="lst otros"><summary class="ro"><span class="g"><span class="t">Pedidos con factura</span><span class="m">Últimos 14 días</span></span><b class="q">${fa.length}</b><span class="x">›</span></summary>${fa.map(x => f(x, '')).join('')}</details>` : ''}`;
  }
  function engancha() {
    if ($('#nped')) $('#nped').onclick = () => ir('pedido', uuid());
    document.querySelectorAll('[data-ped]').forEach(b => { b.onclick = () => ir('pedido', b.dataset.ped); });
  }

  // ---- Un pedido ----
  async function pantalla(id) {
    $('#m').innerHTML = '<div id="r" class="noprint">Cargando…</div><div id="hojas" class="papel"></div>'; const r0 = $('#r');
    const vivo = () => r0.isConnected;
    const cierra = () => { $('#velo')?.remove(); $('#hoja')?.remove(); };
    let S = null, B = lee(id), nota = '';
    try { S = await llama('ver', { id }); } catch (e) { if (!vivo()) return; if (!B) { pinta(`<p class="err">${esc(errTxt(e))}</p>`); return; } nota = errTxt(e); }
    if (!vivo()) return;
    if (S?.estado === 'borrado') { olvida(id); pinta('<p class="help">Este pedido se borró.</p>'); return; }
    if (B && S) {
      if (huella(B) === huella(S)) { olvida(id); B = null; }
      else if (B.rev !== S.rev) { olvida(id); B = null; nota = 'Este pedido cambió en otro teléfono. Aquí está lo último guardado.'; }
    }
    if (B) return B.cliente ? editar(B, nota || 'Seguimos donde te quedaste.') : cliente(B);
    if (S) return ver(S, nota);
    cliente({ id, rev:0, cliente:'', creado:new Date().toISOString(), lineas:[] });

    function cliente(b) {
      pinta(`<div class="card"><div class="t" style="font-size:19px">¿Quién es el cliente?</div><input id="cl" type="text" placeholder="Nombre del cliente" autocomplete="off" maxlength="80" value="${esc(b.cliente)}" style="width:100%;margin-top:10px"><div class="res" id="clr"></div><button class="sb go2 big" id="cls">Seguir</button><div id="est"></div></div>`);
      const pon = n => { const v = n.replace(/\s+/g, ' ').trim(); if (!v) return mal('#est', 'Escribe el nombre del cliente.'); b.cliente = v; guardaB(b); editar(b); };
      let t, k = 0; const i = $('#cl'); i.focus(); i.onkeydown = e => { if (e.key === 'Enter') pon(i.value); }; $('#cls').onclick = () => pon(i.value);
      i.oninput = () => { clearTimeout(t); const z = ++k; t = setTimeout(async () => { let xs = []; const q = i.value.trim(); if (q.length >= 2) try { xs = await llama('clientes', { q }); } catch { /* se puede escribir igual */ }
        if (z !== k || !$('#clr') || !i.isConnected) return; $('#clr').innerHTML = xs.map((n, j) => `<button class="opt" data-c="${j}">${esc(n)}</button>`).join(''); $('#clr').querySelectorAll('[data-c]').forEach(o => { o.onclick = () => pon(xs[+o.dataset.c]); }); }, 300); };
    }

    // Hoja de abajo con una o dos cantidades. ok(valores) devuelve un texto si algo está mal.
    function hoja(tit, campos, ok, quitar) {
      cierra();
      $('#m').insertAdjacentHTML('beforeend', `<div class="velo" id="velo"></div><div class="hoja" id="hoja" role="dialog" aria-modal="true"><div class="t" style="font-size:19px;font-weight:750">${esc(tit)}</div>
        ${campos.map(([t, v], i) => `<p class="m" style="margin-top:12px">${t}</p><div class="qty"><button class="sb" data-q="-1">−</button><input id="hq${i}" type="number" inputmode="decimal" min="0" step="any" value="${nn(v).replace(/,/g, '')}" aria-label="${t}"><button class="sb" data-q="1">+</button></div>`).join('')}
        <button class="sb go2" id="hok">Guardar</button>${quitar ? '<button class="sb" id="hq">Quitar del pedido</button>' : ''}<div id="hst"></div><button class="link" id="hno" style="display:block;margin:14px auto 0">Cancelar</button></div>`);
      const I = campos.map((_, i) => $('#hq' + i)); let tocado = I.length > 1 && I[0].value !== I[1].value;
      if (I[1]) { I[1].oninput = () => { tocado = true; }; I[0].oninput = () => { if (!tocado) I[1].value = I[0].value; }; }
      document.querySelectorAll('#hoja [data-q]').forEach(b => { b.onclick = () => { const i = b.parentElement.querySelector('input'); i.value = Math.max(0, +(Number(i.value || 0) + Number(b.dataset.q)).toFixed(2)); i.dispatchEvent(new Event('input')); }; });
      const va = () => { const V = I.map(i => i.value === '' ? NaN : +Number(i.value).toFixed(2)); if (V.some(v => !Number.isFinite(v) || v < 0 || v > 999999)) return mal('#hst', 'Escribe un número.'); const e = ok(V); if (e) mal('#hst', e); };
      $('#hok').onclick = va; I.forEach(i => { i.onkeydown = e => { if (e.key === 'Enter') va(); }; }); if (quitar) $('#hq').onclick = quitar;
      $('#velo').onclick = $('#hno').onclick = cierra; I[0].focus(); I[0].select();
    }

    function editar(b, aviso = '') {
      pinta(`${cab(b, '<button class="link" id="ccl" style="margin-top:6px">Cambiar nombre</button>')}${aviso ? `<p class="help pos">${esc(aviso)}</p>` : ''}
        <div class="bq"><input id="pq" type="search" placeholder="Busca un producto: marca, tamaño o sabor" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search" aria-label="Buscar un producto"><button id="pqx" aria-label="Borrar lo escrito" hidden>✕</button></div><div class="ataj" id="pata"></div><div id="pres"></div><div id="plin"></div>
        <p style="margin:14px 2px"><button class="link" id="fuera">${b.rev ? 'No guardar estos cambios' : 'Borrar este pedido'}</button></p><div id="est"></div><div style="height:80px"></div><button class="fijo" id="fin">Terminar</button>`);
      const fin = () => { const f = $('#fin'); if (f && !f.disabled) f.textContent = b.lineas.length ? `Terminar · ${pl(b.lineas.length, 'producto', 'productos')}` : 'Terminar'; };
      const cambio = () => { guardaB(b); lineas(); botones(); };
      const lineas = () => {
        $('#plin').innerHTML = b.lineas.length ? `<h2 class="gt">En el pedido<em>${b.lineas.length}</em></h2><div class="lst">${b.lineas.map((l, i) => `<button class="ro ${cant(l) ? 'cam2' : ''}" data-l="${i}">${fotos.hueco(l.item_id, l.name)}<span class="g"><span class="t">${esc(l.name)}</span><span class="m">${[cant(l), l.item_id ? '' : 'Escrito a mano'].filter(Boolean).join(' · ')}</span></span><b class="q">${nn(l.salio)}</b><span class="x">›</span></button>`).join('')}</div><p class="help">Toca un producto si se lleva menos, o para quitarlo.</p>` : '<p class="help" style="margin-top:14px">Todavía no hay productos.</p>';
        fotos.pinta($('#plin')); fin(); document.querySelectorAll('[data-l]').forEach(o => { o.onclick = () => toca(b.lineas[+o.dataset.l]); });
      };
      const toca = l => hoja(l.name, [['¿Cuántas pidió?', l.pidio], ['¿Cuántas se lleva?', l.salio]], ([p, s]) => { if (!p && !s) return 'Si no va, toca «Quitar del pedido».'; l.pidio = p; l.salio = s; cierra(); cambio(); },
        () => { b.lineas.splice(b.lineas.indexOf(l), 1); cierra(); cambio(); });
      const esta = it => b.lineas.find(l => clave(l) === clave(it));
      const mete = (it, n) => { b.lineas.push({ item_id:it.item_id || null, name:it.name, pidio:n, salio:n }); usado = true; cambio(); };
      const agrega = it => { const ya = esta(it); if (ya) return toca(ya); hoja(it.name, [['¿Cuántas se lleva?', 1]], ([n]) => { if (!n) return 'Escribe cuántas.'; cierra(); mete(it, n); }); };
      // − y + en el mismo renglón. Si pidió una cantidad y se lleva otra, se abre la hoja: ahí se ven las dos.
      const suma = (it, d) => { const l = esta(it); if (!l) return d > 0 && mete(it, 1); if (cant(l)) return toca(l); const v = +(Number(l.salio) + d).toFixed(2); if (v > 0) l.pidio = l.salio = v; else b.lineas.splice(b.lineas.indexOf(l), 1); usado = true; cambio(); };

      // ---- Buscar: en la lista que ya está en el teléfono. Lo que se encontró se queda, para seguir con otro sabor sin escribir de nuevo. ----
      const q = $('#pq'); let X = [], tope = TANDA, usado = false, t, tf, k = 0, extra = { v:'', L:[] };
      const texto = () => q.value.replace(/\s+/g, ' ').trim(), hayTxt = x => { if (x.hay == null) return x.stock == null ? '' : `Zoho dice que hay ${nn(x.stock)}`; const li = Math.max(0, x.hay - x.dueno); return x.hay <= 0 ? '<span class="neg">No hay</span>' : `Hay ${nn(x.hay)}${x.dueno > 0 ? li ? `, ${nn(li)} sin dueño` : ', y ya tienen dueño' : ''}`; };
      const mando = x => { const l = esta(x); return l ? `<button data-d="-1" aria-label="Quitar una">−</button><button class="n" data-d="0" aria-label="Cambiar la cantidad">${nn(l.salio)}</button><button data-d="1" aria-label="Agregar una">+</button>` : '<button class="mas" data-d="1" aria-label="Agregar una">+</button>'; };
      const botones = () => { document.querySelectorAll('#pres [data-o]').forEach(f => { const x = X[+f.dataset.o]; f.querySelector('.mq').innerHTML = mando(x); f.classList.toggle('puesto', !!esta(x)); }); };
      const ponQ = v => { q.value = v; tope = TANDA; usado = false; dibuja(); };
      function dibuja() {
        const v = texto(), z = cat.busca(v), corta = v.length < 2, sin = !cat.lista(); $('#pqx').hidden = !q.value;
        const A = !cat.lista() || z?.casi ? [] : cat.atajos(v, z.L), F = v ? [] : [...new Set(b.lineas.map(l => cat.de(l.item_id)?.fam).filter(Boolean))].reverse().slice(0, 4).map(f => ({ t:f, q:f + ' ', ya:true })), T = [...F, ...A];
        $('#pata').innerHTML = T.map((a, i) => `<button class="chip${a.ya ? ' ya' : ''}" data-a="${i}">${esc(a.t)}</button>`).join(''); $('#pata').scrollLeft = 0; $('#pata').querySelectorAll('[data-a]').forEach(o => { o.onclick = () => ponQ(T[+o.dataset.a].q); });
        if (corta) { X = []; $('#pres').innerHTML = ''; return; }
        const loc = z?.L || [], ids = new Set(loc.map(x => x.item_id)), otros = extra.v === v ? extra.L.filter(x => !ids.has(x.item_id)) : []; X = [...loc.slice(0, tope), ...(loc.length <= tope ? otros : [])];
        const listo = extra.v === v, fila = (x, i) => `<div class="ro bus" data-o="${i}"><button class="ab" data-ab>${fotos.hueco(x.item_id, x.name)}<span class="g"><span class="t">${esc(x.name)}</span><span class="m">${hayTxt(x)}</span></span></button><span class="mq"></span></div>`;
        $('#pres').innerHTML = `${z?.casi && loc.length ? '<p class="help" style="margin:8px 2px 0">No está escrito así. ¿Es uno de estos?</p>' : ''}${X.length ? `<div class="lst" style="margin-top:8px">${X.map(fila).join('')}</div>` : ''}${loc.length > tope ? `<button class="sb big" id="vmas">Ver más (${loc.length - tope})</button>` : ''}
          ${X.length ? '' : listo ? extra.er ? `<p class="err">${esc(extra.er)}</p>` : '<p class="help">No está en Zoho.</p>' : `<p class="help">${sin ? 'Leyendo la lista de productos…' : 'Buscando…'}</p>`}<p style="margin:10px 2px"><button class="link" id="txt">Agregar «${esc(v)}» escrito a mano</button></p>`;
        botones(); $('#txt').onclick = () => agrega({ item_id:null, name:v.slice(0, 120) }); if ($('#vmas')) $('#vmas').onclick = () => { tope += TANDA; dibuja(); };
        $('#pres').querySelectorAll('[data-o]').forEach(f => { const x = X[+f.dataset.o]; f.onclick = e => { const d = e.target.closest('[data-d]'); if (d && +d.dataset.d) return suma(x, +d.dataset.d); if (d || e.target.closest('[data-ab]')) agrega(x); }; });
        clearTimeout(tf); tf = setTimeout(() => { if ($('#pres')) fotos.pinta($('#pres')); }, 350);
        // Lo que la lista no trae (producto muy nuevo u oculto): se le pregunta a la central cuando aquí hay poco.
        clearTimeout(t); const n = ++k; if (!listo && loc.length < 6) t = setTimeout(async () => { let L = [], er = ''; try { L = await llama('buscar', { q:v }); } catch (e) { er = errTxt(e); } if (n !== k || !q.isConnected || texto() !== v) return; extra = { v, L, er }; if (L.some(x => !ids.has(x.item_id)) || !X.length) dibuja(); }, 400);
      }
      q.oninput = () => { k++; tope = TANDA; usado = false; dibuja(); };
      q.onkeydown = e => { if (e.key === 'Enter') q.blur(); }; // baja el teclado para ver la lista
      q.onfocus = () => { if (usado) { q.select(); usado = false; } if (innerWidth < 900) setTimeout(() => { const c = q.isConnected && $('#ccl')?.closest('.card'); if (c) scrollTo(0, scrollY + c.getBoundingClientRect().bottom); }, 250); }; // después de agregar, lo que escriba reemplaza lo de antes
      $('#pqx').onclick = () => { ponQ(''); q.focus(); };
      cat.carga().then(nuevo => { if (q.isConnected && (nuevo || !cat.lista())) dibuja(); }); dibuja();
      $('#ccl').onclick = () => cliente(b);
      seguro($('#fuera'), () => { olvida(b.id); if (b.rev && S) ver(S); else ir('lista'); });
      $('#fin').onclick = async () => {
        if (!b.lineas.length) return mal('#est', 'Agrega al menos un producto.');
        const f = $('#fin'); if (f.disabled) return; f.disabled = true; f.textContent = 'Guardando…'; const enviada = huella(b);
        try { const r = await llama('guardar', { id:b.id, rev:b.rev, cliente:b.cliente, creado:b.creado, lineas:b.lineas }); if (huella(b) === enviada) olvida(b.id); else { b.rev = r.rev; guardaB(b); } if (!vivo()) return; S = r; if (huella(b) !== enviada) return editar(b); ver(r); scrollTo(0, 0); }
        catch (e) { if (!f.isConnected) return; f.disabled = false; fin(); mal('#est', e); $('#est').scrollIntoView({ block:'center' }); }
      };
      lineas();
    }

    function ver(x, aviso = '', pdf = x.lineas.length > LARGO) {
      const m = mensaje(x), e = mandado(x), act = !!anterior(x), fact = x.estado === 'facturado';
      const est = fact ? '<span class="tg g">Ya tiene factura</span>' : e ? `<span class="tg g">✓ Mandado ${esc(when(e.at))}</span>` : `<span class="tg y">${x.envios.length ? 'Cambió: falta mandar la actualización' : 'Falta mandarlo'}</span>`;
      pinta(`${cab(x, est)}${aviso ? `<p class="help">${esc(aviso)}</p>` : ''}
        <h2 class="gt">${act ? 'Actualización para tu jefe' : 'Mensaje para tu jefe'}</h2><div class="card" id="msg" style="white-space:pre-wrap;overflow-wrap:anywhere;background:var(--ok-b);border-color:transparent${pdf ? ';max-height:42vh;overflow:auto' : ''}">${esc(m).replace(/\*([^*\n]+)\*/g, '<b>$1</b>')}</div>
        <button class="sb ${e ? '' : 'go2 '}big" id="wa">${e ? 'Mandar otra vez por WhatsApp' : act ? 'Mandar la actualización por WhatsApp' : 'Mandar por WhatsApp'}</button>
        <p class="help">Va ${pdf ? 'en <b>PDF</b>' : 'como <b>texto</b>'}. <button class="link" id="otro">${pdf ? 'Mandarlo como texto' : 'Mandarlo en PDF'}</button></p>
        <button class="sb ${e ? 'go2 ' : ''}big" id="pri">🖨️ Imprimir</button>
        <div id="est">${e ? '<p class="help">¿No lo mandaste? <button class="link" id="nom">Toca aquí</button></p>' : ''}</div>
        <button class="sb big" id="mas">Agregar más o corregir</button><button class="sb big" id="fac">${fact ? 'Todavía no tiene factura' : 'Ya tiene factura'}</button>
        <p style="margin:18px 2px;text-align:center"><button class="link" id="bor">Borrar este pedido</button></p>`);
      const pide = async (op, p, luego) => { try { const r = await llama(op, { id:x.id, ...p }); if (vivo()) luego(r); } catch (er) { if (vivo()) mal('#est', er); } };
      $('#otro').onclick = () => { const y = scrollY; ver(x, aviso, !pdf); scrollTo(0, y); };
      $('#mas').onclick = () => { editar({ id:x.id, rev:x.rev, cliente:x.cliente, creado:x.creado, lineas:structuredClone(x.lineas) }); scrollTo(0, 0); };
      $('#fac').onclick = () => pide('estado', { estado:fact ? 'abierto' : 'facturado' }, ver);
      seguro($('#bor'), () => pide('estado', { estado:'borrado' }, () => ir('lista')));
      if ($('#nom')) $('#nom').onclick = () => pide('no_enviado', { req:e.req }, ver);
      // Imprime aquí mismo el pedido completo, tal como está ahora. No lo da por mandado.
      $('#pri').onclick = async () => {
        const h = $('#hojas'), bt = $('#pri'); if (bt.disabled) return; bt.disabled = true;
        try { h.replaceChildren(...hojasPedido({ ...x, envios:[] }).map(c => { const im = new Image(); im.alt = ''; im.src = c.toDataURL('image/png'); return im; })); await Promise.all([...h.children].map(i => i.decode().catch(() => {}))); if (h.isConnected) print(); }
        finally { bt.disabled = false; }
      };
      // Él elige WhatsApp, el contacto, y envía. Audit no manda nada solo.
      const req = uuid(); let abierto = false;
      const anota = async () => { try { const r = await llama('enviado', { id:x.id, rev:x.rev, req }); if (vivo()) ver(r, '', pdf); }
        catch (er) { if (!vivo()) return; mal('#est', er); $('#est').insertAdjacentHTML('beforeend', '<button class="sb big" id="ano">Anotar que ya lo mandé</button>'); $('#ano').onclick = anota; } };
      $('#wa').onclick = async () => {
        if (abierto) return; abierto = true;
        try {
          if (pdf) {
            const f = archivo(x); let va = false;
            if (navigator.canShare?.({ files:[f] })) try { await navigator.share({ files:[f] }); va = true; } catch (er) { if (er.name === 'AbortError') return; }
            if (va) return await anota();
            // Sin lista de compartir (laptop): se descarga, y él dice cuándo lo mandó.
            const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
            if ($('#est')) { $('#est').innerHTML = `<p class="help">Lo guardé en Descargas: <b>${esc(f.name)}</b>. Adjúntalo en WhatsApp.</p><button class="sb big" id="ano">Ya lo mandé</button>`; $('#ano').onclick = anota; }
            return;
          }
          if (navigator.share) { try { await navigator.share({ text:m }); } catch (er) { if (er.name === 'AbortError') return; window.open('https://wa.me/?text=' + encodeURIComponent(m), '_blank', 'noopener'); } }
          else window.open('https://wa.me/?text=' + encodeURIComponent(m), '_blank', 'noopener');
          await anota();
        } finally { abierto = false; }
      };
    }
  }
  return { datos, grupo, engancha, pantalla };
}
