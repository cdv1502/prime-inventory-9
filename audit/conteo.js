// Prime Audit · Conteo oficial: solo se pregunta lo que Audit no puede saber, una vez por factura o Bill. Lo demás queda guardado abajo.
// La misma pregunta sale en «¿Zoho quedó igual al conteo?», con las mismas palabras.
const LUEGO = 'audit.conteo.luego';   // preguntas que dejó para después (solo en este teléfono)

// Junta los movimientos por documento: L = [{ event_id, kind, number, party, po, delta, t, name, contado, contado_at }]
export function porDocumento(L) {
  const D = new Map();
  for (const x of L) { const sale = Number(x.delta) < 0, k = [x.kind, x.doc_id || x.number, sale].join('|'); if (!D.has(k)) D.set(k, { ...x, k, sale, it:[] }); D.get(k).it.push(x); }
  return [...D.values()].map(d => ({ ...d, ids:d.it.map(x => Number(x.event_id)).sort((a, b) => a - b) }));
}
// El ajuste con el que el jefe aplicó el conteo: el mismo número en 3 o más productos, después de contarlos.
export function ajusteDelJefe(P) {
  const n = {}; for (const p of P) for (const m of p.movs) if (m.kind === 'adj' && m.contado_hasta && m.t > m.contado_hasta) (n[m.number] ||= { q:0, t:m.t }).q++;
  return Object.values(n).filter(x => x.q >= 3).sort((a, b) => a.t < b.t ? 1 : -1)[0]?.t || null;
}

