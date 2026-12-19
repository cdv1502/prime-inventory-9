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
      corrected: !!last, reason: last?.reason ?? voided?.reason ?? null,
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
