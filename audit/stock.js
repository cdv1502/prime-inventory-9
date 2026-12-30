// Prime Audit · nuestro stock: aviso al preparar una orden, «En Zoho pero no ha llegado» y productos para contar.
// Nuestro stock = lo que él contó + lo que marcó que llegó − lo que marcó que salió. Zoho no decide, y nada de esto escribe en Zoho.
// Es solo una ayuda: si la central no contesta, no sale ningún aviso y todo lo demás sigue igual.
const COLA = 'audit.stock.cola';

// Compara lo marcado con nuestro stock. pedido = null si el producto no está en la orden. tipo null = solo un recordatorio.
export function revisa(st, { item_id, name, pedido, salio }, nn = x => x) {
  if (!st) return null;
  const r3 = x => +Number(x).toFixed(3), hay = Math.max(0, r3(st.hay)), ap = st.apartado || [], apart = Math.min(hay, r3(ap.reduce((a, x) => a + Number(x.qty), 0))), libre = r3(hay - apart);
  const caso = (tipo, txt) => ({ item_id, name, pedido, salio, nuestro:hay, tipo, txt });
  if (salio > hay) return caso('no_hay', hay ? `Según Audit solo hay ${nn(hay)}.` : 'Según Audit no hay.');
  if (pedido != null && salio < pedido && libre > salio) return caso('hay', salio ? `Según Audit quedan ${nn(r3(libre - salio))} más. Búscalo otra vez.` : `Según Audit hay ${nn(libre)}. Búscalo otra vez.`);
  if (salio > libre) return caso(null, `Según Audit hay ${nn(hay)}, y ${nn(apart)} ${apart === 1 ? 'está apartada' : 'están apartadas'} para ${ap.map(x => String(x.number).replace(/^INV-/, '')).join(', ')}. Si usaste de esas, corrige esa orden.`);
  return null;
}

