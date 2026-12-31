// Prime Audit · pantallas simples: Hoy, Órdenes, Marcar solo lo que cambió, órdenes en espera, y lo que Audit hizo solo.
// Lo que no se toca salió como dice la factura. Todo se guarda de una sola vez (audit_simple) y con un número único:
// tocar dos veces, o repetir después de quedarse sin internet, guarda una sola marca.
import { hojasMarcadas, pdfDe } from './papel.js';
import { leToca } from './copia.js';
import { agrupa } from './fotos.js';

const BORR = 'audit.borrador.', LISTO = 'audit.listo.';
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16));
export const corto = n => String(n || '').replace(/^INV-/, '');
const RED = 'Sin internet. Lo que marcaste está guardado en este teléfono: cuando vuelva la señal, toca otra vez.';
export const errTxt = e => /failed to fetch|networkerror|load failed|network/i.test(e?.message || '') ? RED : (e?.message || String(e));

export function crear(D) {
  const { $, esc, nn, pl, when, read, rpc, tok, config, abrir, ir, hayIA, lugares, lugar, stock, fotos } = D;
  // Primer ✓ verde de una orden → a Anibal le sale en Pallet como botón. Solo guarda número y hora; no cambia marcas ni conteos.
  const avisadas = new Set();
  const avisaPallet = n => { if (!n || avisadas.has(n)) return; avisadas.add(n); Promise.resolve().then(() => rpc('audit_pallet', { op:'empezar', p:{ number:n } })).catch(() => avisadas.delete(n)); };
  const pinta = h => { $('#r').innerHTML = h; };
  const ico = n => `<i class="ic i-${n}"></i>`;
  const fila = (t, m, o = {}) => `<${o.a ? `button data-ir="${esc(o.a)}"` : 'div'} class="ro">${o.i ? ico(o.i) : ''}<span class="g"><span class="t">${t}</span>${m ? `<span class="m">${m}</span>` : ''}${o.tag || ''}</span>${o.r ?? (o.a ? '<span class="x">›</span>' : '')}</${o.a ? 'button' : 'div'}>`;
  const lista = h => `<div class="lst">${h}</div>`;
  const grupo = (c, t, n, h) => `<h2 class="gt"><span class="pt p${c}"></span>${t}<em>${n}</em></h2>${h}`;
  const falla = t => `<div class="card bad"><div class="t">⚠️ No pude leer: ${esc(t)}</div><div class="m">No significa que no haya nada. Toca Hoy otra vez en un momento.</div></div>`;
  // data-ir="doc:INV-1" abre la factura; "tab:mas" cambia de pantalla.
  const enlaza = (raiz = document) => raiz.querySelectorAll('[data-ir]').forEach(b => b.onclick = () => {
    const [k, ...v] = b.dataset.ir.split(':'), x = v.join(':'); if (k === 'doc') abrir(x); else ir(x);
  });
  const difTxt = v => `${esc(v.name)}: Zoho dice <b>${nn(v.zoho)}</b>, salió <b>${v.salio == null ? '?' : nn(v.salio)}</b>${v.dudoso ? ' ❓' : ''}`;

  async function datos() {
    const [rev, prep, sin, hecho] = await Promise.all([
      rpc('audit_revisar', { op:'lista', p:{} }), rpc('audit_prep', { op:'lista', p:{} }),
      read('despachos', { filtro:'sin_marcar', kind:'inv', q:'' }), rpc('audit_simple', { op:'hecho', p:{ dias:7 } }), lugares(),
    ].map(p => p.then(r => r ?? { error:new Error('sin respuesta') }).catch(e => ({ error:e }))));
    for (const [o, ks] of [[prep, ['por_preparar', 'esperando', 'sin_papel']], [hecho, ['hechas', 'deshechas']]]) if (!o.error) for (const k of ks) o[k] ??= [];
    const hoyEs = t => new Date(t).toLocaleDateString('sv-SE', { timeZone:'America/New_York' }) === new Date().toLocaleDateString('sv-SE', { timeZone:'America/New_York' });
    const nums = new Set((rev.error ? [] : rev).map(x => x.number));
    const conPapel = sin.error ? [] : sin.filter(x => x.fotos && !nums.has(x.number));
    const solas = hecho.error ? [] : hecho.hechas.filter(x => x.sola && x.ultima);
    return { rev, prep, sin, hecho, conPapel, solas, solasHoy:solas.filter(x => hoyEs(x.marked_at)) };
  }
  const filaPrep = x => fila(`${esc(x.party)}${lugar(x.number)}`, `${esc(corto(x.number))} · ${pl(x.lineas, 'producto', 'productos')}${x.cajas != null ? ` · ${nn(x.cajas)} cajas` : ''}`, { a:'doc:' + x.number, tag:x.status === 'draft' ? '<span class="tg z">Draft en Zoho</span>' : '' });
  const filaEspera = x => fila(esc(x.party) + lugar(x.number), `${esc(corto(x.number))} · desde ${when(x.desde)}${x.pendientes?.length ? ` · ${x.parcial ? 'se manda después' : 'falta'}: ${x.pendientes.map(f => esc(f.name)).join(', ')}` : ' · anota qué producto esperas'}`, { a:'doc:' + x.number });
  const filaPapel = x => fila(esc(x.party) + lugar(x.number), esc(corto(x.number)), { a:'doc:' + x.number });
  const revCard = x => { const facil = x.diffs.length <= 2; return facil
    ? `<div class="card"><div class="t">${esc(x.party)} · ${esc(corto(x.number))}${lugar(x.number)}</div><div class="m">${x.reemplaza?.length ? 'El jefe la borró y la hizo de nuevo. ' : ''}${x.diffs.map(difTxt).join('<br>')}</div>
        <button class="sb go2" data-ir="doc:${esc(x.number)}" style="width:100%;margin-top:10px">Ver y decidir</button></div>`
    : lista(fila(`${esc(x.party)} · ${esc(corto(x.number))}${lugar(x.number)}`, `${x.reemplaza?.length ? 'El jefe la hizo de nuevo · ' : ''}${x.diffs.length} productos no cuadran${x.diffs.some(v => v.dudoso) ? ' · hay dudas ❓' : ''}`, { a:'doc:' + x.number })); };

  async function hoy(extra) {
    const d = await datos(), g = [];
    if (!$('#r')) return;
    stock.pendientes();
    const n = d.rev.error ? '?' : d.rev.length;
    g.push(d.rev.error ? falla('facturas para revisar') : grupo(1, 'Para revisar', n, n ? d.rev.map(revCard).join('') : '<p class="help">✅ Nada para revisar.</p>'));
    if (d.prep.error) g.push(falla('órdenes por preparar y en espera'));
    else {
      if (d.prep.por_preparar.length) g.push(grupo(2, 'Por preparar', d.prep.por_preparar.length, lista(d.prep.por_preparar.map(filaPrep).join(''))));
      const r = [];
      if (d.prep.esperando.length) r.push(fila('<span class="pt p3"></span>Esperando mercancía', '', { a:'tab:lista', r:`<b class="q">${d.prep.esperando.length}</b><span class="x">›</span>` }));
      if (d.conPapel.length) r.push(fila('<span class="pt p4"></span>Con papel, sin marcar', '', { a:'tab:lista', r:`<b class="q">${d.conPapel.length}</b><span class="x">›</span>` }));
      if (d.prep.sin_papel.length) r.push(fila('<span class="pt p4"></span>Falta el papel', '', { a:'tab:lista', r:`<b class="q">${d.prep.sin_papel.length}</b><span class="x">›</span>` }));
      if (!d.hecho.error) r.push(fila('<span class="pt p5"></span>Hecho solo hoy', '', { a:'tab:hecho', r:`<b class="q">${d.solasHoy.length}</b><span class="x">›</span>` }));
      g.push(`<div style="height:12px"></div><div class="lst" id="pasos">${r.join('')}</div>`);
    }
    if (d.hecho.error) g.push(falla('lo que Audit hizo solo'));
    if (d.sin.error) g.push(falla('facturas sin marcar'));
    pinta(`<div class="stop"><b>${n}</b><div><div class="a">${n === 1 ? 'factura te necesita' : 'facturas te necesitan'}</div><div class="s">${n === 0 ? 'Nada por decidir.' : n === '?' ? 'No pude leerlas.' : 'Lo demás se hace solo.'}</div></div></div>
      <div id="avisos">${extra || ''}</div><div id="truck"></div>${g.join('')}`);
    D.truck.hoy($('#truck')); enlaza($('#r')); faltaStock($('#pasos'));
  }

  // Es la cuenta más larga: se pide cuando Hoy ya está en la pantalla, y sus dos filas entran al final de la lista.
  async function faltaStock(el) {
    const st = el && await rpc('audit_stock', { op:'resumen', p:{} }).catch(() => null); if (!st || !el.isConnected) return;
    const h = [st.no_llego && fila('<span class="pt p3"></span>En Zoho pero no ha llegado', st.dias >= 3 ? `La más vieja lleva ${st.dias} días` : '', { a:'tab:llegadas', r:`<b class="q">${st.no_llego}</b><span class="x">›</span>` }),
      st.por_contar && fila('<span class="pt p4"></span>Productos para contar', '', { a:'tab:contar', r:`<b class="q">${st.por_contar}</b><span class="x">›</span>` })].filter(Boolean).join('');
    if (h) { el.insertAdjacentHTML('beforeend', h); enlaza(el); }
  }

  async function ordenes() {
    $('#m').innerHTML = `<div class="chips"><button class="chip on">Ventas</button><button class="chip" data-ir="tab:llegadas">Compras (P.O.)</button></div><div id="lz"></div><div id="r">Cargando…</div>`;
    enlaza($('#m')); D.leer($('#lz'), pintaOrdenes);
    return pintaOrdenes();
  }
  async function pintaOrdenes() {
    const [d, so, ped] = await Promise.all([datos(), rpc('audit_ordenes', { op:'estado', p:{} }).catch(() => null), D.pedidos.datos()]);
    if (!$('#r') || document.body.dataset.t !== 'lista') return;
    const g = [D.pedidos.grupo(ped)];
    g.push(d.rev.error ? falla('facturas para revisar') : grupo(1, 'Para revisar', d.rev.length, d.rev.length ? lista(d.rev.map(x => fila(esc(x.party) + lugar(x.number), `${esc(corto(x.number))} · ${pl(x.diffs.length, 'producto no cuadra', 'productos no cuadran')}`, { a:'doc:' + x.number })).join('')) : '<p class="help">✅ Nada.</p>'));
    if (d.prep.error) g.push(falla('por preparar y en espera'));
    else {
      g.push(grupo(2, 'Por preparar', d.prep.por_preparar.length, d.prep.por_preparar.length ? lista(d.prep.por_preparar.map(filaPrep).join('')) : '<p class="help">Nada por preparar.</p>'));
      g.push(grupo(3, 'Esperando mercancía', d.prep.esperando.length, d.prep.esperando.length ? lista(d.prep.esperando.map(filaEspera).join('')) : '<p class="help">Ninguna en espera.</p>'));
      if (d.conPapel.length) g.push(grupo(4, 'Con papel, sin marcar', d.conPapel.length, lista(d.conPapel.map(filaPapel).join('')) + `<p class="help">${hayIA ? 'Audit lee los papeles nuevos solo, en unos minutos. Si no puede, márcala tú.' : ''}</p>`));
      if (d.prep.sin_papel.length) g.push(grupo(4, 'Falta el papel', d.prep.sin_papel.length, lista(d.prep.sin_papel.map(filaPapel).join('') + fila('Marcar varias de una vez', 'Elige las que salieron completas', { a:'tab:despachos' }))));
    }
    if (so) g.push(grupo(3, 'Sin factura todavía', so.ordenes ?? '', lista(fila('Sales Orders y facturas en Draft', 'Zoho todavía no bajó ese stock', { a:'tab:ordenes' }))));
    g.push(grupo(5, 'Completas', '', lista(fila('Ver todas las facturas', 'Últimos 14 días', { a:'tab:todas' }))));
    pinta(g.join('')); enlaza($('#r')); D.pedidos.engancha();
  }

  function mas() {
    const L = [['clipboard-list', 'Informe semanal', 'Qué corregir en Zoho, y el ajuste', 'reporte'], ['book-open-text', 'Lo que Audit hizo solo', 'Con el porqué y Deshacer', 'hecho'],
      ['package', 'Conteo oficial', 'Preguntas del conteo y lo que Zoho movió', 'conteo'], ['square-check', '¿Zoho quedó igual al conteo?', '', 'cuadre'],
      ['file-pen-line', 'Órdenes sin factura', 'Sales Orders y facturas en Draft', 'ordenes'], ['circle-plus', 'Agregados a mano', 'Falta que el jefe los ponga en Zoho', 'agregados'],
      ['package', 'Productos para contar', 'Los que no cuadraron al preparar una orden', 'contar'], ['folder-open', 'Casos', '', 'casos'], ['bell', 'Guardián de Zoho', 'Lo raro que hizo el jefe en Zoho', 'guardian'],
      ['eye-off', 'Productos ocultos', '', 'ocultos'], ['credit-card', 'Crédito de la IA', 'Cuánto queda y recargar', 'credito']];
    $('#m').innerHTML = `${lista(L.map(([i, t, m, a]) => fila(t, m, { i, a:'tab:' + a, r:`<b class="q" data-cu="${a}"></b><span class="x">›</span>` })).join(''))}`;
    enlaza($('#m'));
    // Cuántos hay pendientes en cada una. Si no se puede leer, no sale el número.
    const cu = (a, n) => { const e = $(`[data-cu="${a}"]`); if (e && Number(n)) e.textContent = n; };
    rpc('audit_extras', { op:'pendientes', p:{} }).then(x => cu('agregados', x?.n)).catch(() => {});
    rpc('audit_ordenes', { op:'estado', p:{} }).then(x => cu('ordenes', x?.ordenes)).catch(() => {});
    read('estado').then(x => cu('casos', x?.casos_abiertos)).catch(() => {});
  }

  // ---- Lo que Audit hizo solo (y tus marcas), con Deshacer ----
  async function hecho() {
    $('#m').innerHTML = '<div id="r">Cargando…</div>';
    let vista = 'solas';
    const go = async (msg = '') => {
      let h; try { [h] = await Promise.all([rpc('audit_simple', { op:'hecho', p:{ dias:14 } }), lugares()]); } catch (e) { pinta(`<p class="err">${esc(errTxt(e))}</p>`); return; }
      if (!$('#r')) return;
      const X = h.hechas.filter(x => vista === 'solas' ? x.sola : !x.sola);
      const card = x => `<div class="card"><button class="link t" data-ir="doc:${esc(x.number)}">${esc(x.party || '')} · ${esc(corto(x.number))}${lugar(x.number)}</button><br>
        <span class="tg ${x.estado === 'completo' ? 'g' : 'y'}">${x.estado === 'completo' ? 'Completa' : x.estado === 'falto' ? 'Con diferencias' : 'Con cambio'}</span><span class="tg">${when(x.marked_at)}</span>
        <div class="m" style="margin-top:6px"><b>Por qué:</b> ${x.sola ? `${pl(x.productos, 'producto igual', 'productos iguales')} en Zoho y en lo que ya sabíamos. ${esc(x.nota.replace(/ \(Audit lo revisó solo\)$/, ''))}.` : x.de_orden ? 'Pasó sola desde tu marca en la orden.' : 'La marcaste tú.'}
        ${x.cambios.map(c => `<br>• ${esc(c.name)}: pide ${nn(c.facturado)}, salió <b>${nn(c.salio)}</b>${c.cambio_por ? ` · en su lugar ${esc(c.cambio_por)} ${nn(c.cambio_qty)}` : ''}`).join('')}${(x.bayonne || []).map(b => `<br>• ${esc(b.name)}: <b>${nn(b.qty)}</b> de Bayonne`).join('')}</div>
        ${x.ultima ? `<div class="two"><button class="sb sm" data-ir="doc:${esc(x.number)}">Ver la factura</button><button class="sb sm" data-des="${x.id}" data-doc="${esc(x.doc_id)}">Deshacer</button></div>` : '<div class="m">Después hay otra marca más nueva.</div>'}</div>`;
      pinta(`${msg}<div class="chips"><button class="chip ${vista === 'solas' ? 'on' : ''}" data-v="solas">Audit solo</button><button class="chip ${vista === 'mias' ? 'on' : ''}" data-v="mias">Las tuyas</button></div>
        ${X.length ? X.map(card).join('') : '<p class="help">Nada en los últimos 14 días.</p>'}
        ${h.deshechas.length ? `<h2 class="gt">Deshechas<em>${h.deshechas.length}</em></h2>${lista(h.deshechas.map(u => fila(esc(corto(u.number)), `Deshecha ${when(u.at)}`, { a:'doc:' + u.number })).join(''))}` : ''}`);
      enlaza($('#r'));
      document.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { vista = b.dataset.v; go(); });
      document.querySelectorAll('[data-des]').forEach(b => { const req = uuid(); b.onclick = () => confirma(b, async () => { await rpc('audit_simple', { op:'deshacer', p:{ req, doc_id:b.dataset.doc, id:Number(b.dataset.des) } });
        await go('<p class="help pos">✓ Deshecha. La factura vuelve a quedar sin marcar, o con la marca anterior.</p>'); }); });
    };
    go();
  }
  // Deshacer (y lo que no se deshace fácil) pide un segundo toque en el mismo botón.
  function confirma(b, fn) {
    if (!b.dataset.seg) { b.dataset.seg = b.textContent; b.textContent = '¿Seguro? Toca otra vez'; b.classList.add('go2'); setTimeout(() => { if (b.isConnected && b.dataset.seg && !b.disabled) { b.textContent = b.dataset.seg; delete b.dataset.seg; b.classList.remove('go2'); } }, 5000); return; }
    b.disabled = true; b.textContent = 'Un momento…';
    fn().catch(e => { b.disabled = false; b.textContent = b.dataset.seg; delete b.dataset.seg; b.classList.remove('go2'); b.parentElement.querySelectorAll('.err').forEach(z => z.remove()); b.insertAdjacentHTML('afterend', `<p class="err">${esc(errTxt(e))}</p>`); });
  }

  // ---- Sales Order sin factura: se prepara con la misma pantalla que la factura ----
  // Lo que Zoho dice de la orden en este momento: Map item → cajas pendientes (en el orden del papel). null si no contestó.
  async function soViva(o) {
    try {
      const r = await fetch(`${config.url}/functions/v1/audit-zoho-pdf`, { method:'POST', headers:{ apikey:config.key, 'Content-Type':'application/json', Authorization:`Bearer ${await tok()}` }, body:JSON.stringify({ so_id:o.so_id, number:o.number }), signal:AbortSignal.timeout(12000) });
      if (!r.ok) return null;
      const Z = JSON.parse(r.headers.get('x-lineas') || '[]'), M = new Map(); r.body?.cancel().catch(() => {});
      for (const [id, q, inv] of Z) if (id && q > inv) M.set(id, +((M.get(id) || 0) + q - inv).toFixed(3));
      return M.size ? M : null;
    } catch { return null; }
  }
  const soLee = async number => { const o = (await rpc('audit_ordenes', { op:'lista', p:{ q:number } })).find(y => y.number === number);
    if (!o) throw new Error('Esta orden ya no está pendiente. Si el jefe ya hizo la factura, prepárala desde Órdenes.'); return o; };
  const soCaj = o => new Map(o.lineas.filter(l => l.item_id).map(l => [l.item_id, Number(l.qty)]));
  const mismas = (a, b) => a.size === b.size && [...a].every(([i, q]) => b.get(i) === q);
  const soExtras = async number => (await rpc('audit_extras', { op:'lista', p:{ number } })).filter(e => e.kind === 'so' && e.number === number);
  const SO_CAMBIO = 'El jefe cambió esta orden en Zoho hace poco y Audit todavía no leyó el cambio. Puede tardar hasta 30 minutos.';
  // Guarda la marca y lo agregado. Repetirlo no duplica nada: compara con lo que ya está guardado.
  async function soGuarda({ o, base, lineas, quiere, vistos, igual }) {
    const [n, viva, ya] = await Promise.all([soLee(o.number), soViva(o), soExtras(o.number)]);
    if (!mismas(soCaj(n), soCaj(o))) throw Object.assign(new Error('cambió'), { recarga:true });
    if ((n.marca?.id ?? null) !== base) throw Object.assign(new Error('otra marca'), { recarga:true });
    if (viva && !igual && !mismas(viva, soCaj(o))) throw Object.assign(new Error(`${SO_CAMBIO} No guardé nada. Lo que marcaste sigue en este teléfono.`), { vieja:true });
    const C = new Map(); for (const e of ya) C.set(e.item_id, [...(C.get(e.item_id) || []), e]);
    for (const [i, es] of C) { const q = es.reduce((a, e) => a + Number(e.qty), 0), w = quiere.get(i);
      if (w && q === w.qty) { quiere.delete(i); continue; }
      for (const e of es) if (w || vistos.includes(e.id)) await rpc('audit_extras', { op:'quitar', p:{ id:e.id } }); }
    for (const [i, w] of quiere) await rpc('audit_extras', { op:'agregar', p:{ kind:'so', number:o.number, item_id:i, qty:w.qty, nota:w.nota || '' } });
    return rpc('audit_ordenes', { op:'marcar', p:{ so_id:o.so_id, lineas, nota:o.marca?.nota || '' } });
  }

  // ---- Marcar solo lo que cambió ----
  // previo: valores que vienen de «Modificar» { item_id: salio }.
  async function marcar(number, { previo, fuera, dudas, paso } = {}) {
    $('#m').innerHTML = '<div id="r">Cargando…</div>';
    let x, v, p, o, exSO = [], aviso = '';
    const so = /^SO-/i.test(number), LA = so ? 'La orden' : 'La factura', la = so ? 'la orden' : 'la factura';
    try {
      if (so) {
        pinta('<p class="help">Leyendo la orden en Zoho…</p>');
        [o, exSO] = await Promise.all([soLee(number), soExtras(number), lugares()]);
        const viva = await soViva(o), orden = viva ? [...viva.keys()] : [], lug = l => { const i = orden.indexOf(l.item_id); return i < 0 ? 999 : i; };
        if (viva && !mismas(viva, soCaj(o)) && paso !== 'vieja') {
          if (!$('#r')) return;
          pinta(`<div class="card bad"><div class="t">${esc(o.number)} cambió en Zoho</div><div class="m">${SO_CAMBIO} Es mejor esperar, para no preparar con la lista vieja.</div><button class="sb go2 big" id="ot">Probar otra vez</button><button class="sb big" id="vj">Ver la lista vieja</button></div>`);
          $('#ot').onclick = () => marcar(number); $('#vj').onclick = () => marcar(number, { paso:'vieja' }); return;
        }
        const raras = o.lineas.filter(l => !l.item_id);
        aviso = `${paso === 'vieja' ? `<div class="warnbox" style="margin-bottom:12px">⚠️ Esta es la <b>lista vieja</b>. El jefe la cambió en Zoho.</div>` : ''}${viva ? '' : '<div class="warnbox" style="margin-bottom:12px">⚠️ No pude confirmar con Zoho que esta lista es la última. Compárala con el jefe si tienes dudas.</div>'}${raras.length ? `<div class="warnbox" style="margin-bottom:12px">⚠️ Audit no conoce este producto y no se puede marcar: <b>${raras.map(l => esc(l.name)).join(', ')}</b>.</div>` : ''}`;
        x = { doc:{ doc_id:o.so_id, number:o.number, party:o.customer || '', refs:o.reference, status:o.status, zoho_modified:JSON.stringify([...soCaj(o)].sort()) }, despacho:o.marca,
          lineas:o.lineas.filter(l => l.item_id).sort((a, b) => lug(a) - lug(b)) };
        v = { extras:[], directo:{} }; p = { liberado_at:true };
      } else {
      x = await read('documento', { q:number, kind:'inv' }); if (!x?.doc) throw new Error('No encontré esa factura.');
      [v, p] = await Promise.all([rpc('audit_simple', { op:'ver', p:{ doc_id:x.doc.doc_id } }), rpc('audit_prep', { op:'ver', p:{ doc_id:x.doc.doc_id } }), lugares()]);
      }
    } catch (e) { if ($('#r')) pinta(`<p class="err">${esc(errTxt(e))}</p>`); return; }
    const d = x.doc, L = x.lineas, K = BORR + d.doc_id, base = x.despacho?.id ?? null, por = Object.fromEntries(L.map(l => [l.item_id, l]));
    const enEspera = p?.pendiente === 'esperando';
    const corrige = enEspera && !paso; // orden en espera: cambiar cuántas cajas hay preparadas y dejarla otra vez en espera
    if (!$('#r')) return;
    if (!L.length) { pinta('<p class="err">Audit todavía no leyó los productos. Prueba en unos minutos.</p>'); return; }
    // S.c[item] = { t:'no'|'cant'|'cambio'|'falta'|'bay', salio, ci, cn, cq, espera, bay }   bay = cajas que se trajeron de Bayonne
    let S = { c:{}, ex:[], dir:{}, req:uuid() };
    const deLineas = lin => { for (const y of lin || []) { const l = por[y.item_id]; if (!l && !y.extra) continue; const s = Number(y.salio);
      if (y.extra) S.ex.push({ item_id:y.item_id, name:y.name, qty:Number(y.qty) });
      else if (y.cambio_item_id) S.c[l.item_id] = { t:'cambio', salio:s, ci:y.cambio_item_id, cn:y.cambio_por, cq:Number(y.cambio_qty) };
      else if (s !== Number(l.qty)) S.c[l.item_id] = { t:s === 0 ? 'no' : 'cant', salio:s }; } };
    const deBayonne = () => { for (const [i, q] of Object.entries(v.bayonne || {})) { const l = por[i], c = S.c[i], b = Number(q); if (!l || c?.t === 'cambio' || c?.t === 'falta') continue;
      const s = c ? c.salio : Number(l.qty); if (s >= b) S.c[i] = { t:'bay', salio:s, bay:b }; } };
    let borr = null; try { borr = JSON.parse(localStorage.getItem(K)); } catch { /* sin borrador */ }
    let nota = '';
    if (previo) for (const [i, s] of Object.entries(previo)) { if (por[i] && Number(s) !== Number(por[i].qty)) S.c[i] = { t:Number(s) === 0 ? 'no' : 'cant', salio:Number(s) }; }
    if (previo) { S.ex = (fuera || []).filter(f => f.qty > 0); deBayonne(); }
    else if (borr && borr.v === d.zoho_modified && borr.base === base) { S = borr.S; nota = corrige ? 'Aquí están tus cambios. Todavía no se guardaron.' : 'Seguimos donde te quedaste.';
      // En espera, menos cajas de un producto que falta = falta más. Si no, esa falta se perdería al guardar.
      if (corrige) for (const f of p.lineas || []) { const l = por[f.item_id], c = S.c[f.item_id]; if (l && ['no', 'cant'].includes(c?.t) && c.salio < Number(l.qty)) S.c[f.item_id] = { t:'falta', espera:+(Number(l.qty) - c.salio).toFixed(3), salio:c.salio }; } }
    else { deLineas(enEspera && p.preparado?.length ? p.preparado : x.despacho?.lineas);
      if (enEspera) for (const f of p.lineas || []) if (por[f.item_id]) { const q = Number(f.qty_pendiente); S.c[f.item_id] = { t:'falta', espera:q, salio:Number(por[f.item_id].qty) - q }; }
      deBayonne();
      if (borr) { nota = 'La factura cambió desde que la empezaste: revisa tus marcas.'; localStorage.removeItem(K); } }
    // ✓ por producto, para preparar la orden sin papel. Es solo una ayuda en este teléfono: no cambia lo que se guarda.
    // Guarda la cantidad: si el jefe la cambia, ese ✓ ya no vale. Sigue ahí aunque la orden quede en espera.
    const KL = LISTO + d.doc_id; let P = {}; try { P = JSON.parse(localStorage.getItem(KL)) || {}; } catch { /* sin guardar */ }
    if (so) {
      // Lo agregado a mano que ya está guardado se ve aquí. Si es un producto de la orden, son cajas de más.
      const sigue = borr && borr.base === base, vis = sigue ? borr.S.vistos || [] : [], nuevos = exSO.filter(e => !vis.includes(e.id)), ids = exSO.map(e => e.id), tiene = new Set((sigue ? borr.S.ex : []).map(e => e.item_id));
      const pone = () => { for (const e of nuevos) { const l = por[e.item_id], q = Number(e.qty);
        if (l) { const s = S.c[l.item_id] ? S.c[l.item_id].salio : Number(l.qty); if (sigue && s > Number(l.qty)) continue; if (s + q === Number(l.qty)) delete S.c[l.item_id]; else S.c[l.item_id] = { t:'cant', salio:+(s + q).toFixed(3) }; }
        else if (!tiene.has(e.item_id)) { const y = S.ex.find(z => z.item_id === e.item_id); if (y) y.qty += q; else S.ex.push({ item_id:e.item_id, name:e.name, qty:q }); } } };
      // Qué cambió el jefe desde la lista con la que se empezó (o desde la marca guardada).
      const compara = (antes, nom) => { const hoy = soCaj(o), dif = [];
        for (const [i, q] of antes) if (hoy.get(i) !== q) dif.push(`${esc(nom[i] || 'Un producto')}: ${hoy.has(i) ? `pedía ${nn(q)}, ahora <b>${nn(hoy.get(i))}</b>` : '<b>ya no está</b>'}`);
        for (const [i, q] of hoy) if (!antes.has(i)) dif.push(`${esc(por[i].name)}: <b>nuevo, ${nn(q)}</b>`);
        if (dif.length) { aviso += `<div class="warnbox" style="margin-bottom:12px">⚠️ <b>El jefe cambió la orden en Zoho.</b> Revisa:<br>${dif.join('<br>')}</div>`; nota = ''; } };
      if (sigue) {
        if (borr.v !== d.zoho_modified) { // cambió mientras la preparaba: conserva lo de los productos que siguen igual
          const antes = new Map(JSON.parse(borr.v)), hoy = soCaj(o);
          S = { ...borr.S, c:Object.fromEntries(Object.entries(borr.S.c).filter(([i]) => antes.get(i) === hoy.get(i))), ex:borr.S.ex.filter(e => !por[e.item_id]) };
          compara(antes, borr.nom || {});
        }
        if (!Object.keys(S.c).length && !S.ex.length && !Object.keys(P).length) nota = '';
      } else {
        if (o.marca) compara(new Map(o.marca.lineas.map(l => [l.item_id, Number(l.pedido)])), Object.fromEntries(o.marca.lineas.map(l => [l.item_id, l.name])));
        if (borr) nota = 'La orden tiene una marca más nueva. Empezamos desde esa.';
      }
      pone();
      S.vistos = ids;
    }
    const guarda = () => { S.req = uuid(); try { localStorage.setItem(K, JSON.stringify({ v:d.zoho_modified, base, S, ...(so ? { nom:Object.fromEntries(L.map(l => [l.item_id, l.name])) } : {}) })); } catch { /* sin espacio */ } };
    const olvida = () => localStorage.removeItem(K);
    if (so) guarda(); // recuerda la lista con la que empezó, para poder decir qué cambió
    const guardaP = () => { try { localStorage.setItem(KL, JSON.stringify(P)); } catch { /* sin espacio */ } };
    const listo = l => P[l.item_id] === Number(l.qty), usaP = () => L.some(listo);
    const marcaP = (l, si) => { if (si) P[l.item_id] = Number(l.qty); else delete P[l.item_id]; guardaP(); if (si && !so) avisaPallet(d.number); };
    // Aviso de stock: nuestro número (contado + llegó − salió), no el de Zoho. Solo avisa: nunca impide guardar.
    let ST = {};
    const mide = ids => stock.lee(d.number, ids.filter(i => i && !(i in ST))).then(z => { Object.assign(ST, z); return z; });
    const alSt = (item, name, pedido, salio) => stock.revisa(ST[item], { item_id:item, name, pedido, salio });
    const casoL = l => { const c = S.c[l.item_id]; if (S.dir[l.item_id] === 'si') return null;
      return alSt(l.item_id, l.name, Number(l.qty), +((c ? c.salio : Number(l.qty)) - (c?.bay || 0)).toFixed(3)); };
    const casoEx = (i, n, q) => alSt(i, n, null, q); // agregado, o mandado en lugar de otro
    const otrosEx = () => [...S.ex.map(e => [e.item_id, e.name, Number(e.qty)]), ...cambios().filter(l => S.c[l.item_id].t === 'cambio').map(l => { const c = S.c[l.item_id]; return [c.ci, c.cn, Number(c.cq)]; })].filter(e => !por[e[0]]);
    const casos = () => [...L.map(casoL), ...otrosEx().map(e => casoEx(...e))].filter(Boolean);
    const pintaSt = () => document.querySelectorAll('#r [data-st]').forEach(e => { const l = por[e.dataset.st]; if (l) e.innerHTML = avisoL(l); });
    const linea = c => c ? `<span class="m st-av">⚠️ ${c.txt}</span>` : '';
    const avisoL = l => { const c = S.c[l.item_id]; return c || listo(l) ? linea(casoL(l)) + (c?.t === 'cambio' && !por[c.ci] ? linea(casoEx(c.ci, c.cn, Number(c.cq))) : '') : ''; };
    const cuenta = () => { const n = L.filter(l => S.c[l.item_id] ? S.c[l.item_id].t !== 'falta' : listo(l)).length; return n === L.length ? `✅ Los ${n} productos están listos.` : `Listos: <b>${n} de ${L.length}</b>`; };
    const cajas = L.reduce((a, l) => a + Number(l.qty), 0);
    const cab = `<div class="card"><div class="t" style="font-size:20px">${esc(d.party)}${lugar(d.number)}</div><div class="m">${esc(d.number)}${d.refs ? ` · ${esc(d.refs)}` : ''} · ${pl(L.length, 'producto', 'productos')} · ${nn(cajas)} cajas</div>${d.status === 'draft' ? '<span class="tg z">Draft en Zoho</span>' : ''}</div>`;
    const duda = so ? aviso : dudas?.length ? `<div class="warnbox" style="margin-bottom:12px">❓ Audit no está seguro de: <b>${dudas.map(esc).join(', ')}</b>. Mira el papel y corrige la cantidad si hace falta.</div>` : '';
    const txt = (l, c) => c.t === 'cambio' ? `Salió <b>${nn(c.salio)}</b> · se mandó <b>${esc(c.cn)} ${nn(c.cq)}</b>` : c.t === 'falta' ? `${corrige ? `Preparado <b>${nn(c.salio)}</b> de ${nn(l.qty)} · falta` : 'Falta por llegar'} <b>${nn(c.espera)}</b>` : c.t === 'bay' ? `${c.salio === Number(l.qty) ? '' : `${LA} pide ${nn(l.qty)} · `}Salió <b>${nn(c.salio)}</b> · <b>${nn(c.bay)}</b> de Bayonne` : `${LA} pide ${nn(l.qty)} · Salió <b>${nn(c.salio)}</b>`;
    const cambios = () => L.filter(l => S.c[l.item_id]);
    const faltan = () => L.filter(l => S.c[l.item_id]?.t === 'falta');

    // Charcoal primero y grupos con línea. Se decide una vez al abrir, para que la lista no se mueva mientras prepara.
    let GR = null;
    function pasoLista() {
      GR ||= agrupa(L, fotos.esCarbon);
      const n = cambios().length + S.ex.length;
      pinta(`${cab}${duda}${nota ? `<p class="help pos">${nota}</p>` : ''}<p class="help" style="font-size:15px">${corrige ? 'Toca el producto que cambió y escribe cuántas cajas tienes ahora. Después toca <b>Guardar</b>, abajo.' : 'Toca el <b>✓</b> cuando lo pongas en la pallet. Si algo es distinto, toca el nombre.'}</p><p class="help pos" id="cta">${usaP() ? cuenta() : ''}</p>
        ${L.length > 12 ? '<input id="mq" type="search" placeholder="Buscar producto o número" style="width:100%;margin-bottom:10px">' : ''}
        ${lista(GR.map(g => `<div class="gh${g.carbon ? ' car' : ''}"><span>${g.carbon ? 'CHARCOAL · va primero' : esc(g.k)}</span><span>${pl(+g.L.reduce((a, { l }) => a + Number(l.qty), 0).toFixed(2), 'caja', 'cajas')}</span></div>` + g.L.map(({ l, n:num }) => { const c = S.c[l.item_id]; return `<div class="ro ck ${c ? 'cam2' : listo(l) ? 'puesto' : ''}" data-b="${esc(`${num} ${l.name} ${l.sku || ''}`.toLowerCase())}"><button class="tick ${c || listo(l) ? 'si' : ''}" data-ok="${esc(l.item_id)}" aria-pressed="${!!c || listo(l)}" aria-label="Cantidad correcta: ${esc(l.name)}"><span>${c?.t === 'falta' ? '…' : '✓'}</span></button>${fotos.hueco(l.item_id, l.name, true)}<button class="ab" data-it="${esc(l.item_id)}"><span class="g"><span class="t">${num} · ${esc(l.name)}</span>${c ? `<span class="m">${txt(l, c)}</span>` : so ? `<span class="m">Pidió ${nn(l.qty)}</span>` : ''}<span data-st="${esc(l.item_id)}">${avisoL(l)}</span></span><b class="q">${nn(c ? c.salio : l.qty)}</b><span class="x">›</span></button></div>`; }).join('')).join(''))}
        ${S.ex.length ? `<h2 class="gt">También salió<em>${S.ex.length}</em></h2>${lista(S.ex.map((e, i) => `<div class="ro">${fotos.hueco(e.item_id, e.name, true)}<span class="g"><span class="t">${esc(e.name)}</span><span class="m">No está en ${la}</span>${por[e.item_id] ? '' : linea(casoEx(e.item_id, e.name, Number(e.qty)))}</span><b class="q">${nn(e.qty)}</b><button class="link" data-xq="${i}">Quitar</button></div>`).join(''))}` : ''}
        <p style="margin:14px 2px"><button class="link" id="mas1">➕ Salió un producto que no está en ${la}</button></p>
        <div style="height:80px"></div><button class="fijo" id="listo">${corrige && faltan().length ? 'Guardar y dejar en espera' : n ? `Seguir · ${pl(n, 'cambio', 'cambios')}` : 'Listo · todo salió como dice'}</button>`);
      nota = ''; fotos.pinta($('#r'));
      const busca = $('#mq'); if (busca) busca.oninput = () => { const w = busca.value.toLowerCase().split(/\s+/).filter(Boolean); document.querySelectorAll('#r [data-b]').forEach(b => { b.hidden = !w.every(z => b.dataset.b.includes(z)); });
        document.querySelectorAll('#r .gh').forEach(h => { let e = h.nextElementSibling, hay = false; while (e && !e.classList.contains('gh')) { hay ||= !e.hidden; e = e.nextElementSibling; } h.hidden = !hay; }); };
      document.querySelectorAll('[data-it]').forEach(b => b.onclick = () => hoja(por[b.dataset.it]));
      document.querySelectorAll('[data-ok]').forEach(b => b.onclick = () => { const l = por[b.dataset.ok]; if (S.c[l.item_id]) return hoja(l);
        const si = !listo(l); marcaP(l, si); b.classList.toggle('si', si); b.parentElement.classList.toggle('puesto', si); b.setAttribute('aria-pressed', si); const e = b.parentElement.querySelector('[data-st]'); e.innerHTML = avisoL(l); $('#cta').innerHTML = usaP() ? cuenta() : ''; });
      document.querySelectorAll('[data-xq]').forEach(b => b.onclick = () => { S.ex.splice(+b.dataset.xq, 1); guarda(); pasoLista(); });
      $('#mas1').onclick = () => agrega(); $('#listo').onclick = () => { pasoFinal(); scrollTo(0, 0); if (corrige) $('#espera')?.click(); };
    }
    // Hoja de abajo: qué pasó con ese producto.
    const cierra = () => { $('#velo')?.remove(); $('#hoja')?.remove(); };
    const abreHoja = h => { cierra(); $('#m').insertAdjacentHTML('beforeend', `<div class="velo" id="velo"></div><div class="hoja" id="hoja" role="dialog" aria-modal="true">${h}<div class="m" id="hst"></div><button class="link" id="hno" style="display:block;margin:14px auto 0">Cancelar</button></div>`); $('#velo').onclick = $('#hno').onclick = cierra; fotos.pinta($('#hoja')); };
    const pon = (l, c) => { const y = document.scrollingElement.scrollTop; if (c) S.c[l.item_id] = c; else delete S.c[l.item_id]; delete S.dir[l.item_id]; S.bien = false; guarda(); cierra(); pasoLista(); scrollTo(0, y); if (c?.ci) mide([c.ci]).then(pintaSt); };
    const numero = (id, val, max) => `<div class="qty"><button class="sb" data-q="-1">−</button><input id="${id}" type="number" inputmode="decimal" min="0" ${max != null ? `max="${max}"` : ''} step="any" value="${val}" aria-label="Cajas"><button class="sb" data-q="1">+</button></div>`;
    const conNumero = () => document.querySelectorAll('#hoja .qty').forEach(q => { const i = q.querySelector('input'); q.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { i.value = Math.max(0, +(Number(i.value || 0) + Number(b.dataset.q)).toFixed(3)); i.dispatchEvent(new Event('input')); }); });
    const lee = id => { const s = $('#' + id).value; const n = Number(s); return s === '' || !Number.isFinite(n) || n < 0 ? null : n; };
    const mal = t => { $('#hst').innerHTML = `<span class="err">${t}</span>`; };
    function hoja(l) {
      const c = S.c[l.item_id], tit = `<div class="hti">${fotos.hueco(l.item_id, l.name, true)}<div><div class="t" style="font-size:19px;font-weight:750">${esc(l.name)}</div><div class="m">${LA} pide ${nn(l.qty)}</div></div></div>`;
      if (corrige) {
        abreHoja(`${tit}<p class="m" style="margin-top:12px">¿Cuántas cajas tienes preparadas ahora?</p>${numero('hq', nn(c ? c.salio : l.qty))}<p class="m">Lo demás queda como «falta por llegar».</p><button class="sb go2" id="hok">Aceptar</button><button class="sb" id="h3">Se mandó otro producto</button>${v.bayonne ? '<button class="sb" id="h5">Se trajo de Bayonne</button>' : ''}`); conNumero(); $('#hq').select();
        $('#hok').onclick = () => { const n = lee('hq'), t = Number(l.qty); if (n == null) return mal('Escribe un número.');
          if (c?.t === 'cambio') return n === c.salio ? cierra() : mal('Este producto se cambió por otro. Toca «Se mandó otro producto» para corregirlo.');
          if (c?.t === 'bay' && n === c.salio) return cierra();
          pon(l, n === t ? null : n > t ? { t:'cant', salio:n } : { t:'falta', espera:+(t - n).toFixed(3), salio:n }); };
      } else abreHoja(`${tit}<button class="sb ok" id="h0">✓ Cantidad correcta</button><button class="sb" id="h1">No salió</button><button class="sb" id="h2">Salió otra cantidad</button><button class="sb" id="h3">Se mandó otro producto</button>${v.bayonne ? '<button class="sb" id="h5">Se trajo de Bayonne</button>' : ''}${p?.liberado_at ? '' : '<button class="sb" id="h4">Falta por llegar</button>'}`);
      if ($('#h0')) $('#h0').onclick = () => { marcaP(l, true); pon(l, null); };
      if ($('#h1')) $('#h1').onclick = () => pon(l, { t:'no', salio:0 });
      if ($('#h2')) $('#h2').onclick = () => { abreHoja(`${tit}<p class="m" style="margin-top:12px">¿Cuántas cajas salieron?</p>${numero('hq', c?.t === 'cant' ? c.salio : nn(l.qty))}<button class="sb go2" id="hok">Guardar</button>`); conNumero(); $('#hq').select();
        $('#hok').onclick = () => { const n = lee('hq'); if (n == null) return mal('Escribe un número.'); pon(l, n === Number(l.qty) ? null : { t:n === 0 ? 'no' : 'cant', salio:n }); }; };
      if ($('#h5')) $('#h5').onclick = () => { abreHoja(`${tit}<p class="m" style="margin-top:12px">¿Cuántas cajas trajiste de <b>Bayonne</b>?</p>${numero('hq', c?.t === 'bay' ? c.bay : nn(l.qty))}<p class="m" style="margin-top:12px">¿Cuántas salieron en total para el cliente?</p>${numero('hs', c?.t === 'bay' ? c.salio : nn(l.qty))}<button class="sb go2" id="hok">Guardar</button>`); conNumero();
        $('#hok').onclick = () => { const b = lee('hq'), s = lee('hs'); if (!b || s == null) return mal('Escribe cuántas cajas.'); if (b > s) return mal(`No pueden ser más de Bayonne (${nn(b)}) que las que salieron (${nn(s)}).`); pon(l, { t:'bay', salio:s, bay:b }); }; };
      if ($('#h4')) $('#h4').onclick = () => { abreHoja(`${tit}<p class="m" style="margin-top:12px">¿Cuántas cajas faltan por llegar?</p>${numero('hq', c?.t === 'falta' ? c.espera : nn(l.qty), l.qty)}<button class="sb go2" id="hok">Guardar</button>`); conNumero();
        $('#hok').onclick = () => { const n = lee('hq'); if (!n || n > Number(l.qty)) return mal(`Escribe un número entre 1 y ${nn(l.qty)}.`); pon(l, { t:'falta', espera:n, salio:+(Number(l.qty) - n).toFixed(3) }); }; };
      $('#h3').onclick = () => elige(`${tit}<p class="m" style="margin-top:12px">¿Qué se mandó en su lugar?</p>`, l.item_id, it => {
        abreHoja(`${tit}<p class="m" style="margin-top:12px">Se mandó <b>${esc(it.name)}</b>. ¿Cuántas cajas?</p>${numero('hq', nn(l.qty))}<p class="m" style="margin-top:12px">¿Y cuántas salieron de ${esc(l.name)}?</p>${numero('hs', 0, l.qty)}<button class="sb go2" id="hok">Guardar</button>`); conNumero();
        let tocado = false; $('#hs').oninput = () => { tocado = true; }; $('#hq').oninput = () => { if (!tocado) $('#hs').value = Math.max(0, +(Number(l.qty) - Number($('#hq').value || 0)).toFixed(3)); };
        $('#hok').onclick = () => { const q = lee('hq'), s = lee('hs'); if (!q || s == null) return mal('Escribe cuántas cajas.'); pon(l, { t:'cambio', salio:s, ci:it.item_id, cn:it.name, cq:q }); }; });
    }
    function elige(tit, menos, fn) {
      abreHoja(`${tit}<input id="hb" type="search" placeholder="Busca el producto" style="width:100%;margin-top:8px"><div class="res" id="hres"></div>`); $('#hb').focus();
      let t, turno = 0; $('#hb').oninput = () => { clearTimeout(t); t = setTimeout(async () => { const q = $('#hb')?.value.trim() || '', k = ++turno; if (q.length < 2) return;
        try { const xs = (await rpc('audit_items', { q })).filter(i => i.item_id !== menos); if (k !== turno || !$('#hres')) return;
          $('#hres').innerHTML = xs.length ? xs.map((i, z) => `<button class="opt cf" data-o="${z}">${fotos.hueco(i.item_id, i.name)}<span>${esc(i.name)}</span></button>`).join('') : '<div class="m">No encontrado</div>'; fotos.pinta($('#hres'));
          $('#hres').querySelectorAll('[data-o]').forEach(b => b.onclick = () => fn(xs[+b.dataset.o])); } catch (e) { if ($('#hst')) mal(esc(errTxt(e))); } }, 300); };
    }
    function agrega() {
      elige('<div class="t" style="font-size:19px;font-weight:750">¿Qué más salió?</div>', null, it => {
        if (por[it.item_id]) { abreHoja(`<div class="t">${esc(it.name)}</div><p class="m">Ese producto sí está en ${la} (pide ${nn(por[it.item_id].qty)}). Escribe cuántas cajas salieron en total.</p>${numero('hq', nn(por[it.item_id].qty))}<button class="sb go2" id="hok">Guardar</button>`); conNumero();
          $('#hok').onclick = () => { const l = por[it.item_id], n = lee('hq'); if (n == null) return mal('Escribe un número.'); pon(l, n === Number(l.qty) ? null : { t:n === 0 ? 'no' : 'cant', salio:n }); }; return; }
        abreHoja(`<div class="t" style="font-size:19px;font-weight:750">${esc(it.name)}</div><p class="m">¿Cuántas cajas salieron?</p>${numero('hq', 1)}<button class="sb go2" id="hok">Guardar</button>`); conNumero();
        $('#hok').onclick = () => { const n = lee('hq'); if (!n) return mal('Escribe cuántas cajas.'); const y = S.ex.find(e => e.item_id === it.item_id); if (y) y.qty = n; else S.ex.push({ item_id:it.item_id, name:it.name, qty:n }); S.bien = false; guarda(); cierra(); pasoLista(); mide([it.item_id]).then(() => { if ($('#listo') && linea(casoEx(it.item_id, it.name, n))) pasoLista(); }); }; });
    }

    const lineas = f => L.map(l => { const c = S.c[l.item_id]; const r = { item_id:l.item_id, salio:c ? f(l, c) : Number(l.qty) };
      if (c?.t === 'cambio') Object.assign(r, { cambio_item_id:c.ci, cambio_por:c.cn, cambio_qty:c.cq }); return r; });
    const bayonne = () => cambios().filter(l => S.c[l.item_id].t === 'bay').map(l => ({ item_id:l.item_id, qty:S.c[l.item_id].bay }));
    // Revisar antes de terminar. Muestra también lo que NO tocó, para que un olvido se note.
    function pasoFinal() {
      const C = cambios(), F = faltan(), otros = L.filter(l => !S.c[l.item_id]);
      // ¿Lo mandó el proveedor directo al cliente? Se pregunta solo si hay un P.O. igual sin recibir.
      const dirs = C.filter(l => S.c[l.item_id].t === 'no' && v.directo?.[l.item_id] && !v.directo[l.item_id].estado);
      const sal = C.filter(l => S.c[l.item_id].t !== 'falta');
      const sinP = so || usaP() ? otros.filter(l => !listo(l)) : [];
      const CS = casos();
      const ya = v.extras.length ? `<div class="m" style="margin:8px 2px">Ya estaba agregado a mano: ${v.extras.map(e => `${esc(e.name)} ${nn(e.qty)}`).join(', ')}.</div>` : '';
      pinta(`<button class="link" id="volver" style="margin:0 2px 10px">← Seguir marcando</button>${cab}${duda}
        ${F.length ? `<h2 class="gt"><span class="pt p3"></span>Falta por llegar<em>${pl(F.length, 'producto', 'productos')}</em></h2>${enEspera && paso === 'asi' ? F.map(l => { const c = S.c[l.item_id]; return `<div class="card"><div class="t">${esc(l.name)}</div><div class="m">${LA} pide ${nn(l.qty)} · Sale <b>${nn(c.salio)}</b></div><p style="margin:10px 0 0;font-weight:650">¿Qué pasa con ${Number(c.espera) === 1 ? 'la que falta' : `las ${nn(c.espera)} que faltan`}?</p>
            <div class="two"><button class="sb ${c.modo === 'no_va' ? 'go2' : ''}" data-md="no_va" data-mi="${esc(l.item_id)}">Ya no se manda</button><button class="sb ${c.modo === 'despues' ? 'go2' : ''}" data-md="despues" data-mi="${esc(l.item_id)}">Se manda después</button></div></div>`; }).join('')
          : lista(F.map(l => fila(esc(l.name), `${LA} pide ${nn(l.qty)}`, { r:`<b class="q">${nn(S.c[l.item_id].espera)}</b>` })).join(''))}` : ''}
        ${sal.length || S.ex.length ? `<h2 class="gt">Cambios<em>${sal.length + S.ex.length}</em></h2>${lista(sal.map(l => fila(esc(l.name), txt(l, S.c[l.item_id]))).join('') + S.ex.map(e => fila(esc(e.name), `Salió <b>${nn(e.qty)}</b> · no está en ${la}`)).join(''))}` : ''}${ya}
        ${dirs.map(l => `<div class="warnbox" style="margin-top:12px">🚚 <b>${esc(l.name)}</b>: hay un P.O. igual sin recibir (${esc(v.directo[l.item_id].po || v.directo[l.item_id].bill)}${v.directo[l.item_id].vendor ? `, ${esc(v.directo[l.item_id].vendor)}` : ''}). ¿Lo mandó el proveedor directo al cliente?
            <div class="two"><button class="sb ${S.dir[l.item_id] === 'si' ? 'go2' : ''}" data-dr="si" data-di="${esc(l.item_id)}">Sí, fue directo</button><button class="sb ${S.dir[l.item_id] === 'no' ? 'go2' : ''}" data-dr="no" data-di="${esc(l.item_id)}">No, faltó</button></div></div>`).join('')}
        ${sinP.length ? `<div class="warnbox" style="margin-bottom:12px">⚠️ Sin ✓: <b>${sinP.slice(0, 6).map(l => esc(l.name)).join(', ')}</b>${sinP.length > 6 ? ` y ${sinP.length - 6} más` : ''}. Si sigues, ${sinP.length === 1 ? 'cuenta como completo' : 'cuentan como completos'}.</div>` : ''}
        ${CS.length ? stock.caja(CS, S.bien) : ''}
        <details class="lst otros"><summary class="ro"><span class="g"><span class="t">${F.length ? 'Ya preparado: ' : ''}${pl(otros.length, 'producto completo', 'productos completos')}</span><span class="m">No los tocaste. Toca para verlos.</span></span><span class="x">›</span></summary>${otros.map(l => fila(esc(l.name), '', { r:`<b class="q">${nn(l.qty)}</b>` })).join('')}</details>
        <div id="fin">${F.length && !(enEspera && paso === 'asi') ? '<button class="sb go2 big" id="espera">Dejar en espera</button><p class="help">No se imprime nada y nada cuenta como salido.</p>'
          : `<button class="sb ok big" id="fi">Terminar e imprimir ${so ? 'la orden' : 'invoice'}</button><button class="sb big" id="fs">Terminar sin imprimir</button><p class="help">Queda guardado en Audit. Puedes corregirlo después.</p>`}<div id="fst"></div></div>`);
      $('#volver').onclick = pasoLista;
      if ($('#stv')) $('#stv').onclick = () => { pasoLista(); scrollTo(0, 0); };
      if ($('#stb')) $('#stb').onclick = () => { S.bien = true; guarda(); $('#stc').outerHTML = stock.caja(CS, true); };
      document.querySelectorAll('[data-md]').forEach(b => b.onclick = () => { S.c[b.dataset.mi].modo = b.dataset.md; guarda(); pasoFinal(); });
      document.querySelectorAll('[data-dr]').forEach(b => b.onclick = () => { S.dir[b.dataset.di] = b.dataset.dr; guarda(); pasoFinal(); });
      const falta = () => dirs.some(l => !S.dir[l.item_id]) ? 'Primero contesta si fue envío directo del proveedor.' : F.some(l => enEspera && paso === 'asi' && !S.c[l.item_id].modo) ? 'Primero elige qué pasa con lo que falta.' : '';
      const manda = async (bt, fn, luego) => {
        const f = falta(); if (f) { $('#fst').innerHTML = `<p class="err">${f}</p>`; return; }
        const T = document.querySelectorAll('#fin button'); if (T[0].disabled) return; T.forEach(b => { b.disabled = true; }); $('#volver').hidden = true; const t0 = bt.textContent; bt.textContent = 'Guardando…';
        try { const cs = casos(), r = await fn(); olvida(); if (cs.some(c => c.tipo)) stock.anota(d.number, cs); if (bt.id !== 'espera') localStorage.removeItem(KL); luego(r); }
        catch (e) { if (!$('#fst')) return; if (e.recarga) { scrollTo(0, 0); return marcar(number); } T.forEach(b => { b.disabled = false; }); $('#volver').hidden = false; bt.textContent = t0; $('#fst').innerHTML = `<p class="err">${esc(errTxt(e))}</p>`;
          if (e.vieja) { $('#fst').insertAdjacentHTML('beforeend', '<button class="sb" id="fv">Guardar con la lista que preparé</button>'); $('#fv').onclick = () => { S.vieja = true; $('#fst').innerHTML = ''; bt.click(); }; } }
      };
      // En la orden: las cajas de más y el producto que fue en lugar de otro se guardan como agregados, para que el jefe los ponga en la factura.
      const guardarSO = () => { const quiere = new Map(), suma = (i, q, nt) => { const y = quiere.get(i); if (y) y.qty = +(y.qty + q).toFixed(3); else quiere.set(i, { qty:q, nota:nt }); };
        S.ex.forEach(e => suma(e.item_id, e.qty));
        for (const l of L) { const c = S.c[l.item_id]; if (!c) continue; const mas = +(c.salio - Number(l.qty)).toFixed(3); if (mas > 0) suma(l.item_id, mas); if (c.t === 'cambio') suma(c.ci, c.cq, `En lugar de ${l.name}`); }
        return soGuarda({ o, base, quiere, vistos:S.vistos, igual:S.vieja || paso === 'vieja', lineas:L.map(l => ({ item_id:l.item_id, salio:Math.min(Number(l.qty), S.c[l.item_id] ? S.c[l.item_id].salio : Number(l.qty)) })) }); };
      const guardar = () => { if (so) return guardarSO(); const dirSi = Object.keys(S.dir).filter(i => S.dir[i] === 'si' && S.c[i]?.t === 'no'), dirNo = Object.keys(S.dir).filter(i => S.dir[i] === 'no' && S.c[i]?.t === 'no');
        const p0 = { req:S.req, doc_id:d.doc_id, base, en_espera:enEspera, zoho_modified:d.zoho_modified, productos:L.length, extras:S.ex, bayonne:bayonne(), directo:dirSi, no_directo:dirNo,
          lineas:lineas((l, c) => dirSi.includes(l.item_id) ? Number(l.qty) : c.salio) };
        const resto = F.map(l => ({ item_id:l.item_id, qty:S.c[l.item_id].espera, modo:S.c[l.item_id].modo }));
        return D.guardar(p0, enEspera && resto.length ? resto : null); };
      if ($('#fi')) { $('#fi').onclick = () => manda($('#fi'), guardar, () => ir('imprimir', d.number)); $('#fs').onclick = () => manda($('#fs'), guardar, () => { if (so) return ir('ordenes'); D.copia.revisa({ ahora:true }); abrir(d.number); }); }
      if ($('#espera')) $('#espera').onclick = () => manda($('#espera'), () => D.esperar({ req:S.req, doc_id:d.doc_id, base, en_espera:enEspera, zoho_modified:d.zoho_modified, productos:L.length, extras:S.ex, bayonne:bayonne(),
        faltan:F.map(l => ({ item_id:l.item_id, qty_pendiente:S.c[l.item_id].espera })), lineas:lineas((l, c) => c.salio) }), () => abrir(d.number));
    }
    // Se espera poco: si la señal está lenta, la lista sale ya y los avisos se ponen al llegar.
    await Promise.race([Promise.all([mide([...L.map(l => l.item_id), ...otrosEx().map(e => e[0])]).then(pintaSt), fotos.lee([...L, ...S.ex].map(l => l.item_id))]), new Promise(z => setTimeout(z, 1500))]);
    if (!$('#r')) return;
    if (paso === 'llego') { for (const l of faltan()) { delete S.c[l.item_id]; if (usaP()) marcaP(l, true); } S.req = uuid(); pasoFinal(); }
    else if (paso === 'asi') pasoFinal();
    else pasoLista();
  }

  // ¿El invoice con marcas ya está en su carpeta de Drive? Se actualiza sola en cualquier pantalla donde aparezca.
  const copiaTxt = id => { const c = D.copia.de(id); return c?.e === 'ok' ? '✓ Guardada en Drive' : !D.copia.conectado() ? 'Este equipo no está conectado a Drive. La copia se guarda al abrir Audit en uno que sí.'
    : c?.e === 'falta' ? `<span class="err">Falta guardarla en Drive: ${esc(c.msg)}</span> <button class="link" data-cre>Probar otra vez</button>` : c?.e === 'enviado' ? 'Enviada a Drive. Ya puedes cerrar Audit.' : 'Preparando la copia para Drive… No cierres Audit todavía.'; };
  const copiaDe = x => { const m = x.despacho; return m && leToca({ ...m, ultima:true, sola:/\(Audit lo revisó solo\)/.test(m.nota || ''), papeles:(x.evidencias || []).length }) ? `<div class="m" data-cop="${m.id}" style="margin-top:10px">${copiaTxt(m.id)}</div>` : ''; };
  document.addEventListener('copia', () => document.querySelectorAll('[data-cop]').forEach(e => { e.innerHTML = copiaTxt(e.dataset.cop); }));
  document.addEventListener('click', e => { if (e.target.closest?.('[data-cre]')) D.copia.revisa({ ahora:true }); });

  // Tarjeta dentro de la factura: qué hacer ahora con esta orden.
  async function tarjeta(el, x) {
    const d = x.doc; if (!el) return;
    let p, v; try { [p, v] = await Promise.all([rpc('audit_prep', { op:'ver', p:{ doc_id:d.doc_id } }), rpc('audit_simple', { op:'ver', p:{ doc_id:d.doc_id } })]); } catch (e) { el.innerHTML = `<div class="card bad"><div class="m">${esc(errTxt(e))}</div></div>`; return; }
    if (!el.isConnected) return;
    const nom = Object.fromEntries(x.lineas.map(l => [l.item_id, l]));
    const bay = Object.entries(v?.bayonne || {}).filter(([i]) => nom[i]).map(([i, n]) => `<div class="m">• ${esc(nom[i].name)}: <b>${nn(n)}</b> de Bayonne</div>`).join('');
    const parcial = p?.pendiente !== 'esperando' && !!p?.liberado_at && p.lineas.some(f => f.modo === 'despues' && !f.salio_at);
    const F = (p?.lineas || []).filter(f => nom[f.item_id] && (f.modo === 'espera' || (f.modo === 'despues' && !f.salio_at)));
    if (['void', 'deleted'].includes(d.status)) { el.innerHTML = '<div class="card bad"><div class="t">Esta factura ya no vale en Zoho</div><div class="m">El jefe la borró o la anuló. Busca la nueva.</div></div>'; return; }
    if (p?.pendiente === 'esperando') {
      const cj = p.preparado?.length ? p.preparado.reduce((a, y) => a + Number(y.salio || 0) + (y.cambio_item_id ? Number(y.cambio_qty || 0) : 0) + (y.extra ? Number(y.qty || 0) : 0), 0)
        : x.lineas.reduce((a, l) => a + Number(l.qty), 0) - F.reduce((a, f) => a + Number(f.qty_pendiente), 0);
      let sinG = null; try { sinG = JSON.parse(localStorage.getItem(BORR + d.doc_id)); } catch { /* sin borrador */ }
      if (sinG && (sinG.v !== d.zoho_modified || sinG.base !== (x.despacho?.id ?? null))) sinG = null;
      el.innerHTML = `<div class="card"><span class="tg z">Esperando mercancía${p.espera_desde ? ` · desde ${when(p.espera_desde)}` : ''}</span>
        ${sinG ? `<div class="warnbox" style="margin:10px 0">⚠️ <b>Tienes cambios sin guardar</b> en este teléfono.<button class="sb go2 big" id="sgv" style="margin-top:10px">Ver y guardar</button><button class="link" id="sgn" style="display:block;margin:10px auto 0">No los quiero</button></div>` : ''}
        ${F.length ? `<div class="m" style="margin-top:8px"><b>Falta por llegar:</b></div>${F.map(f => `<div class="ro" style="padding:8px 0"><span class="g"><span class="t">${esc(nom[f.item_id].name)}</span><span class="m">Preparado ${nn(Math.max(0, Number(nom[f.item_id].qty) - Number(f.qty_pendiente)))} de ${nn(nom[f.item_id].qty)}</span></span><b class="q">${nn(f.qty_pendiente)}</b></div>`).join('')}`
          : '<div class="m" style="margin-top:8px">Todavía no anotaste qué producto falta.</div>'}
        ${bay}<div class="m">${F.length ? `Ya preparado: <b>${nn(cj)} cajas</b>. ` : ''}Siguen en el warehouse: en el conteo oficial <b>sí se cuentan</b>.</div>
        <button class="sb ok big" id="lleg">Ya llegó</button>${F.length ? '<button class="sb big" id="asi">Enviar así</button><button class="sb big" id="wa">Mandar por WhatsApp</button>' : ''}
        ${sinG ? '' : `<button class="sb big" id="cfa">${F.length ? 'Cambiar lo preparado' : 'Anotar lo que falta'}</button>`}</div>`;
      $('#lleg').onclick = () => ir('marcar', d.number, { paso:'llego' });
      if ($('#asi')) $('#asi').onclick = () => ir('marcar', d.number, { paso:'asi' });
      if ($('#wa')) $('#wa').onclick = () => ir('imprimir', d.number);
      for (const b of ['#cfa', '#sgv']) if ($(b)) $(b).onclick = () => ir('marcar', d.number);
      if ($('#sgn')) $('#sgn').onclick = () => { localStorage.removeItem(BORR + d.doc_id); tarjeta(el, x); };
      return;
    }
    const m = x.despacho;
    el.innerHTML = `<div class="card">${m ? `<span class="tg ${m.estado === 'completo' ? 'g' : 'y'}">${m.estado === 'completo' ? 'Salió completa' : 'Salió con cambios'}</span><span class="tg">${when(m.marked_at)}</span>
        ${(m.lineas || []).filter(l => Number(l.salio) !== Number(l.facturado) || l.cambio_item_id).map(l => `<div class="m">• ${esc(l.name)}: pide ${nn(l.facturado)}, salió <b>${nn(l.salio)}</b>${l.cambio_por ? ` · en su lugar <b>${esc(l.cambio_por)} ${nn(l.cambio_qty)}</b>` : ''}</div>`).join('')}${bay}
        <button class="sb go2 big" id="imp">Imprimir o mandar por WhatsApp</button><div class="two"><button class="sb" id="mar">Corregir</button><button class="sb" id="des">Deshacer</button></div>${copiaDe(x)}`
      : `<div class="t">${p?.pendiente === 'por_preparar' ? 'Por preparar' : 'Todavía sin marcar'}</div><button class="sb go2 big" id="mar">Marcar lo que salió</button>`}</div>`;
    if (el.querySelector('[data-cop]') && D.copia.de(m.id)?.e !== 'ok') D.copia.revisa();
    if (parcial) {
      el.insertAdjacentHTML('afterbegin', `<div class="card"><span class="tg z">Se manda después</span>${F.map(f => `<div class="ro" style="padding:8px 0"><span class="g t">${esc(nom[f.item_id].name)}</span><b class="q">${nn(f.qty_pendiente)}</b></div>`).join('')}
        <div class="m">Lo demás ya salió. Esto sigue en el warehouse o por llegar.</div><button class="sb ok big" id="rsal">Ya salió lo que faltaba</button><button class="sb big" id="rnova">Ya no se manda</button></div>`);
      const req = uuid(), manda = (b, modo) => { b.onclick = () => confirma(b, async () => { await D.resto({ req, doc_id:d.doc_id, modo }); abrir(d.number); }); };
      manda($('#rsal'), 'salio'); manda($('#rnova'), 'no_va');
    }
    $('#mar').onclick = () => ir('marcar', d.number);
    if ($('#imp')) $('#imp').onclick = () => ir('imprimir', d.number);
    if ($('#des')) { const req = uuid(); $('#des').onclick = () => confirma($('#des'), async () => { await rpc('audit_simple', { op:'deshacer', p:{ req, doc_id:d.doc_id, id:m.id } }); abrir(d.number); }); }
  }

  // ---- Invoice original de Zoho con las marcas, listo para imprimir ----
  // De uno en uno: Zoho rechaza el permiso si se le piden dos a la vez (la copia de Drive y el que se imprime).
  let turno = Promise.resolve();
  const arma = number => { const r = turno.then(() => armar(number)); turno = r.catch(() => {}); return r; };
  async function armar(number) {
    const x = await read('documento', { q:number, kind:'inv' }); if (!x?.doc) throw new Error('No encontré esa factura.');
    const [v, p, ag] = await Promise.all([rpc('audit_simple', { op:'ver', p:{ doc_id:x.doc.doc_id } }), rpc('audit_prep', { op:'ver', p:{ doc_id:x.doc.doc_id } }), rpc('audit_extras', { op:'lista', p:{ number:x.doc.number } })]);
    // En espera todavía no hay marca: se usa lo que quedó preparado y lo que falta por llegar.
    const enEspera = p?.pendiente === 'esperando';
    if (enEspera ? !p.lineas.length || !p.preparado?.length : !x.despacho) throw new Error(enEspera ? 'Primero anota qué producto falta por llegar.' : 'Primero marca lo que salió.');
    // La hoja pide agregar esto a la factura: si el jefe ya lo agregó, no se le pide otra vez.
    let marca = x.despacho?.lineas, extras = v.extras.filter(e => !ag.some(y => y.id === e.id && y.en_zoho));
    if (enEspera) {
      const pr = Object.fromEntries(p.preparado.filter(y => !y.extra).map(y => [y.item_id, y])), fa = Object.fromEntries(p.lineas.map(f => [f.item_id, Number(f.qty_pendiente)]));
      if (x.lineas.some(l => !pr[l.item_id]) || Object.keys(pr).some(i => !x.lineas.some(l => l.item_id === i)) || p.lineas.some(f => Number(f.qty_factura) !== Number(x.lineas.find(l => l.item_id === f.item_id)?.qty)))
        throw new Error('El jefe cambió esta factura después de ponerla en espera. Abre «Cambiar lo que falta», revísala y guárdala otra vez.');
      marca = x.lineas.map(l => ({ ...pr[l.item_id], facturado:l.qty, espera:fa[l.item_id] || 0 }));
      extras = [...extras, ...p.preparado.filter(y => y.extra)];
    }
    const r = await fetch(`${config.url}/functions/v1/audit-zoho-pdf`, { method:'POST', headers:{ apikey:config.key, 'Content-Type':'application/json', Authorization:`Bearer ${await tok()}` }, body:JSON.stringify({ doc_id:x.doc.doc_id }), signal:AbortSignal.timeout(90000) });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Zoho no dio el invoice. Prueba en un minuto.'); }
    // Si solo una parte fue directo, la hoja dice cuántas.
    const dir = { ...v.directo_si };
    if (Object.keys(dir).length) for (const y of await rpc('audit_directo', { p:{ ver:x.doc.number } }).catch(() => [])) { const m = marca.find(z => z.item_id === y.item_id); if (dir[y.item_id] && m && Number(y.qty) < Number(m.salio)) dir[y.item_id] = `${nn(y.qty)} OF ${nn(m.salio)}, ${dir[y.item_id]}`; }
    const H = await hojasMarcadas(new Uint8Array(await r.arrayBuffer()), { lineas:x.lineas, marca, extras, directo:dir, pendiente:v.pend, bayonne:v.bayonne, number:x.doc.number, enEspera });
    const falta = enEspera || extras.length || marca.some(m => Number(m.salio) !== Number(m.facturado) || m.cambio_item_id);
    const pdf = new File([pdfDe(H)], `${x.doc.party || ''} ${corto(x.doc.number)}${falta ? ' missing items' : ''}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim(), { type:'application/pdf' });
    return { x, H, pdf, enEspera };
  }
  // Sales Order que todavía no tiene factura (las de Bayonne salen así): la hoja original de Zoho con lo que él marcó en la orden.
  async function armarOrden(number) {
    const [O, extras] = await Promise.all([rpc('audit_ordenes', { op:'lista', p:{ q:number } }), rpc('audit_extras', { op:'lista', p:{ number } })]);
    const o = O.find(y => y.number === number); if (!o) throw new Error('Esta orden ya no está pendiente. Si el jefe ya hizo la factura, imprime la factura.');
    if (!o.marca) throw new Error('Primero marca lo que salió.');
    const r = await fetch(`${config.url}/functions/v1/audit-zoho-pdf`, { method:'POST', headers:{ apikey:config.key, 'Content-Type':'application/json', Authorization:`Bearer ${await tok()}` }, body:JSON.stringify({ so_id:o.so_id, number }), signal:AbortSignal.timeout(90000) });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Zoho no dio la orden. Prueba en un minuto.'); }
    const Z = JSON.parse(r.headers.get('x-lineas') || '[]'), nom = Object.fromEntries(o.marca.lineas.map(m => [m.item_id, m.name])), P = new Map();
    if (!Z.length || Z.some(([id]) => !id)) throw new Error('Esta orden tiene una línea que Audit no conoce. Imprímela desde Zoho y márcala a mano. Tu marca sí está guardada.');
    if (Z.some(([, , inv]) => inv > 0)) throw new Error('El jefe ya facturó una parte de esta orden. Imprime la factura.');
    Z.forEach(([id, q], i) => { const l = P.get(id); if (l) l.qty += q; else P.set(id, { item_id:id, pos:i + 1, qty:q, name:nom[id] || '' }); });
    const marca = o.marca.lineas.map(m => ({ ...m, facturado:m.pedido }));
    const H = await hojasMarcadas(new Uint8Array(await r.arrayBuffer()), { lineas:[...P.values()], marca, number, orden:true,
      extras:extras.map(e => P.has(e.item_id) ? { ...e, name:`${e.name} (ON TOP OF THE ${nn(P.get(e.item_id).qty)} ORDERED)` } : e) });
    const falta = extras.length || marca.some(m => Number(m.salio) !== Number(m.pedido));
    const pdf = new File([pdfDe(H)], `${o.customer || ''} ${number}${falta ? ' missing items' : ''}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim(), { type:'application/pdf' });
    return { x:{ doc:{ number, party:o.customer || '' } }, H, pdf, enEspera:false };
  }
  // P.O. sin Bill: la hoja original de Zoho con lo que él marcó al recibir la mercancía.
  async function armarPo(number) {
    const v = await rpc('audit_po_recibo', { op:'ver', p:{ po:number } });
    if (!v?.marca) throw new Error('Primero marca lo que vino y toca Guardar.');
    const r = await fetch(`${config.url}/functions/v1/audit-zoho-pdf`, { method:'POST', headers:{ apikey:config.key, 'Content-Type':'application/json', Authorization:`Bearer ${await tok()}` }, body:JSON.stringify({ po:v.po }), signal:AbortSignal.timeout(90000) });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Zoho no dio la P.O. Prueba en un minuto.'); }
    const Z = JSON.parse(r.headers.get('x-lineas') || '[]'), P = new Map(), M = new Map();
    if (!Z.length || Z.some(([id]) => !id) || v.marca.lineas.some(m => !m.item_id)) throw new Error('Esta P.O. tiene una línea que Audit no conoce. Imprímela desde Zoho y márcala a mano. Tu marca sí está guardada.');
    Z.forEach(([id, q], i) => { const l = P.get(id); if (l) l.qty += q; else P.set(id, { item_id:id, pos:i + 1, qty:q }); });
    for (const m of v.marca.lineas) { const y = M.get(m.item_id) || { item_id:m.item_id, name:m.name, facturado:0, salio:0 }; y.facturado += Number(m.pedido); y.salio += Number(m.llego || 0); if (m.llego == null) y.sinRevisar = true; M.set(m.item_id, y); }
    const marca = [...M.values()], sin = marca.filter(m => m.sinRevisar).length;
    const H = await hojasMarcadas(new Uint8Array(await r.arrayBuffer()), { lineas:[...P.values()], marca, number:v.po, recibo:true });
    const pdf = new File([pdfDe(H)], `${v.vendor || ''} ${v.po}${marca.some(m => m.salio !== m.facturado) ? ' missing items' : ''}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim(), { type:'application/pdf' });
    return { x:{ doc:{ number:v.po, party:v.vendor || '' } }, H, pdf, enEspera:false, aviso:`${sin ? `<b>${pl(sin, 'producto sin revisar sale', 'productos sin revisar salen')} como NOT CHECKED.</b> ` : ''}${v.marca.nota ? 'Tu nota no sale en la hoja.' : ''}` };
  }
  async function imprimir(number) {
    const ll = /^LL-/.test(number), po = /^PO-/i.test(number), so = ll || po || /^SO-/i.test(number), volver = ll ? 'Volver' : po ? 'Volver a la P.O.' : so ? 'Volver a las órdenes' : 'Volver a la factura', atras = () => ll ? ir('llegada', number.slice(3)) : po ? ir('recibir', number) : so ? ir('ordenes') : abrir(number);
    $('#m').innerHTML = `<div class="noprint" id="r"><p class="help">${ll ? 'Preparando la hoja…' : `Trayendo ${po ? 'la P.O.' : so ? 'la orden' : 'el invoice'} original de Zoho…`}</p></div><div id="hojas"></div>`;
    try {
      const { x, H, pdf, enEspera, aviso } = await (ll ? D.llegada.arma(number.slice(3)) : po ? armarPo(number) : so ? armarOrden(number) : arma(number));
      if (!enEspera && !so) D.copia.revisa({ ahora:true, lista:{ id:x.despacho.id, pdf } });
      if (!$('#hojas')) return;
      $('#hojas').replaceChildren(...H.map((c, i) => { const im = new Image(); im.alt = `${x.doc.number}, página ${i + 1}`; im.src = c.toDataURL('image/png'); return im; }));
      const bPr = `<button class="sb ${enEspera ? '' : 'go2 '}big" id="pr">Imprimir</button>`, bWa = `<button class="sb ${enEspera ? 'go2 ' : ''}big" id="ws">Mandar por WhatsApp</button>`;
      pinta(`<div class="card"><div class="t">${esc(x.doc.number)} · ${esc(x.doc.party)}${lugar(x.doc.number)}</div><div class="m">${pl(H.length, 'página', 'páginas')}. ${ll ? '' : enEspera ? '✓ = listo. Línea gris = falta o cambió. Dice que la orden está en espera.' : po ? '✓ = vino. Línea gris = no vino completo.' : '✓ = salió. Línea gris = no salió completo.'} ${aviso || ''}</div>${enEspera ? bWa + bPr : bPr + bWa}${ll ? '<button class="sb big" id="bj">Bajar el PDF</button>' : ''}<div id="wst"></div>${enEspera || so ? '' : copiaDe(x)}<button class="sb big" id="vf">${volver}</button></div>`);
      const baja = t => { const a = document.createElement('a'); a.href = URL.createObjectURL(pdf); a.download = pdf.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        if ($('#wst')) $('#wst').innerHTML = `<p class="help">Lo guardé en Descargas: <b>${esc(pdf.name)}</b>.${t}</p>`; };
      if ($('#bj')) $('#bj').onclick = () => baja('');
      $('#pr').onclick = async () => { await Promise.all([...document.querySelectorAll('#hojas img')].map(i => i.decode().catch(() => {}))); print(); };
      // Abre la lista de compartir del teléfono: él elige WhatsApp, el contacto, y envía. Audit no manda nada solo.
      $('#ws').onclick = async () => {
        if (navigator.canShare?.({ files:[pdf] })) {
          try { await navigator.share({ files:[pdf] }); return; } catch (e) { if (e.name === 'AbortError') return; }
        }
        baja(' Adjúntalo en WhatsApp.');
      };
      $('#vf').onclick = atras;
    } catch (e) {
      if (!$('#r')) return;
      pinta(`<div class="card bad"><div class="t">No pude preparar ${ll ? 'la hoja' : po ? 'la P.O.' : so ? 'la orden' : 'el invoice'}</div><div class="m">${esc(/fetch|network/i.test(e.message) ? 'Sin internet. Tu marca ya está guardada. Prueba cuando vuelva la señal.' : e.message)}</div><button class="sb go2 big" id="ot">Probar otra vez</button><button class="sb big" id="vf">${volver}</button></div>`);
      $('#ot').onclick = () => imprimir(number); $('#vf').onclick = atras;
    }
  }
  return { hoy, ordenes, mas, hecho, marcar, tarjeta, imprimir, arma };
}
