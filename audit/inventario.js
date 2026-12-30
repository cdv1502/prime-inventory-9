// Prime Audit · Inventario: la lista completa con nuestro número. Sale en Buscar cuando no hay nada escrito, y se filtra al escribir.
// Solo lo mueven sus marcas: lo que contó, lo que marcó que llegó y lo que marcó que salió. Zoho va al lado, nunca decide. Aquí no se guarda nada.
const TANDA = 60, limpia = s => String(s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const r3 = x => +Number(x || 0).toFixed(3);

// Qué se dice de un producto. m = lo que la central sabe de Zoho: undefined si aún no contestó, null si Zoho está bien.
export function dice(x, m, nn = String) {
  const h = r3(x.h), r = r3(x.r), z = x.z == null ? null : r3(x.z), L = [];
  if (h < 0) L.push(['mal', `Salieron ${nn(-h)} más de las que había. Cuéntalo.`]);
  else if (r > 0) L.push(['', r >= h ? `${h === 1 ? 'Ya tiene dueño' : 'Todas tienen dueño'}: ${nn(r)} de una orden` : `${nn(r3(h - r))} ${r3(h - r) === 1 ? 'libre' : 'libres'}, ${nn(r)} de una orden`]);
  if (m) L.push([m.aj ? 'aj' : 'mal', `Zoho dice ${nn(m.z)}, y debería decir ${nn(m.debe)}${m.aj ? '. Ya va en el ajuste' : ''}`]);
  else if (z == null) L.push(['', 'Todavía no sale en Zoho']);
  else if (z !== h) L.push(['', `Zoho dice ${nn(z)}${m === null ? ' (normal: hay algo en proceso)' : ''}`]);
  return L;
}

export function crearInventario({ $, esc, nn, pl, when, rpc, fotos, producto, abrir }) {
  const pide = (op, p = {}) => rpc('audit_inventario', { op, p });
  let D = null, M, solo = 'hay', tope = TANDA, vez = 0;
  const num = n => Number(n).toLocaleString('en-US', { maximumFractionDigits:2 });
  // Lee la lista; lo de Zoho tarda un poco más y llega después.
  async function carga() {
    const v = ++vez, X = await pide('lista'); if (v !== vez) return D;
    X.items.forEach(x => { x.b = limpia(`${x.n} ${x.c || ''}`); }); X.de = new Map(X.items.map(x => [x.i, x])); D = X;
    X.zoho = pide('zoho').then(z => { if (v === vez) M = z || {}; }).catch(() => { if (v === vez) M = undefined; });
    return D;
  }
  const malo = x => M ? M[x.i] || null : undefined;
  const fila = x => { const L = dice(x, malo(x), num); return `<button class="ro" data-i="${esc(x.i)}" data-pn="${esc(x.n)}">${fotos.hueco(x.i, x.n)}<span class="g"><span class="t">${esc(x.n)}</span>${x.c ? `<span class="m">Lo contaste como ${esc(x.c)}</span>` : ''}${L.map(([c, t]) => `<span class="m${c === 'mal' ? ' neg' : ''}">${esc(t)}</span>`).join('')}</span><b class="q inq${x.h > 0 ? '' : ' no'}">${num(Math.max(0, x.h))}</b><span class="x">›</span></button>`; };
  // Para el resultado de «Buscar»: la misma fila, si el producto está en la lista.
  const deId = i => { const x = D?.de.get(i); return x ? fila(x) : null; };

  function dibuja(el, q) {
    const P = limpia(q).split(/\s+/).filter(Boolean), malos = M ? D.items.filter(x => M[x.i]) : [];
    const base = D.items.filter(x => P.every(p => x.b.includes(p))), L = solo === 'mal' ? base.filter(x => M?.[x.i]) : solo === 'hay' && !P.length ? base.filter(x => x.h > 0) : base;
    const chip = (k, t) => `<button class="chip${solo === k ? ' on' : ''}" data-fi="${k}" aria-pressed="${solo === k}">${t}</button>`;
    el.innerHTML = `<h2 class="gt">Inventario<em>${pl(L.length, 'producto', 'productos').replace(/^\d+/, num)}</em></h2><p class="help">Lo que contaste, más lo que llegó, menos lo que salió. Zoho no lo cambia.</p>
      <div class="bar">${chip('hay', 'Lo que hay')}${chip('todo', 'Todo')}${malos.length || solo === 'mal' ? chip('mal', `Zoho mal <b>${malos.length}</b>`) : ''}</div>
      ${L.length ? `<div class="lst">${L.slice(0, tope).map(fila).join('')}</div>${L.length > tope ? '<button class="sb big" data-mas>Ver más</button>' : ''}`
        : `<p class="help">${P.length ? `No hay un producto con «${esc(q.trim())}». Para una factura o un cliente, toca Buscar.` : solo === 'mal' ? '✅ Zoho está bien en todo.' : 'Nada por aquí.'}</p>`}
      <p class="help">Actualizado ${when(D.at)}. Zoho se leyó ${when(D.zoho_at)}.</p>`;
    el.querySelectorAll('[data-fi]').forEach(b => { b.onclick = () => { solo = b.dataset.fi; tope = TANDA; dibuja(el, q); }; });
    el.querySelectorAll('[data-i]').forEach(b => { b.onclick = () => producto(b.dataset.i, b.dataset.pn, { v:q, y:scrollY }); });
    const mas = el.querySelector('[data-mas]'); if (mas) mas.onclick = () => { tope += TANDA; dibuja(el, q); }; fotos.pinta(el);
  }
  // el = dónde va; que = lo que está escrito ahora; y = si vuelve con ← Atrás, por dónde iba. Enseña lo último que leyó y lo pone al día.
  async function lista(el, que, y) {
    const vivo = () => el.isConnected && !el.hidden; if (y == null) tope = TANDA;
    if (D) { dibuja(el, que()); if (y != null) scrollTo(0, y); } else el.innerHTML = '<p class="help">Cargando el inventario…</p>';
    let X; try { X = await carga(); } catch { if (vivo()) { if (D) el.insertAdjacentHTML('afterbegin', `<div class="warnbox">No pude actualizar. Estos números son de ${when(D.at)}.</div>`); else el.innerHTML = '<p class="err">No pude leer el inventario. Prueba en un momento.</p>'; } return; }
    if (vivo()) dibuja(el, que()); await X.zoho; if (vivo() && D === X) dibuja(el, que());
  }
  const filtra = (el, q) => { tope = TANDA; if (D && el?.isConnected) dibuja(el, q); };

  // De dónde sale el número de un producto: el conteo y cada marca.
  const dia = t => new Date(t).toLocaleDateString('es-US', { timeZone:'America/New_York', day:'numeric', month:'short' }), corto = n => String(n).replace(/^INV-/, '');
  const EMPIEZA = { conteo:'Contaste', recuento:'Contaste otra vez', 'fuera del conteo':'No entró en el conteo', llegada:'Producto nuevo' };
  async function ficha(el, it) {
    let X; try { X = await pide('producto', { item_id:it }); } catch { return; } if (!el.isConnected) return;
    if (!X) { el.innerHTML = '<div class="card"><div class="m">Audit no lleva este producto: no entró en el conteo.</div></div>'; return; }
    const lin = (t, m, q, n) => `<${n ? `button data-dn="${esc(n)}"` : 'div'} class="ro"><span class="g"><span class="t">${t}</span><span class="m">${m}</span></span><b class="q">${q}</b></${n ? 'button' : 'div'}>`, R = X.reservado || [], r = r3(R.reduce((a, y) => a + Number(y.qty), 0)), h = r3(X.hay), s = q => (q > 0 ? '+' : '−') + num(Math.abs(q)), m = M?.[it];
    el.innerHTML = `<div class="lst" id="ficha"><div class="ro"><span class="g"><span class="t">Según Audit hay</span>${r > 0 ? `<span class="m">${num(Math.max(0, r3(h - r)))} ${r3(h - r) === 1 ? 'libre' : 'libres'}, ${num(r)} de una orden</span>` : ''}</span><b class="q inq${h > 0 ? '' : ' no'}">${num(Math.max(0, h))}</b></div>
      ${lin(EMPIEZA[X.fuente] || 'Contaste', dia(X.base_at), num(X.base))}${X.movs.map(y => lin(y.tipo === 'llego' ? `${/^CN-/.test(y.number) ? 'Regresó, crédito' : 'Llegó'} · ${esc(corto(y.number))}` : `Salió · ${esc(corto(y.number))}`, `${y.party ? esc(y.party) + ' · ' : ''}${dia(y.at)}`, s(Number(y.qty)), y.tipo === 'salio' && /^INV-/.test(y.number) ? y.number : '')).join('')}
      ${R.map(y => lin(`Sigue aquí · ${esc(corto(y.number))}`, `${esc(y.party || '')} · ${y.espera ? 'orden en espera' : 'falta prepararla'}`, num(y.qty), y.number)).join('')}</div>${h < 0 ? `<p class="err">Salieron ${num(-h)} más de las que había. Cuéntalo otra vez.</p>` : ''}${m ? `<p class="help neg">Zoho dice ${num(m.z)}, y debería decir ${num(m.debe)}.${m.aj ? ' Ya va en el ajuste.' : ''}</p>` : ''}`;
    el.querySelectorAll('[data-dn]').forEach(b => { b.onclick = () => abrir(b.dataset.dn, 'inv'); });
  }
  return { lista, filtra, ficha, deId, carga, hay:() => !!D };
}