export function crearStock({ $, esc, nn, pl, when, rpc, write, recibirPo, abrirBill }) {
  const pide = (op, p = {}) => rpc('audit_stock', { op, p });
  const lee = (number, items) => items.length ? pide('aviso', { number, items }).then(x => x || {}).catch(() => ({})) : Promise.resolve({});
  const cola = () => { try { return JSON.parse(localStorage.getItem(COLA)) || []; } catch { return []; } };
  // Lo que no se pudo anotar por falta de internet se manda al abrir Hoy.
  let yendo = false;
  async function pendientes() {
    if (yendo) return; yendo = true;
    try { for (let c = cola(); c.length; c = cola()) { await pide('anotar', c[0]); localStorage.setItem(COLA, JSON.stringify(cola().slice(1))); } } catch { /* otra vez será */ } finally { yendo = false; }
  }
  function anota(number, casos) {
    const x = casos.filter(c => c.tipo).map(({ item_id, tipo, salio, pedido, nuestro }) => ({ item_id, tipo, salio, pedido, nuestro })); if (!x.length) return;
    try { localStorage.setItem(COLA, JSON.stringify([...cola(), { number, casos:x }].slice(-50))); } catch { /* sin espacio */ }
    pendientes();
  }
  const caja = (C, bien) => { const cuenta = C.some(c => c.tipo);
    return bien ? `<div class="m" id="stc" style="margin:0 2px 12px">✓ Está bien así.${cuenta ? ' Al terminar, quedan en «Productos para contar».' : ''}</div>`
      : `<div class="warnbox" id="stc" style="margin-bottom:12px"><b>⚠️ No cuadra con nuestro stock</b>${C.map(c => `<div style="margin-top:6px"><b>${esc(c.name)}</b>: marcaste ${nn(c.salio)}. ${esc(c.txt)}</div>`).join('')}
        ${C.some(c => c.tipo === 'no_hay') ? '<div style="margin-top:6px">¿Acaba de llegar? Márcalo también en Órdenes, Compras (P.O.). Si no tiene P.O., toca ahí «Llegó sin P.O.».</div>' : ''}
        <div class="two"><button class="sb" id="stv">Volver a mirar</button><button class="sb" id="stb">Está bien así</button></div>${cuenta ? '<div class="m" style="margin-top:8px">Puedes terminar igual. Estos productos quedan anotados para contarlos.</div>' : ''}</div>`; };

  // ---- Compras: Zoho ya sumó estas cajas y él no ha marcado que llegaron ----
  async function llegadas(el, recarga) {
    let X; try { X = await pide('llegadas'); } catch { if (el.isConnected) el.innerHTML = '<p class="err">No pude leer lo que falta por llegar. Prueba en un momento.</p>'; return; }
    if (!el.isConnected || !X?.length) { if (el.isConnected) el.innerHTML = ''; return; }
    el.innerHTML = `<h2 class="gt"><span class="pt p3"></span>En Zoho pero no ha llegado<em>${X.length}</em></h2><p class="help">El jefe ya sumó estas cajas en Zoho. Dime cuando lleguen.</p>${X.map((x, i) => `<div class="card" data-ll="${i}">
      <div class="t">${esc(x.po || 'Bill ' + x.number)} · ${esc(x.vendor || '')}</div><div class="m">${x.po ? `Bill ${esc(x.number)} · ` : ''}${x.dias < 1 ? 'desde hoy' : `hace ${pl(x.dias, 'día', 'días')}`}${x.marca_at ? ' · <b>llegó incompleto</b>' : ''}</div>
      ${x.lineas.slice(0, 6).map(l => `<div class="ro" style="padding:6px 0"><span class="g"><span class="t">${esc(l.name)}</span>${Number(l.llego) ? `<span class="m">Llegaron ${nn(l.llego)} de ${nn(l.bill)}</span>` : ''}</span><b class="q">${nn(l.falta)}</b></div>`).join('')}${x.lineas.length > 6 ? `<div class="m">y ${pl(x.lineas.length - 6, 'producto más', 'productos más')}</div>` : ''}
      <div data-ac></div></div>`).join('')}`;
    el.querySelectorAll('[data-ll]').forEach(c => { const x = X[c.dataset.ll], ac = c.querySelector('[data-ac]');
      const abre = () => x.po ? recibirPo(x.po) : abrirBill(x.number);
      const guarda = async nota => { ac.querySelectorAll('button').forEach(b => { b.disabled = true; });
        try { await write('despacho', { kind:'bill', doc_id:x.doc_id, estado:'completo', lineas:[], nota }); recarga(); }
        catch (e) { if (ac.isConnected) { botones(); ac.insertAdjacentHTML('beforeend', `<p class="err">No se guardó: ${esc(e.message)}</p>`); } } };
      // Si contó esos productos después del Bill, hay que saber si ya estaban: si no, se sumarían dos veces.
      const pregunta = sigue => { ac.innerHTML = `<p style="margin:10px 0 0;font-weight:650">¿Estas cajas ya estaban aquí cuando contaste?</p><div class="two"><button class="sb" data-s>Sí, ya estaban</button><button class="sb" data-n>No, llegaron después</button></div><button class="link" data-c style="display:block;margin:12px auto 0">Cancelar</button>`;
        ac.querySelector('[data-s]').onclick = () => guarda('Llegó antes de contar'); ac.querySelector('[data-n]').onclick = sigue; ac.querySelector('[data-c]').onclick = botones; };
      const seguro = () => { ac.innerHTML = `<p style="margin:10px 0 0;font-weight:650">¿Llegó todo lo de esta lista?</p><div class="two"><button class="sb ok" data-s>Sí, todo</button><button class="sb" data-c>No</button></div>`; ac.querySelector('[data-s]').onclick = () => guarda(null); ac.querySelector('[data-c]').onclick = botones; };
      // El jefe las mandó de otro warehouse o del proveedor: nunca pasan por aquí. No suman a nuestro stock, y en la factura no son faltante.
      const fue = (op, p = {}) => rpc('audit_fue_directo', { op, p:{ doc_id:x.doc_id, ...p } }), falla = e => { if (ac.isConnected) { botones(); ac.insertAdjacentHTML('beforeend', `<p class="err">No se guardó: ${esc(e.message)}</p>`); } };
      const directo = async () => { ac.innerHTML = '<p class="m">Buscando la factura…</p>'; let F; try { F = await fue('opciones'); } catch (e) { return falla(e); } if (!ac.isConnected) return;
        const req = crypto.randomUUID(), corto = n => esc(String(n).replace(/^INV-/, ''));
        ac.innerHTML = `<p style="margin:10px 0 0;font-weight:650">${F.length ? '¿En qué factura iban estas cajas?' : 'No encontré una factura a la que le falten justo estas cajas. ¿Seguro que fueron directo al cliente?'}</p>${F.map((f, i) => `<button class="sb" data-f="${i}" style="width:100%;margin-top:8px">${corto(f.number)} · ${esc(f.party || '')}</button>`).join('')}
          <button class="sb" data-f="-1" style="width:100%;margin-top:8px">${F.length ? 'No sé cuál' : 'Sí, fueron directo'}</button><button class="link" data-c style="display:block;margin:12px auto 0">Cancelar</button>`;
        ac.querySelector('[data-c]').onclick = botones;
        ac.querySelectorAll('[data-f]').forEach(b => b.onclick = async () => { const f = F[b.dataset.f]; ac.querySelectorAll('button').forEach(z => { z.disabled = true; });
          try { await fue('guardar', { req, inv_doc_id:f?.doc_id || null }); } catch (e) { return falla(e); }
          if (!ac.isConnected) return;
          ac.innerHTML = `<p class="m pos" style="margin:10px 0 0">✓ Anotado: ${f ? `iban en la ${corto(f.number)}` : 'fueron directo al cliente'}. No suman a tu stock.</p><button class="link" data-des style="margin-top:8px">Deshacer</button>`;
          ac.querySelector('[data-des]').onclick = async ev => { ev.target.disabled = true; try { await fue('deshacer', { req }); if (ac.isConnected) botones(); } catch (e) { if (ac.isConnected) { ev.target.disabled = false; ac.insertAdjacentHTML('beforeend', `<p class="err">${esc(e.message)}</p>`); } } }; }); };
      const botones = () => { ac.innerHTML = `<div class="two">${x.puede ? `<button class="sb ok" data-ya>${x.marca_at ? 'Ya llegó lo que faltaba' : 'Ya llegó'}</button>` : ''}<button class="sb" data-inc>${x.marca_at || !x.puede ? 'Abrir y marcar' : 'Llegó incompleto'}</button></div>${x.puede ? '<button class="sb" data-dir style="width:100%;margin-top:8px">🚚 No viene: fue directo al cliente</button>' : ''}`;
        if (x.puede) ac.querySelector('[data-dir]').onclick = directo;
        const con = f => () => x.contado_despues && !x.marca_at ? pregunta(f) : f();
        if (x.puede) ac.querySelector('[data-ya]').onclick = con(seguro); ac.querySelector('[data-inc]').onclick = con(abre); };
      botones(); });
  }

  // ---- Productos para contar ----
  async function contar() {
    const m = $('#m'); m.innerHTML = '<p class="help">Cargando…</p>'; await pendientes();
    const aqui = () => m.isConnected && document.body.dataset.t === 'contar';
    let X; try { X = await pide('por_contar'); } catch (e) { if (aqui()) m.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    if (!aqui()) return;
    m.innerHTML = `<h2 class="gt">Por contar<em>${X.length}</em></h2>${X.length ? `<p class="help">No cuadraron cuando preparaste una orden. Cuenta todas las cajas que hay ahora en el warehouse, también las apartadas. No cambia Zoho.</p>` : '<p class="help">✅ Nada para contar.</p>'}
      ${X.map((x, i) => `<div class="card" data-pc="${i}"><div class="t">${esc(x.name)}</div>${x.casos.map(c => `<div class="m">${esc(String(c.number).replace(/^INV-/, ''))} · ${when(c.at)}: ${c.tipo === 'hay' ? `salieron ${nn(c.salio)} de ${nn(c.pedido)}, y según Audit había ${nn(c.nuestro)}` : `salieron ${nn(c.salio)}, y según Audit había ${nn(c.nuestro)}`}</div>`).join('')}
        <div class="m">Según Audit ahora hay <b>${x.hay == null ? '?' : nn(Math.max(0, x.hay))}</b>${Number(x.apartado) ? `, con ${nn(x.apartado)} apartadas para una orden en espera` : ''}.</div>
        <div class="row" style="margin-top:10px;gap:8px"><input type="number" inputmode="decimal" min="0" step="any" placeholder="¿Cuántas hay?" aria-label="Cajas de ${esc(x.name)}" style="flex:1;min-width:0"><button class="go">Guardar</button></div><div data-e></div></div>`).join('')}`;
    m.querySelectorAll('[data-pc]').forEach(c => { const x = X[c.dataset.pc], i = c.querySelector('input'), b = c.querySelector('button');
      b.onclick = async () => { const n = Number(i.value); if (i.value.trim() === '' || !(n >= 0)) { c.querySelector('[data-e]').innerHTML = '<p class="err">Escribe cuántas cajas hay.</p>'; return; }
        b.disabled = true; try { await pide('contado', { item_id:x.item_id, qty:n }); if (aqui()) c.innerHTML = `<div class="t">${esc(x.name)}</div><div class="m pos">✓ Guardado: ${nn(n)}</div>`; }
        catch (e) { b.disabled = false; if (aqui()) c.querySelector('[data-e]').innerHTML = `<p class="err">No se guardó: ${esc(e.message)}</p>`; } }; });
  }
  return { lee, revisa:(s, x) => revisa(s, x, nn), caja, anota, pendientes, llegadas, contar };
}
