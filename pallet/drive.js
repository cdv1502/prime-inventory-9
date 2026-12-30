// Conexión con el script de Google (Apps Script) que guarda archivos en la carpeta "pallets" de Drive.
// Lo usan la página Pallet y Prime Audit (mismo sitio → la conexión se guarda una vez por teléfono).
const CFG = 'pallet.cfg';

export function getCfg() { try { const c = JSON.parse(localStorage.getItem(CFG)); return c?.u && c?.k ? c : null; } catch { return null; } }
export function setCfg(c) { localStorage.setItem(CFG, JSON.stringify({ u: c.u, k: c.k })); }
export function clearCfg() { localStorage.removeItem(CFG); }
export const linkFor = c => `${location.origin}${location.pathname.replace(/\/(audit|pallet)\/.*$/, '/')}pallet/#c=${btoa(JSON.stringify({ u: c.u, k: c.k })).replace(/=+$/, '')}`;
export const readLinkHash = () => parseLink(location.hash);
// Lee el enlace de conexión (de la barra de direcciones o de un código QR)
export function parseLink(txt) {
  const m = String(txt || '').match(/[#&]c=([A-Za-z0-9+/_-]+)/); if (!m) return null;
  try { const c = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))); return c.u && c.k ? c : null; } catch { return null; }
}
export const validUrl = u => /^https:\/\/script\.google\.com\/(a\/[^/]+\/)?macros\/s\/[\w-]+\/exec$/.test(String(u || '').trim());

const MSG = {
  CLAVE: 'La clave no es correcta. Vuelve a abrir el enlace de conexión.',
  NUMERO: 'Ese número no sirve. Escribe solo el número, por ejemplo 18846.',
  SESION: 'SESION', TIPO: 'Ese tipo de archivo no se puede subir.', TAMANO: 'El archivo es demasiado grande.',
};
// Si la pantalla se apagó en medio de un pedazo, al volver ese pedazo se da por perdido y se pregunta a Drive cuánto llegó.
let ocultaDesde = 0; const vivos = new Set();
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { ocultaDesde = Date.now(); return; }
  vivos.forEach(r => { if (r.t0 < ocultaDesde) r.ctl.abort('PANTALLA'); });
});
export async function call(body, cfg = getCfg(), timeout = 120000) {
  if (!cfg) throw new Error('SIN_CONEXION');
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout), vivo = { ctl, t0: Date.now() };
  vivos.add(vivo);
  try {
    // Sin cabeceras extra: así Google no pide permiso CORS y la respuesta llega bien.
    const r = await fetch(cfg.u, { method: 'POST', body: JSON.stringify({ ...body, key: cfg.k }), signal: ctl.signal, redirect: 'follow' });
    const j = await r.json().catch(() => null);
    if (!j) throw new Error(r.ok ? 'Respuesta rara de Google.' : `Google respondió ${r.status}`);
    if (!j.ok) throw new Error(MSG[j.error] || j.error || 'Error');
    return j;
  } catch (e) {
    // El corte por pantalla apagada (o por cambiar de app) llega como texto, no como error: sin esto el aviso salía vacío.
    if (e === 'PANTALLA') throw Object.assign(new Error('La pantalla se apagó o cambiaste de app mientras Drive contestaba.'), { pantalla: true });
    if (e.name === 'AbortError') throw new Error('Google tardó demasiado. Se reintenta.');
    if (e instanceof TypeError) throw new Error('Sin internet o Google no responde.');
    throw e;
  } finally { clearTimeout(t); vivos.delete(vivo); }
}

