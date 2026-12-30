/**
 * PRIME · PALLETS EN DRIVE  (Apps Script en la cuenta shipping@)
 *
 * Recibe los videos de pallets (y los escaneos de Prime Audit) y los guarda en tu Drive:
 *   pallets → 2026-12 → 18846 → videos   (Pallet 1 de 2 …)
 *                              → invoice  (escaneos)
 * Usa el mismo orden de carpetas que ya usas a mano. Si la carpeta del número ya existe, la usa.
 * Costo: $0 (usa tu Drive y tu cuota gratis de Google).
 *
 * Instalar (una vez):
 *   1) Ejecuta la función  instalar  → crea la clave secreta y la muestra en el registro.
 *   2) Implementar → Nueva implementación → Aplicación web · Ejecutar como: Yo · Acceso: Cualquier persona.
 *   3) Abre la página Pallet en tu laptop y pega la dirección + la clave. Ella te da el enlace para el teléfono.
 * Nunca compartas la clave con nadie.
 */
const PALLETS_ID = '1U06U8-75wBHujm_T_yq-qgTYRGk7hRrb'; // carpeta "pallets"
const TZ = 'America/New_York';
const CHUNK = 4 * 1024 * 1024;                          // 4 MB por pedazo (múltiplo de 256 KB)
const ORIGENES = ['https://cdv1502.github.io']; // páginas que pueden subir directo a Drive
const MESES_ATRAS = 3;                                   // busca carpetas existentes en los últimos 3 meses
const MARCA = 'Prime Audit ✓';                           // papeles que Prime Audit ya tiene (no se vuelven a traer)

function instalar() {
  const p = PropertiesService.getScriptProperties();
  let k = p.getProperty('PALLET_KEY');
  if (!k) { k = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8); p.setProperty('PALLET_KEY', k); }
  DriveApp.getFolderById(PALLETS_ID).getName(); // pide permiso de Drive y comprueba la carpeta
  Logger.log('Listo. Tu clave secreta (cópiala, no la compartas):');
  Logger.log(k);
}

// Si alguna vez crees que alguien vio la clave: ejecuta esto, y vuelve a configurar la página Pallet.
function cambiarClave() { PropertiesService.getScriptProperties().deleteProperty('PALLET_KEY'); instalar(); }

// ---------- Videos mandados con la app de Google Drive ----------
// El teléfono manda cada video a la carpeta "Pallet · Entrada (no tocar)" con nombre "Pallet 2 · 18849 · 2026-12-22 12.03.mp4".
// Cada 5 minutos esto lo mueve a pallets → mes → número → videos (las mismas carpetas de siempre).
const ENTRADA = 'Pallet · Entrada (no tocar)';
const PALLET_EXACTO = /^Pallet \d{1,3} · (\d{2,7}|so \d{3,7}|est \d{1,7}) · \d{4}-\d\d-\d\d \d\d\.\d\d\.[A-Za-z0-9]{2,4}$/;
function entrada_() {
  const root = DriveApp.getRootFolder(), it = root.getFoldersByName(ENTRADA);
  return it.hasNext() ? it.next() : root.createFolder(ENTRADA);
}
function moverEntrada() {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(20000)) return;
  try {
    let n = 0;
    const mover = (it, exacto) => {
      while (it.hasNext() && n < 40) {
        const f = it.next(), m = f.getName().match(exacto ? PALLET_EXACTO : /^Pallet \d+ · (.+?) · \d{4}-\d\d-\d\d/);
        if (!m || !/^video\//.test(f.getMimeType())) continue; // lo que no es de Pallet se queda donde está
        f.moveTo(sub_(findOrCreate_(m[1], []), 'videos', true)); n++;
      }
    };
    mover(entrada_().getFiles(), false);
    // Si en el teléfono no se eligió la carpeta de entrada, el video queda suelto en "Mi unidad": se recoge solo si el nombre es EXACTO el de Pallet.
    mover(DriveApp.searchFiles("'root' in parents and title contains 'Pallet ' and mimeType contains 'video/' and trashed = false"), true);
  } finally { lock.releaseLock(); }
}
// Ejecutar UNA vez (Christian): crea la carpeta de entrada y el reloj de 5 minutos.
function activarEntrada() {
  entrada_();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'moverEntrada').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('moverEntrada').timeBased().everyMinutes(5).create();
  Logger.log('Listo: carpeta "' + ENTRADA + '" creada y revisión cada 5 minutos.');
}

function doGet() { return out({ ok: true, app: 'prime-pallets' }); }

