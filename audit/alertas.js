// Prime Audit · «Alertas de Zoho»: solo lo raro desde el conteo, junto por factura y en palabras simples. Solo lee.
export function crearAlertas({ $, esc, nn, pl, when, rpc, abrir, producto, ir, fotos }) {
  const corto = n => String(n || '').replace(/^INV-/, '');
  const doc = x => `${x.kind === 'inv' ? 'Factura' : x.kind === 'bill' ? 'Bill' : x.kind === 'adj' ? 'Ajuste' : 'Documento'} ${esc(corto(x.number))}`;
  const cajas = q => `${nn(Math.abs(q))} ${Math.abs(q) === 1 ? 'caja' : 'cajas'}`;
  const sumo = q => `Zoho ${q > 0 ? 'sumó' : 'restó'} <b>${cajas(q)}</b>`;
  const lin = (l, t) => `<button class="ro" data-pr="${esc(l.item_id || '')}" data-pn="${esc(l.name || '')}">${fotos.hueco(l.item_id, l.name)}<span class="g"><span class="t">${esc(l.name || 'Producto')}</span><span class="m">${t}</span></span><span class="x">›</span></button>`;
  const varias = H => H.length > 5 ? `${H.slice(0, 4).join('')}<details class="otros2"><summary class="ro"><span class="g t">Ver ${H.length - 4} más</span><span class="x">›</span></summary>${H.slice(4).join('')}</details>` : H.join('');
  const card = (tit, sub, H, num, kind) => `<div class="lst al"><div class="alc"><div class="t">${tit}</div>${sub ? `<div class="m">${sub}</div>` : ''}${num ? `<button class="link" data-dn="${esc(num)}" data-dk="${esc(kind)}">${kind === 'inv' ? 'Ver la factura' : 'Ver el Bill'}</button>` : ''}</div>${varias(H)}</div>`;
  const ver = k => ['inv', 'bill'].includes(k);

  const docs = X => X.map(x => card(x.borrada ? `El jefe borró: ${doc(x)}` : x.kind === 'adj' ? `Ajuste en Zoho: ${esc(x.number)}` : `El jefe cambió: ${doc(x)}`, [esc(x.party || ''), when(x.cuando)].filter(Boolean).join(' · '),
    x.lineas.map(l => lin(l, x.borrada || x.kind === 'adj' ? sumo(l.zoho) : `Decía ${nn(l.antes)}, ahora dice <b>${nn(l.ahora)}</b>`)), ver(x.kind) ? x.number : '', x.kind));
  const sueltos = X => X.length ? [card('Zoho cambió y no encontré por qué', 'Ninguna factura, Bill o ajuste lo explica.', X.map(x => lin(x, `${sumo(x.qty)} · ${when(x.cuando)}`)))] : [];
  const dobles = X => X.map(x => card(`¿Factura doble? ${esc(corto(x.n1))} y ${esc(corto(x.n2))}`, `${esc(x.party || '')} · mismos productos y cantidades en menos de un día`, x.lineas.map(l => lin(l, `${cajas(l.qty)} en cada una`)), x.n2, 'inv'));
  const sabidas = X => X.map(x => card(doc(x), esc(x.party || ''), x.lineas.map(l => { const d = +(l.zoho - l.real).toFixed(3), b = x.kind === 'bill';
    return lin(l, `Zoho dice ${nn(l.zoho)}, ${b ? 'llegó' : 'salió'} ${nn(l.real)}. Zoho ${b ? 'sumó' : 'restó'} <b>${nn(Math.abs(d))} de ${d > 0 ? 'más' : 'menos'}</b>.`); }), x.number, x.kind));

  return async function pantalla(antes = false) {
    $('#m').innerHTML = '<div id="r">Cargando…</div>';
    let X; try { X = await rpc('audit_alertas', { p:{ antes } }); } catch (e) { if ($('#r')) $('#r').innerHTML = `<p class="err">No pude leer las alertas: ${esc(e.message)}</p>`; return; }
    if (!$('#r') || document.body.dataset.t !== 'alertas') return;
    const dia = new Date(X.desde).toLocaleDateString('es-US', { timeZone:'America/New_York', day:'numeric', month:'long' });
    const N = [...X.negativos.length ? [card('Zoho dice menos de cero', 'Es imposible tener menos de cero: falta un Bill o sobra una factura.', X.negativos.map(l => lin(l, `Zoho dice <b>${nn(l.qty)}</b>`)))] : [],
      ...X.draft.length ? [`<div class="lst al"><div class="alc"><div class="t">Facturas que siguen en Draft</div><div class="m">Zoho todavía no restó esas cajas.</div></div>${X.draft.map(x => `<button class="ro" data-dn="${esc(x.number)}" data-dk="inv"><span class="g"><span class="t">${esc(corto(x.number))} · ${esc(x.party || '')}</span><span class="m">Desde hace ${pl(x.dias, 'día', 'días')}</span></span><span class="x">›</span></button>`).join('')}</div>`] : [],
      ...sueltos(X.sueltos), ...docs(X.docs), ...dobles(X.dobles)], S = sabidas(X.sabidas);
    $('#r').innerHTML = `<p class="help">${antes ? `Lo de <b>antes del conteo</b> (${dia}). Ya no hay que hacer nada: el conteo lo corrigió.` : `Solo lo raro, desde el conteo (${dia}). Lo normal no sale aquí.`}</p>
      ${N.length ? N.join('') : `<p class="help pos">✅ Nada raro${antes ? '' : ' desde el conteo'}.</p>`}
      ${S.length ? `<details class="mas"><summary>Ya las sabes: ${antes ? 'no cuadraban con lo que marcaste' : 'falta que el jefe las corrija'} (${S.length})</summary><p class="help" style="margin:8px 2px">Las marcaste tú y salen en el reporte para el jefe.</p>${S.join('')}</details>` : ''}
      <div class="lst" style="margin-top:18px"><button class="ro" id="alv"><span class="g t">${antes ? 'Ver las de ahora' : 'Ver las de antes del conteo'}</span><span class="x">›</span></button>
        <button class="ro" id="dep"><span class="g"><span class="t">Limpiar productos</span><span class="m">Para que un producto no dé más alertas</span></span><span class="x">›</span></button>
        <button class="ro" id="ocu"><span class="g t">Productos ocultos</span><span class="x">›</span></button></div>`;
    $('#alv').onclick = () => { pantalla(!antes); scrollTo(0, 0); }; $('#dep').onclick = () => ir('depurar'); $('#ocu').onclick = () => ir('ocultos');
    $('#r').querySelectorAll('[data-dn]').forEach(b => { b.onclick = () => abrir(b.dataset.dn, b.dataset.dk); });
    $('#r').querySelectorAll('[data-pr]').forEach(b => { b.onclick = () => b.dataset.pr && producto(b.dataset.pr, b.dataset.pn); });
    fotos.pinta($('#r'));
  };
}
