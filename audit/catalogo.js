// Prime Audit · buscador de productos dentro del teléfono: la lista se lee una vez y cada letra se busca aquí mismo, sin esperar a la central.
// Solo lee. El número es el nuestro (el de Audit > Buscar); Zoho nunca decide.
import { familia } from './fotos.js';

const K = 'audit.prods', FRESCO = 3 * 60000;
const limpia = s => String(s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const trozos = s => limpia(s).split(/[^A-Z0-9]+/).filter(Boolean);
// Como él lo dice → como está escrito en Zoho.
const OTRO = { STARBUZZ:['SB'], FUMARI:['FU'], FAKHER:['AL'], ALFAKHER:['AL'], ADALYA:['ADAL'], MAZAYA:['MAZ'], TRIFECTA:['TRI'], ETERNAL:['ETER'], SOCIAL:['SS'], SMOKE:['SS'], KILO:['1KG', 'KG'], KG:['KILO', '1KG'], '1KG':['KILO'], '1K':['KILO', '1KG'], '1000':['KILO', '1KG'], '1000G':['KILO', '1KG'] };

export function prepara(L) { return L.map(x => { const t = trozos(`${x.name} ${x.otro || ''}`); return { ...x, t, j:t.join(''), fam:familia(x.name) }; }); }
// 0 = la palabra tal cual, 1 = empieza así, 2 = se dice de otra forma, 3 = está en medio, 9 = no está.
function nota(x, w) {
  if (x.t.includes(w)) return 0;
  if (x.t.some(t => t.startsWith(w))) return 1;
  if (OTRO[w]?.some(o => x.t.includes(o))) return 2;
  if (/^\d+G$/.test(w) && x.t.includes(w.slice(0, -1))) return 1; // 250G = 250
  return w.length > 2 && x.j.includes(w) ? 3 : 9;
}
// Una letra de más, de menos, cambiada o al revés, desde el principio de la palabra.
function parecida(w, t) {
  if (w.length < 4 || t.length < 3 || w[0] !== t[0]) return false;
  const max = w.length > 6 ? 2 : 1; let a = null, b = [...Array(t.length + 1).keys()];
  for (let i = 1; i <= w.length; i++) { const c = [i]; for (let j = 1; j <= t.length; j++) { c[j] = Math.min(b[j] + 1, c[j - 1] + 1, b[j - 1] + (w[i - 1] === t[j - 1] ? 0 : 1)); if (a && w[i - 1] === t[j - 2] && w[i - 2] === t[j - 1]) c[j] = Math.min(c[j], a[j - 2] + 1); } a = b; b = c; }
  return Math.min(...b) <= max;
}
const hay = x => x.hay == null ? 0 : x.hay > 0 ? 1 : 0;
export function busca(P, q) {
  const W = trozos(q); if (!W.length) return { L:[], casi:false };
  const da = f => { const R = []; for (const x of P) { let s = 0; for (const w of W) { const n = f(x, w); if (n > 8) { s = -1; break; } s += n; } if (s >= 0) R.push([x, x.t.length <= W.length ? s - 9 : s]); } // El nombre completo va primero: «al 250 mint» es AL 250G MINT.
    return R.sort((a, b) => hay(b[0]) - hay(a[0]) || a[1] - b[1] || (a[0].name < b[0].name ? -1 : 1)).map(r => r[0]); };
  const L = da(nota), M = Object.keys(OTRO); if (L.length) return { L, casi:false };
  return { L:da((x, w) => { const n = nota(x, w); return n < 9 ? n : x.t.some(t => parecida(w, t)) || M.some(m => parecida(w, m) && OTRO[m].some(o => x.t.includes(o))) ? 5 : 9; }).slice(0, 25), casi:true };
}
// Botones para no escribir: sin nada escrito, las marcas; con algo escrito, los tamaños que quedan. Cada uno trae lo que se pone en el buscador.
export function atajos(P, q, L) {
  const W = trozos(q), n = new Map(), marca = L.filter(x => x.t[0] === W[0]), de = !W.length ? P.filter(hay) : marca.length ? marca : L;
  for (const x of de) { const k = W.length ? x.fam : x.t[0]; if (k && !(W.length && trozos(k).every(f => W.includes(f)))) n.set(k, (n.get(k) || 0) + 1); }
  if (W.length && (n.size < 2 || L.length < 6)) return [];
  return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, W.length ? 8 : 14).map(([k]) => { const F = trozos(k); return { t:k, q:[k, ...W.filter(w => !F.some(f => f.startsWith(w)) && !OTRO[w]?.some(o => F.includes(o)))].join(' ') + ' ' }; });
}

export function crearCatalogo({ rpc }) {
  let P = null, at = 0, va = null;
  const de = X => prepara(X.map(x => ({ item_id:String(x.i).startsWith('ref:') ? null : x.i, name:x.n, otro:x.c, hay:Number(x.h || 0), dueno:Number(x.r || 0) })));
  try { const g = JSON.parse(localStorage.getItem(K)); if (g?.L?.length) { P = de(g.L); at = g.at; } } catch { /* se lee de la central */ }
  // Trae la lista si hace falta. Mientras tanto se busca en la última que se guardó. Nunca falla.
  const carga = () => {
    if (P && Date.now() - at < FRESCO) return Promise.resolve(false);
    return va ||= rpc('audit_inventario', { op:'lista', p:{} }).then(r => { if (!r?.items?.length) return false; P = de(r.items); at = Date.now(); try { localStorage.setItem(K, JSON.stringify({ at, L:r.items.map(({ i, n, c, h, r }) => ({ i, n, c, h, r })) })); } catch { /* sin espacio */ } return true; }, () => false).finally(() => { va = null; });
  };
  return { carga, lista:() => P, busca:q => P ? busca(P, q) : null, atajos:(q, L) => P ? atajos(P, q, L) : [], de:id => id && P?.find(x => x.item_id === id) };
}
