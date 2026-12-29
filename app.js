// Prime Inventory 9 · página única. Pantallas en español; informes para la empresa en inglés.
import { CONFIG } from './config.js';
import { rpc, session, signIn, signOut, sessionFromLink, sendRecovery, setPassword, es, newBackupKey, conteoMoves, apartado, cuadreResumen, uploadPhoto, uploadPhotoAt, photoUrls, explainDiffs } from './api.js';
import { kvGet, kvSet, allEntries, putEntry, mergeServer, markConfirmed, askPersistent } from './store.js';
import { applyCuadre, linesFor, totalFor, category, CATEGORIES, NEWCAT, totalsByUnit, zohoBase, r3, matches, checkEntry, zohoAdjustmentRows, zohoAdjustmentCsv, unusual, readiness } from './logic.js';
import { buildXlsx, STYLE, colName } from './xlsx.js';

const $ = s => document.querySelector(s);
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtTime = t => t ? new Date(t).toLocaleString('es-US', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const uuid = () => crypto.randomUUID();

const S = {
  me: null, campaign: null, items: [], entries: [], device: null,
  tab: 'count', q: '', filter: 'pend', saved: null, focusQty: false, open: null, confirm: null, msg: null, err: null,
  sel: new Set(), afilter: 'sin', report: null, rcat: 'SHORTAGE', members: [], syncing: false, lastSync: null,
};

// ---------- Sincronización ----------
async function load() {
  S.device = await kvGet('device');
  S.me = await kvGet('me');
  S.campaign = await kvGet('campaign');
  S.items = (await kvGet('items')) || [];
  S.apart = (await kvGet('apart')) || {};
  S.pic = (await kvGet('pics')) || {};
  for (const [k, v] of Object.entries(S.pic)) if (!Array.isArray(v) || v[1] < Date.now() || String(v[0]).startsWith('blob:')) delete S.pic[k];
  S.entries = await allEntries();
  S.lastSync = await kvGet('lastSync');
  S.liveHide = await kvGet('liveHide'); S.cuHide = await kvGet('cuHide'); S.lostHide = await kvGet('lostHide');
}
const campaignEntries = () => S.entries.filter(e => e.campaign === S.campaign?.id);
// Conteos que nunca subieron y son de una campaña que ya se cerró: la central ya no los acepta. Se avisa, no se borran.
const stranded = () => S.entries.filter(e => e.state === 'local' && e.campaign !== S.campaign?.id);
const pending = () => campaignEntries().filter(e => e.state === 'local').sort((a, b) => String(a.at).localeCompare(String(b.at)));

async function sync({ full = false } = {}) {
  if (S.syncing || !navigator.onLine || !session() || !S.me || session()?.recovery) return;
  S.syncing = true; renderHeader();
  const sig = () => JSON.stringify([S.entries.length, S.entries.filter(e => e.state !== 'ok').length, S.items.length, S.campaign?.id, S.err, S.me?.role,
    S.items.reduce((n, i) => n + (i.pic ? 1 : 0) + (i.cand ? 1 : 0), 0)]);
  const before = sig();
  try {
    const me = await rpc('me');
    const changed = me.campaign?.id !== S.campaign?.id;
    S.me = { user: me.user, name: me.name, role: me.role }; await kvSet('me', S.me);
    S.campaign = me.campaign; await kvSet('campaign', me.campaign);
    if (S.campaign) {
      const mine = pending();
      for (let i = 0; i < mine.length; i += 100) {
        const batch = mine.slice(i, i + 100).map(e => ({ id: e.id, campaign: e.campaign, ref: e.ref, op: e.op,
          qty: e.qty, unit: e.unit, target: e.target, reason: e.reason, device: e.device, at: e.at }));
        const r = await rpc('push', { entries: batch });
        await markConfirmed(r.ok, r.rejected);
      }
      if (changed || full || !S.items.length || Date.now() - (S.tasksAt || 0) > 10 * 60000) {
        const t = await rpc('tasks'); S.items = t.items; S.tasksAt = Date.now(); await kvSet('items', S.items);
      }
      const key = `seq:${S.campaign.id}`;
      let since = full ? 0 : ((await kvGet(key)) || 0);
      for (;;) {
        const p = await rpc('pull', { since });
        if (!p.entries.length) break;
        await mergeServer(p.entries.map(e => ({ ...e, campaign: S.campaign.id })));
        since = p.entries[p.entries.length - 1].seq; await kvSet(key, since);
        if (p.entries.length < 2000) break;
      }
    }
    S.entries = await allEntries();
    if (S.campaign) { const known = new Set(S.items.map(i => i.ref));
      if (campaignEntries().some(e => !known.has(e.ref))) { const t = await rpc('tasks'); S.items = t.items; S.tasksAt = Date.now(); await kvSet('items', S.items); } }
    if (S.campaign && (full || Date.now() - (S.apAt || 0) > 60000)) { S.apAt = Date.now(); const a = await apartado();
      if (a && JSON.stringify(a) !== JSON.stringify(S.apart)) { S.apart = a; await kvSet('apart', a); S.apNew = true; } }
    // Titular: cada 5 min mira en Prime Audit si Zoho se movió desde el corte (órdenes o llegadas durante el conteo).
    if (S.me?.role === 'owner' && S.campaign && (full || Date.now() - (S.liveAt || 0) > 5 * 60000)) {
      S.liveAt = Date.now(); const [m, c] = await Promise.all([conteoMoves(S.campaign.id), cuadreResumen('detalle')]);
      const ents = campaignEntries();
      if (m) { setMoves(m); setRaros(S.items.map(i => ({ ref: i.ref, kind: i.kind, name: i.name, zoho_id: i.zoho, zoho: i.stock, counted: totalFor(ents, i.ref), mov_ajuste: S.moves.get(i.ref) })), c, S.campaign.id); }
      if (m) S.live = { n: (m.productos || []).length, pend: m.pendientes ?? 0 };
    }
    // Titular: cada 5 min mira si el jefe ya corrigió Zoho y si quedó igual al conteo (también con la campaña cerrada).
    if (S.me?.role === 'owner' && (full || Date.now() - (S.cuAt || 0) > 5 * 60000)) { S.cuAt = Date.now(); const c = await cuadreResumen(); if (c) S.cu = c; }
    S.lastSync = new Date().toISOString(); await kvSet('lastSync', S.lastSync);
    S.err = null;
  } catch (e) {
    if (String(e.message) === 'SIN_SESION' || /JWT|ACCESO/.test(e.message)) { S.err = 'Sesión vencida o sin permiso. Vuelve a entrar.'; }
    else S.err = navigator.onLine ? `No se pudo sincronizar: ${e.message}` : null;
  } finally { S.syncing = false; if (sig() !== before || full || S.apNew) { S.apNew = false; render(); } else renderHeader(); setTimeout(autoWhite, 1500); }
}
function renderHeader() {
  const el = document.querySelector('header');
  if (S.chdev) return;
  if (el && session() && S.me) el.outerHTML = header(); else render();
}

async function record(e) {
  const item = S.items.find(i => i.ref === e.ref);
  const full = { id: uuid(), campaign: S.campaign.id, device: S.device, at: new Date().toISOString(),
    by: S.me.name, state: 'local', ...e };
  const problem = checkEntry(full, item);
  if (problem) { S.err = problem; render(); return false; }
  await putEntry(full);                    // 1) guardado en este equipo
  S.entries = await allEntries();
  S.err = null; render();
  sync();                                   // 2) confirmado por la central cuando haya red
  return true;
}

// ---------- Iconos ----------
// Los emojis se ven como iconos de línea. El texto no cambia: el emoji queda dentro del <span>.
// Un emoji nuevo necesita su entrada aquí y su regla .i-nombre en style.css.
const NAVI = { count: 'clipboard-list', mine: 'calendar-check', assign: 'list-x', progress: 'chart-column', report: 'file-text', admin: 'settings' };
const ICONOS = { '👉': 'arrow-right', '📷': 'camera', '✅': 'circle-check ok', '➕': 'circle-plus', '❌': 'circle-x no', '⬇': 'download', '🌐': 'globe', 'ℹ': 'info', '💡': 'lightbulb', '📦': 'package', '🎉': 'party-popper', '🔎': 'search', '📱': 'smartphone', '⚠': 'triangle-alert av', '⚠️': 'triangle-alert av' };
const ICO_RE = new RegExp(Object.keys(ICONOS).sort((a, b) => b.length - a.length).join('|'), 'g');
function ponIconos(raiz) {
  const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT), T = [];
  while (w.nextNode()) { const p = w.currentNode.parentElement; if (p && !p.closest('.ic,select,textarea,script,style') && w.currentNode.data.search(ICO_RE) >= 0) T.push(w.currentNode); }
  for (const t of T) {
    const f = document.createDocumentFragment(); let k = 0;
    for (const m of t.data.matchAll(ICO_RE)) {
      if (m.index > k) f.append(t.data.slice(k, m.index));
      const [n, c] = ICONOS[m[0]].split(' '), s = document.createElement('span'); s.className = `ic i-${n} ${c || ''}`; s.textContent = m[0]; f.append(s); k = m.index + m[0].length;
    }
    f.append(t.data.slice(k)); t.replaceWith(f);
  }
}
new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.isConnected) ponIconos(n.nodeType === 3 ? n.parentElement : n); }))).observe($('#app'), { childList: true, subtree: true });

// ---------- Pantallas ----------
function header() {
  const p = pending().length, rej = campaignEntries().filter(e => e.state === 'rejected').length;
  const st = S.syncing ? ['', 'Sincronizando…'] : rej ? ['warn', `${rej} rechazados`] :
    p ? ['warn', `${p} solo en este equipo`] : !navigator.onLine ? ['', 'nada pendiente'] : ['ok', `Confirmado ${S.lastSync ? new Date(S.lastSync).toLocaleTimeString('es-US', { timeStyle: 'short' }) : ''}`];
  const c = S.campaign;
  return `<header><div class="row"><b class="logo"><img src="logo.svg" alt="Prime Inventory 9 by CDV" width="719" height="192"></b>
    ${c ? `<span class="badge ${c.mode === 'official' ? 'official' : 'train'}">${c.mode === 'official' ? 'OFICIAL' : 'ENTRENAMIENTO'}</span>` : ''}
    <span class="sync ${st[0]}" data-act="sync">${navigator.onLine ? '' : 'Sin red · '}${h(st[1])}</span></div>
    <div class="muted" style="color:#cfd8e3">${h(S.me?.name)} · <button class="devbtn" data-act="chdev" title="Cambiar equipo">📱 ${h(S.device)} ✎</button> · ${c ? h(c.name) : 'Sin campaña abierta'}</div>
    ${(() => { const old = pending()[0]; const min = old ? Math.floor((Date.now() - Date.parse(old.at)) / 60000) : 0;
      return min >= 10 ? `<div class="stalebox">⚠ Hay ${p} conteo(s) guardados solo en este equipo desde hace ${min} min. Están seguros aquí, pero busca wifi o señal para que lleguen a la central. No borres datos del navegador ni desinstales la app.</div>` : ''; })()}
    ${stranded().length && stranded().length !== S.lostHide ? `<div class="stalebox" data-lost>⚠ <b>${stranded().length}</b> conteo${stranded().length > 1 ? 's' : ''} de este equipo no subi${stranded().length > 1 ? 'eron' : 'ó'} antes de cerrar la campaña, y no está${stranded().length > 1 ? 'n' : ''} en el informe. <button class="b alt" data-act="lostget" style="padding:2px 10px">Descargar lista</button> <button class="b alt" data-act="losthide" style="padding:2px 10px">Entendido ✕</button></div>` : ''}
    ${S.live?.n && S.campaign && `${S.live.n}/${S.live.pend}` !== S.liveHide ? `<div class="stalebox">ℹ Zoho cambió <b>${S.live.n}</b> producto${S.live.n > 1 ? 's' : ''} desde el corte (órdenes o llegadas nuevas). Es normal: Prime Audit los separa solo${S.live.pend ? `. <b>${S.live.pend}</b> sin decidir` : ''}. <a href="../audit/" target="_blank" rel="noopener" style="color:inherit"><b>Ver</b></a> <button class="b alt" data-act="livehide" style="padding:2px 10px;margin-left:6px">Entendido ✕</button></div>` : ''}
    ${cuadreBanner()}
    ${S.updateReady ? `<div class="updbox">Versión nueva lista. Se aplica sola al terminar lo pendiente. <button class="b go" data-act="doupdate">Actualizar ahora</button></div>` : ''}
    ${S.chdev ? `<div class="devbox">${devSelect(S.device)}<div class="grid2" style="margin-top:6px"><button class="b go" data-act="savedev">Guardar</button><button class="b alt" data-act="nodev">Cancelar</button></div></div>` : ''}</header>`;
}
// Aviso cuando el jefe ya aplicó el ajuste en Zoho: todo cuadra, o qué falta. Vuelve a salir si el resultado cambia.
function cuadreBanner() {
  const c = S.cu; if (S.me?.role !== 'owner' || !c || !['cuadra', 'faltan'].includes(c.estado) || c.firma === S.cuHide) return '';
  const partes = [c.shortage && `<b>${c.shortage}</b> con shortage`, c.surplus && `<b>${c.surplus}</b> con surplus`, c.decidir && `<b>${c.decidir}</b> por decidir`].filter(Boolean).join(' · ');
  return `<div class="${c.estado === 'cuadra' ? 'updbox' : 'stalebox'}" data-cuadre="${c.estado}">${c.estado === 'cuadra' ? `✅ <b>Todo cuadra:</b> Zoho quedó igual al conteo (${c.ok} productos).` : `⚠ <b>El jefe corrigió Zoho, pero todavía no cuadra todo:</b> ${partes}.`}
    ${c.sin_zoho ? `${c.sin_zoho} producto${c.sin_zoho > 1 ? 's nuevos no están' : ' nuevo no está'} en Zoho.` : ''} <a href="../audit/#cuadre" target="_blank" rel="noopener" style="color:inherit"><b>Ver</b></a> <button class="b alt" data-act="cuhide" style="padding:2px 10px;margin-left:6px">Entendido ✕</button></div>`;
}
function nav() {
  const tabs = [['count', 'Contar']];
  if (S.me?.role === 'owner') tabs.push(['assign', 'Ceros por lote'], ['progress', 'Progreso'], ['report', 'Informe'], ['admin', 'Central']);
  else tabs.push(['mine', 'Mi jornada']);
  return `<nav>${tabs.map(([k, l]) => `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}"><i class="ic i-${NAVI[k]}"></i><span>${l}</span></button>`).join('')}</nav>`;
}
const notes = () => (S.err ? `<div class="err">${h(S.err)}</div>` : '') + (S.msg ? `<div class="okmsg">${h(S.msg)}</div>` : '');

