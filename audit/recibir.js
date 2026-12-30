// Prime Audit · abrir una P.O. que todavía no tiene Bill y marcar lo que vino y lo que no.
// No suma al conteo de PI9 ni cambia Zoho; el inventario de Audit sí usa estas marcas. Lo que no se ha guardado queda en este teléfono.
const K = 'audit.po.';
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16));

export function crearRecibir({ llegada, $, esc, nn, pl, when, rpc, imprimir }) {
  const pide = (op, po, x = {}) => rpc('audit_po_recibo', { op, p:{ po, ...x } });
  const lee = po => { try { return JSON.parse(localStorage.getItem(K + po)); } catch { return null; } };

  // Si el Bill se marcó después que la P.O., vale lo del Bill (v.ahora, por producto). Un producto en dos líneas se reparte de arriba a abajo.
  const vale = v => {
    const L = (v.marca?.lineas || (v.ahora ? v.lineas : [])).map(l => ({ ...l, llego:l.llego == null ? null : Number(l.llego) }));
    for (const [id, q] of Object.entries(v.ahora || {})) {
      const mias = L.filter(l => l.item_id === id); if (!mias.length || mias.reduce((a, l) => a + (l.llego || 0), 0) === Number(q) && mias.every(l => l.llego != null)) continue;
      let queda = Number(q); mias.forEach((l, i) => { l.llego = i === mias.length - 1 ? queda : Math.min(queda, Number(l.pedido)); queda -= l.llego; });
    }
    return L;
  };

  async function pantalla(po) {
    const m = $('#m'); m.innerHTML = '<p class="help">Abriendo…</p>';
    const aqui = () => document.body.contains(m) && document.body.dataset.t === 'recibir';
    let v;
    const error = t => { m.innerHTML = `<p class="err">${esc(t)}</p><button class="go" id="otra">Probar otra vez</button>`; $('#otra').onclick = () => pantalla(po); };
    try {
      v = await pide('leer', po); if (v && !v.leyendo) v = await pide('ver', po); // «ver» trae lo que vale hoy, también lo que se anotó sin P.O.
      for (let i = 0; v?.leyendo && i < (v.lineas ? 8 : 45); i++) {
        if (!aqui()) return;
        m.innerHTML = '<p class="help">Leyendo los productos en Zoho…</p>';
        await new Promise(z => setTimeout(z, 1500)); v = await pide('ver', po);
      }
    } catch (e) { if (aqui()) error(e.message); return; }
    if (!aqui()) return;
    if (!v?.lineas) { error(v?.error || 'No pude leer los productos de esta P.O.'); return; }

    if (llegada && await llegada.pregunta(m, 'po:' + v.po.toUpperCase(), () => pantalla(po))) return; if (!aqui()) return;
    const base = v.marca?.id || 0, L = v.lineas;
    const guardado = () => ({ base, nota:v.marca?.nota || '', llego:Object.fromEntries(vale(v).filter(l => l.llego != null).map(l => [l.k, l.llego])) });
    // Lo que quedó sin guardar en este teléfono, si nadie guardó otra cosa después.
    const b = lee(v.po), S = b && b.base === base ? b : guardado(); if (S === b && !base) S.llego = { ...guardado().llego, ...b.llego };
    let sucio = !!(b && b.base === base), guardando = false;
    const perdido = b && b.base !== base;
    const req = { id:null };
    const cambia = () => { sucio = true; req.id = null; try { localStorage.setItem(K + v.po, JSON.stringify(S)); } catch { /* sin espacio: sigue en pantalla */ } pie(); };

    m.innerHTML = `<div class="card"><div class="t">${esc(v.po)} · ${esc(v.vendor)}</div><div class="m">${esc(v.date)} · ${pl(L.length, 'producto', 'productos')} · ${nn(L.reduce((a, l) => a + Number(l.pedido), 0))} cajas pedidas</div>
        <div class="m" id="est"></div><button class="go" id="pim" style="width:100%;margin-top:10px">🖨️ Imprimir la P.O. con las marcas</button></div>
      ${v.vieja || v.leyendo || v.error ? `<p class="err">No pude ver si el jefe cambió esta P.O. hoy. Esta es la última lista que tengo.</p>` : ''}
      ${perdido ? '<p class="err">Esta P.O. se guardó en otro teléfono. Aquí ves esa versión.</p>' : ''}
      <p class="help">Marca cada producto cuando revises sus cajas. Esto cambia el inventario de Audit. No suma al conteo de PI9 ni cambia Zoho.</p>
      <div class="bar"><input id="pq" type="search" placeholder="Buscar producto"></div>
      <div id="pl">${L.map((l, i) => `<div class="card" data-l="${i}"><div class="row"><div style="flex:1"><div class="t">${esc(l.name)}</div><div class="m">Pedido: <b>${nn(l.pedido)}</b></div></div><span class="est" data-e></span></div>
        <div class="btns3"><button data-c="todo">✅ Vino todo</button><button data-c="otra">⚠️ Otra cantidad</button><button data-c="no">❌ No vino</button></div>
        <div data-n hidden><label class="m">¿Cuántas cajas vinieron? <input type="number" inputmode="decimal" min="0" step="any" style="width:110px"></label></div></div>`).join('')}</div>
      <div class="card"><label class="t" for="pnota">¿Vino algo que no está en la lista, o roto?</label><textarea id="pnota" rows="3" maxlength="1000" style="width:100%;margin-top:8px;font:inherit" placeholder="Escríbelo aquí">${esc(S.nota)}</textarea></div>
      <div id="perr"></div>
      <div class="multi"><span id="mn"></span><button class="go" id="pok">Guardar</button></div>`;

    const llego = l => S.llego[l.k];
    const pinta = (el, l) => {
      const x = llego(l), ped = Number(l.pedido), otra = x != null && x !== ped && x !== 0 || el.dataset.abierto === '1';
      const sel = { todo:x != null && x === ped && !otra, otra, no:x === 0 && !otra };
      el.querySelectorAll('[data-c]').forEach(z => z.classList.toggle('sel', sel[z.dataset.c]));
      const e = el.querySelector('[data-e]');
      e.className = `est ${x == null ? '' : x === ped ? 'completo' : 'falto'}`;
      e.textContent = x == null ? 'Sin revisar' : x === ped ? 'Completo' : x === 0 ? 'No vino' : x < ped ? `Vinieron ${nn(x)}, faltan ${nn(ped - x)}` : `Vinieron ${nn(x)}, sobran ${nn(x - ped)}`;
      el.querySelector('[data-n]').hidden = !otra;
    };
    const pie = () => {
      const r = L.filter(l => llego(l) != null), f = r.filter(l => llego(l) < Number(l.pedido)), s = r.filter(l => llego(l) > Number(l.pedido));
      $('#mn').textContent = `${r.length} de ${L.length} revisados`;
      $('#pok').disabled = guardando || !sucio; $('#pok').textContent = guardando ? 'Guardando…' : sucio ? 'Guardar' : base || v.marca ? 'Guardado ✓' : 'Guardar';
      $('#pim').hidden = !v.marca; $('#pim').disabled = sucio || guardando;
      $('#est').innerHTML = `${r.length ? `Vinieron <b>${nn(r.reduce((a, l) => a + llego(l), 0))}</b> cajas de lo revisado.` : ''}${f.length ? `<br>Falta: ${f.map(l => `${esc(l.name)} (${nn(l.pedido - llego(l))})`).join(', ')}` : ''}${s.length ? `<br>Sobra: ${s.map(l => `${esc(l.name)} (${nn(llego(l) - l.pedido)})`).join(', ')}` : ''}
        ${sucio ? '<br><b>Hay cambios sin guardar.</b>' : v.marca ? `<br>Guardado ${when(v.marca.at)}` : ''}`;
    };
    document.querySelectorAll('#pl [data-l]').forEach(el => {
      const l = L[el.dataset.l], inp = el.querySelector('input');
      if (llego(l) != null && llego(l) !== Number(l.pedido) && llego(l) !== 0) inp.value = llego(l);
      el.querySelectorAll('[data-c]').forEach(z => z.onclick = () => {
        const c = z.dataset.c, ya = z.classList.contains('sel');
        el.dataset.abierto = c === 'otra' && !ya ? '1' : '';
        if (ya || c === 'otra') delete S.llego[l.k]; else S.llego[l.k] = c === 'todo' ? Number(l.pedido) : 0;
        inp.value = ''; cambia(); pinta(el, l);
        if (el.dataset.abierto) inp.focus();
      });
      inp.oninput = () => { el.dataset.abierto = '1'; const n = inp.value.trim() === '' ? null : Number(inp.value);
        if (n == null || !(n >= 0)) delete S.llego[l.k]; else S.llego[l.k] = n;
        cambia(); pinta(el, l); };
      pinta(el, l);
    });
    $('#pq').oninput = () => { const w = $('#pq').value.toUpperCase().split(/\s+/).filter(Boolean);
      document.querySelectorAll('#pl [data-l]').forEach(el => { const n = L[el.dataset.l].name.toUpperCase().split(/\s+/); el.hidden = !w.every(x => n.some(y => y.startsWith(x))); }); };
    $('#pim').onclick = () => imprimir(v.po);
    $('#pnota').oninput = () => { S.nota = $('#pnota').value; cambia(); };
    $('#pok').onclick = async () => {
      if (guardando) return;
      guardando = true; $('#perr').innerHTML = ''; req.id ||= uuid(); pie();
      const mando = JSON.stringify(S);
      try {
        await pide('guardar', v.po, { req:req.id, base, nota:S.nota, lineas:L.filter(l => llego(l) != null).map(l => ({ k:l.k, llego:llego(l) })) });
        // Si tocó algo mientras se guardaba, eso sigue pendiente en este teléfono.
        const mas = JSON.stringify(S) !== mando, nuevo = await pide('ver', v.po);
        if (mas) localStorage.setItem(K + v.po, JSON.stringify({ ...S, base:nuevo.marca.id })); else localStorage.removeItem(K + v.po);
        if (aqui()) { const y = scrollY; await pantalla(po); scrollTo(0, y); }
      } catch (e) { guardando = false; if (aqui()) { $('#perr').innerHTML = `<p class="err">No se guardó: ${esc(e.message)} Lo que marcaste sigue en este teléfono.</p>`; pie(); } }
    };
    pie();
  }

  // Cuando ya hay Bill: lo que se marcó al recibir contra lo que dice el Bill.
  async function contraBill(el, po, lineas, despues, corregir) {
    let v; try { v = await pide('ver', po); } catch { return; }
    if (!v?.marca || !document.body.contains(el)) return;
    // Si ya marcó el Bill después (llegó lo que faltaba), esa marca manda: aquí solo sale lo que él recibió y el Bill no trae.
    const luego = !!despues && Date.parse(despues) > Date.parse(v.marca.at), marcas = vale(v);
    const suma = (xs, q) => xs.reduce((a, l) => { const k = l.item_id || l.name; const z = a.get(k) || { name:l.name, q:0 }; z.q += Number(q(l)); return a.set(k, z); }, new Map());
    const rev = marcas.filter(l => l.llego != null), vino = suma(rev, l => l.llego), sin = new Set(marcas.filter(l => l.llego == null).map(l => l.item_id || l.name)), bill = suma(lineas, l => l.qty);
    const dif = [...new Set([...vino.keys(), ...bill.keys()])].filter(k => !sin.has(k) && (vino.has(k) || !/^SERVICE/i.test(bill.get(k).name))).map(k => ({ name:(vino.get(k) || bill.get(k)).name, v:vino.get(k)?.q || 0, b:bill.get(k)?.q || 0 })).filter(d => luego ? !d.b && d.v : d.v !== d.b);
    if (luego && !dif.length) return;
    el.innerHTML = `<div class="card ${dif.length ? 'bad' : ''}"><div class="t">Lo que marcaste al recibir</div><div class="m">${when(v.marca.at)} · ${rev.length} de ${v.marca.lineas.length} revisados</div>
      ${dif.length ? dif.map(d => `<div class="m">• ${esc(d.name)}: el Bill dice <b>${nn(d.b)}</b>, vinieron <b>${nn(d.v)}</b></div>`).join('') : '<div class="m">✓ Lo revisado es igual al Bill.</div>'}
      ${v.marca.nota ? `<div class="m">Nota: ${esc(v.marca.nota)}</div>` : ''}
      ${dif.length ? '<p class="help" style="margin:8px 0 0">¿Lo marcaste mal? Corrígelo aquí. Si marcaste bien, lo que está mal es el Bill.</p>' : ''}
      <button class="go" id="pcor" style="width:100%;margin-top:8px">✏️ Corregir lo que marqué</button></div>`;
    el.querySelector('#pcor').onclick = () => corregir(v.po);
  }
  return { pantalla, contraBill };
}
