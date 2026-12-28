// Prime Inventory 9 · reglas puras (sin red ni DOM). Las mismas reglas que aplica la central.
import { CONFIG } from './config.js';

// Líneas efectivas de un producto a partir de registros confirmados y pendientes.
// count / zero crean una línea. correct reemplaza la cantidad de su línea. void la anula.
export function linesFor(entries, ref) {
  // Lo que la central rechazó no cuenta (sigue visible como "rechazado" en Mi jornada).
  const own = entries.filter(e => e.ref === ref && e.state !== 'rejected');
  const base = own.filter(e => e.op === 'count' || e.op === 'zero');
  // Orden de captura en el equipo; la secuencia de la central solo desempata.
  const order = (a, b) => String(a.at).localeCompare(String(b.at)) || (a.seq ?? Infinity) - (b.seq ?? Infinity);
  return base.sort(order).map(line => {
    const fixes = own.filter(e => e.op === 'correct' && e.target === line.id).sort(order);
    const voided = own.find(e => e.op === 'void' && e.target === line.id);
    const last = fixes[fixes.length - 1];
    return {
      id: line.id, op: line.op, original: line.qty, qty: last ? last.qty : line.qty,
      corrected: !!last, reason: last?.reason ?? voided?.reason ?? line.reason ?? null,
      voided: !!voided, by: line.by, device: line.device, at: line.at,
      pending: [line, last, voided].some(x => x && x.state === 'local'),
    };
  });
}

// null = sin contar. 0 = cero verificado. Las anuladas no cuentan.
export function totalFor(entries, ref) {
  const live = linesFor(entries, ref).filter(l => !l.voided);
  if (!live.length) return null;
  return live.reduce((s, l) => s + l.qty, 0);
}

export const NEWCAT = 'NEW ITEMS FOUND IN COUNT';
// Quita la basura de los decimales (87 - 141.6 = -54.599999999999994 → -54.6).
export const r3 = n => Math.round(n * 1000) / 1000;
// Zoho comparable con lo contado = Zoho al corte + lo que se movió en Zoho ANTES de contar el producto
// (Prime Audit, "Movimientos durante el conteo"). El informe, la lista de diferencias y el archivo de Zoho usan la misma base.
export const zohoBase = r => r3((r.zoho ?? 0) + (r.mov_ajuste ?? 0));
export function category(row) {
  if (row.zstatus === 'new_in_count' || row.new) return NEWCAT;
  // Contado, pero sin producto en Zoho: también hay que crearlo.
  if (row.kind === 'eligible' && !row.zoho_id && typeof row.counted === 'number' && (row.zoho === null || row.zoho === undefined)) return NEWCAT;
  if (row.kind === 'excluded' || row.kind === 'service') return 'EXCLUDED ITEMS';
  if (row.kind === 'not_in_catalog') return 'NEW ITEMS PENDING REVIEW';
  if (row.kind === 'review' || row.kind === 'pending_arrival') return 'UNRESOLVED';
  if (row.counted === null || row.counted === undefined) return 'UNCOUNTED';
  if (row.zoho === null || row.zoho === undefined) return 'UNRESOLVED';
  const base = zohoBase(row);
  if (row.counted === base) return 'MATCH';
  return row.counted < base ? 'SHORTAGE' : 'SURPLUS';
}

export const CATEGORIES = ['SHORTAGE', 'SURPLUS', 'MATCH', NEWCAT, 'UNCOUNTED', 'UNRESOLVED',
  'NEW ITEMS PENDING REVIEW', 'EXCLUDED ITEMS'];

// Totales por unidad: nunca se suman unidades distintas.
export function totalsByUnit(rows, field) {
  const out = {};
  for (const r of rows) {
    const v = r[field];
    if (typeof v !== 'number') continue;
    const u = r.unit || r.zunit || '—';
    out[u] = r3((out[u] || 0) + v);
  }
  return out;
}

// Búsqueda por palabras: todas deben aparecer en nombre o SKU (sin acentos ni mayúsculas).
export const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
export function matches(item, query) {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = norm(`${item.name} ${item.sku} ${item.ref}`);
  return words.every(w => hay.includes(w));
}

