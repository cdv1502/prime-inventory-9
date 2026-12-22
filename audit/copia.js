// Prime Audit · copia del invoice con marcas en Drive (pallets → mes → número → invoice).
// Al terminar una orden en Audit no hay papel que escanear: esta copia ocupa su lugar en la carpeta de siempre.
// El teléfono solo prepara el PDF y lo entrega (función audit-drive): el servidor lo guarda aunque se cierre Audit.
// No hay lista de pendientes que se pueda perder: se parte de lo terminado (central), y lo que Drive ya tiene no se repite,
// porque el nombre lleva el número de la marca (M39). Sube marcado «Prime Audit ✓»: no vuelve a entrar como papel nuevo.
const OK = 'audit.copia', ENV = 'audit.copia.enviada', DESDE = '2026-12-22T15:40:00Z', DIAS = 14, ESPERA = 5 * 60000, SERVIDOR = 3 * 60000;
export const nombreCopia = (n, m) => `${n} con marcas · ${new Date(m.marked_at).toLocaleString('sv-SE', { timeZone:'America/New_York' }).slice(0, 16).replace(':', '.')} · M${m.id}.pdf`;
export const esCopia = n => /con marcas · .* · M\d+\.pdf$/.test(String(n || ''));
// Solo lo que se terminó a mano y sin papel escaneado (el escaneado ya está en Drive). DESDE: lo anterior no se toca.
export const leToca = h => h.ultima && !h.sola && !Number(h.papeles) && Date.parse(h.marked_at) >= Date.parse(DESDE);

const b64 = blob => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => bad(r.error); r.readAsDataURL(blob); });
// Entrega el PDF al servidor. entregado() avisa cuando ya llegó completo: desde ahí se puede cerrar Audit.
export async function entregar({ url, key, tok, cfg }, pdf, meta, entregado) {
  const cuerpo = JSON.stringify({ u:cfg.u, k:cfg.k, ...meta, data:await b64(pdf) }), t = await tok();
  return new Promise((ok, bad) => { const x = new XMLHttpRequest(); x.open('POST', `${url}/functions/v1/audit-drive`); x.timeout = 170000;
    for (const [h, v] of [['apikey', key], ['Authorization', `Bearer ${t}`], ['Content-Type', 'application/json']]) x.setRequestHeader(h, v);
    x.upload.onload = entregado;
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch { /* sin respuesta clara */ } if (x.status === 200 && j.ok) ok(j); else { const e = new Error(j.error || `El servidor respondió ${x.status}.`); e.contesto = true; bad(e); } };
    x.onerror = () => bad(new Error('Sin internet.')); x.ontimeout = () => bad(new Error('Drive tardó demasiado.')); x.send(cuerpo); });
}

