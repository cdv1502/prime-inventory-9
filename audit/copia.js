// Prime Audit · copia del invoice con marcas en Drive (pallets → mes → número → invoice).
// Al terminar una orden en Audit no hay papel que escanear: esta copia ocupa su lugar en la carpeta de siempre.
// No hay lista de pendientes que se pueda perder: se compara lo terminado (central) con lo que hay en Drive.
// El nombre lleva el número de la marca (M39): otro equipo, o un segundo intento, ve que ya está y no la repite.
// La copia sube con la marca «Prime Audit ✓», así no vuelve a entrar como papel nuevo.
const OK = 'audit.copia', DESDE = '2026-12-22T15:40:00Z', DIAS = 14, ESPERA = 5 * 60000;
export const nombreCopia = (n, m) => `${n} con marcas · ${new Date(m.marked_at).toLocaleString('sv-SE', { timeZone:'America/New_York' }).slice(0, 16).replace(':', '.')} · M${m.id}.pdf`;
export const esCopia = n => /con marcas · .* · M\d+\.pdf$/.test(String(n || ''));
// Solo lo que se terminó a mano y sin papel escaneado (el escaneado ya está en Drive). DESDE: lo anterior no se toca.
export const leToca = h => h.ultima && !h.sola && !Number(h.papeles) && Date.parse(h.marked_at) >= Date.parse(DESDE);

export function crearCopia({ rpc, read, arma, conectado, status, subir, palDoc, corto }) {
  let ya = {}; try { ya = JSON.parse(localStorage.getItem(OK)) || {}; } catch { /* vacío */ }
  const guardada = id => { ya[id] = 1; const k = Object.keys(ya); if (k.length > 200) for (const i of k.slice(0, k.length - 200)) delete ya[i]; try { localStorage.setItem(OK, JSON.stringify(ya)); } catch { /* sin espacio */ } };
  const est = {}, fallo = {}, listas = new Map();
  const red = e => /fetch|network/i.test(e.message) ? 'Sin internet.' : e.message;
  const di = (h, e, msg = '') => { est[h.id] = { number:h.number, e, msg }; document.dispatchEvent(new Event('copia')); };
  let corre = null, otra = false, mal = '';

  async function pasada(ya1) {
    const h = await rpc('audit_simple', { op:'hecho', p:{ dias:DIAS } });
    const falta = (h?.hechas || []).filter(x => leToca(x) && !ya[x.id] && (ya1 || !(Date.now() - fallo[x.id] < ESPERA))), P = [];
    for (const i of Object.keys(est)) if (est[i].e !== 'ok' && !falta.some(x => String(x.id) === i)) delete est[i]; // se deshizo o se corrigió
    for (const x of falta) { const y = await read('documento', { q:x.number, kind:'inv' }), d = y?.doc;
      if (!d || d.doc_id !== x.doc_id || y.despacho?.id !== x.id || ['void', 'deleted'].includes(d.status)) continue;
      if ((await rpc('audit_prep', { op:'ver', p:{ doc_id:d.doc_id } }))?.pendiente === 'esperando') continue; // volvió a quedar en espera: no ha terminado
      P.push({ ...x, d }); }
    if (!P.length) return;
    P.forEach(x => di(x, 'subiendo'));
    let S; try { S = await status(P.map(x => ({ ...palDoc(x.number, x.d.refs), files:true }))); }
    catch (e) { P.forEach(x => { fallo[x.id] = Date.now(); di(x, 'falta', red(e)); }); return; }
    for (const x of P) {
      try {
        if ((S[x.number]?.files || []).some(f => f.name.endsWith(` · M${x.id}.pdf`))) { guardada(x.id); di(x, 'ok'); continue; }
        let pdf = listas.get(x.id);
        if (!pdf) { const a = await arma(x.number); if (a.enEspera || a.x.despacho?.id !== x.id) { otra = true; delete est[x.id]; continue; } pdf = a.pdf; } // cambió mientras tanto: se mira otra vez
        await subir(pdf, { doc:x.number, alt:palDoc(x.number, x.d.refs).alt, sub:'invoice', name:nombreCopia(corto(x.number), x), mime:'application/pdf', desc:true });
        listas.delete(x.id); delete fallo[x.id]; guardada(x.id); di(x, 'ok');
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
