// Audit · Peso de las pallets que Anibal escribe en Pallet → «Lista para pedir truck». El truck se pide a mano en MyCarrier.
export function crearTruck({ $, esc, pl, when, rpc, corto, lugar, abrir }) {
  const nn = n => Number(n).toLocaleString('en-US'); // 2,380
  const quien = x => `${esc(corto(x.number))}${x.party ? ` · ${esc(x.party)}` : ''}`;
  const suma = P => P.reduce((a, w) => a + w.lb, 0);
  const tabla = P => `<table style="margin-top:8px">${P.map(w => `<tr><td>Pallet ${w.n}</td><td class="n">${nn(w.lb)} lb</td></tr>`).join('')}${P.length > 1 ? `<tr><td><b>Total · ${P.length} pallets</b></td><td class="n"><b>${nn(suma(P))} lb</b></td></tr>` : ''}</table>`;
  const texto = (x, P) => [[corto(x.number), x.party].filter(Boolean).join(' · '), ...P.map(w => `Pallet ${w.n}: ${nn(w.lb)} lb`), `Total: ${pl(P.length, 'pallet', 'pallets')}, ${nn(suma(P))} lb`].join('\n');
  const copiar = (b, t) => b.onclick = async () => { try { await navigator.clipboard.writeText(t); b.textContent = '✅ Copiado'; } catch { b.textContent = 'No se pudo copiar'; } setTimeout(() => { b.textContent = '📋 Copiar'; }, 2500); };

  // Hoy: solo las que ya tienen todos los pesos.
  async function hoy(el) {
    if (!el) return;
    let X; try { X = await rpc('audit_pallet', { op:'trucks', p:{} }) || []; }
    catch { if (el.isConnected) el.innerHTML = '<div class="card bad"><div class="t">⚠️ No pude leer los pesos de las pallets</div><div class="m">Toca Hoy otra vez en un momento.</div></div>'; return; }
    if (!el.isConnected) return;
    el.innerHTML = X.length ? `<h2 class="gt"><span class="pt p5"></span>Lista para pedir truck<em>${X.length}</em></h2>${X.map((x, i) => `<div class="card" data-tr="${i}">
      <button class="link t" style="text-align:left" data-f>${quien(x)}</button>${lugar(x.number)}
      ${x.cambio ? '<div class="warnbox" style="margin-top:8px">⚠️ <b>Un peso cambió</b> después de que pediste el truck.</div>' : ''}${tabla(x.pesos)}
      <div class="two"><button class="sb sm" data-c>📋 Copiar</button><button class="sb sm" data-ok>${x.cambio ? 'Ya lo vi' : '✅ Ya pedí el truck'}</button></div><p class="err" data-e></p></div>`).join('')}` : '';
    el.querySelectorAll('[data-tr]').forEach(c => {
      const x = X[c.dataset.tr], ok = c.querySelector('[data-ok]');
      c.querySelector('[data-f]').onclick = () => abrir(x.number); copiar(c.querySelector('[data-c]'), texto(x, x.pesos));
      ok.onclick = async () => { ok.disabled = true;
        try { await rpc('audit_pallet', { op:'pedido', p:{ doc:x.doc, n:x.pesos.length, lb:suma(x.pesos) } }); await hoy(el); }
        catch (e) { if (/cambió/.test(e.message)) await hoy(el); else { ok.disabled = false; c.querySelector('[data-e]').textContent = e.message; } } };
    });
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') hoy($('#truck')); });

  // Dentro de la factura: los pesos, aunque falten o ya se haya pedido el truck.
  async function factura(el, number) {
    const X = el && await rpc('audit_pallet', { op:'pesos', p:{ number } }).catch(() => null); if (!X || !el.isConnected) return;
    el.innerHTML = X.map((x, i) => { const f = Array.from({ length:x.pallets }, (_, k) => k + 1).filter(n => !x.pesos.some(w => w.n === n));
      return `<div class="t" style="margin-top:12px">⚖ Peso</div>${x.no ? '<div class="m">Anibal marcó que no se pesa.</div>' : `${x.pesos.length ? tabla(x.pesos) : ''}
        ${f.length ? `<div class="m">Falta pesar: Pallet ${f.join(', ')}.</div>` : !x.fin ? '<div class="m">Anibal todavía no terminó el envío.</div>' : ''}
        ${x.pedido ? `<div class="m">Truck pedido: ${when(x.pedido)}</div>` : ''}${x.pesos.length ? `<button class="sb sm" data-c="${i}" style="margin-top:8px">📋 Copiar</button>` : ''}`}`; }).join('');
    el.querySelectorAll('[data-c]').forEach(b => copiar(b, texto(X[b.dataset.c], X[b.dataset.c].pesos)));
  }
  return { hoy, factura };
}
