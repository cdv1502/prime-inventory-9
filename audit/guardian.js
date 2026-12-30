// Prime Audit · Guardián de Zoho: lo que el jefe movió, y solo lo raro para mirar. Y la foto de cada noche. Solo lee: nunca cambia Zoho, el conteo ni las marcas.
// Un aviso desaparece solo cuando Zoho queda bien. «Ya lo sé» lo guarda aparte, y vuelve si las cantidades cambian.
const corto = n => String(n || '').replace(/^INV-/, '');
const GRUPO = ['suelto', 'nombre', 'apagado', 'producto', 'negativo'];   // salen juntos, en una sola tarjeta

// Cuenta los movimientos y las tarjetas. Un raro que ya sabe no se cuenta como raro.
export function cuenta(X) {
  const raro = m => X.casos.some(c => c.kind === m.kind && c.doc_id === m.doc_id), movs = X.movs.map(m => ({ ...m, v:m.v !== 'raro' ? m.v : raro(m) ? 'raro' : 'sabido' }));
  const n = v => movs.filter(m => m.v === v).length;
  return { movs, total:movs.length, bien:n('bien') + n('sabido'), raros:n('raro'), falta:n('falta'), avisos:X.casos.filter(c => !GRUPO.includes(c.tipo)).length + GRUPO.filter(t => X.casos.some(c => c.tipo === t)).length };
}

