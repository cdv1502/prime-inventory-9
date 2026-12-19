// Prime Inventory 9 · reglas puras (sin red ni DOM). Las mismas reglas que aplica la central.

// Líneas efectivas de un producto a partir de registros confirmados y pendientes.
// count / zero crean una línea. correct reemplaza la cantidad de su línea. void la anula.
export function linesFor(entries, ref) {
  const own = entries.filter(e => e.ref === ref);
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

export function category(row) {
  if (row.kind === 'excluded' || row.kind === 'service') return 'EXCLUDED ITEMS';
  if (row.kind === 'not_in_catalog') return 'NEW ITEMS PENDING REVIEW';
  if (row.kind === 'review' || row.kind === 'pending_arrival') return 'UNRESOLVED';
  if (row.counted === null || row.counted === undefined) return 'UNCOUNTED';
  if (row.zoho === null || row.zoho === undefined) return 'UNRESOLVED';
  if (row.counted === row.zoho) return 'MATCH';
  return row.counted < row.zoho ? 'SHORTAGE' : 'SURPLUS';
}

export const CATEGORIES = ['SHORTAGE', 'SURPLUS', 'MATCH', 'UNCOUNTED', 'UNRESOLVED',
  'NEW ITEMS PENDING REVIEW', 'EXCLUDED ITEMS'];

// Totales por unidad: nunca se suman unidades distintas.
export function totalsByUnit(rows, field) {
  const out = {};
  for (const r of rows) {
    const v = r[field];
    if (typeof v !== 'number') continue;
    const u = r.unit || r.zunit || '—';
    out[u] = (out[u] || 0) + v;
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
// Los 15 encabezados de la muestra recibida el 17 de diciembre (mismo orden).
export const ZOHO_HEADERS = ['Date', 'Status', 'Reference Number', 'Reason', 'Description', 'New Quantity on Hand',
  'Quantity Adjusted', 'Cost Price', 'Item Name', 'SKU', 'Item Description', 'Unit', 'Account', 'Branch Name', 'Warehouse Name'];

// Solo diferencias de productos contables con ID de Zoho.
// Base = Zoho al corte + lo que se movió en Zoho ANTES de contar el producto (Prime Audit, "Movimientos durante el conteo").
// New Quantity on Hand = contado. Quantity Adjusted = contado − base (es la columna que se importa).
export const zohoBase = r => (r.zoho ?? 0) + (r.mov_ajuste ?? 0);
export function zohoAdjustmentRows(rep, { date, reference, account = 'Inventory Adjustment' }) {
  const official = rep.campaign.mode === 'official';
  return rep.rows.filter(r => r.zoho_id && r.kind === 'eligible' && ['SHORTAGE', 'SURPLUS', 'MATCH'].includes(category(r)) && r.counted - zohoBase(r) !== 0)
    .map(r => [date, 'Draft', reference, official ? 'Physical inventory count' : 'TRAINING - DO NOT IMPORT',
      `${rep.campaign.name} · counted ${r.counted} vs Zoho ${r.zoho} at cut${r.mov_ajuste ? ` ${r.mov_ajuste > 0 ? '+' : ''}${r.mov_ajuste} moved in Zoho before counting` : ''}`,
      r.counted, r.counted - zohoBase(r), '',
      r.name, r.sku || '', '', r.zunit || r.unit || '', account, '', '']);
}
const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function zohoAdjustmentCsv(rows) {
  return [ZOHO_HEADERS, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// Aviso de cantidad atípica antes de confirmar (no bloquea).
export function unusual({ qty, total, stock }) {
  const out = [];
  if (qty >= 100) out.push(`${qty} es una cantidad alta. Revisa que sean cajas master (MC) y no unidades sueltas.`);
  if (stock !== null && stock !== undefined && stock >= 0 && (total ?? 0) + qty > stock * 2 + 5)
    out.push(`El total quedaría en ${(total ?? 0) + qty}, muy por encima de Zoho (${stock}).`);
  return out;
}