// Validación local antes de guardar (la central vuelve a validar).
export function checkEntry(e, item) {
  if (!item) return 'Producto desconocido';
  if (item.kind !== 'eligible') return 'Este producto no se cuenta en esta campaña';
  if (e.op === 'count' && !(Number.isInteger(e.qty) && e.qty > 0 && e.qty <= 100000)) return 'Cantidad inválida';
  if (e.op === 'zero' && e.qty !== 0) return 'El cero debe ser 0';
  if (e.op === 'correct' && !(Number.isInteger(e.qty) && e.qty >= 0 && e.qty <= 100000)) return 'Cantidad inválida';
  if ((e.op === 'correct' || e.op === 'void') && (!e.target || String(e.reason ?? '').trim().length < 3)) return 'Falta el motivo (mínimo 3 letras)';
  if ((e.op === 'count' || e.op === 'zero') && e.unit !== item.unit) return 'Unidad distinta a la del producto';
  return null;
}

// ---------- Plantilla de ajuste de cantidad de Zoho (solo archivo; nunca se escribe en Zoho) ----------
// Los 14 encabezados del archivo que Zoho aceptó en Draft el 28 de diciembre. Va sin "New Quantity on Hand":
// Zoho conecta esa columna sola y habría que quitarla a mano en cada importación.
export const ZOHO_HEADERS = ['Date', 'Status', 'Reference Number', 'Reason', 'Description',
  'Quantity Adjusted', 'Cost Price', 'Item Name', 'SKU', 'Item Description', 'Unit', 'Account', 'Branch Name', 'Warehouse Name'];

// Compara con lo que Zoho tiene HOY (Prime Audit, "cuadre"). dif = lo que falta ajustar = contado ± lo movido después − Zoho hoy.
// Si Zoho cambió sin factura ni compra que lo explique (p. ej. una nota de crédito), el corte más los movimientos vistos ya no da
// lo que Zoho tiene, y el ajuste saldría mal. La lista del cuadre solo trae lo que no cuadra: contado y sin aparecer = no falta nada.
// Devuelve null si no hay cuadre de esta campaña (entonces todo sigue como antes).
export function applyCuadre(rows, c, campaignId) {
  if (!c || !Array.isArray(c.productos) || c.campana?.id !== campaignId) return null;
  const by = new Map(c.productos.map(p => [p.item_ref, p])), raros = [];
  let leyendo = 0;
  const out = rows.map(r => {
    if (r.kind !== 'eligible' || !r.zoho_id || typeof r.counted !== 'number' || typeof r.zoho !== 'number') return r;
    const p = by.get(r.ref);
    // Audit todavía no leyó el documento de ese cambio: no se corrige con un dato a medias.
    if (p && (p.estado === 'leyendo' || p.dif === null || p.dif === undefined || Number(p.contado) !== r.counted)) { leyendo++; return r; }
    const falta = r3(p ? Number(p.dif) : 0), antes = r3(r.counted - zohoBase(r));
    if (falta === antes) return { ...r, falta };
    // Con el conteo ya aplicado en Zoho, el informe guarda la diferencia original; el archivo lleva solo lo que falta.
    if (c.aprobado_at) return { ...r, falta };
    raros.push({ name: r.name, antes, falta });
    return { ...r, falta, mov_doc: r.mov_ajuste ?? 0, mov_ajuste: r3((r.mov_ajuste ?? 0) + antes - falta) };
  });
  return { rows: out, raros, leyendo };
}