function doPost(e) {
  try {
    const b = JSON.parse(e.postData.contents || '{}');
    const k = PropertiesService.getScriptProperties().getProperty('PALLET_KEY');
    if (!k || b.key !== k) return out({ ok: false, error: 'CLAVE' });
    if (b.a === 'ping') return out({ ok: true });
    if (b.a === 'status') { try { moverEntrada(); } catch (e) {} return out({ ok: true, docs: status_(b.docs || []) }); }
    if (b.a === 'start') return out(start_(b));
    if (b.a === 'chunk') return out(chunk_(b));
    if (b.a === 'offset') return out(offset_(b));
    if (b.a === 'nuevos') return out({ ok: true, files: nuevos_() });
    if (b.a === 'bajar') return out(bajar_(b));
    if (b.a === 'marcar') { const f = dePallets_(b.id); f.setDescription(MARCA + ' ' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm')); return out({ ok: true }); }
    return out({ ok: false, error: 'ACCION' });
  } catch (err) {
    return out({ ok: false, error: String(err && err.message || err) });
  }
}

function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// "INV-18846" → "18846" · "so 09014" / "SO-09014" → "so9014" · "est 678" → "est678"
function key_(s) {
  s = String(s || '').toLowerCase().replace(/^\s*(inv|invoice|factura)\b[\s#\-]*/, '');
  const m = s.match(/^\s*([a-z]*)[\s#\-]*0*(\d+)\s*$/);
  return m ? m[1] + m[2] : '';
}

// Nombre de carpeta nueva, igual que las tuyas: "18846", "so 09014", "est 678"
function folderName_(s) {
  s = String(s || '').trim().toLowerCase().replace(/^(inv|invoice|factura)\b[\s#\-]*/, '');
  const m = s.match(/^([a-z]*)[\s#\-]*(\d+)$/);
  if (!m) throw new Error('NUMERO');
  return m[1] ? m[1] + ' ' + m[2] : m[2];
}

function months_() {
  const root = DriveApp.getFolderById(PALLETS_ID), res = [];
  const now = new Date();
  for (let i = 0; i < MESES_ATRAS; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 15);
    const it = root.getFoldersByName(Utilities.formatDate(d, TZ, 'yyyy-MM'));
    while (it.hasNext()) res.push(it.next());
  }
  return res;
}

// Mapa  clave → carpeta  de los últimos meses (una sola lectura por pedido)
function map_() {
  const m = {};
  months_().forEach(mon => {
    const it = mon.getFolders();
    while (it.hasNext()) { const f = it.next(), k = key_(f.getName()); if (k && !m[k]) m[k] = f; }
  });
  return m;
}

function sub_(folder, name, create) {
  const it = folder.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return create ? folder.createFolder(name) : null;
}

// Busca la carpeta por el número (o por su SO, si la orden se grabó con el SO); si no hay, la crea en el mes actual.
function findOrCreate_(num, alt) {
  const k = key_(num); if (!k) throw new Error('NUMERO');
  const m = map_(), cands = [num].concat(alt || []);
  for (let i = 0; i < cands.length; i++) { const f = m[key_(cands[i])]; if (f) return f; }
  const root = DriveApp.getFolderById(PALLETS_ID), mes = Utilities.formatDate(new Date(), TZ, 'yyyy-MM');
  const it = root.getFoldersByName(mes), mon = it.hasNext() ? it.next() : root.createFolder(mes);
  const f = mon.createFolder(folderName_(num));
  f.createFolder('invoice'); f.createFolder('videos');
  return f;
}

function count_(folder) {
  let n = 0, de = 0; if (!folder) return { n: 0, de: 0 };
  const it = folder.getFiles();
  while (it.hasNext()) { const x = it.next(); n++; const mm = x.getName().match(/pallet\s*\d+\s*de\s*(\d+)/i); if (mm) de = Math.max(de, +mm[1]); }
  return { n: n, de: de };
}

// docs = [{ id:'INV-18846', alt:['SO-08927'], files?:true }]  →  { 'INV-18846': { found, url, videos, esperadas, papeles, files? } }
function status_(docs) {
  const m = map_(), res = {};
  docs.slice(0, 80).forEach(d => {
    const cands = [d.id].concat(d.alt || []);
    let f = null; for (let i = 0; i < cands.length && !f; i++) f = m[key_(cands[i])] || null;
    if (!f) { res[d.id] = { found: false }; return; }
    const inv = sub_(f, 'invoice', false), v = count_(sub_(f, 'videos', false)), p = count_(inv);
    res[d.id] = { found: true, name: f.getName(), url: f.getUrl(), videos: v.n, esperadas: v.de, papeles: p.n };
    if (d.files) res[d.id].files = papeles_(inv); // "Buscar el error" de Prime Audit: trae los papeles de esta factura
  });
  return res;
}

// PDF y fotos de la carpeta "invoice" (aunque Prime Audit ya los haya marcado), el más nuevo primero.
function papeles_(inv) {
  const res = []; if (!inv) return res;
  const it = inv.getFiles();
  while (it.hasNext()) { const f = it.next(); if (esPapel_(f)) res.push({ id: f.getId(), name: f.getName(), mime: f.getMimeType(), size: f.getSize(), creado: f.getDateCreated().toISOString() }); }
  return res.sort((a, b) => a.creado < b.creado ? 1 : -1).slice(0, 5);
}

function start_(b) {
  const sub = b.sub === 'invoice' ? 'invoice' : 'videos';
  const mime = String(b.mime || '');
  if (!/^(video\/|image\/|application\/pdf$)/.test(mime)) throw new Error('TIPO');
  const size = Number(b.size); if (!(size > 0) || size > 4 * 1024 * 1024 * 1024) throw new Error('TAMANO');
  const name = String(b.name || 'archivo').replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 150);
  const lock = LockService.getScriptLock(); lock.waitLock(20000); // dos subidas a la vez no crean dos carpetas
  let f, dest;
  try { f = findOrCreate_(b.doc, b.alt); dest = sub_(f, sub, true); } finally { lock.releaseLock(); }
  const r = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
    method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true,
    headers: Object.assign({ Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size) },
      ORIGENES.indexOf(b.origin) >= 0 ? { Origin: b.origin } : {}), // así el teléfono puede subir directo a Drive (más rápido)
    payload: JSON.stringify({ name: name, parents: [dest.getId()], description: b.desc ? MARCA : '' })
  });
  const h = r.getAllHeaders(), loc = h.Location || h.location;
  if (r.getResponseCode() !== 200 || !loc) throw new Error('DRIVE ' + r.getResponseCode());
  const id = Utilities.getUuid();
  CacheService.getScriptCache().put('up_' + id, JSON.stringify({ loc: loc, mime: mime, size: size }), 21600);
  // loc = dirección de subida de ESTE archivo solamente (sirve 1 semana, no da acceso a nada más)
  return { ok: true, id: id, chunk: CHUNK, folder: f.getName(), url: f.getUrl(), loc: ORIGENES.indexOf(b.origin) >= 0 ? loc : '' };
}

function sess_(id) {
  const s = CacheService.getScriptCache().get('up_' + id);
  if (!s) throw new Error('SESION'); // la página empieza de nuevo
  return JSON.parse(s);
}

function chunk_(b) {
  const s = sess_(b.id), bytes = Utilities.base64Decode(b.data), start = Number(b.start), end = start + bytes.length - 1;
  const r = UrlFetchApp.fetch(s.loc, {
    method: 'put', contentType: s.mime, payload: bytes, muteHttpExceptions: true, followRedirects: false,
    headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + s.size }
  });
  return answer_(r);
}

// ¿Cuánto llegó ya? (para seguir después de un corte de internet)
function offset_(b) {
  const s = sess_(b.id);
  const r = UrlFetchApp.fetch(s.loc, { method: 'put', payload: '', muteHttpExceptions: true, followRedirects: false,
    headers: { 'Content-Range': 'bytes */' + s.size } });
  return answer_(r);
}

// Copias del invoice que hace Prime Audit: "18871 con marcas · 2026-12-30 13.46 · M107-1798656381.pdf". Queda solo la más nueva de cada factura.
// Lo demás (papeles escaneados, fotos, videos) no se toca nunca. Lo que se quita va a la papelera de Drive: se puede recuperar 30 días.
const COPIA = /^(\d{3,9}) con marcas · (\d{4}-\d\d-\d\d \d\d\.\d\d) · M(\d+)(?:-(\d+))?\.pdf$/;
function dejaUltima_(files) {
  const g = {};
  files.forEach(f => { const m = f.getName().match(COPIA); if (!m || String(f.getDescription() || '').indexOf(MARCA) !== 0) return;
    (g[m[1]] = g[m[1]] || []).push({ f: f, hora: m[2], marca: m[3], cambio: Number(m[4] || 0), creado: f.getDateCreated().getTime() }); });
  Object.keys(g).forEach(n => g[n]
    .sort((a, b) => a.hora !== b.hora ? (a.hora < b.hora ? 1 : -1) : a.marca === b.marca && a.cambio !== b.cambio ? b.cambio - a.cambio : b.creado - a.creado)
    .slice(1).forEach(x => x.f.setTrashed(true)));
}
// Al terminar de guardar una copia nueva. Si algo falla, la copia nueva ya está guardada y la vieja se quita la próxima vez que abra Audit.
function reemplaza_(id) {
  try {
    const f = DriveApp.getFileById(id); if (!COPIA.test(f.getName())) return;
    const it = f.getParents().next().getFiles(), xs = []; while (it.hasNext()) xs.push(it.next());
    dejaUltima_(xs);
  } catch (e) {}
}

function answer_(r) {
  const c = r.getResponseCode();
  if (c === 200 || c === 201) { const j = JSON.parse(r.getContentText() || '{}'); reemplaza_(j.id); return { ok: true, done: true, fileId: j.id }; }
  if (c === 308) { const h = r.getAllHeaders(), rg = h.Range || h.range || ''; const m = String(rg).match(/-(\d+)$/); return { ok: true, done: false, next: m ? Number(m[1]) + 1 : 0 }; }
  if (c === 404 || c === 410) throw new Error('SESION');
  throw new Error('DRIVE ' + c);
}

// ---------- Papeles escaneados con la app de Drive → Prime Audit ----------
// Lista los PDF y fotos en las carpetas "invoice" (últimos 3 meses) que Prime Audit todavía no tiene.
// Antes, pone en su sitio los papeles que quedaron fuera de "invoice" (ver ordenar_).
function nuevos_() {
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  let m, sueltos;
  try { const o = ordenar_(); m = o.m; sueltos = o.sueltos; } finally { lock.releaseLock(); }
  const res = sueltos.slice(0, 10), desde = Date.now() - 60 * 864e5;
  Object.keys(m).forEach(k => {
    const inv = sub_(m[k], 'invoice', false); if (!inv) return;
    const it = inv.getFiles(), copias = [];
    while (it.hasNext() && res.length < 40) {
      const f = it.next(), mime = f.getMimeType();
      if (COPIA.test(f.getName())) copias.push(f);
      if (!/^(application\/pdf|image\/)/.test(mime)) continue;
      if (String(f.getDescription() || '').indexOf(MARCA) === 0) continue;
      if (f.getDateCreated().getTime() < desde) continue;
      res.push({ id: f.getId(), name: f.getName(), mime: mime, size: f.getSize(), carpeta: m[k].getName(), creado: f.getDateCreated().toISOString() });
    }
    if (copias.length > 1) try { dejaUltima_(copias); } catch (e) {}
  });
  return res;
}

// Número al principio del nombre del archivo: "18847.pdf", "18847 firmado.pdf", "SO 08957.pdf", "INV-18846 (1).pdf"
function numDeNombre_(n) {
  const m = String(n || '').toLowerCase().match(/^\s*(?:inv|invoice|factura)?[\s#\-_]*(so|est)?[\s#\-_]*0*(\d{3,7})(?!\d)/);
  return m ? (m[1] ? m[1] + ' ' + (m[1] === 'so' ? ('0000' + m[2]).slice(-5) : m[2]) : m[2]) : '';
}
const esPapel_ = f => /^(application\/pdf|image\/)/.test(f.getMimeType());

// Papeles guardados en el lugar equivocado → a su carpeta "invoice":
//  · sueltos en el mes (pallets → 2026-12 → 18847.pdf)  → por el número del nombre
//  · en la carpeta del número, fuera de "invoice"        (pallets → 2026-12 → 18847 → x.pdf)
// Los que no tienen número en el nombre se quedan donde están y se avisan en Prime Audit.
function ordenar_() {
  const m = map_(), sueltos = [];
  months_().forEach(mon => {
    const it = mon.getFiles();
    while (it.hasNext()) {
      const f = it.next(); if (!esPapel_(f)) continue;
      const num = numDeNombre_(f.getName()), k = key_(num);
      if (!k) { if (f.getDateCreated().getTime() > Date.now() - 60 * 864e5 && String(f.getDescription() || '').indexOf(MARCA) !== 0) sueltos.push({ id: f.getId(), name: f.getName(), mime: f.getMimeType(), size: f.getSize(), carpeta: '', suelto: mon.getName(), creado: f.getDateCreated().toISOString() }); continue; }
      let dest = m[k];
      if (!dest) { dest = mon.createFolder(folderName_(num)); dest.createFolder('invoice'); dest.createFolder('videos'); m[k] = dest; }
      f.moveTo(sub_(dest, 'invoice', true));
    }
  });
  Object.keys(m).forEach(k => {
    const it = m[k].getFiles();
    while (it.hasNext()) { const f = it.next(); if (esPapel_(f)) f.moveTo(sub_(m[k], 'invoice', true)); }
  });
  return { m: m, sueltos: sueltos };
}

// Solo archivos dentro de "pallets" (pallets → mes → número → invoice)
function dePallets_(id) {
  const f = DriveApp.getFileById(String(id));
  let ps = f.getParents();
  for (let lvl = 0; lvl < 4 && ps.hasNext(); lvl++) { const p = ps.next(); if (p.getId() === PALLETS_ID) return f; ps = p.getParents(); }
  throw new Error('FUERA');
}

function bajar_(b) {
  const f = dePallets_(b.id);
  if (f.getSize() > 25 * 1024 * 1024) throw new Error('TAMANO');
  return { ok: true, name: f.getName(), mime: f.getMimeType(), data: Utilities.base64Encode(f.getBlob().getBytes()) };
}