const DIRECTO = 'pallet.directo.no', SIRVE = 'pallet.directo.si', DCHUNK = 8 * 1024 * 1024; // pedazos de 8 MB (múltiplo de 256 KB)
const b64 = blob => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => bad(r.error); r.readAsDataURL(blob); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Sube un archivo por pedazos de 4 MB. Si se corta el internet, pregunta a Google cuánto llegó y sigue desde ahí.
// st = { id, next } se puede guardar para seguir después (onState). onProgress(bytesSubidos, total).
// cancelar(): si devuelve true, se para entre pedazos (lo usa "Mandar con la app Drive"). Una subida que no terminó no deja archivo.
export async function upload(blob, meta, { st = null, onState = () => {}, onProgress = () => {}, cfg = getCfg(), cancelar = () => false } = {}) {
  const total = blob.size, mime = meta.mime || blob.type || 'application/octet-stream';
  let s = st?.id ? { ...st } : null, fails = 0, rechazos = 0, reinicios = 0, cortes = 0;
  const sirvio = () => { cortes = 0; try { localStorage.setItem(SIRVE, '1'); } catch {} };
  // Subida directa teléfono → Drive (sin pasar por el script): más rápida. Si este teléfono no puede, se usa el camino de siempre.
  let directo = Number(localStorage.getItem(DIRECTO) || 0) < Date.now(), fallo = false;
  const begin = async () => { const j = await call({ a: 'start', doc: meta.doc, alt: meta.alt || [], desc: meta.desc ? 1 : 0, sub: meta.sub, name: meta.name, mime, size: total, origin: location.origin }, cfg); s = { id: j.id, next: 0, chunk: j.chunk, url: j.url, folder: j.folder, loc: j.loc || '' }; onState(s); };
  for (;;) {
    if (cancelar()) throw new Error('CANCELADO');
    try {
      if (!s) await begin();
      if (!Number.isFinite(s.next)) s = { ...s, next: 0, resync: true }; // dato guardado raro: preguntar a Drive cuánto llegó
      if (s.loc && directo && !s.resync) {
        const end = Math.min(total, s.next + DCHUNK);
        onProgress(s.next, total);
        let r;
        const ctl = new AbortController(), vivo = { ctl, t0: Date.now() }, t = setTimeout(() => ctl.abort('TIEMPO'), 240000);
        vivos.add(vivo);
        try { r = await fetch(s.loc, { method: 'PUT', headers: { 'Content-Range': `bytes ${s.next}-${end - 1}/${total}` }, body: blob.slice(s.next, end), signal: ctl.signal }); }
        catch (e) {
          s = { ...s, resync: true };
          if (ctl.signal.aborted || navigator.onLine === false) { await sleep(1500); continue; } // pantalla apagada, sin wifi o muy lento: seguir directo, desde donde llegó
          // En este teléfono ya funcionó: es un corte del wifi, no un teléfono que no puede. Se prueba directo otra vez.
          const puede = localStorage.getItem(SIRVE);
          if (puede && ++cortes <= 4) { await sleep(1500 * cortes); continue; }
          directo = false; fallo = !puede; continue; // este teléfono no puede directo: sigue por el script, desde donde llegó
        } finally { clearTimeout(t); vivos.delete(vivo); }
        if (r.status === 200 || r.status === 201) { sirvio(); let id = null; try { id = (await r.json()).id; } catch {} onProgress(total, total); return { ...s, fileId: id }; }
        if (r.status === 308) { sirvio(); const m = String(r.headers.get('Range') || '').match(/-(\d+)$/); s = { ...s, next: m ? Number(m[1]) + 1 : end }; onState(s); fails = 0; rechazos = 0; continue; }
        if (r.status === 404 || r.status === 410) throw new Error('SESION');
        throw new Error('DRIVE ' + r.status);
      }
      if (s.resync && s.loc && directo) {
        // Preguntar a Drive cuánto llegó (sin mandar datos)
        const r = await fetch(s.loc, { method: 'PUT', headers: { 'Content-Range': `bytes */${total}` } }).catch(() => null);
        if (r && (r.status === 200 || r.status === 201)) { let id = null; try { id = (await r.json()).id; } catch {} onProgress(total, total); return { ...s, fileId: id }; }
        if (r && r.status === 308) { const m = String(r.headers.get('Range') || '').match(/-(\d+)$/); s = { ...s, next: m ? Number(m[1]) + 1 : 0, resync: false }; onState(s); continue; }
        if (r && (r.status === 404 || r.status === 410)) throw new Error('SESION');
      }
      if (s.resync) { const j = await call({ a: 'offset', id: s.id }, cfg); if (j.done) return { ...s, fileId: j.fileId }; s = { ...s, next: j.next, resync: false }; onState(s); }
      const size = s.chunk || 4 * 1024 * 1024, end = Math.min(total, s.next + size);
      onProgress(s.next, total);
      const j = await call({ a: 'chunk', id: s.id, start: s.next, data: await b64(blob.slice(s.next, end)) }, cfg, 180000);
      fails = 0;
      if (fallo) { localStorage.setItem(DIRECTO, String(Date.now() + 864e5)); fallo = false; } // el script sí funciona: este teléfono no prueba directo por 1 día
      if (j.done) { onProgress(total, total); return { ...s, fileId: j.fileId }; }
      s = { ...s, next: j.next }; onState(s);
    } catch (e) {
      if (e.message === 'SESION') { s = null; onState(null); continue; }
      // Drive rechazó la subida guardada (pasa si quedó a medias mucho rato): se empieza de nuevo ese video.
      // No se duplica: una subida que no terminó nunca crea archivo en Drive.
      if (/^DRIVE 4\d\d$/.test(e.message) && s && ++rechazos >= 2 && reinicios < 2) { reinicios++; rechazos = 0; s = null; onState(null); fails = 0; continue; }
      if (/clave|no sirve|tipo de archivo|demasiado grande|SIN_CONEXION|CANCELADO/i.test(e.message)) throw e;
      if (++fails > 6) throw e;
      if (s) s = { ...s, resync: true };
      await sleep(Math.min(30000, 2000 * fails));
    }
  }
}

