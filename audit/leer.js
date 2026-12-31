// Audit · «Leer Zoho ahora»: pide la misma lectura de cada 15 minutos sin esperar su turno. Solo lee Zoho.
// Los frenos (90 segundos, 15 al día, nunca dos a la vez) los pone la central: aquí un toque de más no hace daño.
const TIPO = { so:'Orden', inv:'Factura', bill:'Bill', po:'P.O.', cn:'Crédito', adj:'Ajuste' };
const ERR = { limite:'Zoho no deja leer más por hoy. Mañana sigue solo.', presupuesto:'Hoy ya se leyó mucho de Zoho. Por ahora Audit lee solo, una vez por hora.' };
export function crearLeer({ esc, when, rpc, abrir }) {
  const pide = op => rpc('audit_leer_zoho', { op, p:{} });
  let E = null, mia = null, aviso = '', anda = false, puestos = [];
  const vivos = () => (puestos = puestos.filter(x => x.el.isConnected));
  const lee = () => anda || (mia && E?.id === mia && ['espera', 'leyendo'].includes(E.estado));

  function resultado() {
    if (!mia || E?.id !== mia) return '';
    if (E.estado === 'error') return `<p class="err">${esc(/zoho_limite/.test(E.error) ? ERR.limite : ERR[E.error] || 'No pude leer Zoho. Prueba en un par de minutos. Audit también lo intenta solo.')}</p>`;
    if (E.estado !== 'lista') return '';
    const N = E.novedades || [], ver = N.slice(0, 8);
    return `${N.length ? `<p class="help pos">✓ Zoho leído. Entró o cambió:</p><div class="lst">${ver.map((x, i) => `<button class="ro" data-nv="${i}"><span class="g"><span class="t">${esc(TIPO[x.k] || '')} ${esc(x.n || '')}${['void', 'deleted'].includes(x.st) ? ' · anulada' : ''}</span><span class="m">${esc(x.quien || '')}</span></span><span class="x">›</span></button>`).join('')}</div>${N.length > 8 ? `<p class="help">Y ${N.length - 8} más.</p>` : ''}`
      : '<p class="help pos">✓ Zoho leído. No hay nada nuevo.</p>'}
      ${E.error ? '<p class="help">⚠️ Una parte no se pudo leer. Audit la intenta otra vez solo.</p>' : ''}${Number(E.pendientes) ? '<p class="help">Falta traer más. Audit sigue solo en la próxima lectura.</p>' : ''}`;
  }
  function pinta() {
    const h = document.getElementById('st'); if (h && E?.ultima) h.textContent = `Zoho leído ${when(E.ultima)}`;   // la hora de arriba
    for (const { el } of vivos()) {
      if (!E) { el.innerHTML = ''; continue; }
      el.innerHTML = `<div style="margin:0 0 10px"><button class="ghost" data-lz ${lee() ? 'disabled' : ''}>${lee() ? 'Leyendo…' : 'Leer Zoho ahora'}</button></div>
        <div aria-live="polite">${lee() ? `<p class="help">${E.estado === 'espera' && !anda ? 'Audit ya está leyendo Zoho por su cuenta. Apenas termine, leo otra vez.' : 'Leyendo Zoho. Tarda cerca de medio minuto.'} Puedes seguir trabajando.</p>` : `${aviso ? `<p class="help">${esc(aviso)}</p>` : ''}${aviso && E.estado === 'error' ? '' : resultado()}`}</div>`;
      el.querySelector('[data-lz]').onclick = toca;
      el.querySelectorAll('[data-nv]').forEach(b => { const x = E.novedades[b.dataset.nv]; if (x.n) b.onclick = () => abrir(x); });
    }
  }
  async function toca() {
    if (lee()) return;
    anda = true; aviso = ''; pinta();
    let r; try { r = await pide('pedir'); } catch { anda = false; aviso = 'No pude pedir la lectura. Revisa el internet y toca otra vez.'; pinta(); return; }
    anda = false;
    if (r.no) { aviso = r.no; pinta(); return; }
    E = r; mia = r.id; pinta();
    // Sigue aunque cambie de pantalla. Si se cae el internet un momento, vuelve a preguntar.
    for (const fin = Date.now() + 8 * 60e3; lee() && Date.now() < fin;) {
      await new Promise(s => setTimeout(s, 3000));
      try { const n = await pide('estado'); if (n.id !== mia) { mia = null; E = n; } else { const cambia = n.estado !== E.estado; E = n; if (!cambia) continue; } } catch { continue; }
      pinta();
    }
    if (lee()) { mia = null; aviso = 'No supe si terminó. Toca otra vez.'; pinta(); return; }
    if (E.estado === 'lista' && E.novedades?.length) for (const x of vivos()) x.luego?.();
  }
  // Lo pone en una pantalla. luego = qué refrescar cuando entró algo. Si la central todavía no tiene la función, no sale nada.
  return async function pon(el, luego) {
    if (!el) return; puestos.push({ el, luego });
    if (!lee()) { aviso = ''; try { const n = await pide('estado'); if (!lee()) E = n; } catch { /* se queda lo último que se supo */ } }
    pinta();
  };
}