export function crearCopia({ rpc, read, arma, conectado, status, manda, palDoc, corto }) {
  const lee = k => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
  const pon = (k, o) => { const ks = Object.keys(o); if (ks.length > 200) for (const i of ks.slice(0, ks.length - 200)) delete o[i]; try { localStorage.setItem(k, JSON.stringify(o)); } catch { /* sin espacio */ } };
  const ya = lee(OK), env = lee(ENV); // env: entregada al servidor, sin respuesta todavía
  const est = {}, fallo = {}, listas = new Map(), enMano = new Set();
  const red = e => /fetch|network/i.test(e.message) ? 'Sin internet.' : e.message;
  const di = (h, e, msg = '') => { est[h.id] = { number:h.number, e, msg }; document.dispatchEvent(new Event('copia')); };
  const alServidor = id => Date.now() - env[id] < SERVIDOR;
  let corre = null, otra = false, mal = '', reloj = 0;

  async function entrega(x, pdf) {
    enMano.add(x.id);
    try {
      await manda(pdf, { doc:x.number, alt:palDoc(x.number, x.d.refs).alt, name:nombreCopia(corto(x.number), x) }, () => { env[x.id] = Date.now(); pon(ENV, env); di(x, 'enviado'); });
      ya[x.id] = 1; pon(OK, ya); delete env[x.id]; pon(ENV, env); listas.delete(x.id); delete fallo[x.id]; di(x, 'ok');
    } catch (e) {
      if (e.contesto) { delete env[x.id]; pon(ENV, env); } // el servidor dijo que no. Sin respuesta, quizá siga trabajando: se espera antes de repetir
      fallo[x.id] = Date.now(); di(x, alServidor(x.id) ? 'enviado' : 'falta', red(e)); if (alServidor(x.id)) luego();
    } finally { enMano.delete(x.id); }
  }
  const luego = () => { clearTimeout(reloj); reloj = setTimeout(() => revisa({ ahora:true }), SERVIDOR + 1000); };
  async function pasada(ya1) {
    Object.assign(ya, lee(OK)); Object.assign(env, lee(ENV)); // lo que hizo otra pestaña
    const h = await rpc('audit_simple', { op:'hecho', p:{ dias:DIAS } });
    const T = (h?.hechas || []).filter(x => leToca(x) && !ya[x.id]);
    for (const i of Object.keys(est)) if (est[i].e !== 'ok' && !T.some(x => String(x.id) === i)) delete est[i]; // se deshizo o se corrigió
    for (const x of T) if (alServidor(x.id) && !enMano.has(x.id)) { di(x, 'enviado'); luego(); }
    const falta = T.filter(x => !enMano.has(x.id) && !alServidor(x.id) && (ya1 || !(Date.now() - fallo[x.id] < ESPERA))), P = [];
    for (const x of falta) { const y = await read('documento', { q:x.number, kind:'inv' }), d = y?.doc;
      if (!d || d.doc_id !== x.doc_id || y.despacho?.id !== x.id || ['void', 'deleted'].includes(d.status)) continue;
      if ((await rpc('audit_prep', { op:'ver', p:{ doc_id:d.doc_id } }))?.pendiente === 'esperando') continue; // volvió a quedar en espera: no ha terminado
      P.push({ ...x, d }); }
    P.forEach(x => di(x, 'subiendo'));
    // Lo recién terminado va primero y directo. Lo de hace rato quizá ya lo guardó otro equipo: se le pregunta a Drive antes de prepararlo.
    const vieja = x => Date.now() - Date.parse(x.marked_at) > 10 * 60000 && !listas.has(x.id);
    P.sort((a, b) => vieja(a) - vieja(b)); let S = null;
    for (const x of P) { // se preparan de una en una, y se entregan sin esperar a que Drive termine la anterior
      try {
        if (vieja(x)) {
          S ??= await status(P.filter(vieja).map(z => ({ ...palDoc(z.number, z.d.refs), files:true }))).catch(() => ({})); // si Drive no contesta, el servidor lo comprueba después
          if ((S[x.number]?.files || []).some(f => f.name.endsWith(` · M${x.id}.pdf`))) { ya[x.id] = 1; pon(OK, ya); delete env[x.id]; pon(ENV, env); di(x, 'ok'); continue; }
        }
        let pdf = listas.get(x.id);
        if (!pdf) { const a = await arma(x.number); if (a.enEspera || a.x.despacho?.id !== x.id) { otra = true; delete est[x.id]; continue; } pdf = a.pdf; } // cambió mientras tanto: se mira otra vez
        entrega(x, pdf);
      } catch (e) { fallo[x.id] = Date.now(); di(x, 'falta', red(e)); }
    }
  }
  // ahora = true: no espera los 5 minutos después de un fallo (la persona lo pidió o acaba de terminar la orden).
  function revisa({ ahora = false, lista } = {}) {
    if (lista) listas.set(lista.id, lista.pdf);
    if (!conectado()) return Promise.resolve();
    if (corre) { otra = true; return corre; }
    mal = '';
    const todo = async () => { for (let i = 0; i < 3; i++) { otra = false; await pasada(ahora && !i); if (!otra) break; } };
    corre = (navigator.locks ? navigator.locks.request('audit-copia', todo) : todo()).catch(e => { mal = red(e); document.dispatchEvent(new Event('copia')); }) // se intenta otra vez al abrir Hoy o al volver la señal
      .finally(() => { corre = null; });
    return corre;
  }
  const de = id => ya[id] ? { e:'ok' } : est[id] || (mal ? { e:'falta', msg:mal } : null);
  const todas = () => Object.values(est);
  return { revisa, de, todas, conectado };
}