// Video de pallets de varias órdenes de una vez: [{id:'INV-18846', alt:['SO-08927']}] → {...}
export const status = (docs, cfg = getCfg()) => call({ a: 'status', docs }, cfg, 60000).then(j => j.docs || {});

// ---- IA: leer el número del papel (factura, SO o estimate) ----
// Achica la foto en el teléfono (máx. 1600 px, JPEG) para que suba rápido y cueste poco.
export async function toJpeg(file, max = 1600) {
  const bmp = await createImageBitmap(file), k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
}
// auth = { pallet: cfg }  (página Pallet)  ó  { jwt }  (Prime Audit, titular)
export async function readNumber(blob, auth) {
  const { CONFIG } = await import('../config.js');
  const image = await b64(blob);
  const r = await fetch(`${CONFIG.url}/functions/v1/read-number`, { method: 'POST',
    headers: { apikey: CONFIG.key, 'Content-Type': 'application/json', ...(auth.jwt ? { Authorization: `Bearer ${auth.jwt}` } : {}) },
    body: JSON.stringify({ image, ...(auth.pallet ? { pallet: { u: auth.pallet.u, k: auth.pallet.k } } : {}) }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j; // { factura, so, estimate, cliente, legible }
}

// ---- Órdenes que Christian está preparando en Audit (número y cliente) → botones en Pallet ----
// De paso manda los pesos guardados en el teléfono (cambios) y trae lo que falta pesar. Sin «pesar» en la respuesta = no se guardaron.
export async function ordenes(cambios = [], doc = '', cfg = getCfg()) {
  if (!cfg) return { ordenes: [] };
  const { CONFIG } = await import('../config.js');
  const r = await fetch(`${CONFIG.url}/functions/v1/read-number`, { method: 'POST', headers: { apikey: CONFIG.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ op: 'ordenes', cambios, doc, pallet: { u: cfg.u, k: cfg.k } }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return { ordenes: Array.isArray(j.ordenes) ? j.ordenes : [], pesar: Array.isArray(j.pesar) ? j.pesar : null, nombre: j.nombre || '' };
}

// ---- Papeles escaneados con la app de Drive (carpetas "invoice") → Prime Audit ----
export const nuevos = (cfg = getCfg()) => call({ a: 'nuevos' }, cfg, 90000).then(j => j.files || []);
export async function bajar(id, cfg = getCfg()) {
  const j = await call({ a: 'bajar', id }, cfg, 120000), bin = atob(j.data), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: j.mime });
}
export const marcar = (id, cfg = getCfg()) => call({ a: 'marcar', id }, cfg);