function countable() { return S.items.filter(i => i.kind === 'eligible' && (S.me.role === 'owner' ? true : true)); }

// Zoho comparable: el corte más lo que se movió en Zoho antes de contarlo. Si no, una venta de estos días parece un faltante.
const baseOf = i => zohoBase({ zoho: Number(i.stock), mov_ajuste: S.moves?.get(i.ref) });
const isDiff = (i, t) => t !== null && t !== undefined && i.stock !== null && i.stock !== undefined && t !== baseOf(i);
const RECOUNT = 'Reconteo';
const recounted = (ents, ref) => linesFor(ents, ref).some(l => !l.voided && l.reason === RECOUNT);
const wide = () => matchMedia('(min-width: 960px)').matches;
function visibleList() {
  const ents = campaignEntries();
  let list = countable().filter(i => matches(i, S.q));
  const tot = new Map(list.map(i => [i.ref, totalFor(ents, i.ref)]));
  if (S.filter === 'pend') list = list.filter(i => tot.get(i.ref) === null);
  if (S.filter === 'hecho') list = list.filter(i => tot.get(i.ref) !== null);
  if (S.me.role === 'owner' && S.filter === 'mio') list = list.filter(i => i.to === S.me.user);
  if (S.me.role === 'owner' && S.filter === 'fotos') list = list.filter(i => i.cand);
  if (S.me.role === 'owner' && S.filter === 'dif') list = list.filter(i => isDiff(i, tot.get(i.ref)))
    .sort((a, b) => Math.abs(tot.get(b.ref) - baseOf(b)) - Math.abs(tot.get(a.ref) - baseOf(a)));
  return { list, tot };
}
function nextUncounted() {
  const ents = campaignEntries();
  const { list } = visibleList();
  const at = list.findIndex(i => i.ref === S.open);
  const order = [...list.slice(at + 1), ...list.slice(0, Math.max(at, 0))];
  return order.find(i => i.ref !== S.open && totalFor(ents, i.ref) === null);
}
function nextDiff() {
  if (S.filter !== 'dif') return null;
  const ents = campaignEntries();
  return visibleList().list.find(i => i.ref !== S.open && !recounted(ents, i.ref));
}
function listPane() {
  const ents = campaignEntries(), all = countable();
  const done = all.filter(i => totalFor(ents, i.ref) !== null).length;
  const pct = all.length ? Math.round(done * 100 / all.length) : 0;
  const { list, tot } = visibleList();
  const shown = list;
  wantPics(shown.map(i => picOf(i, 't')));
  const who = new Map(shown.map(i => [i.ref, new Set(linesFor(ents, i.ref).filter(l => !l.voided && l.by).map(l => l.by))]));
  return `<div class="prog"><div class="bar"><i style="width:${pct}%"></i></div><span><b>${done}</b> de ${all.length} contados</span></div>
    <div class="search"><input id="q" type="search" placeholder="Buscar: nombre, sabor o SKU" value="${h(S.q)}" autocomplete="off">${S.q ? '<button class="clear" data-act="clearq" aria-label="Borrar búsqueda">✕</button>' : ''}<button class="b alt newbtn" data-act="newitem" title="Producto nuevo (no está en Zoho)">➕ Nuevo</button></div>
    ${newItemBox()}
    <div class="chips">${[['pend', 'Sin contar'], ['hecho', 'Contados'], ['todo', 'Todos'], ...(S.me.role === 'owner' ? [['dif', 'Diferencias']] : []), ...(S.me.role === 'owner' && all.some(i => i.cand) ? [['fotos', `🌐 Fotos por aprobar (${all.filter(i => i.cand).length})`]] : [])]
      .map(([k, l]) => `<button data-filter="${k}" class="${S.filter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="muted">${list.length} productos</div>
    <div class="list">${shown.length ? shown.map(i => { const t = tot.get(i.ref); return `<div class="item ${t === null ? '' : 'done'} ${S.open === i.ref ? 'sel' : ''}" data-open="${h(i.ref)}">
      ${thumb(i)}<div class="n"><div>${i.new ? '<span class="newtag">NUEVO</span> ' : ''}${h(i.name)}</div><div class="muted">${h(i.sku || (i.new ? 'no está en Zoho' : ''))}${S.me.role === 'owner' && isDiff(i, t) ? ` · Zoho ${baseOf(i)} · <b class="${t < baseOf(i) ? 'neg' : 'pos'}">${t > baseOf(i) ? '+' : ''}${r3(t - baseOf(i))}</b>` : ''}${t !== null && who.get(i.ref) ? ` · por ${h([...who.get(i.ref)].join(' y '))}` : ''}${recounted(ents, i.ref) ? ' · <b>↻ recontado</b>' : ''}</div></div>
      <div class="qty ${t === null ? 'none' : ''}">${t === null ? 'sin contar' : `✓ ${t}`}<small>${h(i.unit)}</small></div></div>`; }).join('')
      : `<div class="card muted">${S.filter === 'pend' && !S.q ? '🎉 No quedan productos sin contar.' : `No hay productos con esa búsqueda en esta lista.${S.q && !S.newItem ? ' Si no existe, toca <b>➕ Nuevo</b> arriba.' : ''}`}</div>`}

      ${S.filter !== 'todo' && S.q ? (() => { const n = countable().filter(i => matches(i, S.q)).length - list.length; return n > 0 ? `<button class="b alt" data-filter="todo">Ver también ${n} ${S.filter === 'pend' ? 'ya contados' : 'más'} con "${h(S.q)}"</button>` : ''; })() : ''}</div>`;
}
// Foto: reduce a 1280 px JPG (~150 KB) para que suba rápido con poca señal.
async function shrink(file) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 1280 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise(res => c.toBlob(res, 'image/jpeg', 0.72));
}
S.photoUrl = {}; S.explain = {};
async function loadPhotos(paths) {
  const need = [...new Set(paths.filter(p => p && !S.photoUrl[p]))];
  if (!need.length || !navigator.onLine) return;
  try { Object.assign(S.photoUrl, await photoUrls(need)); render(); } catch {}
}
// ---------- Fotos de producto (copiadas de Zoho, de internet aprobadas o tomadas por el titular) ----------
// i.pic = ruta base en pi9-fotos; '-t.jpg' es la chica (lista) y '-m.jpg' la grande. Los enlaces firmados duran 7 días
// y se guardan en el equipo para no pedirlos cada vez (así el teléfono también usa su caché de imágenes).
S.pic = {}; S.picWant = new Set(); let picTimer = null;
const picOf = (i, size) => i.pic ? `${i.pic}-${size}.jpg` : (i.photo || null); // productos nuevos: una sola foto para lista y detalle
const picUrl = path => { const e = path && S.pic[path]; return e && e[1] > Date.now() ? e[0] : null; };
function wantPics(paths) {
  for (const p of paths) if (p && !picUrl(p)) S.picWant.add(p);
  if (S.picWant.size && !picTimer) picTimer = setTimeout(fetchPics, 30);
}
async function fetchPics() {
  const need = [...S.picWant]; S.picWant.clear();
  if (!need.length || !navigator.onLine || !session()) { picTimer = null; return; }
  let got = false;
  try {
    for (let k = 0; k < need.length; k += 300) {
      const m = await photoUrls(need.slice(k, k + 300));
      for (const [p, u] of Object.entries(m)) { S.pic[p] = [u, Date.now() + 6 * 86400000]; got = true; }
    }
    if (got) await kvSet('pics', S.pic);
  } catch {}
  picTimer = null; if (got) render();
}
const thumb = i => { const u = picUrl(picOf(i, 't')); return `<div class="lt">${u ? `<img src="${h(u)}" alt="" loading="lazy" decoding="async">` : '<span class="ic i-package">📦</span>'}</div>`; };
// Achica una foto a un tamaño máximo (para la foto del producto: 640 px grande y 160 px para la lista).
async function shrinkTo(file, max, q = 0.78) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  return new Promise(res => c.toBlob(res, 'image/jpeg', q));
}
// Modo "escribiendo": en el teléfono, con el teclado abierto, solo se ve el producto (foto chica + nombre),
// la pregunta y el número, para que el teclado no tape nada. Se quita al cerrar el teclado.
const touch = () => matchMedia('(pointer: coarse)').matches && !wide();
function setTyping(on) {
  if (on === document.body.classList.contains('typing')) return;
  document.body.classList.toggle('typing', on);
  if (on) requestAnimationFrame(() => scrollTo(0, 0));
}
function qtyPreview() {
  const el = $('#qtyprev'), inp = $('#qty'); if (!el || !inp) return;
  const n = parseInt(inp.value, 10), cur = Number(el.dataset.t || 0), u = el.dataset.u || '';
  const b = $('#addbtn');
  if (Number.isFinite(n) && n > 0) {
    el.innerHTML = `<span>Vas a agregar <b>${n} ${h(u)}</b> → total <b class="pos">${cur + n} ${h(u)}</b></span><span class="tapadd">✓ Agregar ${n}</span>`; el.hidden = false;
    if (b) b.textContent = `Agregar ${n}`;
  } else { el.hidden = true; if (b) b.textContent = 'Agregar'; }
}
const photoBtn = (id, label) => `<label class="b alt photobtn">📷 ${label}<input type="file" accept="image/*" capture="environment" id="${id}" hidden></label><label class="wbg"><input type="checkbox" class="wbgchk" ${wbgOn() ? 'checked' : ''}> Fondo blanco</label>`;
// Fondo blanco automático (en el teléfono, gratis). Se puede apagar con la casilla; el equipo lo recuerda.
const wbgOn = () => localStorage.getItem('pi9.whitebg') !== '0';
let bgNote = '';
// Titular: las fotos de productos nuevos que se tomaron sin fondo blanco se convierten solas, una vez,
// en segundo plano. La foto original queda guardada en la central (solo se cambia cuál se muestra).
async function autoWhite() {
  if (S.wbgPass || S.me?.role !== 'owner' || !wbgOn() || !navigator.onLine || !S.campaign) return;
  const done = new Set((await kvGet('wbgDone')) || []);
  const todo = S.items.filter(i => i.new && i.photo && !done.has(i.photo));
  S.wbgPass = true; if (!todo.length) return;
  let changed = 0;
  try {
    const { whiteBg, looksWhite } = await import('./bg.js');
    for (const it of todo) {
      try {
        const url = (await photoUrls([it.photo], 3600))[it.photo]; if (!url) continue;
        const orig = await (await fetch(url)).blob();
        if (await looksWhite(orig)) { done.add(it.photo); continue; }
        const blob = await shrink(await whiteBg(orig));
        const path = await uploadPhoto(blob); await rpc('set_photo', { ref: it.ref, photo: path });
        done.add(it.photo); done.add(path); S.photoUrl[path] = URL.createObjectURL(blob); changed++;
      } catch { break; } // sin modelo o sin red: se intenta otra vez la próxima vez que abra la app
      await kvSet('wbgDone', [...done]);
    }
  } catch {}
  if (changed) { try { const t = await rpc('tasks'); S.items = t.items; S.tasksAt = Date.now(); await kvSet('items', S.items); } catch {}
    S.msg = `${changed} foto${changed > 1 ? 's' : ''} de productos nuevos ahora con fondo blanco.`; render(); }
}
async function prepPhoto(file) {
  bgNote = ''; if (!wbgOn()) return file;
  const { whiteBg, bgCached } = await import('./bg.js');
  S.err = null; S.msg = (await bgCached()) ? 'Poniendo fondo blanco…' : 'Poniendo fondo blanco… La primera vez tarda (descarga 60 MB una sola vez).'; render();
  try { return await whiteBg(file); }
  catch { bgNote = ' (No se pudo poner fondo blanco: quedó la foto original.)'; return file; }
}
const UNITS = ['MC', 'CASE', 'DISPLAY', 'SACK', 'OTHER'];
function newItemBox() {
  if (!S.newItem) return '';
  return `<div class="card confirm"><b>Producto nuevo</b> <span class="muted">· para los que no están en Zoho. Saldrá en el informe al jefe para crearlo en Zoho.</span>
    <label for="nname">Nombre (marca, producto, sabor, tamaño)</label><input id="nname" placeholder="Ej.: TANYA HOOKAH MINI RED" value="${h(S.newItem.name || '')}" autocomplete="off">
    <label for="nunit">¿En qué unidad lo cuentas?</label><select id="nunit">${UNITS.map(k => `<option value="${k}" ${S.newItem.unit === k ? 'selected' : ''}>${k}</option>`).join('')}</select>
    <label for="nnote">Nota (opcional)</label><input id="nnote" placeholder="Ej.: llegó sin factura, está en la entrada" value="${h(S.newItem.note || '')}">
    <label>Foto (ayuda al jefe a crearlo en Zoho)</label>
    <div class="photorow">${S.newItem.preview ? `<img class="thumb" src="${S.newItem.preview}" alt="Foto">` : ''}${photoBtn('nphoto', S.newItem.preview ? 'Cambiar foto' : 'Tomar foto')}</div>
    <div class="muted">Necesita internet. Revisa antes en la búsqueda que no exista con otro nombre.</div>
    <div class="grid2" style="margin-top:8px"><button class="b go" data-act="oknew">Crear y contar</button><button class="b alt" data-act="cancelnew">Cancelar</button></div></div>`;
}
function viewCount() {
  if (!S.campaign) return `<div class="card">No hay campaña abierta. ${S.me?.role === 'owner' ? 'Ábrela en la pestaña Central.' : 'Espera a que el titular la abra.'}</div>`;
  if (wide()) return `<div class="split"><div class="pane">${listPane()}</div><div class="pane detail">${S.open ? viewItem() : `${notes()}<div class="card empty">← Elige un producto de la lista para contarlo.</div>`}</div></div>`;
  return S.open ? viewItem() : listPane();
}

// Cajas apartadas para una orden en espera: están en el warehouse, aunque no estén en su estante.
const apartadas = i => (i?.zoho && S.apart?.[i.zoho]) || [];
const nApart = i => apartadas(i).reduce((a, x) => a + Number(x.qty), 0);
const apTxt = i => { const n = nApart(i); return `Hay <b>${n}</b> ${n === 1 ? 'caja apartada' : 'cajas apartadas'} para ${apartadas(i).map(x => `<b>${h(String(x.number).replace(/^INV-/, ''))}</b>${x.party ? ` (${h(x.party)})` : ''}`).join(' y ')}.`; };
const faltaApart = (i, total) => nApart(i) > (total ?? 0);

function viewItem() {
  const i = S.items.find(x => x.ref === S.open);
  wantPics([picOf(i, 'm'), picOf(i, 't')]);
  const lines = linesFor(campaignEntries(), i.ref);
  const t = totalFor(campaignEntries(), i.ref);
  const cf = S.confirm;
  const stateOf = l => { const e = S.entries.find(x => x.id === l.id); return e?.state || 'ok'; };
  const nx = S.saved === i.ref ? nextDiff() || nextUncounted() : null;
  const live = lines.filter(l => !l.voided);
  const byOther = new Map();
  live.filter(l => l.by && l.by !== S.me.name).forEach(l => byOther.set(l.by, (byOther.get(l.by) || 0) + (l.op === 'zero' ? 0 : Number(l.qty) || 0)));
  const others = [...byOther.keys()];
  const otherTxt = [...byOther].map(([b, q]) => `<b>${h(b)}</b> (${q} ${h(i.unit)})`).join(' y ');
  const warn = cf?.op === 'count' ? unusual({ qty: cf.qty, total: t, stock: S.me.role === 'owner' ? i.stock : null, lim: i.lim }) : [];
  return `${wide() ? '' : '<button class="b alt backbtn" data-act="back">← Volver a la lista</button>'}
  <div class="mini">${(() => { const u = picUrl(picOf(i, 'm')) || picUrl(picOf(i, 't')); return u ? `<a href="${h(u)}" target="_blank" rel="noopener"><img src="${h(u)}" alt=""></a>` : '<span class="ph">📦</span>'; })()}<div><div class="iname">${h(i.name)}</div><div class="muted">${h(i.unit)} · total ahora: <b>${t === null ? 'sin contar' : `${t} ${h(i.unit)}`}</b></div></div>${wide() ? '' : '<button class="b alt back" data-act="back" aria-label="Volver a la lista">←</button>'}</div>
  <div class="card icard"><div class="iname">${i.new ? '<span class="newtag">NUEVO</span> ' : ''}${h(i.name)}</div><div class="muted">${i.new ? `No está en Zoho${i.note ? ` · ${h(i.note)}` : ''}` : `SKU ${h(i.sku || '—')}`}</div>
    ${(() => { const big = picOf(i, 'm'); const u = picUrl(big);
      if (!big) return i.new ? '' : `<div class="nopic">Sin foto${S.me.role === 'owner' && i.zoho ? '' : ' · el titular puede agregarla'}</div>`;
      return u ? `<a href="${h(u)}" target="_blank" rel="noopener"><img class="bigph" src="${h(u)}" alt="Foto de ${h(i.name)}"></a><div class="hint">Toca la foto para verla completa${i.pic && i.pic.startsWith('zoho/') ? ' · foto de Zoho' : i.pic && i.pic.startsWith('web/') ? ' · foto de internet (aprobada)' : ''}</div>` : '<div class="bigph wait">Cargando foto…</div>'; })()}
    ${i.new ? `<div class="photorow">${photoBtn('iphoto', i.photo ? 'Cambiar foto' : 'Agregar foto')}</div>` : ''}
    ${!i.new && i.zoho && S.me.role === 'owner' ? `<div class="photorow">${photoBtn('zphoto', i.pic ? '¿Foto equivocada? Cambiarla' : 'Tomar foto')}</div>` : ''}
    <div class="unit">${h(i.unit)}</div><div>Total: <b>${t === null ? 'sin contar' : `${t} ${h(i.unit)}`}</b></div>
    ${S.me.role === 'owner' && i.stock !== undefined ? `<div class="muted">Zoho al corte: ${i.stock ?? '—'} ${h(i.zunit || '')}${S.moves?.get(i.ref) ? ` · se movió ${S.moves.get(i.ref) > 0 ? '+' : ''}${S.moves.get(i.ref)} antes de contarlo` : ''}</div>` : ''}</div>
  ${S.me.role === 'owner' && i.cand ? `<div class="card cand"><b>🌐 Encontré esta foto en internet. ¿Es este producto?</b>
    <img class="bigph" src="${h(i.cand.url)}" alt="Foto sugerida" referrerpolicy="no-referrer">
    ${i.cand.page ? `<div class="hint"><a href="${h(i.cand.page)}" target="_blank" rel="noopener">Ver la página de donde sale</a></div>` : ''}
    <div class="grid2" style="margin-top:8px"><button class="b go" data-act="picyes">✓ Sí, usar esta</button><button class="b alt" data-act="picno">✗ No corresponde</button></div></div>` : ''}
  ${nApart(i) ? `<div class="warnbox" data-apart>📦 ${apTxt(i)} También se cuentan.</div>` : ''}
  ${notes()}
  ${S.saved === i.ref ? `<div class="okmsg big">✓ Guardado. ${nx ? `<button class="b go" data-open="${h(nx.ref)}">${S.filter === 'dif' ? 'Siguiente diferencia →' : 'Siguiente sin contar →'}</button><div class="muted">${h(nx.name)}</div>` : 'No quedan más sin contar en esta lista.'}</div>` : ''}
  ${others.length ? `<div class="warnbox">⚠ Ya lo contó ${otherTxt}. Lo que agregues aquí se <b>suma</b>. Agrega solo si lo encontraste en <b>otro lugar</b>. ${S.me.role === 'owner' ? 'Si quieres corregir el total, usa <b>Reconteo</b>.' : 'Si el total está mal, avisa al titular.'}</div>` : ''}
  ${S.me.role === 'owner' && t !== null ? `<div class="card recount"><b>Segundo conteo</b> <span class="muted">· reemplaza el total, no suma</span>
    ${cf?.op === 'recount' ? `<label for="rqty">Cantidad real que hay ahora (en ${h(i.unit)})</label><input id="rqty" type="number" inputmode="numeric" min="0" step="1" placeholder="0" enterkeyhint="done">
      <div class="muted">Se anularán ${live.length} registro(s) anteriores con el motivo "Reconteo" y quedará solo esta cantidad. Queda todo en el historial.</div>
      ${cf.apart != null ? `<div class="warnbox">⚠ ${apTxt(i)} Siguen en el warehouse y también se cuentan. ¿Las contaste?</div>` : ''}
      <div class="grid2" style="margin-top:8px"><button class="b go" data-act="okrecount">${cf.apart != null ? 'Sí, guardar así' : 'Guardar reconteo'}</button><button class="b alt" data-act="cancel">Cancelar</button></div>`
    : `<button class="b alt" style="margin-top:6px" data-act="recount">↻ Reconteo (reemplaza ${t} ${h(i.unit)})</button>`}</div>` : ''}
  <div class="card qcard"><label for="qty"><b>¿Cuántos encontraste?</b> <span class="muted">en ${h(i.unit)}${t !== null ? ' · se suma al total' : ''}</span></label>
    <div class="stepper"><button class="b alt" data-act="minus" aria-label="Menos">−</button><input id="qty" type="number" inputmode="numeric" min="1" step="1" placeholder="0" enterkeyhint="done"><button class="b alt" data-act="plus" aria-label="Más">+</button></div>
    <button class="preview" id="qtyprev" data-act="add" data-t="${t ?? 0}" data-u="${h(i.unit)}" hidden></button>
    <div class="grid2" style="margin-top:8px"><button class="b go" id="addbtn" data-act="add">Agregar</button><button class="b alt" data-act="zero">No hay ninguno (0)</button></div>
    ${cf?.op === 'zero' && faltaApart(i, t) ? `<div class="popbg" data-act="cancel"></div><div class="confirm pop" role="dialog" aria-modal="true"><b>⚠ Ojo antes de poner 0</b><div class="warnbox">${apTxt(i)} Siguen en el warehouse y también se cuentan.</div>
      <div style="display:grid;gap:8px;margin-top:8px">${Number.isInteger(nApart(i)) && !t ? `<button class="b go" data-act="apcount">Contar ${nApart(i) === 1 ? 'esa caja' : `esas ${nApart(i)}`}</button>` : ''}<button class="b alt" data-act="ok">No están, es 0</button><button class="b alt" data-act="cancel">Cancelar</button></div></div>`
    : cf && (cf.op === 'count' || cf.op === 'zero') ? `<div class="popbg" data-act="cancel"></div><div class="confirm pop" role="dialog" aria-modal="true">${cf.op === 'zero' ? `¿Confirmas que buscaste y <b>no hay ninguno</b> de este producto?` : `¿Agregar <b>${cf.qty} ${h(i.unit)}</b>? El total pasará a <b>${(t ?? 0) + cf.qty} ${h(i.unit)}</b>.`}${cf.op === 'count' && others.length ? `<div class="warnbox">⚠ Ya lo contó ${otherTxt}. ¿Estos ${cf.qty} están en <b>otro lugar</b>? Si es el mismo lugar que ya contaron, toca <b>Cancelar</b>.</div>` : ''}${warn.map(w => `<div class="warnbox">⚠ ${h(w)}</div>`).join('')}<div class="muted">Enter = Confirmar · Esc = Cancelar</div>
      <div class="grid2" style="margin-top:8px"><button class="b go" data-act="ok">Confirmar</button><button class="b alt" data-act="cancel">Cancelar</button></div></div>` : ''}
  </div>
  <div class="card regs"><b>Registros</b>${lines.length ? '' : '<div class="muted">Todavía no hay registros.</div>'}
    ${lines.map((l, n) => `<div class="line ${l.voided ? 'void' : ''}"><div style="flex:1">
      <b>${l.op === 'zero' ? '0 (cero verificado)' : `${l.qty} ${h(i.unit)}`}</b>${l.corrected ? ` <span class="muted">(antes ${l.original})</span>` : ''}
      <div class="muted">${h(l.by || '')} · ${h(l.device || '')} · ${fmtTime(l.at)} · <span class="st-${stateOf(l)}">${{ local: 'en este equipo', ok: 'confirmado', rejected: 'rechazado' }[stateOf(l)]}</span>${l.reason ? ` · ${h(l.reason)}` : ''}</div></div>
      ${l.voided || (S.me.role !== 'owner' && l.by && l.by !== S.me.name) ? '' : `<button class="b alt" data-fix="${l.id}">Corregir</button><button class="b alt" data-void="${l.id}">Anular</button>`}</div>
      ${cf && cf.target === l.id ? `<div class="confirm">${cf.op === 'correct' ? `<label>Cantidad correcta de este registro</label><input id="cqty" type="number" inputmode="numeric" min="0" value="${l.qty}">` : '<b>Anular este registro</b>'}
        <label>Motivo</label><input id="creason" placeholder="Ej.: eran 1 caja, no 2">
        <div class="grid2" style="margin-top:8px"><button class="b go" data-act="okfix">Guardar</button><button class="b alt" data-act="cancel">Cancelar</button></div></div>` : ''}`).join('')}
  </div>`;
}

function viewMine() {
  const ents = campaignEntries(), mine = countable();
  const done = mine.filter(i => totalFor(ents, i.ref) !== null).length;
  const p = pending().length, rej = ents.filter(e => e.state === 'rejected');
  return `${notes()}<div class="stat"><div>Productos<b>${mine.length}</b></div><div>Contados<b>${done}</b></div>
    <div>Sin contar<b>${mine.length - done}</b></div><div>Solo en este equipo<b>${p}</b></div></div>
    ${rej.length ? `<div class="err">${rej.length} registros rechazados por la central. Avisa al titular.<br>${rej.map(r => h(r.error)).join(', ')}</div>` : ''}
    <div class="card">Antes de cerrar sesión: 1) conéctate a la red, 2) toca la barra de estado para sincronizar, 3) espera a que diga "Confirmado" con 0 pendientes.</div>
    <button class="b danger" data-act="logout" ${p ? 'disabled' : ''}>Cerrar sesión${p ? ' (hay pendientes)' : ''}</button>`;
}

// Ceros por lote: solo lo que sigue sin contar, para no marcar por error algo ya contado.
const zeroList = ents => S.items.filter(i => i.kind === 'eligible' && matches(i, S.q) && totalFor(ents, i.ref) === null);

function viewAssign() {
  const ents = campaignEntries();
  // Si otro equipo lo contó mientras estaba seleccionado, sale de la selección.
  for (const r of [...S.sel]) if (totalFor(ents, r) !== null) S.sel.delete(r);
  const list = zeroList(ents);
  const hidden = S.items.filter(i => i.kind === 'eligible' && matches(i, S.q)).length - list.length;
  const shown = list.slice(0, 300), conAp = [...S.sel].map(r => S.items.find(i => i.ref === r)).filter(i => i && nApart(i));
  return `${notes()}<input id="q" placeholder="Buscar marca, sabor, SKU…" value="${h(S.q)}">
    <div class="muted">Marca <b>cero verificado</b> en varios productos a la vez (por ejemplo, una familia que no hay). Aquí solo sale lo que está <b>sin contar</b>.</div>
    <div class="card"><b>${S.sel.size}</b> seleccionados (se conservan al cambiar de búsqueda).
      <div class="grid2" style="margin-top:8px"><button class="b alt" data-act="selall">Seleccionar los ${shown.length} visibles</button><button class="b alt" data-act="selnone">Quitar selección</button></div>
      <div style="margin-top:8px"><button class="b danger" data-act="zerobatch" ${S.sel.size ? '' : 'disabled'}>Cero por lote…</button></div>
      ${S.confirm?.op === 'zerobatch' ? `<div class="confirm">Se registrará <b>cero verificado</b> en <b>${S.sel.size - conAp.length}</b> productos sin contar.${conAp.length ? `<div class="warnbox">📦 <b>${conAp.length}</b> ${conAp.length === 1 ? 'tiene' : 'tienen'} cajas apartadas para una orden en espera y no se ${conAp.length === 1 ? 'pondrá' : 'pondrán'} en 0: ${conAp.slice(0, 5).map(i => h(i.name)).join(', ')}${conAp.length > 5 ? ` y ${conAp.length - 5} más` : ''}. ${conAp.length === 1 ? 'Cuéntalo aparte' : 'Cuéntalos uno por uno'}.</div>` : ''}
        <label>Motivo</label><input id="creason" placeholder="Ej.: familia revisada completa, pasillo 3">
        <div class="grid2" style="margin-top:8px"><button class="b danger" data-act="okzero">Confirmar ceros</button><button class="b alt" data-act="cancel">Cancelar</button></div></div>` : ''}</div>
    <div class="muted">${list.length} sin contar${list.length > 300 ? ' (se muestran 300)' : ''}${hidden ? ` · ${hidden} ya contados no se muestran` : ''}</div>
    <div class="list">${shown.map(i => `<label class="item"><input type="checkbox" data-sel="${h(i.ref)}" ${S.sel.has(i.ref) ? 'checked' : ''} style="width:22px;height:22px">
      <div class="n"><div>${h(i.name)}</div><div class="muted">${h(i.sku || '')} · ${h(i.unit)}</div></div></label>`).join('')}</div>`;
}

function viewProgress() {
  const ents = campaignEntries();
  const el = S.items.filter(i => i.kind === 'eligible');
  const done = el.filter(i => totalFor(ents, i.ref) !== null);
  const live = ents.filter(e => e.op === 'count' || e.op === 'zero');
  const byRef = new Map(); live.forEach(e => byRef.set(e.ref, 1));
  const whoMap = new Map([...byRef.keys()].map(r => [r, new Set(linesFor(ents, r).filter(l => !l.voided).map(l => l.by))]));
  const byWho = (ref, name) => !!whoMap.get(ref)?.has(name);
  const per = S.members.map(m => ({ m, d: el.filter(i => byWho(i.ref, m.name)).length }));
  const multi = el.filter(i => S.members.filter(m => byWho(i.ref, m.name)).length > 1).length;
  const nc = S.items.filter(i => i.kind !== 'eligible'), rev = nc.filter(i => i.kind === 'review').length, arr = nc.filter(i => i.kind === 'pending_arrival').length;
  const pct = el.length ? Math.round(done.length * 1000 / el.length) / 10 : 0;
  return `${notes()}<div class="stat"><div>Productos a contar<b>${el.length}</b></div><div>Contados<b>${done.length}</b></div><div>Sin contar<b>${el.length - done.length}</b></div><div>Avance<b>${pct}%</b></div>
    <div>Contados por 2 personas<b>${multi}</b><span class="muted">se sumaron, revisa en Informe</span></div><div>Fuera del conteo<b>${nc.length}</b><span class="muted">${rev} en revisión · ${arr} por llegar${nc.length - rev - arr ? ` · ${nc.length - rev - arr} otros` : ''}</span></div></div>
    <table style="margin-top:10px"><tr><th>Persona</th><th class="num">Productos que contó</th></tr>
    ${per.map(x => `<tr><td>${h(x.m.name)}</td><td class="num">${x.d}</td></tr>`).join('')}</table>`;
}

function explainRow(r) {
  const x = S.explain[r.ref]; if (!x || !['SHORTAGE', 'SURPLUS'].includes(category(r))) return '';
  const old = x.contado !== r.counted || x.zoho !== r.zoho;
  return `<tr class="explain"><td colspan="7"><span class="conf conf-${h(x.confianza)}">${{ alta: 'Muy probable', media: 'Posible', baja: 'Sin explicación clara' }[x.confianza] || ''}</span>
    💡 ${h(x.causa)}${x.documentos?.length ? ` <b>${x.documentos.map(h).join(', ')}</b>` : ''}<div class="muted">👉 ${h(x.revisar)}${old ? ' · (sugerencia de antes de un cambio en el conteo: vuelve a explicar)' : ''}</div></td></tr>`;
}
function viewReport() {
  if (!S.report) return `${notes()}<div class="card">El informe se calcula en la central con los conteos confirmados.<br><br><button class="b" data-act="loadreport">Calcular informe</button></div>`;
  const rows = S.report.rows.map(r => ({ ...r, cat: category(r) }));
  const by = c => rows.filter(r => r.cat === c);
  const cur = by(S.rcat);
  const tc = totalsByUnit(cur, 'counted'), tz = totalsByUnit(cur, 'base'), td = totalsByUnit(cur, 'diff');
  const u = o => Object.entries(o).map(([k, v]) => `${v} ${k}`).join(' · ') || '—';
  return `${notes()}<div class="card">${h(S.report.campaign.name)} · ${S.report.campaign.mode === 'official' ? 'OFFICIAL' : 'TRAINING'} · Zoho cut ${fmtTime(S.report.campaign.cut_synced_at)} · generated ${fmtTime(S.report.generated_at)}
    <div class="grid2" style="margin-top:8px"><button class="b" data-act="xlsx">⬇ Descargar Excel</button><button class="b alt" data-act="print">Imprimir / PDF</button></div>
    <div class="muted" style="margin-top:6px">El Excel trae una hoja por grupo (SHORTAGE, SURPLUS, MATCH, NEW ITEMS…) y una hoja SUMMARY con los totales.</div>
    <div class="grid2" style="margin-top:8px"><button class="b alt" data-act="loadreport">Recalcular</button><button class="b alt" data-act="godiff">↻ Recontar diferencias</button></div></div>
    ${zohoCard()}
    <div class="chips">${CATEGORIES.map(c => `<button data-rc="${c}" class="${S.rcat === c ? 'on' : ''}">${c} (${by(c).length})</button>`).join('')}</div>
    <div class="muted">Counted: ${u(tc)} · Zoho: ${u(tz)} · Difference: ${u(td)}</div>
    <table class="rep"><tr><th>Product</th><th>SKU</th><th>Unit</th><th class="num">Zoho</th><th class="num">Counted</th><th class="num">Diff</th><th>By</th></tr>
    ${['SHORTAGE', 'SURPLUS'].includes(S.rcat) && cur.length ? (() => { const all = [...by('SHORTAGE'), ...by('SURPLUS')]; const left = all.filter(r => !S.explain[r.ref]).length;
      return `<div class="card explaincard"><b>🔎 ¿Por qué no cuadra?</b> <span class="muted">Revisa facturas, compras, despachos marcados y movimientos durante el conteo, y sugiere la causa con el número de documento. Solo sugiere: no cambia nada.</span>
      <div class="grid2" style="margin-top:8px">${left ? `<button class="b" data-act="explain" ${S.explaining ? 'disabled' : ''}>Explicar ${left} diferencia${left > 1 ? 's' : ''}</button>` : '<span class="muted">Todas tienen sugerencia.</span>'}<button class="b alt" data-act="reexplain" ${S.explaining ? 'disabled' : ''}>Volver a explicar todas</button></div></div>`; })() : ''}
    ${S.rcat === NEWCAT ? '<p class="muted">Products found in the warehouse that do not exist in Zoho. They must be created in Zoho before their stock can be adjusted.</p>' : ''}
    ${cur.slice(0, 500).map(r => `<tr><td>${h(r.name)}${r.note ? `<div class="muted">${h(r.note)}</div>` : ''}${r.photo && S.report.photoUrl?.[r.photo] ? `<a href="${S.report.photoUrl[r.photo]}" target="_blank" rel="noopener"><img class="thumb" src="${S.report.photoUrl[r.photo]}" alt="Photo"></a>` : ''}</td><td>${h(r.sku)}</td><td>${h(r.unit || r.zunit)}</td><td class="num">${r.base ?? ''}</td><td class="num">${r.counted ?? ''}</td><td class="num">${r.diff ?? ''}</td><td>${h(r.by || '')}</td></tr>${explainRow(r)}`).join('')}</table>`;
}

function zohoCard() {
  const n = zohoAdjustmentRows(S.report, { date: '', reference: '' }).length;
  const mv = S.report.moves || {}, adj = S.report.rows.filter(r => r.mov_ajuste).length;
  const prev = (S.zexports || []).filter(x => x.campaign === S.report.campaign.id);
  return `<div class="card"><b>Plantilla de ajuste de Zoho</b> <span class="muted">· solo crea un archivo, no cambia Zoho</span>
    <div class="muted">${n} líneas (solo productos con diferencia). Estado "Draft". Cuenta: <b>${h(CONFIG.zohoAccount)}</b>. <b>Quantity Adjusted</b> = lo que hay que sumar o restar en Zoho para que quede igual al conteo. Al importar, Zoho debe decir <b>0 saltados</b>: si salta una línea, para. Sigue la guía "PI9 · How to import the year-end count into Zoho" (en Drive).</div>
    ${S.report.campaign.mode !== 'official' ? '<div class="warnbox">Campaña de ENTRENAMIENTO: el archivo sale marcado "DO NOT IMPORT".</div>' : ''}
    ${mv.ok !== false && mv.hoy === false ? '<div class="warnbox">⚠ No se pudo comparar con lo que Zoho tiene hoy. Toca <b>Recalcular</b> antes de descargar.</div>' : ''}
    ${mv.leyendo ? `<div class="warnbox">⚠ Zoho acaba de cambiar ${mv.leyendo} producto${mv.leyendo > 1 ? 's' : ''} y todavía se está leyendo. Espera 20 minutos y toca <b>Recalcular</b> antes de descargar.</div>` : ''}
    ${mv.raros?.length ? `<div class="warnbox">ℹ Zoho cambió ${mv.raros.length} producto${mv.raros.length > 1 ? 's' : ''} contado${mv.raros.length > 1 ? 's' : ''} sin factura ni compra que lo explique. <b>El archivo ya lo toma en cuenta.</b> Si esa mercancía regresó al piso después de contarla, cuéntala otra vez.
      <details><summary>Ver cuáles</summary>${mv.raros.map(x => `<div>${h(x.name)}: ajuste ${x.falta > 0 ? '+' : ''}${x.falta} (sin esta corrección saldría ${x.antes > 0 ? '+' : ''}${x.antes})</div>`).join('')}</details></div>` : ''}
    ${mv.ok === false ? '<div class="warnbox">⚠ No se pudo leer Prime Audit. El archivo usa solo la foto de Zoho al corte.</div>' : ''}
    ${adj ? `<div class="muted">✓ ${adj} producto${adj > 1 ? 's' : ''} ajustado${adj > 1 ? 's' : ''} por órdenes o llegadas durante el conteo.</div>` : ''}
    ${mv.pendientes ? `<div class="warnbox">⚠ Hay ${mv.pendientes} movimiento${mv.pendientes > 1 ? 's' : ''} de Zoho sin decidir. Ve a Prime Audit → Hoy → "Movimientos durante el conteo" y responde antes de descargar.</div>` : ''}
    ${mv.porFacturar?.length ? `<div class="warnbox">⚠ <b>${mv.porFacturar.length} producto${mv.porFacturar.length > 1 ? 's' : ''} con faltante ${mv.porFacturar.length > 1 ? 'están' : 'está'} en órdenes sin factura.</b> Si esas cajas ya salieron, pide al jefe que facture la orden <b>antes</b> de aplicar este ajuste. Si no, Zoho las resta dos veces.
      <details><summary>Ver cuáles</summary>${mv.porFacturar.map(x => `<div>${h(x.name)}: faltan ${Math.abs(x.diferencia)} · ${x.pendiente} sin facturar en ${h(x.ordenes)}</div>`).join('')}</details></div>` : ''}
    ${prev.length ? `<div class="warnbox">Ya la descargaste ${prev.length} vez/veces (última ${fmtTime(prev[prev.length - 1].at)}, ref ${h(prev[prev.length - 1].ref)}). No importes el mismo ajuste dos veces.</div>` : ''}
    <button class="b" style="margin-top:8px" data-act="zohocsv" ${n ? '' : 'disabled'}>Descargar plantilla Zoho (CSV)</button></div>`;
}

function viewAdmin() {
  const c = S.campaign;
  return `${notes()}
  <div class="card"><b>✅ Revisión antes de empezar</b> <span class="muted">· revisa todo de una vez</span>
    ${S.listo ? `<div class="listo">${S.listo.map(([k, t]) => `<div class="li ${k}">${{ ok: '✅', warn: '⚠️', bad: '❌' }[k]} ${h(t)}</div>`).join('')}</div>
      <div class="muted">${S.listo.some(x => x[0] === 'bad') ? 'Arregla lo que tiene ❌ antes de empezar.' : 'Todo lo importante está bien. Revisa los ⚠️.'}</div>` : '<div class="muted">Tócalo antes de empezar el conteo y al empezar cada día.</div>'}
    <button class="b" style="margin-top:8px" data-act="listo">Revisar ahora</button></div>
  <div class="card"><b>Campaña</b><br>${c ? `${h(c.name)} · ${c.mode === 'official' ? 'OFICIAL' : 'ENTRENAMIENTO'} · corte Zoho ${fmtTime(c.cut_synced_at)}` : 'No hay campaña abierta.'}
  ${c ? `<div class="grid2" style="margin-top:8px"><button class="b" data-act="backup">Descargar respaldo</button><button class="b alt" data-act="laterread">Guardar lectura nueva de Zoho</button></div>
    <div class="muted">Último respaldo descargado en este equipo: ${fmtTime(S.lastBackup)}</div>
    <div class="muted" style="margin-top:6px">ℹ El corte de Zoho queda <b>fijo</b> mientras la campaña esté abierta, para comparar siempre contra la misma foto. Zoho se lee solo cada 30 min, de lunes a viernes de 9 am a 5:30 pm. "Guardar lectura nueva" no cambia el corte: guarda aparte cuánto cambió Zoho desde entonces (sale en el informe).</div>
    <details style="margin-top:10px"><summary>Cerrar campaña</summary><p class="muted">Después de cerrar no se aceptan más conteos. Antes, mira que <b>todos los teléfonos</b> digan "Confirmado": lo que no subió ya no entra. El informe y la plantilla de Zoho siguen en la pestaña Informe. Escribe el código <b>${c.id.slice(0, 8)}</b> para confirmar.</p>
    <input id="closecode"><button class="b danger" style="margin-top:8px" data-act="close">Cerrar campaña</button></details>`
  : `<label>Nombre</label><input id="cname" placeholder="Ej.: Práctica 22 dic"><label>Tipo</label><select id="cmode"><option value="training">Entrenamiento</option><option value="official">Inventario oficial</option></select>
    <button class="b" style="margin-top:8px" data-act="opencamp">Abrir campaña (congela la lectura actual de Zoho)</button>
    <button class="b alt" style="margin-top:8px" data-act="backup">Descargar respaldo de la última campaña</button>`}</div>
  <div class="card"><b>Respaldo automático en Drive</b>
    <div class="muted">La central guarda una copia completa cada noche. El script de Google en tu Drive baja una copia diaria a la carpeta "Respaldos PI9". Para conectarlo necesita una clave: créala aquí y pégala en el script (instrucciones en Drive).</div>
    ${S.bkey ? `<div class="warnbox">Copia esta clave ahora y pégala en el script. No se vuelve a mostrar. No la mandes por chat ni correo.</div>
      <input id="bkey" readonly value="${h(S.bkey)}"><div class="grid2" style="margin-top:8px"><button class="b go" data-act="copybkey">Copiar clave</button><button class="b alt" data-act="hidebkey">Listo, ocultar</button></div>`
    : S.confirm?.op === 'bkey' ? `<div class="confirm">Se creará una clave nueva y la anterior dejará de funcionar.<div class="grid2" style="margin-top:8px"><button class="b go" data-act="okbkey">Crear clave</button><button class="b alt" data-act="cancel">Cancelar</button></div></div>`
    : `<button class="b alt" style="margin-top:8px" data-act="bkey">Crear clave para el script de Drive</button>`}</div>
  <div class="card"><b>Personas</b>${S.members.map(m => `<div class="line"><div style="flex:1">${h(m.name)} <span class="muted">${m.role === 'owner' ? 'titular' : 'contador'}${m.active ? '' : ' · inactivo'}</span></div></div>`).join('')}
    <p class="muted">Para agregar al compañero: crea primero su usuario en Supabase (Authentication → Add user) y luego escribe aquí su correo.</p>
    <input id="memail" placeholder="correo del compañero"><input id="mname" placeholder="Nombre visible" style="margin-top:6px">
    <button class="b alt" style="margin-top:8px" data-act="addmember">Dar acceso de contador</button></div>
  <div class="card"><b>Este equipo</b><br>Nombre: ${h(S.device)} · versión ${CONFIG.version}<br>
    <button class="b alt" style="margin-top:8px" data-act="fullsync">Recargar todo desde la central</button>
    <button class="b danger" style="margin-top:8px" data-act="logout" ${pending().length ? 'disabled' : ''}>Cerrar sesión</button></div>`;
}

const isPhone = () => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
function devSelect(cur) {
  const v = cur ?? S.device ?? (isPhone() ? '' : 'LAP');
  return `<label>¿Qué equipo es este?</label><select id="dev">${v ? '' : '<option value="" selected>Elige: S25, S23…</option>'}${['LAP', 'S25', 'S23', 'OTRO'].map(d => `<option ${d === v ? 'selected' : ''}>${d}</option>`).join('')}</select>`;
}
function viewLogin() {
  const devSel = devSelect();
  let body;
  if (session()?.recovery) body = `<div class="card"><b>Elige tu contraseña nueva</b>
    <p class="muted">Mínimo 8 caracteres. Guárdala tú; no la compartas.</p>
    <label>Contraseña nueva</label><input id="pw1" type="password" autocomplete="new-password">
    <label>Repítela</label><input id="pw2" type="password" autocomplete="new-password">${devSel}
    <button class="b go" style="margin-top:12px;width:100%" data-act="setpw">Guardar contraseña y entrar</button>
    <button class="b alt" style="margin-top:8px;width:100%" data-act="cancelrec">Cancelar</button></div>`;
  else if (S.recover) body = `<div class="card"><b>Recuperar contraseña</b>
    <ol class="steps"><li>Escribe tu correo y toca <b>Enviar correo</b>.</li>
    <li>Abre el correo <b>una sola vez</b> y toca el enlace. Se abrirá una página de error (localhost). Es normal.</li>
    <li>En esa página, copia la dirección completa de arriba (clic en la barra, Ctrl+A, Ctrl+C).</li>
    <li>Vuelve aquí y pégala abajo.</li></ol>
    <label>Correo</label><input id="remail" type="email" value="${h(S.remail || '')}"><button class="b alt" style="margin-top:8px;width:100%" data-act="sendrec">Enviar correo</button>
    <label style="margin-top:12px">Dirección copiada de la página de error</label><textarea id="rlink" rows="3" placeholder="http://localhost:3000/#access_token=…"></textarea>
    <button class="b go" style="margin-top:8px;width:100%" data-act="uselink">Continuar</button>
    <button class="b alt" style="margin-top:8px;width:100%" data-act="cancelrec">Volver</button></div>`;
  else body = `<form class="card" onsubmit="return false">
    <label>Correo</label><input id="email" name="email" type="email" autocomplete="username">
    <label>Contraseña</label><input id="pw" name="password" type="password" autocomplete="current-password">${devSel}
    <button type="submit" class="b" style="margin-top:12px;width:100%" data-act="login">Entrar</button>
    <button type="button" class="linkbtn" data-act="forgot">Olvidé mi contraseña</button></form>`;
  return `<header><b class="logo"><img src="logo.svg" alt="Prime Inventory 9 by CDV" width="719" height="192"></b></header><main>${notes()}${body}<p class="muted">Versión ${CONFIG.version}</p></main>`;
}

function render() {
  const root = $('#app');
  // Lo escrito se conserva al redibujar, pero solo en el mismo producto y registro (antes la cantidad pasaba al producto siguiente).
  const prod = `${S.tab}|${S.open}`, reg = `${prod}|${S.confirm?.target}`, otherProd = prod !== S.lastProd, otherReg = reg !== S.lastReg; S.lastProd = prod; S.lastReg = reg;
  const stale = id => (id === 'qty' && otherProd) || (['rqty', 'cqty', 'creason'].includes(id) && otherReg);
  const focus = document.activeElement?.id, pos = document.activeElement?.selectionStart;
  const keep = {}; root.querySelectorAll('input[id],select[id],textarea[id]').forEach(el => { if (el.type !== 'checkbox' && el.type !== 'password' && el.type !== 'file' && !stale(el.id)) keep[el.id] = el.value; });
  if (!session() || !S.me || session()?.recovery) root.innerHTML = viewLogin();
  else {
    const body = { count: viewCount, mine: viewMine, assign: viewAssign, progress: viewProgress, report: viewReport, admin: viewAdmin }[S.tab] || viewCount;
    root.innerHTML = `<div class="top">${header()}${nav()}</div>` + `<main class="${S.tab === 'count' && wide() ? 'wide' : ''}">${S.tab === 'count' && !S.open && !wide() ? notes() : ''}${body()}</main>`;
  }
  document.body.classList.toggle('sinmenu', !root.querySelector('nav')); // entrar: sin el espacio del menú
  // El aviso de Confirmar va al nivel de la página para que nada (encabezado, panel) lo tape.
  root.querySelectorAll('main .popbg, main .confirm.pop').forEach(el => root.appendChild(el));
  for (const [id, v] of Object.entries(keep)) { const el = document.getElementById(id); if (el && id !== 'q' && el.value !== v && v !== '') el.value = v; }
  if (S.focusQty && $('#qty')) { S.focusQty = false; $('#qty').focus(); }
  else if (focus && $('#' + focus)) { const el = $('#' + focus); el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
  if (!$('#qty')) setTyping(false);
  qtyPreview();
}

// ---------- Acciones ----------
async function ownerCall(fn, okText) {
  try { S.err = null; const r = await fn(); S.msg = okText ? okText(r) : null; return r; }
  catch (e) { S.err = e.message; S.msg = null; } finally { render(); }
}
// El informe siempre se recalcula en la central antes de mostrarlo o descargarlo (incluye pendientes recién subidos).
async function freshReport() {
  if (pending().length) await sync();
  const r = await ownerCall(() => rpc('report'));
  if (r) { S.report = await withMoves(r);
    const ph = S.report.rows.map(x => x.photo).filter(Boolean);
    try { S.report.photoUrl = ph.length ? await photoUrls(ph, 30 * 86400) : {}; } catch { S.report.photoUrl = {}; }
    try { const l = await explainDiffs({ op: 'last' }); S.explain = l.items || {}; } catch { S.explain = S.explain || {}; } }
  return !!r;
}
const setMoves = m => { S.moves = new Map((m.productos || []).map(p => [p.item_ref, p.ajuste_antes ?? 0])); };
// Corrige la base de los contados que Zoho cambió sin documento (ver applyCuadre). null = no se pudo comparar.
function setRaros(rows, c, campaignId) {
  const q = applyCuadre(rows, c, campaignId);
  for (const r of q?.rows || []) if (r.mov_doc !== undefined) S.moves.set(r.ref, r.mov_ajuste);
  return q;
}
// Une al informe lo que se movió en Zoho durante el conteo (Prime Audit). Solo lectura.
async function withMoves(rep) {
  const official = rep.campaign.mode === 'official';
  const [m, c] = await Promise.all([conteoMoves(rep.campaign.id), official ? cuadreResumen('detalle') : null]);
  const by = new Map((m?.productos || []).map(p => [p.item_ref, p]));
  rep.moves = { ok: !!m, pendientes: m?.pendientes ?? 0, productos: by.size, porFacturar: m?.por_facturar || [] };
  rep.rows = rep.rows.map(r => { const p = by.get(r.ref); return p ? { ...r, mov_ajuste: p.ajuste_antes ?? 0, mov_pend: p.sin_decidir ?? 0 } : { ...r }; });
  if (m) setMoves(m);
  const q = m ? setRaros(rep.rows, c, rep.campaign.id) : null;
  if (q) rep.rows = q.rows;
  rep.moves.raros = q?.raros || []; rep.moves.leyendo = q?.leyendo || 0; rep.moves.hoy = official ? !!q : true;
  rep.rows = rep.rows.map(x => {
    // Zoho y Diferencia del informe usan la misma base que el archivo de ajuste.
    if (typeof x.zoho === 'number') { x.base = zohoBase(x); if (typeof x.counted === 'number') x.diff = r3(x.counted - x.base); }
    return x; });
  return rep;
}
async function loadMembers() { if (S.me?.role === 'owner' && navigator.onLine) { try { S.members = await rpc('members'); } catch {} } }
function download(name, data, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

// Sugerencia de "¿Por qué no cuadra?" en inglés para el Excel (solo SHORTAGE/SURPLUS, y solo si sigue vigente).
function causeFor(r, explain) {
  const x = explain?.[r.ref]; if (!x || !['SHORTAGE', 'SURPLUS'].includes(r.cat) || x.contado !== r.counted || x.zoho !== r.zoho) return ['', ''];
  return [`${{ alta: 'Likely', media: 'Possible', baja: 'Unclear' }[x.confianza] || ''}: ${x.causa || ''}`, (x.documentos || []).join(', ')];
}

// Excel para la empresa: sobrio (un solo color), una hoja por grupo con solo las columnas que ese grupo necesita, sin hojas vacías.
const SHEETS = { SHORTAGE: ['Shortage', 'Counted less than Zoho'], SURPLUS: ['Surplus', 'Counted more than Zoho'], MATCH: ['Match', 'Count equals Zoho'],
  [NEWCAT]: ['New items', 'Not in Zoho. Create them in Zoho before adjusting stock'], UNCOUNTED: ['Not counted', 'In Zoho, not counted'],
  UNRESOLVED: ['Unresolved', 'Under review or waiting to arrive'], 'NEW ITEMS PENDING REVIEW': ['Pending review', 'Zoho items with stock, not yet in the catalog'], 'EXCLUDED ITEMS': ['Excluded', 'Not part of this count'] };
// Miniaturas JPEG (máx. 120 px) de las fotos de productos nuevos, para meterlas dentro del Excel.
async function reportThumbs(rep) {
  const out = {};
  for (const r of rep.rows) {
    const u = r.photo && rep.photoUrl?.[r.photo]; if (!u || out[r.photo] || category(r) !== NEWCAT) continue;
    try { const b = await shrinkTo(await (await fetch(u)).blob(), 120, 0.8); const bm = await createImageBitmap(b);
      out[r.photo] = { bytes: new Uint8Array(await b.arrayBuffer()), widthPx: bm.width, heightPx: bm.height }; } catch { /* queda el enlace */ }
  }
  return out;
}
function reportWorkbook(rep, explain = {}, thumbs = {}) {
  const fmtTime = t => t ? new Date(t).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const rows = rep.rows.map(r => ({ ...r, cat: category(r) }));
  const unit = r => r.unit && r.zunit && r.unit !== r.zunit ? `${r.unit} (Zoho: ${r.zunit})` : (r.unit || r.zunit || '');
  const prod = r => r.note && r.cat !== NEWCAT ? `${r.name} (${r.note})` : r.name;
  const f = o => Object.entries(o).map(([k, v]) => `${v} ${k}`).join(', ');
  const T = (z, cell) => typeof cell === 'number' ? { value: cell, style: z ? STYLE.quantityStripe : STYLE.quantity } : { value: cell ?? '', style: z ? STYLE.textStripe : STYLE.text };
  const body = list => list.map((cells, i) => ({ cells: cells.map(c => T(i % 2, c)) }));
  const mode = rep.campaign.mode === 'official' ? 'Official count' : 'Training count (do not import)';
  const used = CATEGORIES.filter(c => rows.some(r => r.cat === c));
  const summary = { name: 'Summary', widths: [26, 9, 24, 24, 24], showGridLines: false, headerRow: 4, merges: ['A1:E1', 'A2:E2', 'A3:E3'], rows: [
    { cells: ['Physical Inventory Report'], style: STYLE.title, height: 24 },
    { cells: [`Prime Hookah Inc. · Irvington, NJ · ${rep.campaign.name} · ${mode}`], style: STYLE.subtitle },
    { cells: [`Zoho cut ${fmtTime(rep.campaign.cut_synced_at)} · Generated ${fmtTime(rep.generated_at)} · Zoho = stock at the cut plus what moved before each item was counted · Totals per unit`], style: STYLE.subtitle },
    { cells: [] },
    { cells: ['Category', 'Items', 'Counted', 'Zoho', 'Net difference'], style: STYLE.heading },
    ...body(used.map(c => { const g = rows.filter(r => r.cat === c), [nm] = SHEETS[c] || [c];
      return [nm, g.length, f(totalsByUnit(g, 'counted')), c === NEWCAT ? '' : f(totalsByUnit(g, 'base')), ['SHORTAGE', 'SURPLUS'].includes(c) ? f(totalsByUnit(g, 'diff')) : '']; }))],
    print: { orientation: 'portrait', fitToWidth: 1, fitToHeight: 0 } };
  const sheets = used.map(c => {
    const g = rows.filter(r => r.cat === c), [nm, desc] = SHEETS[c] || [c, ''];
    let head, w, data; const imgs = [], heights = {};
    if (c === 'SHORTAGE' || c === 'SURPLUS') {
      const later = g.some(r => typeof r.zoho_now === 'number' && r.zoho_now !== r.zoho), cause = g.some(r => causeFor(r, explain)[0]);
      const mov = g.some(r => r.mov_ajuste); // ventas y llegadas registradas en Zoho entre el corte y el conteo
      head = ['Product', 'SKU', 'Unit', ...(mov ? ['Zoho at cut', 'Moved before count'] : []), 'Zoho', 'Counted', 'Difference', 'Counted by', ...(later ? ['Zoho now'] : []), ...(cause ? ['Possible cause (suggestion)', 'Documents'] : [])];
      w = [44, 18, 12, ...(mov ? [12, 19] : []), 10, 10, 12, 16, ...(later ? [11] : []), ...(cause ? [56, 20] : [])];
      data = g.map(r => [prod(r), r.sku, unit(r), ...(mov ? [r.zoho, r.mov_ajuste || ''] : []), r.base, r.counted, r.diff, r.by, ...(later ? [r.zoho_now] : []), ...(cause ? causeFor(r, explain) : [])]);
    } else if (c === 'MATCH') {
      head = ['Product', 'SKU', 'Unit', 'Quantity', 'Counted by']; w = [44, 18, 12, 10, 16];
      data = g.map(r => [prod(r), r.sku, unit(r), r.counted, r.by]);
    } else if (c === NEWCAT) {
      const ph = g.some(r => r.photo && (thumbs[r.photo] || rep.photoUrl?.[r.photo]));
      head = ['Product', 'Unit', 'Counted', 'Added by', 'Note', ...(ph ? ['Photo'] : [])]; w = [44, 12, 10, 16, 36, ...(ph ? [20] : [])];
      // La foto va dentro de la celda (miniatura). Si no se pudo bajar, queda el enlace (vale 30 días).
      data = g.map(r => [r.name, unit(r), r.counted, r.added_by || r.by, r.note || '', ...(ph ? [thumbs[r.photo] ? '' : (rep.photoUrl?.[r.photo] || '')] : [])]);
      if (ph) g.forEach((r, i) => { const t = thumbs[r.photo]; if (t) { imgs.push({ ...t, row: i + 2, col: head.length - 1, name: r.name }); heights[i] = Math.ceil(t.heightPx * 0.75) + 6; } });
    } else {
      head = ['Product', 'SKU', 'Unit', 'Zoho']; w = [44, 18, 12, 10];
      data = g.map(r => [prod(r), r.sku, unit(r), r.base ?? r.zoho]);
    }
    return { name: nm, widths: w, headerRow: 1, showGridLines: false, merges: [`A1:${colName(head.length - 1)}1`],
      rows: [{ cells: [`${nm} · ${g.length} item${g.length > 1 ? 's' : ''} · ${desc}`], style: STYLE.label, height: 20 }, { cells: head, style: STYLE.heading }, ...body(data).map((r, i) => heights[i] ? { ...r, height: heights[i] } : r)], images: imgs,
      print: { orientation: 'landscape', fitToWidth: 1, fitToHeight: 0, repeatRows: '$1:$2' } };
  });
  return buildXlsx([summary, ...sheets], { title: `Physical Inventory Report ${rep.campaign.name}`, creator: 'Prime Inventory 9' });
}

function printReport(rep) {
  const rows = rep.rows.map(r => ({ ...r, cat: category(r) }));
  const w = window.open('', '_blank');
  const sec = CATEGORIES.map(c => { const g = rows.filter(r => r.cat === c); if (!g.length) return '';
    return `<h2>${c} (${g.length})</h2>${c === NEWCAT ? '<p>Found in the warehouse but not in Zoho. Please create them in Zoho; their counted quantity is listed below.</p>' : ''}<table><tr><th>Product</th><th>SKU</th><th>Unit</th><th>Zoho</th><th>Counted</th><th>Diff</th><th>By</th></tr>${g.map(r => `<tr><td>${h(r.name)}${r.note ? ` (${h(r.note)})` : ''}${r.photo && rep.photoUrl?.[r.photo] ? `<br><img src="${rep.photoUrl[r.photo]}" style="max-width:220px;max-height:160px;margin-top:3px">` : ''}</td><td>${h(r.sku)}</td><td>${h(r.unit || r.zunit)}</td><td>${r.base ?? ''}</td><td>${r.counted ?? ''}</td><td>${r.diff ?? ''}</td><td>${h(r.by || '')}</td></tr>`).join('')}</table>`; }).join('');
  const f = o => Object.entries(o).map(([k, v]) => `${v} ${k}`).join(', ') || '—';
  const sum = `<h2>SUMMARY</h2><table><tr><th>Category</th><th>Items</th><th>Counted</th><th>Zoho</th><th>Difference</th></tr>${CATEGORIES.map(c => { const g = rows.filter(r => r.cat === c);
    return `<tr><td>${c}</td><td>${g.length}</td><td>${f(totalsByUnit(g, 'counted'))}</td><td>${f(totalsByUnit(g, 'base'))}</td><td>${f(totalsByUnit(g, 'diff'))}</td></tr>`; }).join('')}</table>`;
  w.document.write(`<!doctype html><title>Inventory report</title><style>@page{size:letter landscape;margin:.4in}body{font:10px Arial}h1{font-size:15px}h2{font-size:12px;margin:12px 0 4px;page-break-after:avoid}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:2px 4px}th{background:#eee}</style>
    <h1>Prime Hookah Inc. · Irvington, NJ — Physical Inventory Report · ${h(rep.campaign.name)} (${rep.campaign.mode === 'official' ? 'OFFICIAL' : 'TRAINING'})</h1>
    <div>Zoho cut: ${h(rep.campaign.cut_synced_at)} · Generated: ${h(rep.generated_at)}</div>${sum}${sec}`);
  w.document.close(); w.focus(); w.print();
}

document.addEventListener('input', ev => {
  if (ev.target.id === 'q') { S.q = ev.target.value; render(); }
  if (ev.target.id === 'qty') qtyPreview();
});
document.addEventListener('focusin', ev => { if (ev.target.id === 'qty' && touch()) setTyping(true); });
// Respaldo por si el teléfono no avisa que cerró el teclado: si se sale de la cantidad y la pantalla está entera, volver a la vista normal.
document.addEventListener('focusout', ev => { if (ev.target.id === 'qty') setTimeout(() => {
  if (document.activeElement?.id !== 'qty' && (!window.visualViewport || window.visualViewport.height > innerHeight * 0.85)) setTyping(false); }, 400); });
// El teclado se cerró (la pantalla visible vuelve a su alto): mostrar de nuevo la foto grande y lo demás.
window.visualViewport?.addEventListener('resize', () => {
  if (window.visualViewport.height > innerHeight * 0.85 && document.body.classList.contains('typing')) setTyping(false);
});
document.addEventListener('change', async ev => {
  if (ev.target.id === 'zphoto' && ev.target.files?.[0]) {
    const it = S.items.find(x => x.ref === S.open); if (!it?.zoho) return;
    if (!navigator.onLine) { S.err = 'Para cambiar la foto necesitas internet.'; render(); return; }
    try { S.err = null; S.msg = 'Subiendo foto…'; render();
      const f = await prepPhoto(ev.target.files[0]); S.msg = 'Subiendo foto…'; render();
      const m = await shrinkTo(f, 640), tb = await shrinkTo(f, 160);
      const base = `pic/${it.zoho}-${crypto.randomUUID().slice(0, 8)}`;
      await uploadPhotoAt(`${base}-m.jpg`, m); await uploadPhotoAt(`${base}-t.jpg`, tb);
      await rpc('set_pic', { zoho: it.zoho, pic: base });
      const exp = Date.now() + 6 * 86400000;
      S.pic[`${base}-m.jpg`] = [URL.createObjectURL(m), exp]; S.pic[`${base}-t.jpg`] = [URL.createObjectURL(tb), exp];
      const t = await rpc('tasks'); S.items = t.items; S.tasksAt = Date.now(); await kvSet('items', S.items);
      S.msg = 'Foto cambiada. Todos la verán así.' + bgNote;
    } catch (e) { S.msg = null; S.err = `No se pudo subir la foto: ${e.message}`; }
    render(); return;
  }
  if ((ev.target.id === 'nphoto' || ev.target.id === 'iphoto') && ev.target.files?.[0]) {
    const ref = S.open, box = S.newItem; // la foto es de este producto, aunque abra otro mientras se prepara
    // Producto nuevo: si toca "Crear y contar" mientras la foto todavía se prepara, se espera a la foto (antes se creaba sin foto).
    let ready = () => {}; if (ev.target.id === 'nphoto') box.photoFail = false; if (ev.target.id === 'nphoto') S.photoWait = new Promise(r => { ready = r; });
    let blob; try { blob = await shrink(await prepPhoto(ev.target.files[0])); S.msg = bgNote.trim() || null; } catch { if (S.newItem && S.newItem.id === box?.id) S.newItem.photoFail = true; ready(); S.photoWait = null; S.err = 'No se pudo leer la foto. Intenta otra vez.'; render(); return; }
    if (ev.target.id === 'nphoto') {
      if (!S.newItem || S.newItem.id !== box?.id) { ready(); S.photoWait = null; S.msg = null; render(); return; } // canceló mientras se preparaba
      const keepTxt = { name: $('#nname')?.value || '', unit: $('#nunit')?.value || 'MC', note: $('#nnote')?.value || '' };
      if (S.newItem?.preview) URL.revokeObjectURL(S.newItem.preview);
      S.newItem = { ...S.newItem, ...keepTxt, blob, preview: URL.createObjectURL(blob) }; ready(); S.photoWait = null; render(); return;
    }
    if (!navigator.onLine) { S.err = 'Para subir la foto necesitas internet.'; render(); return; }
    try { S.err = null; S.msg = 'Subiendo foto…'; render();
      const path = await uploadPhoto(blob); await rpc('set_photo', { ref, photo: path });
      if (wbgOn() && !bgNote) await kvSet('wbgDone', [...((await kvGet('wbgDone')) || []), path]);
      const t = await rpc('tasks'); S.items = t.items; S.tasksAt = Date.now(); await kvSet('items', S.items);
      S.pic[path] = [URL.createObjectURL(blob), Date.now() + 6 * 86400000]; S.msg = 'Foto guardada.' + bgNote;
    } catch (e) { S.msg = null; S.err = `No se pudo subir la foto: ${e.message}`; }
    render(); return;
  }
  if (ev.target.classList.contains('wbgchk')) { localStorage.setItem('pi9.whitebg', ev.target.checked ? '1' : '0'); return; }
  const r = ev.target.dataset.sel; if (r === undefined) return;
  ev.target.checked ? S.sel.add(r) : S.sel.delete(r); render();
});
// Lo que guarda algo corre una sola vez aunque se toque dos veces seguidas (un doble toque en Reconteo sumaba el doble).
const ONCE = new Set(['ok', 'okfix', 'okrecount', 'okzero', 'oknew', 'opencamp', 'close']), running = new Set();
document.addEventListener('click', async ev => {
  const t = ev.target.closest('[data-act],[data-tab],[data-filter],[data-open],[data-fix],[data-void],[data-af],[data-rc]');
  if (!t) return;
  if (!ONCE.has(t.dataset.act)) return onTap(t);
  const act = t.dataset.act; if (running.has(act)) return;
  running.add(act);
  try { await onTap(t); } finally { running.delete(act); }
});
async function onTap(t) {
  const d = t.dataset;
  if (d.tab) { S.tab = d.tab; S.open = null; S.confirm = null; S.msg = null; S.err = null; if (['assign', 'progress', 'admin'].includes(d.tab)) { await loadMembers(); if (d.tab !== 'admin') sync({ full: true }); } render();
    if (d.tab === 'report' && navigator.onLine) { await freshReport(); render(); } return; }
  if (d.filter) { S.filter = d.filter; render(); return; }
  if (d.af) { S.afilter = d.af; render(); return; }
  if (d.rc) { S.rcat = d.rc; render(); return; }
  if (d.open) { S.open = d.open; S.confirm = null; S.err = null; S.msg = null; S.saved = null; S.focusQty = true; render(); if (!wide()) scrollTo(0, 0); return; }
  if (d.fix) { S.confirm = { op: 'correct', target: d.fix }; render(); return; }
  if (d.void) { S.confirm = { op: 'void', target: d.void }; render(); return; }
  const item = S.items.find(i => i.ref === S.open);
  switch (d.act) {
    case 'login': {
      try {
        const em = $('#email').value.trim(), pw = $('#pw').value;
        if (!em || !pw) { S.err = !em ? 'Escribe tu correo.' : 'Escribe tu contraseña.'; render(); return; }
        if (!$('#dev').value) { S.err = 'Elige qué equipo es este (S25, S23…).'; render(); return; }
        S.err = null; await signIn(em, pw);
        S.device = $('#dev').value; await kvSet('device', S.device);
        const me = await rpc('me'); S.me = { user: me.user, name: me.name, role: me.role }; await kvSet('me', S.me);
        S.tab = 'count'; await askPersistent(); await sync({ full: true });
      } catch (e) { S.err = /ACCESO/.test(e.message) ? 'Esta cuenta no tiene acceso a Prime Inventory 9.' : es(e.message); signOut(); render(); }
      return;
    }
    case 'forgot': S.remail = $('#email')?.value.trim() || S.remail; S.recover = true; S.err = null; S.msg = null; render(); return;
    case 'cancelrec': S.recover = false; if (session()?.recovery) signOut(); S.err = null; S.msg = null; render(); return;
    case 'sendrec': { const email = $('#remail').value.trim(); S.remail = email; if (!email) { S.err = 'Escribe tu correo'; render(); return; }
      try { await sendRecovery(email); S.err = null; S.msg = 'Correo enviado. Ábrelo una sola vez y sigue el paso 2.'; } catch (e) { S.err = e.message; S.msg = null; } render(); return; }
    case 'uselink': { const r = sessionFromLink($('#rlink').value.trim()); if (r.error) { S.err = r.error; S.msg = null; } else { S.err = null; S.msg = null; } render(); return; }
    case 'setpw': { const a = $('#pw1').value, b = $('#pw2').value;
      if (a.length < 8) { S.err = 'La contraseña debe tener al menos 8 caracteres'; render(); return; }
      if (a !== b) { S.err = 'Las dos contraseñas no coinciden'; render(); return; }
      if (!$('#dev').value) { S.err = 'Elige qué equipo es este (S25, S23…).'; render(); return; }
      try {
        await setPassword(a); S.recover = false; S.device = $('#dev').value; await kvSet('device', S.device);
        const me = await rpc('me'); S.me = { user: me.user, name: me.name, role: me.role }; await kvSet('me', S.me);
        S.tab = 'count'; S.err = null; S.msg = 'Contraseña guardada.'; await askPersistent(); await sync({ full: true });
      } catch (e) { S.err = /ACCESO/.test(e.message) ? 'Esta cuenta no tiene acceso a Prime Inventory 9.' : e.message; render(); }
      return; }
    case 'doupdate': if (pending().length) { S.err = 'Primero deja que se suban los conteos pendientes (busca señal).'; render(); return; } location.reload(); return;
    case 'chdev': S.chdev = !S.chdev; render(); return;
    case 'nodev': S.chdev = false; render(); return;
    case 'savedev': { const v = $('#dev').value; if (v) { S.device = v; await kvSet('device', v); S.msg = `Este equipo ahora es ${v}. Los conteos nuevos saldrán como ${v}.`; } S.chdev = false; render(); return; }
    case 'logout': if (pending().length) return; signOut(); S.me = null; await kvSet('me', null); render(); return;
    case 'sync': sync(); return;
    case 'fullsync': sync({ full: true }); return;
    case 'back': S.open = null; S.confirm = null; S.saved = null; render(); return;
    case 'clearq': S.q = ''; render(); $('#q')?.focus(); return;
    case 'newitem': S.newItem = { id: uuid(), name: S.q.toUpperCase(), unit: 'MC', note: '' }; render(); $('#nname')?.focus(); return;
    case 'cancelnew': S.newItem = null; render(); return;
    case 'oknew': {
      const name = $('#nname').value.trim(), unit = $('#nunit').value, note = $('#nnote').value.trim();
      S.newItem = { ...S.newItem, name, unit, note };
      if (name.length < 3) { S.err = 'Escribe el nombre del producto (marca, producto, sabor).'; render(); return; }
      if (!navigator.onLine) { S.err = 'Para crear un producto nuevo necesitas internet.'; render(); return; }
      try {
        S.err = null; let photo = null;
        if (S.photoWait) { S.msg = 'Esperando que termine la foto…'; render(); await S.photoWait;
          if (!S.newItem) { S.msg = null; render(); return; } }
        if (S.newItem.photoFail) { S.msg = null; S.err = 'La foto no se pudo leer, y el producto todavía no se creó. Toma la foto otra vez, o toca "Crear y contar" para crearlo sin foto.'; S.newItem.photoFail = false; render(); return; }
        if (S.newItem.blob) { S.msg = 'Subiendo foto…'; render(); photo = await uploadPhoto(S.newItem.blob); }
        const r = await rpc('new_item', { name, unit, note, photo });
        if (photo) S.photoUrl[photo] = S.newItem.preview;
        const t = await rpc('tasks'); S.items = t.items; S.tasksAt = Date.now(); await kvSet('items', S.items);
        S.newItem = null; S.q = ''; S.open = r.ref; S.saved = null; S.confirm = null;
        S.msg = r.en_zoho ? 'Este producto sí estaba en Zoho. Ya lo agregué a la lista: ahora cuéntalo.' : 'Producto nuevo creado. Ahora cuéntalo.';
      } catch (e) {
        S.msg = null;
        S.err = /YA_EXISTE/.test(e.message) ? 'Ya existe un producto con ese nombre. Búscalo en la lista.'
          : /EXCLUIDO/.test(e.message) ? 'Ese producto está en Zoho, pero se decidió no contarlo. Avisa al titular.'
          : /NOMBRE/.test(e.message) ? 'Escribe el nombre del producto.' : /SIN_CAMPANA/.test(e.message) ? 'No hay campaña abierta.'
          : `No se pudo crear: ${e.message}`;
      }
      render(); return; }
    case 'plus': case 'minus': { const el = $('#qty'); const v = Math.max(0, (Number(el.value) || 0) + (d.act === 'plus' ? 1 : -1)); el.value = v || ''; qtyPreview(); return; }
    case 'picyes': case 'picno': {
      if (!item?.zoho) return;
      await ownerCall(() => rpc('pic_decide', { zoho: item.zoho, ok: d.act === 'picyes' }),
        () => d.act === 'picyes' ? 'Foto aprobada. En unos minutos aparece en este producto para todos.' : 'Listo, esa foto no se usa.');
      try { const t = await rpc('tasks'); S.items = t.items; S.tasksAt = Date.now(); await kvSet('items', S.items); } catch {}
      render(); return; }
    case 'cancel': S.confirm = null; render(); return;
    case 'add': { S.saved = null; const q = Number($('#qty').value); if (!Number.isInteger(q) || q <= 0) { S.err = 'Escribe una cantidad entera mayor que 0'; render(); return; }
      S.confirm = { op: 'count', qty: q }; S.err = null; render(); return; }
    case 'apcount': S.confirm = { op: 'count', qty: nApart(item) }; render(); return;
    case 'zero': S.saved = null; S.confirm = { op: 'zero', qty: 0 }; render(); return;
    case 'ok': { const c = S.confirm; if (!c || !item) return; S.confirm = null; if ($('#qty')) $('#qty').value = '';
      if (await record({ ref: item.ref, op: c.op, qty: c.qty, unit: item.unit })) { S.saved = item.ref; render(); }
      return; }
    case 'okfix': { const c = S.confirm; const reason = $('#creason').value.trim();
      const qty = c.op === 'correct' ? Number($('#cqty').value) : null;
      if (await record({ ref: item.ref, op: c.op, qty, target: c.target, reason })) { S.confirm = null; render(); }
      return; }
    case 'selall': { zeroList(campaignEntries()).slice(0, 300).forEach(i => S.sel.add(i.ref)); render(); return; }
    case 'selnone': S.sel.clear(); render(); return;
    case 'assign': case 'unassign': {
      const user = d.act === 'assign' ? $('#to').value : null;
      await ownerCall(() => rpc('assign', { refs: [...S.sel], user }), r => `${r.changed} productos actualizados`);
      S.sel.clear(); await sync({ full: true }); return; }
    case 'zerobatch': S.confirm = { op: 'zerobatch' }; render(); return;
    case 'okzero': { const reason = $('#creason').value.trim(); if (reason.length < 3) { S.err = 'Escribe el motivo'; render(); return; }
      const ents = campaignEntries(); let n = 0;
      for (const ref of S.sel) { const it = S.items.find(i => i.ref === ref);
        if (it && totalFor(ents, ref) === null && !nApart(it)) { await putEntry({ id: uuid(), campaign: S.campaign.id, device: S.device, at: new Date().toISOString(), by: S.me.name, state: 'local', ref, op: 'zero', qty: 0, unit: it.unit, reason }); n++; } }
      S.entries = await allEntries(); S.confirm = null; S.sel.clear(); S.msg = `${n} ceros guardados`; render(); sync(); return; }
    case 'loadreport': { await freshReport(); render(); return; }
    case 'explain': case 'reexplain': {
      if (S.explaining) return;
      const rows = S.report.rows.map(r => ({ ...r, cat: category(r) })).filter(r => ['SHORTAGE', 'SURPLUS'].includes(r.cat));
      const todo = rows.filter(r => d.act === 'reexplain' || !S.explain[r.ref]).map(r => r.ref);
      if (!todo.length) return;
      S.explaining = true; S.err = null;
      try {
        for (let k = 0; k < todo.length; k += 25) {
          S.msg = `Buscando la causa… ${Math.min(k + 25, todo.length)} de ${todo.length}`; render();
          const r = await explainDiffs({ refs: todo.slice(k, k + 25) });
          for (const x of r.items || []) S.explain[x.ref] = x;
        }
        S.msg = 'Listo. Son sugerencias: confírmalas con el papel o recontando.';
      } catch (e) { S.msg = null; S.err = `No se pudo explicar: ${e.message}`; }
      S.explaining = false; render(); return; }
    case 'xlsx': if (!(await freshReport())) return; download(`Prime_Inventory_${S.report.campaign.mode}_${stamp()}.xlsx`, reportWorkbook(S.report, S.explain, await reportThumbs(S.report)), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); return;
    case 'print': if (!(await freshReport())) return; printReport(S.report); return;
    case 'bkey': S.confirm = { op: 'bkey' }; render(); return;
    case 'okbkey': { S.confirm = null; const r = await ownerCall(() => newBackupKey()); if (r?.key) S.bkey = r.key; render(); return; }
    case 'copybkey': { const el = $('#bkey'); el.select(); try { await navigator.clipboard.writeText(el.value); S.msg = 'Clave copiada. Pégala en el script de Drive.'; } catch { S.msg = 'Mantén presionada la clave para copiarla.'; } render(); return; }
    case 'hidebkey': S.bkey = null; S.msg = null; render(); return;
    case 'godiff': S.tab = 'count'; S.filter = 'dif'; S.q = ''; S.open = null; render(); return;
    case 'zohocsv': { if (!(await freshReport())) return;
      const rep = S.report, official = rep.campaign.mode === 'official', date = new Date().toLocaleDateString('en-CA');
      const ref = `${official ? 'PI9' : 'PRUEBA'}-${date.replace(/-/g, '')}-${rep.campaign.id.slice(0, 6).toUpperCase()}`;
      const rows = zohoAdjustmentRows(rep, { date, reference: ref });
      download(`${official ? '' : 'PRUEBA_NO_IMPORTAR_'}Zoho_ajuste_${ref}.csv`, '\ufeff' + zohoAdjustmentCsv(rows), 'text/csv;charset=utf-8');
      S.zexports = [...(S.zexports || []), { campaign: rep.campaign.id, ref, at: new Date().toISOString(), n: rows.length }]; await kvSet('zexports', S.zexports);
      S.msg = `Plantilla descargada: ${rows.length} líneas, referencia ${ref}. Guárdala en Drive y pásala al jefe para revisar antes de importar.`; render(); return; }
    case 'recount': S.confirm = { op: 'recount' }; S.saved = null; render(); setTimeout(() => $('#rqty')?.focus(), 0); return;
    case 'okrecount': {
      const q = Number($('#rqty').value);
      if ($('#rqty').value === '' || !Number.isInteger(q) || q < 0) { S.err = 'Escribe la cantidad entera (0 si no hay)'; render(); return; }
      if (faltaApart(item, q) && S.confirm?.apart !== q) { S.confirm = { op: 'recount', apart: q }; S.err = null; render(); return; }
      const live = linesFor(campaignEntries(), item.ref).filter(l => !l.voided);
      const t0 = Date.now(), at = k => new Date(t0 + k).toISOString(), base = { campaign: S.campaign.id, device: S.device, by: S.me.name, state: 'local', ref: item.ref };
      const batch = [...live.map((l, k) => ({ ...base, id: uuid(), at: at(k), op: 'void', target: l.id, reason: `${RECOUNT}: reemplazado por segundo conteo` })),
        { ...base, id: uuid(), at: at(live.length), op: q ? 'count' : 'zero', qty: q, unit: item.unit, reason: RECOUNT }];
      for (const e of batch) { const pr = checkEntry(e, item); if (pr) { S.err = pr; render(); return; } }
      for (const e of batch) await putEntry(e);
      S.entries = await allEntries(); S.confirm = null; S.err = null; S.saved = item.ref;
      S.liveAt = 0; // el movimiento "antes de contar" depende de la hora del conteo: se vuelve a leer
      S.msg = `Reconteo guardado: el total ahora es ${q} ${item.unit}.`; render(); sync(); return; }
    case 'backup': { const r = await ownerCall(() => rpc('export'));
      if (r) { download(`PI9_respaldo_${stamp()}.json`, JSON.stringify(r), 'application/json'); S.lastBackup = new Date().toISOString(); await kvSet('lastBackup', S.lastBackup);
        S.msg = `Respaldo descargado: ${r.entries.length} registros. Súbelo a Drive.`; render(); } return; }
    case 'listo': { if (pending().length) await sync();
      const d = await ownerCall(() => rpc('listo')); if (!d) return;
      const mv = d.campaign ? await conteoMoves(d.campaign.id) : null;
      S.listo = readiness(d, { online: navigator.onLine, pending: pending().length, updateReady: !!S.updateReady, moves: mv }, fmtTime); render(); return; }
    case 'livehide': S.liveHide = `${S.live?.n}/${S.live?.pend}`; await kvSet('liveHide', S.liveHide); render(); return;
    case 'losthide': S.lostHide = stranded().length; await kvSet('lostHide', S.lostHide); render(); return;
    case 'lostget': { const nm = new Map(S.items.map(i => [i.ref, i.name])), q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      download(`PI9_no_subidos_${S.device}_${stamp()}.csv`, '\ufeff' + [['Producto', 'Ref', 'Tipo', 'Cantidad', 'Unidad', 'Persona', 'Equipo', 'Hora'], ...stranded().map(e => [nm.get(e.ref) || '', e.ref, e.op, e.qty, e.unit, e.by, e.device, e.at])]
        .map(l => l.map(q).join(',')).join('\r\n'), 'text/csv;charset=utf-8'); return; }
    case 'cuhide': S.cuHide = S.cu?.firma; await kvSet('cuHide', S.cuHide); render(); return;
    case 'laterread': await ownerCall(() => rpc('later_read'), r => `${r.changed_since_cut} productos cambiaron en Zoho desde el corte (el corte no cambia)`); return;
    case 'opencamp': { const name = $('#cname').value.trim(); if (!name) { S.err = 'Escribe un nombre'; render(); return; }
      await ownerCall(() => rpc('open', { name, mode: $('#cmode').value }), r => `Campaña abierta: ${r.eligible} productos a contar, ${r.items} en el corte`);
      await sync({ full: true }); return; }
    case 'close': { if ($('#closecode').value.trim() !== S.campaign.id.slice(0, 8)) { S.err = 'El código no coincide'; render(); return; }
      await ownerCall(() => rpc('close', { confirm: S.campaign.id }), () => 'Campaña cerrada'); await sync({ full: true }); return; }
    case 'addmember': await ownerCall(() => rpc('add_member', { email: $('#memail').value.trim(), name: $('#mname').value.trim(), role: 'counter' }), () => 'Acceso concedido'); await loadMembers(); render(); return;
  }
}

document.addEventListener('keydown', ev => {
  if (S.tab !== 'count' || !S.me) return;
  const tag = ev.target.tagName, click = sel => { const b = $(sel); if (b) { ev.preventDefault(); b.click(); } };
  if (ev.key === 'Enter') {
    if (ev.target.id === 'q') { const first = document.querySelector('.list [data-open]'); if (first) { ev.preventDefault(); first.click(); } return; }
    if (S.confirm && ['count', 'zero'].includes(S.confirm.op)) { const i = S.items.find(x => x.ref === S.open); if (S.confirm.op === 'zero' && faltaApart(i, totalFor(campaignEntries(), i?.ref))) return; return click('[data-act=ok]'); }
    if (ev.target.id === 'qty') return click('#addbtn');
    if (ev.target.id === 'rqty') return click('[data-act=okrecount]');
  }
  if (ev.key === 'Escape') { if (S.confirm) return click('[data-act=cancel]'); if (S.open) { S.open = null; S.saved = null; render(); } return; }
  if (ev.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA') { ev.preventDefault(); $('#q')?.focus(); }
});
let wasWide = wide();
window.addEventListener('resize', () => { if (wide() !== wasWide) { wasWide = wide(); render(); } });
window.addEventListener('online', () => sync());
// Aviso si se intenta cerrar la pestaña con conteos que aún no llegan a la central.
window.addEventListener('beforeunload', ev => { if (S.me && pending().length) { ev.preventDefault(); ev.returnValue = ''; } });
window.addEventListener('offline', render);
setInterval(() => { if (pending().length || Date.now() - Date.parse(S.lastSync || 0) > 60000) sync(); }, 15000);
// Actualización automática: busca versión nueva cada 5 min y al volver a la app; se aplica sola cuando es seguro
// (sin conteos pendientes, sin nada escrito y sin confirmación abierta). Los conteos están en IndexedDB y no se pierden.
const safeToReload = () => !pending().length && !S.confirm && !S.syncing &&
  ![...document.querySelectorAll('input,textarea')].some(el => el.type !== 'checkbox' && el.type !== 'search' && el.id !== 'q' && el.value);
function applyUpdate() { if (S.updateReady && safeToReload()) location.reload(); }
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    const check = () => reg.update().catch(() => {});
    check(); setInterval(check, 5 * 60000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had) return; S.updateReady = true; applyUpdate(); if (S.updateReady) render(); });
  setInterval(applyUpdate, 20000);
}

(async () => {
  if (/access_token=|error_code=/.test(location.hash)) { const r = sessionFromLink(location.hash); if (r.error) S.err = r.error; history.replaceState(null, '', location.pathname); }
  await load();
  S.lastBackup = await kvGet('lastBackup');
  S.zexports = (await kvGet('zexports')) || [];
  if (S.me) askPersistent();
  render();
  if (session() && S.me) { await loadMembers(); sync({ full: !S.items.length }); }
})();
