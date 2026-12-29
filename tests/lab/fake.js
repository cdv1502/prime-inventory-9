// Fake central (pi9 + audit_conteo + storage + pi9-explain) for UI lab tests. Mirrors the SQL rules.
const crypto = require('crypto');
const USERS = { 'owner@lab': { id: 'u-owner', name: 'Christian', role: 'owner' }, 'counter@lab': { id: 'u-counter', name: 'Anibal', role: 'counter' } };
function make() {
  const S = { seq: 0, entries: [], camp: { id: 'c0ffee00-0000-4000-8000-000000000001', name: 'LAB', mode: 'training', cut_synced_at: '2026-12-18T22:30:00Z', created_at: '2026-12-19T00:00:00Z' }, cut: [], uploads: [], calls: [] };
  const units = ['MC', 'CASE', 'DISPLAY'];
  for (let i = 0; i < 1443; i++) S.cut.push({ item_ref: 'R' + i, zoho_id: 'Z' + i, sku: 'SKU' + i, name: (i === 0 ? 'ABU SHANAB ' : i === 1442 ? 'ZEBRA LAST ' : 'AL 50G FLAVOR ') + String(i).padStart(4, '0'), kind: 'eligible', count_unit: units[i % 3], zoho_unit: 'CASE', zoho_stock: i % 7, zoho_status: 'active' });
  S.cut.push({ item_ref: 'RV', zoho_id: 'ZV', sku: 'REV', name: 'REVIEW ITEM', kind: 'review', count_unit: 'MC', zoho_stock: 2, zoho_status: 'active' });
  return S;
}
function pi9(S, user, op, p) {
  const u = user.id, camp = S.camp;
  const by = id => Object.values(USERS).find(x => x.id === id).name;
  S.calls.push(op);
  if (op === 'me') return { user: u, name: user.name, role: user.role, campaign: camp, server_at: new Date().toISOString() };
  if (op === 'tasks') return { campaign: camp.id, items: S.cut.filter(x => user.role === 'owner' ? ['eligible','review','pending_arrival'].includes(x.kind) : x.kind === 'eligible').map(x => ({ ref: x.item_ref, sku: x.sku, name: x.name, unit: x.count_unit, kind: x.kind, ...(user.role === 'owner' ? { stock: x.zoho_stock, zunit: x.zoho_unit } : { lim: x.zoho_stock >= 0 ? Math.ceil((x.zoho_stock * 2 + 5) / 10) * 10 : null }), new: x.zoho_status === 'new_in_count', note: x.note ?? null, photo: x.photo ?? null, zoho: x.zoho_id ?? null, pic: (S.pics || {})[x.zoho_id] ?? null, ...(user.role === 'owner' ? { cand: (S.cands || {})[x.zoho_id] ?? null } : {}) })) };
  if (op === 'push') { const ok = [], bad = [];
    for (const e of p.entries) {
      const prev = S.entries.find(x => x.id === e.id);
      if (prev) { ok.push({ id: e.id, seq: prev.seq, dup: true }); continue; }
      const c = S.cut.find(x => x.item_ref === e.ref);
      if (!c) { bad.push({ id: e.id, error: 'PRODUCTO' }); continue; }
      if (c.kind !== 'eligible') { bad.push({ id: e.id, error: 'NO_CONTABLE' }); continue; }
      if (['count','zero'].includes(e.op) && e.unit !== c.count_unit) { bad.push({ id: e.id, error: 'UNIDAD' }); continue; }
      if (['correct','void'].includes(e.op)) { const t = S.entries.find(x => x.id === e.target);
        if (!t || t.ref !== e.ref || !['count','zero'].includes(t.op)) { bad.push({ id: e.id, error: 'DESTINO' }); continue; }
        if (user.role !== 'owner' && t.user !== u) { bad.push({ id: e.id, error: 'DESTINO_AJENO' }); continue; }
        if (S.entries.some(v => v.target === t.id && v.op === 'void')) { bad.push({ id: e.id, error: 'ANULADA' }); continue; } }
      const row = { id: e.id, seq: ++S.seq, ref: e.ref, op: e.op, qty: e.qty, unit: ['count','zero'].includes(e.op) ? c.count_unit : null, target: e.target ?? null, reason: e.reason ?? null, device: e.device, user: u, at: e.at, server_at: new Date().toISOString() };
      S.entries.push(row); ok.push({ id: e.id, seq: row.seq });
    }
    return { ok, rejected: bad, server_at: new Date().toISOString() }; }
  if (op === 'pull') return { campaign: camp.id, entries: S.entries.filter(x => x.seq > (p.since || 0)).map(x => ({ ...x, by: by(x.user) })) };
  if (op === 'new_item') { if ((p.name || '').trim().length < 3) throw 'NOMBRE';
    if (S.cut.some(x => x.name.toUpperCase() === p.name.trim().toUpperCase())) throw 'YA_EXISTE';
    const ref = 'NEW-' + crypto.randomBytes(5).toString('hex');
    S.cut.push({ item_ref: ref, name: p.name.trim().toUpperCase(), kind: 'eligible', count_unit: p.unit, zoho_status: 'new_in_count', added_by: u, note: p.note || null, photo: /^new\/[0-9a-f-]{36}\.jpg$/.test(p.photo || '') ? p.photo : null });
    return { ref }; }
  if (op === 'set_pic' || op === 'pic_decide') { if (user.role !== 'owner') throw 'SOLO_TITULAR';
    if (op === 'set_pic') { if (!/^pic\/[0-9A-Za-z]+-[0-9a-f]{8}$/.test(p.pic || '') || !S.cut.some(x => x.zoho_id === p.zoho)) throw 'FOTO'; (S.pics = S.pics || {})[p.zoho] = p.pic; return { ok: true }; }
    if (!(S.cands || {})[p.zoho]) throw 'PRODUCTO'; (S.decided = S.decided || []).push([p.zoho, p.ok]); delete S.cands[p.zoho]; return { ok: true }; }
  if (op === 'set_photo') { const c = S.cut.find(x => x.item_ref === p.ref && x.zoho_status === 'new_in_count'); if (!c) throw 'PRODUCTO'; c.photo = p.photo; return { ok: true }; }
  if (user.role !== 'owner') throw 'SOLO_TITULAR';
  if (op === 'members') return Object.values(USERS).map(m => ({ user: m.id, name: m.name, role: m.role, active: true }));
  if (op === 'report') { const lines = ref => { const base = S.entries.filter(e => e.ref === ref && ['count','zero'].includes(e.op));
      return base.filter(l => !S.entries.some(v => v.op === 'void' && v.target === l.id)).map(l => { const f = S.entries.filter(c => c.op === 'correct' && c.target === l.id).pop(); return { qty: f ? f.qty : l.qty, user: l.user }; }); };
    const rows = S.cut.map(x => { const ls = lines(x.item_ref); const tot = ls.length ? ls.reduce((s, l) => s + l.qty, 0) : null;
      const cat = x.kind === 'excluded' ? 'EXCLUDED ITEMS' : x.zoho_status === 'new_in_count' ? 'NEW ITEMS FOUND IN COUNT' : ['review','pending_arrival'].includes(x.kind) ? 'UNRESOLVED' : tot === null ? 'UNCOUNTED' : x.zoho_stock == null ? 'UNRESOLVED' : tot === x.zoho_stock ? 'MATCH' : tot < x.zoho_stock ? 'SHORTAGE' : 'SURPLUS';
      return { ref: x.item_ref, zoho_id: x.zoho_id ?? null, sku: x.sku ?? null, name: x.name, kind: x.kind, unit: x.count_unit, zunit: x.zoho_unit ?? null, zoho: x.zoho_stock ?? null, zstatus: x.zoho_status, counted: tot, lines: ls.length || null, by: ls.length ? [...new Set(ls.map(l => by(l.user)))].sort().join(', ') : null, diff: tot !== null && x.zoho_stock != null ? tot - x.zoho_stock : null, zoho_now: null, note: x.note ?? null, photo: x.photo ?? null, added_by: x.added_by ? by(x.added_by) : null, cat }; });
    return { campaign: camp, generated_at: new Date().toISOString(), rows }; }
  if (op === 'listo') return { campaign: camp, open_count: 1, zoho_last_sync: new Date().toISOString(), server_at: new Date().toISOString(), last_backup: new Date().toISOString(), drive_backup: new Date().toISOString(), members: Object.values(USERS).map(m => ({ name: m.name, role: m.role })), eligible: 1443, assigned: 0, unresolved: 1, counted: 0, multi_person: 0 };
  if (op === 'export') return { format: 'pi9-backup/1', campaign: camp, entries: S.entries, cut: S.cut };
  throw 'OPERACION';
}
async function install(page, S, emailRef) {
  await page.route('https://atjrwishikmvbjnvwnrs.supabase.co/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    const auth = (req.headers()['authorization'] || '').replace('Bearer ', '');
    const user = Object.values(USERS).find(x => 'tok-' + x.id === auth);
    const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b), headers: { 'access-control-allow-origin': '*' } });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    try {
      if (path === '/auth/v1/token') { const b = req.postDataJSON(); const em = b.email || emailRef.email; const x = USERS[em]; if (!x || (b.password && b.password !== 'pw')) return json({ error_description: 'Invalid login credentials' }, 400);
        return json({ access_token: 'tok-' + x.id, refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { email: em } }); }
      // Enlaces firmados de fotos: no piden sesión (igual que Supabase)
      if (req.method() === 'GET' && path.startsWith('/storage/v1/object/sign/pi9-fotos/')) { const f = (S.picFiles || {})[path.slice('/storage/v1/object/sign/pi9-fotos/'.length)] || __dirname + '/test.jpg';
        return route.fulfill({ status: 200, contentType: 'image/jpeg', body: require('fs').readFileSync(f), headers: { 'access-control-allow-origin': '*' } }); }
      if (!user) return json({ message: 'JWT invalid' }, 401);
      if (path === '/rest/v1/rpc/pi9') { const b = req.postDataJSON(); return json(pi9(S, user, b.op, b.p || {})); }
      if (path === '/rest/v1/rpc/pi9_apartado') return S.sinApart ? json({ message: 'no existe' }, 404) : json(S.apart || {});
      if (path === '/rest/v1/rpc/audit_conteo') { if (user.role !== 'owner') return json({ message: 'SIN_PERMISO' }, 400);
        return json({ campana: S.camp, productos: S.moves || [], pendientes: (S.moves || []).reduce((s, m) => s + m.sin_decidir, 0) }); }
      if (path === '/rest/v1/rpc/audit_cuadre') { if (user.role !== 'owner') return json({ message: 'SIN_PERMISO' }, 400); return json(S.cuadre || { estado: 'sin_conteo' }); }
      if (path.startsWith('/storage/v1/object/sign/')) { const b = req.postDataJSON(); return json(b.paths.map(p => ({ path: p, signedURL: '/object/sign/pi9-fotos/' + p + '?token=x' }))); }
      if (path.startsWith('/storage/v1/object/pi9-fotos/')) { S.uploads.push(path); return json({ Key: path }); }
      if (path === '/functions/v1/pi9-explain') { const b = req.postDataJSON(); if (b.op === 'last') return json({ items: {} });
        S.explainCalls = (S.explainCalls || 0) + 1; const rep = pi9(S, user, 'report', {}); const items = (b.refs || []).map(ref => { const r = rep.rows.find(x => x.ref === ref); return { ref, confianza: 'media', causa: 'Prueba de laboratorio', documentos: ['INV-1'], revisar: 'Revisar papel', contado: r.counted, zoho: r.zoho }; }); return json({ items }); }
      return json({ message: 'no fake for ' + path }, 404);
    } catch (e) { return json({ message: String(e) }, 400); }
  });
}
module.exports = { make, install, USERS };
