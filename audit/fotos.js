// Prime Audit · fotos de los productos, charcoal primero y grupos con línea, como en el papel.
// Es solo cómo se ve la pantalla: lo que se guarda y lo que se imprime sigue en el orden de la factura.
// Si la central no contesta, las órdenes se preparan igual: sale un dibujo en lugar de la foto y el charcoal se conoce por el nombre.
const K = 'audit.fotos', DIAS6 = 6 * 86400000;

// Charcoal por el nombre, para productos nuevos que no están en la lista revisada. «COCONUT» solo no basta: también es un sabor.
export const carbonPorNombre = n => /\b(CHARCOAL|COALS?|COCONUTS)\b|\bCOCONUT[ -]*\d+(MM|PCS?)?$|^STARLIGHT RING\b/i.test(n || '') && !/HOLDER|SCOOP|WINDCOVER|BURNER|TONGS?|BASKET|\d\s*(G|KG)\b.*COCONUT/i.test(n || '');
// Marca + tamaño: «AL 250G», «ADAL KILO», «TANYA FOIL», «DUD».
const DOBLES = /^(AL (MALAKI|COOKIES|SNOOP)|(SB|KM) HOOKAH|MUST HAVE|THREE KING|TRI [BD]|AF EHEAD)\b/;
export function familia(name) {
  const n = String(name || '').toUpperCase().replace(/\s+/g, ' ').trim(), marca = (n.match(DOBLES) || n.match(/^[^\s]+/) || [''])[0], resto = n.slice(marca.length).trim().split(' ');
  if (/\bFOIL\b/.test(n)) return `${marca} FOIL`;
  const t = resto.slice(0, 2).find(w => /^(KILO|VAPE|\d+K?G|(50|100|125|200|250|500|1000))$/.test(w));
  return t ? `${marca} ${t}` : marca;
}
// Charcoal arriba; lo demás en el orden de la factura, con un grupo nuevo cada vez que cambia la marca o el tamaño.
export function agrupa(L, esCarbon) {
  const C = [], G = [];
  L.forEach((l, i) => { const x = { l, n:l.pos ?? i + 1 }; if (esCarbon(l)) { C.push(x); return; } const k = familia(l.name), u = G[G.length - 1]; if (u?.k === k) u.L.push(x); else G.push({ k, L:[x] }); });
  return C.length ? [{ k:'CHARCOAL', carbon:true, L:C }, ...G] : G;
}

export function crearFotos({ esc, rpc, tok, config }) {
  const I = {}; // item → { f, c }
  let U = {}; try { U = JSON.parse(localStorage.getItem(K)) || {}; for (const k in U) if (U[k][1] < Date.now()) delete U[k]; } catch { U = {}; }
  const url = p => U[p]?.[1] > Date.now() ? U[p][0] : null;
  async function firma(P) {
    const F = [...new Set(P)].filter(p => p && !url(p)); if (!F.length) return;
    const r = await fetch(`${config.url}/storage/v1/object/sign/pi9-fotos`, { method:'POST', headers:{ apikey:config.key, 'Content-Type':'application/json', Authorization:`Bearer ${await tok()}` }, body:JSON.stringify({ expiresIn:7 * 86400, paths:F }) });
    const j = await r.json().catch(() => []); if (!r.ok || !Array.isArray(j)) return;
    for (const x of j) if (x.signedURL) U[x.path] = [`${config.url}/storage/v1${x.signedURL}`, Date.now() + DIAS6];
    try { localStorage.setItem(K, JSON.stringify(U)); } catch { /* sin espacio: se piden otra vez */ }
  }
  // Lee qué foto tiene cada producto y si es charcoal. Nunca falla.
  async function lee(items) {
    const F = [...new Set(items)].filter(i => i && !I[i]); if (!F.length) return;
    try { Object.assign(I, await rpc('audit_fotos', { items:F }) || {}); } catch { /* sin fotos */ }
  }
  const dentro = i => { const u = I[i]?.f && url(`${I[i].f}-t.jpg`); return u ? `<img src="${esc(u)}" alt="" decoding="async">` : '<i class="ic i-package"></i>'; };
  // Pone las fotos en los huecos que ya están en la pantalla.
  async function pinta(raiz = document) {
    const H = [...raiz.querySelectorAll('[data-fo]')]; if (!H.length) return;
    const ids = H.map(h => h.dataset.fo);
    await lee(ids); try { await firma(ids.map(i => I[i]?.f && `${I[i].f}-t.jpg`)); } catch { /* sin internet */ }
    for (const h of H) if (h.isConnected && !h.querySelector('img')) { const x = dentro(h.dataset.fo); if (x.startsWith('<img')) h.innerHTML = x; }
  }
  // toca = se puede tocar para verla grande. Dentro de otro botón va sin tocar.
  const hueco = (i, name, toca) => toca ? `<button class="fo" data-fo="${esc(i)}" data-fn="${esc(name)}" aria-label="Ver la foto de ${esc(name)}">${dentro(i)}</button>` : `<span class="fo" data-fo="${esc(i || '')}">${dentro(i)}</span>`;
  async function grande(i, name) {
    if (!I[i]?.f) return;
    const v = document.createElement('div'); v.className = 'fogr'; v.setAttribute('role', 'dialog'); v.innerHTML = `<div class="foc"><b>${esc(name)}</b><div class="foi">${dentro(i)}</div><button class="sb big">Cerrar</button></div>`;
    v.onclick = () => v.remove(); (document.querySelector('#m') || document.body).append(v);
    const p = `${I[i].f}-m.jpg`; try { await firma([p]); } catch { /* queda la chica */ }
    if (v.isConnected && url(p)) { const m = new Image(); m.alt = ''; m.onload = () => { if (v.isConnected) v.querySelector('.foi').replaceChildren(m); }; m.src = url(p); }
  }
  document.addEventListener('click', e => { const b = e.target.closest?.('button[data-fo]'); if (b) grande(b.dataset.fo, b.dataset.fn); });
  // Un enlace vencido o una foto borrada: vuelve el dibujo.
  document.addEventListener('error', e => { const h = e.target.tagName === 'IMG' && e.target.closest?.('.fo'); if (h) { const f = I[h.dataset.fo]?.f; if (f) delete U[`${f}-t.jpg`]; h.innerHTML = '<i class="ic i-package"></i>'; } }, true);
  const esCarbon = l => I[l.item_id]?.c ?? carbonPorNombre(l.name);
  return { lee, pinta, hueco, esCarbon };
}