// Solo diferencias de productos contables con ID de Zoho.
// Base = zohoBase (arriba).
// Quantity Adjusted = contado − base. La cuenta (config.js) tiene que existir en Zoho con ese nombre exacto: si no, salta todas las líneas.
// La descripción es una sola para todo el ajuste, por eso es igual en todas las líneas.
export function zohoAdjustmentRows(rep, { date, reference, account = CONFIG.zohoAccount }) {
  const official = rep.campaign.mode === 'official', adj = r => r.falta ?? r3(r.counted - zohoBase(r));
  return rep.rows.filter(r => r.zoho_id && r.kind === 'eligible' && ['SHORTAGE', 'SURPLUS', 'MATCH'].includes(category(r)) && adj(r) !== 0)
    .map(r => [date, 'Draft', reference, official ? 'Physical inventory count' : 'TRAINING - DO NOT IMPORT',
      `${rep.campaign.name} · PI9`, adj(r), '',
      r.name, r.sku || '', '', r.zunit || r.unit || '', account, '', '']);
}
const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function zohoAdjustmentCsv(rows) {
  return [ZOHO_HEADERS, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// Aviso de cantidad atípica antes de confirmar (no bloquea).
export function unusual({ qty, total, stock, lim }) {
  const out = [];
  const t = (total ?? 0) + qty;
  if (qty >= 100) out.push(`${qty} es una cantidad alta. Revisa que sean cajas master (MC) y no unidades sueltas.`);
  if (stock !== null && stock !== undefined && stock >= 0 && t > stock * 2 + 5)
    out.push(`El total quedaría en ${t}, muy por encima de Zoho (${stock}).`);
  // Contador: no ve Zoho; solo un límite aproximado para atrapar errores de dedo (un cero de más).
  else if ((stock === null || stock === undefined) && typeof lim === 'number' && t > lim)
    out.push(`Es mucho más de lo que esperábamos para este producto. Cuenta otra vez antes de confirmar.`);
  return out;
}

// Revisión antes de empezar el conteo. d = respuesta de la central (op "listo"); loc = estado de este equipo.
// Devuelve líneas [estado, texto]: ok / warn (revisar) / bad (arreglar antes de empezar).
export function readiness(d, loc, fmt = String) {
  const out = [], H = 3600e3, now = Date.parse(d.server_at) || Date.now();
  const age = t => t ? (now - Date.parse(t)) / H : Infinity;
  const c = d.campaign;
  if (!navigator_online(loc)) out.push(['bad', 'Este equipo no tiene internet. Conéctalo para revisar.']);
  if (!c) out.push(['warn', 'No hay campaña abierta. El día del conteo abre una campaña "Inventario oficial".']);
  else if (c.mode !== 'official') out.push(['bad', `Está abierta la campaña de ENTRENAMIENTO "${c.name}". Ciérrala antes de abrir la oficial.`]);
  else out.push(['ok', `Campaña oficial abierta: "${c.name}". Foto de Zoho del corte: ${fmt(c.cut_synced_at)}`]);
  if (age(d.zoho_last_sync) <= 1) out.push(['ok', `Zoho se leyó hace ${Math.max(1, Math.round(age(d.zoho_last_sync) * 60))} min.`]);
  else out.push([c?.mode === 'official' ? 'warn' : 'ok', `Zoho se leyó por última vez: ${fmt(d.zoho_last_sync)}. Zoho solo se lee de lunes a viernes, 9 am a 5:30 pm. Abre la campaña oficial en ese horario para que la foto esté al día.`]);
  out.push(age(d.last_backup) <= 26 ? ['ok', `Respaldo en la central: ${fmt(d.last_backup)}`] : ['bad', `El respaldo de la central no corre desde ${fmt(d.last_backup)}, avísame`]);
  out.push(age(d.drive_backup) <= 26 ? ['ok', `Respaldo en Drive: ${fmt(d.drive_backup)}`] : ['warn', `El respaldo en Drive no corre desde ${fmt(d.drive_backup)}, revisa el script "PI9 RESPALDO" en Google.`]);
  const counters = (d.members || []).filter(m => m.role !== 'owner');
  out.push(counters.length ? ['ok', `Equipo: ${(d.members || []).map(m => m.name).join(', ')}.`] : ['warn', 'No hay ningún contador activo.']);
  if (c) {
    out.push(['ok', 'Conteo libre: cada uno cuenta lo que encuentra. Si un producto ya lo contó otra persona, la app avisa.']);
    if (d.unresolved) out.push(['warn', `${d.unresolved} ${d.unresolved > 1 ? 'productos están' : 'producto está'} "en revisión" y no se pueden contar en esta campaña.`]);
    if (d.multi_person) out.push(['warn', `${d.multi_person} ${d.multi_person > 1 ? 'productos los contaron' : 'producto lo contaron'} 2 personas y se sumó. Revisa en Informe.`]);
    if (d.counted) out.push(['ok', `Ya hay ${d.counted} productos con conteo.`]);
  }
  if (loc.pending) out.push(['bad', `Hay ${loc.pending} conteos solo en este equipo. Toca la barra de arriba para sincronizar.`]);
  if (loc.updateReady) out.push(['warn', 'Hay una versión nueva de la app. Toca "Actualizar ahora".']);
  if (loc.moves && loc.moves.pendientes) out.push(['warn', `Hay ${loc.moves.pendientes} movimiento(s) de Zoho sin decidir en Prime Audit.`]);
  out.push(['warn', 'En el teléfono de cada contador: abre la app y mira que arriba diga "Confirmado" (0 pendientes).']);
  return out;
}
const navigator_online = loc => loc.online !== false;