export function crearGuardian({ $, esc, nn, pl, when, rpc, abrir, producto, ir, fotos }) {
  const pide = (op, p = {}) => rpc('audit_guardian', { op, p });
  const cajas = q => `${nn(Math.abs(q))} ${Math.abs(q) === 1 ? 'caja' : 'cajas'}`, sobra = q => `Zoho tiene <b>${nn(Math.abs(q))} de ${q > 0 ? 'más' : 'menos'}</b>`;
  const fecha = (d, o = { weekday:'long', day:'numeric', month:'long' }) => new Date(d + 'T12:00:00Z').toLocaleDateString('es-US', { timeZone:'UTC', ...o });
  const desde = X => { const d = Math.round((Date.parse(X.hoy) - Date.parse(X.desde)) / 864e5); return d === 0 ? 'Hoy' : d === 1 ? 'Desde ayer' : `Desde el ${fecha(X.desde, { weekday:'long', day:'numeric' })}`; };
  const partes = (c, sep) => [`${nn(c.bien)} bien`, c.raros && `<b>${pl(c.raros, 'raro', 'raros')}</b>`, c.falta && `${nn(c.falta)} por marcar`].filter(Boolean).join(sep);
  const suma = L => L.reduce((a, l) => a + Number(l.dif || 0), 0);

  const lin = (l, t) => `<button class="ro" data-pr="${esc(l.item_id || '')}" data-pn="${esc(l.name || '')}">${fotos.hueco(l.item_id, l.name)}<span class="g"><span class="t">${esc(l.name || 'Producto')}</span><span class="m">${t}</span></span><span class="x">›</span></button>`;
  const varias = H => H.length > 5 ? `${H.slice(0, 4).join('')}<details class="otros2"><summary class="ro"><span class="g t">Ver ${H.length - 4} más</span><span class="x">›</span></summary>${H.slice(4).join('')}</details>` : H.join('');
  // C = los avisos de la tarjeta (uno, o un grupo). ya = ya lo sabe.
  const tarjeta = (C, ya, tit, sub, H, quehacer = '', mas = '') => { const c = C[0], doc = ['inv', 'bill'].includes(c.kind);
    return `<div class="lst al" data-caso="${esc(c.tipo)}"><div class="alc"><div class="t">${tit}</div>${sub ? `<div class="m">${sub}</div>` : ''}</div>${varias(H)}<div class="alc">${quehacer ? `<div class="m" style="margin-bottom:8px">👉 ${quehacer}</div>` : ''}
      <div class="two">${doc ? `<button class="sb sm" data-dn="${esc(c.number)}" data-dk="${c.kind}">${c.kind === 'inv' ? 'Ver la factura' : 'Ver el Bill'}</button>` : ''}<button class="sb sm" data-ya="${esc(JSON.stringify(C.map(x => x.clave)))}">${ya ? 'Volver a avisar' : 'Ya lo sé'}</button></div>${mas}<div data-e></div></div></div>`; };
  const quien = c => [esc(c.party || ''), when(c.cuando)].filter(Boolean).join(' · ');
  const DOC = {
    repite:(C, ya) => { const c = C[0], x = c.extra, o = x.otros || [];
      return tarjeta(C, ya, `¿Compra que no llegó? ${esc(x.po || 'Bill ' + c.number)}`, `${quien(c)}<br>Suma justo lo que salió en la ${esc(corto(x.inv))} (${esc(x.cliente || '')}): <b>${cajas(x.cajas)}</b>.${o.length ? ` También trae otras ${cajas(suma(o))}: ${o.slice(0, 3).map(l => `${esc(l.name)} ${nn(l.dif)}`).join(', ')}${o.length > 3 ? '…' : ''}.` : ''}`,
        c.lineas.map(l => lin(l, `Salieron ${nn(l.dif)}, y Zoho volvió a sumar <b>${nn(l.dif)}</b>`)), `Si no llegó nada, Zoho tiene ${cajas(x.cajas)} de más. Pregúntale a tu jefe para qué es. Si sí llegó, márcala en Compras.`); },
    marca:(C, ya) => { const c = C[0], b = c.kind === 'bill';
      return tarjeta(C, ya, b ? `El Bill ${esc(c.number)} trae menos de lo que llegó` : `La factura ${esc(corto(c.number))} no dice lo que salió`, [c.extra?.po && esc(c.extra.po), esc(c.party || '')].filter(Boolean).join(' · '),
        c.lineas.map(l => lin(l, l.motivo === 'bayonne' ? `Se trajo de Bayonne, pero Zoho lo restó de aquí. ${sobra(l.dif)}.` : `${b ? 'El Bill' : 'La factura'} dice ${nn(l.zoho)}, ${b ? 'llegaron' : 'salieron'} ${nn(l.real)}. ${sobra(l.dif)}.`)), 'Falta que el jefe lo corrija en Zoho.'); },
    ajuste:(C, ya) => { const c = C[0]; return tarjeta(C, ya, `Ajuste que no conozco: ${esc(c.number || 'sin número')}`, quien(c), c.lineas.map(l => lin(l, `Zoho ${l.dif > 0 ? 'sumó' : 'restó'} <b>${cajas(l.dif)}</b>, y el producto no quedó bien`)), 'Pregúntale a tu jefe por qué lo hizo.'); },
    borrada:(C, ya) => { const c = C[0]; return tarjeta(C, ya, `El jefe borró la factura ${esc(corto(c.number))}, pero sí salió`, quien(c), c.lineas.map(l => lin(l, `Zoho devolvió ${cajas(l.dif)} que ya no están`)), 'Tiene que volver a hacer esa factura.'); },
    doble:(C, ya) => { const c = C[0]; return tarjeta(C, ya, `¿Factura doble? ${esc(corto(c.extra.otra))} y ${esc(corto(c.number))}`, `${quien(c)}<br>Mismos productos y cantidades en menos de un día.`, c.lineas.map(l => lin(l, `${cajas(l.dif)} en cada una`)), 'Si son dos pedidos de verdad, marca las dos y este aviso se quita solo.'); },
    producto:(C, ya) => tarjeta(C, ya, 'No cuadran y no sé por qué', 'Ninguna factura, compra o ajuste lo explica.', C.map(c => { const l = c.lineas[0]; return lin(l, `${sobra(l.dif)}.${l.bien ? ` Estaba bien hasta el ${fecha(l.bien, { day:'numeric', month:'long' })}.` : ''}`); })),
    suelto:(C, ya) => tarjeta(C, ya, 'Zoho cambió y no encontré por qué', 'Ninguna factura, compra o ajuste lo explica.', C.map(c => { const l = c.lineas[0]; return lin(l, `Zoho ${l.dif > 0 ? 'sumó' : 'restó'} <b>${cajas(l.dif)}</b> · ${when(c.cuando)}`); })),
    nombre:(C, ya) => tarjeta(C, ya, C.length === 1 ? 'Cambió el nombre de un producto' : `Cambió el nombre de ${C.length} productos`, '', C.map(c => { const l = c.lineas[0]; return lin(l, `Antes se llamaba <b>${esc(l.antes)}</b>`); }), 'Mira que siga siendo el mismo producto de la caja.'),
    apagado:(C, ya) => tarjeta(C, ya, 'Apagó productos que todavía tienen cajas', 'En Zoho ya no se pueden vender.', C.map(c => { const l = c.lineas[0]; return lin(l, `Quedan <b>${cajas(l.hay)}</b> en el warehouse`); })),
    negativo:(C, ya) => tarjeta(C, ya, 'Zoho dice menos de cero', 'Son productos que no contamos.', C.map(c => { const l = c.lineas[0]; return lin(l, `Zoho dice <b>${nn(l.dif)}</b>`); })),
  };
  // Un crédito (Credit Note) le sumó cajas a Zoho. Solo él sabe si volvieron: nuestro stock no cambia hasta que conteste.
  DOC.credito = (C, ya) => { const c = C[0], n = esc(c.number), e = c.extra.estado;
    if (e === 'no') return tarjeta(C, ya, `El crédito ${n} sumó cajas que no regresaron`, quien(c), c.lineas.map(l => lin(l, `${sobra(l.dif)}.`)), 'Sale en el informe semanal, para que el jefe las quite.', `<button class="link" data-cx="${esc(c.doc_id)}">Cambiar mi respuesta</button>`);
    if (e === 'borrado') return tarjeta(C, ya, `El jefe borró el crédito ${n}, pero la mercancía sí regresó`, quien(c), c.lineas.map(l => lin(l, `${sobra(l.dif)}.`)), 'Pregúntale a tu jefe por qué lo borró.', `<button class="link" data-cx="${esc(c.doc_id)}">Cambiar mi respuesta</button>`);
    return `<div class="lst al" data-caso="credito" data-cr="${esc(c.doc_id)}"><div class="alc"><div class="t">¿Regresó la mercancía? ${n}</div><div class="m">${quien(c)}<br>El jefe hizo este crédito, y Zoho sumó estas cajas.</div></div>${varias(c.lineas.map(l => lin(l, `Zoho sumó <b>${cajas(l.dif)}</b>`)))}<div class="alc" data-ac></div></div>`; };
  // Los botones de la pregunta. luego = qué hacer cuando ya se guardó.
  function conecta(el, casos, luego) {
    el.querySelectorAll('[data-cr]').forEach(t => { const c = casos.find(x => x.doc_id === t.dataset.cr && x.extra?.estado === 'pend'), ac = t.querySelector('[data-ac]'); if (!c) return;
      const mal = m => { ac.querySelector('[data-e]').innerHTML = `<p class="err">${esc(m)}</p>`; };
      const manda = async (v, extra = {}) => { ac.querySelectorAll('button,input').forEach(b => { b.disabled = true; });
        try { const r = await rpc('audit_devolucion', { op:'responder', p:{ doc_id:c.doc_id, lineas:c.lineas.map((l, i) => ({ item_id:l.item_id, qty:l.qty, vuelve:Number(l.ya) + v[i] })), ...extra } });
          if (!ac.isConnected) return; if (r.pregunta) { junta(v, r.pregunta); return; } luego(t, c, v); }
        catch (e) { if (!ac.isConnected) return; ac.querySelectorAll('button,input').forEach(b => { b.disabled = false; }); mal(`No se guardó: ${e.message}`); } };
      const inicio = () => { ac.innerHTML = `<div class="two"><button class="sb ok" data-si>Sí, regresó</button><button class="sb" data-no>No regresó</button></div><button class="link" data-pa>Volvió solo una parte</button><div class="m">Si no sabes, déjalo así. Tu stock no cambia hasta que contestes.</div><div data-e></div>`;
        ac.querySelector('[data-si]').onclick = () => manda(c.lineas.map(l => Number(l.dif))); ac.querySelector('[data-no]').onclick = () => manda(c.lineas.map(() => 0)); ac.querySelector('[data-pa]').onclick = parte; };
      const parte = () => { ac.innerHTML = `<div class="t">¿Cuántas cajas volvieron?</div>${c.lineas.map((l, i) => `<label class="ro" style="padding:8px 0"><span class="g"><span class="t">${esc(l.name)}</span><span class="m">de ${nn(l.dif)}</span></span><input type="number" inputmode="decimal" min="0" max="${l.dif}" step="any" data-v="${i}" placeholder="0" style="width:92px;text-align:center;font-size:19px;font-weight:750"></label>`).join('')}<div class="two"><button class="sb ok" data-g>Guardar</button><button class="sb" data-x>Cancelar</button></div><div data-e></div>`;
        ac.querySelector('[data-x]').onclick = inicio; ac.querySelector('[data-g]').onclick = () => { const I = [...ac.querySelectorAll('[data-v]')], v = I.map(i => Number(i.value || 0));
          if (I.every(i => i.value === '')) { mal('Escribe cuántas volvieron.'); return; } if (v.some((q, i) => !(q >= 0) || q > Number(c.lineas[i].dif))) { mal('No pueden volver más cajas de las que dice el crédito.'); return; } manda(v); }; };
      // Ya lo había anotado en «Llegó sin P.O.»: se pregunta para no sumarlo dos veces.
      const junta = (v, P) => { ac.innerHTML = `<div class="warnbox"><b>Ya anotaste algo igual en «Llegó sin P.O.»</b>${P.map(p => `<div style="margin-top:6px">${esc(p.quien)}, ${when(p.at)}: ${p.lineas.map(l => `${nn(l.qty)} ${esc(l.name)}`).join(' · ')}</div>`).join('')}<div style="margin-top:8px">¿Son las mismas cajas?</div></div><div class="two"><button class="sb ok" data-mi>Sí, las mismas</button><button class="sb" data-ot>No, son otras</button></div><button class="link" data-x>Cancelar</button><div data-e></div>`;
        ac.querySelector('[data-mi]').onclick = () => manda(v, { llegada:'misma' }); ac.querySelector('[data-ot]').onclick = () => manda(v, { llegada:'otra' }); ac.querySelector('[data-x]').onclick = inicio; };
      inicio(); });
  }
  const contestado = x => { const vu = x.lineas.reduce((a, l) => a + Number(l.vuelve), 0), q = x.lineas.reduce((a, l) => a + Number(l.qty) - Number(l.cubre), 0), cu = x.lineas.some(l => Number(l.cubre) > 0);
    return `<div class="ro"><span class="g"><span class="t">${esc(x.number)} · ${esc(x.party || '')}</span><span class="m">${!x.dicho_at ? 'Corrige una factura: marcaste que esas cajas no salieron' : `${vu <= 0 ? 'No regresó' : vu >= q ? 'Sí regresó' : `Volvieron ${nn(vu)} de ${nn(q)}`}${cu ? '. Parte corrige una factura' : ''} · ${when(x.dicho_at)}`}${x.vivo ? '' : ' · el jefe lo borró'}</span>${x.dicho_at ? `<button class="link" data-cx="${esc(x.doc_id)}">Cambiar mi respuesta</button>` : ''}<span data-e></span></span></div>`; };
  const ORDEN = ['credito', 'repite', 'borrada', 'ajuste', 'doble', 'marca', 'suelto', 'producto', 'nombre', 'apagado', 'negativo'];
  const pinta = (casos, ya) => ORDEN.flatMap(t => { const C = casos.filter(c => c.tipo === t); return !C.length ? [] : GRUPO.includes(t) ? [DOC[t](C, ya)] : C.map(c => DOC[t]([c], ya)); }).join('');
  const PUNTO = { raro:['p1', 'Raro'], falta:['p3', ''], bien:['p5', 'Bien'], sabido:['p5', 'Raro, ya lo sabes'] };
  const mov = m => { const b = m.kind === 'bill', falta = b ? 'No has dicho si llegó' : 'Por preparar', q = Number(m.cajas);
    const cuerpo = `<span class="g"><span class="t"><span class="pt ${PUNTO[m.v][0]}"></span>${b ? `Compra ${esc(m.po || m.number)}` : m.kind === 'inv' ? `Factura ${esc(corto(m.number))}` : m.kind === 'cn' ? `Crédito ${esc(m.number)}` : `Ajuste ${esc(m.number)}`} · ${esc(m.party || '')}</span><span class="m">${m.v === 'falta' ? falta : PUNTO[m.v][1]}${m.borrada ? (m.kind === 'inv' ? ' · borrada' : ' · borrado') : ''} · ${pl(m.prods, 'producto', 'productos')} · ${when(m.t)}</span></span><b class="q">${q > 0 ? '+' : ''}${nn(q)}</b>`;
    return ['adj', 'cn'].includes(m.kind) ? `<div class="ro">${cuerpo}</div>` : `<button class="ro" data-dn="${esc(m.number)}" data-dk="${m.kind}">${cuerpo}</button>`; };

  // La línea de Hoy. Usa lo último que revisó: no espera a que revise todo. Los créditos sin contestar salen con sus botones (hasta 2).
  let enHoy = []; const hechos = new Set(); // contestados hace un momento: el resumen guardado todavía no lo sabe
  const alDia = id => pide('ver').then(() => hechos.delete(id)).catch(() => {});
  function conectaHoy(el) {
    conecta(el, enHoy, (t, c, v) => { const vu = v.reduce((a, b) => a + b, 0), ac = t.querySelector('[data-ac]'); hechos.add(c.doc_id);
      ac.innerHTML = `<p class="help pos">✓ ${vu > 0 ? `Sumé ${cajas(vu)} a tu stock.` : 'Guardado: no regresó. Sale en el informe para el jefe.'}</p><button class="link" data-a2>Cambiar mi respuesta</button><div data-e></div>`;
      ac.querySelector('[data-a2]').onclick = async () => { try { await rpc('audit_devolucion', { op:'deshacer', p:{ doc_id:c.doc_id } }); hechos.delete(c.doc_id); if (ac.isConnected) conectaHoy(t.parentElement); pide('ver').catch(() => {}); } catch (e) { ac.querySelector('[data-e]').innerHTML = `<p class="err">${esc(e.message)}</p>`; } };
      alDia(c.doc_id); });
    el.querySelectorAll('[data-cr] [data-pr]').forEach(b => { b.onclick = () => b.dataset.pr && producto(b.dataset.pr, b.dataset.pn); }); fotos.pinta(el);
  }
  async function aviso() {
    const X = await pide('resumen').catch(() => null); if (!X) return null;
    const c = cuenta(X), P = X.casos.filter(x => x.tipo === 'credito' && x.extra.estado === 'pend' && !hechos.has(x.doc_id)); enHoy = P.slice(0, 2); if (!c.total && !c.avisos) return `<button class="card cuadre cuadra" data-a="guardian:"><div class="t">🛡️ Zoho está bien</div><div class="m">${desde(X)}: sin movimientos.</div></button>`;
    return enHoy.map(x => DOC.credito([x])).join('') + (P.length > 2 ? `<p class="help">Hay ${P.length - 2} crédito${P.length === 3 ? '' : 's'} más en el Guardián.</p>` : '') + `<button class="card cuadre ${c.avisos ? 'faltan' : 'cuadra'}" data-a="guardian:"><div class="t">🛡️ ${c.avisos ? `Zoho: ${pl(c.avisos, 'cosa rara', 'cosas raras')} por mirar` : 'Zoho está bien'}</div><div class="m">${desde(X)}: ${pl(c.total, 'movimiento', 'movimientos')}${c.total ? `. ${partes(c, ', ')}.` : '.'}</div></button>`;
  }

  async function pantalla() {
    $('#m').innerHTML = '<div id="r"><p class="help">Revisando Zoho… tarda unos segundos.</p></div>';
    const aqui = () => $('#r') && document.body.dataset.t === 'guardian';
    let X, dev = [], vieja = false; const pd = rpc('audit_devolucion', { op:'lista', p:{} }).catch(() => []); try { X = await pide('ver'); } catch { try { X = await pide('resumen'); vieja = true; } catch { /* sin respuesta */ } }
    dev = await pd || [];
    if (!aqui()) return; if (!X) { $('#r').innerHTML = '<p class="err">No pude revisar Zoho. Prueba en un momento.</p>'; return; }
    const dibuja = () => {
      const c = cuenta(X), abierto = $('#r details.mas')?.open;
      $('#r').innerHTML = `<div class="stop" style="margin:10px 0 14px;padding:14px 18px;border-radius:var(--r)"><b>${c.avisos}</b><div><div class="a">${c.avisos === 1 ? 'cosa rara' : 'cosas raras'}</div><div class="s">${c.avisos ? 'Lo demás está bien.' : 'Zoho está bien.'}</div></div></div>
        <p class="help">${vieja ? 'No pude revisar ahora. Esto es lo último que vi. ' : ''}Leí las facturas ${when(X.docs_at)} y el stock ${when(X.stock_at)}</p>
        ${pinta(X.casos)}
        <h2 class="gt">${desde(X)}<em>${c.total}</em></h2>${c.total ? `<details class="mas" id="movs"><summary>${pl(c.total, 'movimiento', 'movimientos')} en Zoho: ${partes(c, ', ')}</summary><div class="lst" style="margin-top:8px">${c.movs.map(mov).join('')}</div></details>` : '<p class="help">El jefe no movió nada.</p>'}
        ${X.draft.length ? `<div class="lst al" style="margin-top:12px"><div class="alc"><div class="t">Facturas que siguen en Draft</div><div class="m">Zoho todavía no restó esas cajas.</div></div>${X.draft.map(x => `<button class="ro" data-dn="${esc(x.number)}" data-dk="inv"><span class="g"><span class="t">${esc(corto(x.number))} · ${esc(x.party || '')}</span><span class="m">Desde hace ${pl(x.dias, 'día', 'días')}</span></span><span class="x">›</span></button>`).join('')}</div>` : ''}
        ${X.vistos.length ? `<details class="mas" id="sab"><summary>Ya las sabes (${cuenta({ movs:[], casos:X.vistos }).avisos})</summary>${pinta(X.vistos, true)}</details>` : ''}
        ${dev.length ? `<details class="mas" id="devs"><summary>Créditos de los últimos 30 días (${dev.length})</summary><div class="lst" style="margin-top:8px">${dev.map(contestado).join('')}</div></details>` : ''}
        <div class="lst" style="margin-top:18px">${[['noches', 'Foto de cada noche', 'Cómo estaba el inventario'], ['alertas', 'Lo de antes del conteo', 'Ya no hay que hacer nada'], ['depurar', 'Limpiar productos', 'Para que un producto no dé más avisos'], ['ocultos', 'Productos ocultos', '']].map(([t, n, m]) => `<button class="ro" data-t2="${t}"><span class="g"><span class="t">${n}</span>${m ? `<span class="m">${m}</span>` : ''}</span><span class="x">›</span></button>`).join('')}</div>`;
      if (abierto && $('#movs')) $('#movs').open = true;
      const r = $('#r'), en = (s, f) => r.querySelectorAll(s).forEach(b => { b.onclick = () => f(b); });
      en('[data-t2]', b => ir(b.dataset.t2)); en('[data-dn]', b => abrir(b.dataset.dn, b.dataset.dk)); en('[data-pr]', b => b.dataset.pr && producto(b.dataset.pr, b.dataset.pn));
      conecta(r, X.casos, () => { if (aqui()) pantalla(); });
      en('[data-cx]', async b => { b.disabled = true; try { await rpc('audit_devolucion', { op:'deshacer', p:{ doc_id:b.dataset.cx } }); if (aqui()) pantalla(); } catch (e) { b.disabled = false; if (b.isConnected) b.parentElement.querySelector('[data-e]').innerHTML = `<p class="err">${esc(e.message)}</p>`; } });
      en('[data-ya]', async b => { const claves = JSON.parse(b.dataset.ya), ya = !!b.closest('#sab'); b.disabled = true;
        try { await pide('visto', { claves, quitar:ya }); } catch (e) { b.disabled = false; b.closest('.alc').querySelector('[data-e]').innerHTML = `<p class="err">No se guardó: ${esc(e.message)}</p>`; return; }
        if (!aqui()) return; const [de, a] = ya ? ['vistos', 'casos'] : ['casos', 'vistos'], mueve = X[de].filter(c => claves.includes(c.clave)); X[de] = X[de].filter(c => !claves.includes(c.clave)); X[a] = [...X[a], ...mueve]; dibuja(); });
      fotos.pinta(r);
    };
    dibuja();
  }

  // Foto de cada noche: cuánto había y qué decía Zoho.
  async function noches() {
    $('#m').innerHTML = '<div id="r">Cargando…</div>'; const aqui = () => $('#r') && document.body.dataset.t === 'noches';
    let F; try { F = await pide('fotos'); } catch (e) { if (aqui()) $('#r').innerHTML = `<p class="err">No pude leer las fotos: ${esc(e.message)}</p>`; return; }
    if (!aqui()) return; if (!F.length) { $('#r').innerHTML = '<p class="help">Todavía no hay fotos. La primera se toma esta noche a las 10:25 PM.</p>'; return; }
    $('#r').innerHTML = `<p class="help">Cada noche Audit guarda cuántas cajas había y qué decía Zoho. Si algo se daña, aquí ves cómo estaba.</p>
      <select id="fd" aria-label="Noche" style="width:100%">${F.map(f => `<option value="${esc(f.dia)}">${esc(new Date(f.dia + 'T12:00:00').toLocaleDateString('es-US', { weekday:'short', day:'numeric', month:'short' }))} · ${f.no_cuadran ? pl(f.no_cuadran, 'no cuadraba', 'no cuadraban') : 'todo bien'}</option>`).join('')}</select>
      <input id="fq" type="search" placeholder="Buscar un producto" aria-label="Buscar un producto" style="width:100%;margin-top:10px"><div id="fl" style="margin-top:12px"></div>`;
    let v = 0, reloj; const lee = async () => { const k = ++v, q = $('#fq').value.trim(), dia = $('#fd').value; let Y; try { Y = await pide('foto', { dia, q }); } catch (e) { if (aqui() && k === v) $('#fl').innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
      if (!aqui() || k !== v) return; const L = Y.lineas;
      $('#fl').innerHTML = `${q ? '' : `<h2 class="gt">No cuadraban<em>${L.length}</em></h2>`}${L.length ? `<div class="lst">${L.map(l => lin(l, `Zoho decía ${nn(l.zoho)}${Number(l.zoho) === Number(l.debe) ? '. Estaba bien.' : `, debía decir <b>${nn(l.debe)}</b>.`}${Number(l.hay) !== Number(l.debe) && Number(l.hay) >= 0 ? ` En el warehouse había ${nn(l.hay)}.` : ''}`)).join('')}</div>` : `<p class="help">${q ? `No encontré «${esc(q)}».` : '✅ Esa noche todo cuadraba.'}</p>`}<p class="help">Se tomó ${when(Y.noche.at)}, con ${nn(Y.noche.productos)} productos.</p>`;
      $('#fl').querySelectorAll('[data-pr]').forEach(b => { b.onclick = () => producto(b.dataset.pr, b.dataset.pn); }); fotos.pinta($('#fl')); };
    $('#fd').onchange = lee; $('#fq').oninput = () => { clearTimeout(reloj); reloj = setTimeout(lee, 350); }; lee();
  }
  return { aviso, conectaHoy, pantalla, noches };
}