export function crearConteo({ $, esc, nn, pl, when, rpc }) {
  const dia = t => new Date(t).toLocaleDateString('es-US', { timeZone:'America/New_York', day:'numeric', month:'short' });
  const corto = n => String(n || '').replace(/^INV-/, '');
  const luego = () => { try { return JSON.parse(localStorage.getItem(LUEGO)) || []; } catch { return []; } };
  const clave = d => d.ids.join(',');
  const deja = (d, si) => { try { localStorage.setItem(LUEGO, JSON.stringify([...luego().filter(x => x !== clave(d)), ...(si ? [clave(d)] : [])].slice(-50))); } catch { /* sin espacio */ } };
  const doc = d => d.kind === 'inv' ? `Factura ${corto(d.number)}` : d.kind === 'adj' ? `Ajuste ${d.number}` : `${d.po ? `${d.po} · ` : ''}${d.kind === 'bill' ? 'Bill' : 'Recepción'} ${d.number}`;

  // ---- La pregunta ----
  const textos = d => d.sale ? { q:'Cuando contaste, ¿estas cajas ya se habían ido?', si:'Sí, ya se habían ido', no:'No, todavía estaban', ay:'' }
    : { q:'Cuando contaste, ¿estas cajas ya estaban aquí?', si:'Sí, ya estaban', no:'No estaban', ay:d.kind === 'inv' ? '' : 'Si todavía no han llegado, toca «No estaban».' };
  const pregunta = (d, i) => { const T = textos(d);
    return `<div class="card" data-pq="${i}"><p style="margin:0 0 6px;font-size:18px;font-weight:750;line-height:1.3">${T.q}</p>
      ${d.it.map(x => `<div class="ro" style="padding:8px 0;min-height:0"><span class="g"><span class="t">${esc(x.name)}</span>${x.contado == null ? '' : `<span class="m">Contaste ${nn(x.contado)}${x.contado_at ? ` el ${dia(x.contado_at)}` : ''}</span>`}</span><b class="q">${nn(Math.abs(x.delta))}</b></div>`).join('')}
      <div class="m" style="margin-top:8px">El jefe las ${d.sale ? 'restó' : 'sumó'} en Zoho: ${when(d.t)} · ${esc(doc(d))}${d.party ? ` · ${esc(d.party)}` : ''}</div>
      <div class="two"><button class="sb" data-r="antes">${T.si}</button><button class="sb" data-r="despues">${T.no}</button></div>${T.ay ? `<div class="m" style="margin-top:8px">${T.ay}</div>` : ''}
      <div style="display:flex;justify-content:space-between;gap:12px;margin-top:10px"><button class="link" data-lu>${d.luego ? 'Volver a preguntarme' : 'Dejar para después'}</button>${d.it.length > 1 ? '<button class="link" data-uno>No es igual para todas</button>' : ''}</div><div data-e></div></div>`; };
  // Pinta las preguntas en `el`. responde(ids, cuando) guarda; repinta() vuelve a leer.
  function preguntas(el, L, responde, repinta) {
    const g = luego(), D = porDocumento(L).map(d => ({ ...d, luego:g.includes(clave(d)) })), Q = D.filter(d => !d.luego), S = D.filter(d => d.luego), T = [...Q, ...S];
    el.innerHTML = `${Q.map(pregunta).join('')}${S.length ? `<details class="mas"><summary>Dejadas para después (${S.length})</summary><div style="margin-top:10px">${S.map((d, i) => pregunta(d, Q.length + i)).join('')}</div></details>` : ''}`;
    el.querySelectorAll('[data-pq]').forEach(c => { const d = T[c.dataset.pq];
      c.querySelectorAll('[data-r]').forEach(b => b.onclick = async () => { c.querySelectorAll('button').forEach(z => { z.disabled = true; });
        try { await responde(d.ids, b.dataset.r); deja(d, false); } catch (e) { if (c.isConnected) { c.querySelectorAll('button').forEach(z => { z.disabled = false; }); c.querySelector('[data-e]').innerHTML = `<p class="err">No se guardó: ${esc(e.message)}</p>`; } return; }
        await repinta(d.ids); });
      c.querySelector('[data-lu]').onclick = () => { deja(d, !d.luego); preguntas(el, L, responde, repinta); };
      const u = c.querySelector('[data-uno]'); if (u) u.onclick = () => { c.outerHTML = '<div data-sep></div>'; preguntas(el.querySelector('[data-sep]'), d.it.map(x => ({ ...x, doc_id:`${x.doc_id || x.number}#${x.event_id}` })), responde, repinta); }; });
    return Q.length;
  }
  const abiertas = P => P.flatMap(p => p.movs.filter(m => m.final == null && !m.bayonne && Number(m.delta)).map(m => ({ ...m, name:p.name, contado:p.contado, contado_at:m.contado_hasta })));
  // Cuántas preguntas quedan (sin las que dejó para después), para el aviso de Hoy.
  const cuantas = x => { const g = luego(); return porDocumento(abiertas(x?.productos || [])).filter(d => !g.includes(clave(d))).length; };
  const aviso = x => { const n = cuantas(x); return !x?.campana || x.campana.status === 'closed' || !n ? '' : `<button class="card bad" data-a="conteo:" style="width:100%;text-align:left;font:inherit;cursor:pointer"><div class="t">❓ Conteo: ${pl(n, 'pregunta corta', 'preguntas cortas')}</div><div class="m">Audit no puede saberlo solo. Toca para contestar.</div></button>`; };

  // ---- Pantalla «Conteo oficial» ----
  const movTxt = (m, ap) => { const n = nn(Math.abs(m.delta)), sale = m.delta < 0;
    if (m.bayonne) return [doc(m), sale ? `${n} de Bayonne. No salieron de tu estante.` : `Zoho devolvió ${n} de Bayonne. No tocaron tu estante.`];
    if (m.kind === 'adj' && ap && m.t >= ap) return ['El jefe aplicó el conteo', `${sale ? 'Restó' : 'Sumó'} ${n}. No hay que contestar nada.`];
    const c = !m.contado_desde ? 'Todavía no lo has contado.' : m.final === 'antes' ? (sale ? 'Ya se habían ido cuando contaste.' : 'Ya estaban cuando contaste.') : m.final === 'despues' ? (sale ? 'Se fueron después de contar.' : 'No estaban cuando contaste.') : 'Falta tu respuesta, arriba.';
    return [doc(m), `${sale ? 'Restó' : 'Sumó'} ${n}. ${c}`]; };
  async function pantalla() {
    const raiz = $('#m'); raiz.innerHTML = '<div id="r">Cargando…</div>';
    const aqui = () => raiz.isConnected && document.body.dataset.t === 'conteo';
    let deshacer = null, buscado = '', abierto = false;
    const pinta = async () => {
      let x; try { x = await rpc('audit_conteo', { op:'estado', p:{} }); } catch (e) { if (aqui()) $('#r').innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
      if (!aqui()) return;
      if (!x?.campana) { $('#r').innerHTML = '<p class="help">Todavía no hay ningún conteo en Prime Inventory.</p>'; return; }
      const c = x.campana, P = x.productos, ap = ajusteDelJefe(P), L = abiertas(P), F = ap ? [] : x.por_facturar || [], total = P.reduce((a, p) => a + p.movs.length, 0);
      const responde = async (ids, cuando) => { if (c.mode === 'official') return rpc('audit_cuadre', { op:'responder', p:{ event_ids:ids, cuando } }); for (const id of ids) await rpc('audit_conteo', { op:'responder', p:{ event_id:id, cuando } }); };
      const repinta = async ids => { deshacer = ids || null; await pinta(); };
      $('#r').innerHTML = `<div class="card" id="ccab" style="cursor:default"></div>
        ${deshacer ? '<p class="help">✓ Guardado. <button class="link" id="cdes">Deshacer</button></p>' : ''}<div id="cpq"></div>
        ${F.length ? `<details class="mas" id="cfac"><summary>${pl(F.length, 'producto está', 'productos están')} en órdenes sin factura</summary><div class="card" style="margin-top:10px"><div class="m">Faltan en el conteo. Si ya salieron, el jefe debe hacer la factura <b>antes</b> de aplicar el conteo. Si no, Zoho las resta dos veces.</div>
          ${F.map(p => `<div class="ro" style="padding:8px 0;min-height:0"><span class="g"><span class="t">${esc(p.name)}</span><span class="m">${esc(p.ordenes)} · ${nn(p.pendiente)} sin factura</span></span><b class="q">${nn(Math.abs(p.diferencia))}</b></div>`).join('')}</div></details>` : ''}
        ${P.length ? `<details class="mas" id="ctodo"${abierto ? ' open' : ''}><summary>Ver lo que Audit resolvió solo</summary><div class="bar" style="margin-top:10px"><input id="cq" type="search" placeholder="Buscar un producto" value="${esc(buscado)}"></div><div id="cl"></div></details>` : ''}`;
      const cab = () => { const n = cuantas(x), s = porDocumento(L).length - n;
        $('#ccab').innerHTML = `<div class="t">${n ? `❓ ${pl(n, 'pregunta', 'preguntas')} para ti` : s ? 'Nada más por ahora' : '✅ No tienes que contestar nada'}</div><div class="m">${ap ? `El jefe ya aplicó el conteo en Zoho (${when(ap)}). ` : ''}${!total ? 'Zoho no ha movido nada de lo que contaste.' : `Zoho movió productos desde el conteo y Audit resolvió solo ${total - L.length === total ? 'todos' : 'los demás'}.`}</div>`; };
      const dibuja = () => { preguntas($('#cpq'), L, responde, repinta); cab(); };
      dibuja(); $('#cpq').addEventListener('click', ev => { if (ev.target.matches('[data-lu]')) cab(); });
      if ($('#cdes')) $('#cdes').onclick = async ev => { ev.target.disabled = true; try { await responde(deshacer, null); await repinta(null); } catch (e) { ev.target.disabled = false; ev.target.parentElement.insertAdjacentHTML('beforeend', `<span class="err"> ${esc(e.message)}</span>`); } };
      if (!$('#ctodo')) return;
      const lista = () => { const W = buscado.toLowerCase().split(/\s+/).filter(Boolean), R = P.filter(p => W.every(w => p.name.toLowerCase().includes(w))), V = R.slice(0, 20);
        $('#cl').innerHTML = `${V.map(p => `<div class="card"><div class="t">${esc(p.name)}</div><div class="m">${p.contado == null ? 'Todavía no lo has contado' : `Contaste <b>${nn(p.contado)}</b>`}${ap || p.contado == null ? '' : p.diferencia ? ` · diferencia con Zoho <b class="neg">${p.diferencia > 0 ? '+' : ''}${nn(p.diferencia)}</b>` : ' · igual que Zoho ✓'}</div>
          ${p.movs.map(m => { const [t, s] = movTxt(m, ap), fijo = m.bayonne || m.kind === 'adj' || m.final == null || !m.contado_desde; return `<div class="ro" style="padding:9px 0;min-height:0"><span class="g"><span class="m"><b>${esc(t)}</b> · ${when(m.t)}</span><span class="m">${esc(s)}</span></span>${fijo ? '' : `<button class="link" data-ev="${m.event_id}" data-c="${m.final === 'antes' ? 'despues' : 'antes'}">Cambiar</button>`}</div>`; }).join('')}
          ${Number(p.en_espera) ? `<div class="m">Incluye ${nn(p.en_espera)} de una orden en espera.</div>` : ''}</div>`).join('') || '<p class="help">No encontré ese producto.</p>'}${R.length > V.length ? `<p class="help">Hay ${R.length - V.length} productos más. Escribe el nombre para buscarlos.</p>` : ''}`;
        $('#cl').querySelectorAll('[data-ev]').forEach(b => b.onclick = async () => { b.disabled = true; abierto = true; try { await responde([Number(b.dataset.ev)], b.dataset.c); await repinta([Number(b.dataset.ev)]); } catch (e) { b.disabled = false; b.insertAdjacentHTML('afterend', `<span class="err">${esc(e.message)}</span>`); } }); };
      $('#cq').oninput = ev => { buscado = ev.target.value; lista(); }; $('#ctodo').ontoggle = ev => { abierto = ev.target.open; if (abierto && !$('#cl').innerHTML) lista(); }; if (abierto) lista();
    };
    await pinta();
  }
  return { pantalla, preguntas, aviso };
}
