// Escáner de papel (todo en el teléfono, gratis). Lo usan Prime Audit y la página Pallet: mismo escáner en todos lados.
// Parecido al de Google Drive: cámara en vivo que marca el borde del papel y toma la foto sola,
// endereza el papel aunque la foto esté en ángulo (perspectiva), esquinas que se mueven con el dedo,
// y blanco y negro sin sombras.

const MAXSRC = 2600;   // la foto se achica a este lado máximo antes de trabajar (rápido y nítido)
const MAXOUT = 2000;   // tamaño máximo de la página final

function grayOf(c) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, g = new Uint8Array(c.width*c.height);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i]*299 + d[i+1]*587 + d[i+2]*114) / 1000; return g; }
function otsu(g) { const h = new Array(256).fill(0); g.forEach(v => h[v]++); let sum = 0; for (let i = 0; i < 256; i++) sum += i*h[i];
  let sb = 0, wb = 0, best = 0, t = 128; for (let i = 0; i < 256; i++) { wb += h[i]; if (!wb) continue; const wf = g.length - wb; if (!wf) break;
    sb += i*h[i]; const mb = sb/wb, mf = (sum-sb)/wf, v = wb*wf*(mb-mf)*(mb-mf); if (v > best) { best = v; t = i; } } return t; }
const area = q => Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % q.length]; return s + p.x*n.y - n.x*p.y; }, 0)) / 2;
const cross = (o, a, b) => (a.x - o.x)*(b.y - o.y) - (a.y - o.y)*(b.x - o.x);

// Busca las 4 esquinas del papel en un canvas pequeño. Devuelve esquinas en 0..1 (TL, TR, BR, BL) o null.
export function detectQuad(c) {
  const W = c.width, H = c.height, g = grayOf(c);
  // suaviza un poco (caja 3x3) para que el texto no rompa el papel
  const s = new Uint8Array(W*H);
  for (let y = 1; y < H-1; y++) for (let x = 1; x < W-1; x++) { let t = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) t += g[(y+dy)*W + x+dx]; s[y*W+x] = t / 9; }
  const t = otsu(s), m = new Uint8Array(W*H);
  for (let i = 0; i < m.length; i++) m[i] = s[i] > t ? 1 : 0;
  // la mancha clara más grande = el papel
  const lab = new Int32Array(W*H), stack = new Int32Array(W*H); let best = 0, bestN = 0, id = 0;
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || lab[i]) continue; id++; let n = 0, sp = 0; stack[sp++] = i; lab[i] = id;
    while (sp) { const p = stack[--sp]; n++; const x = p % W, y = (p / W) | 0;
      if (x > 0 && m[p-1] && !lab[p-1]) { lab[p-1] = id; stack[sp++] = p-1; }
      if (x < W-1 && m[p+1] && !lab[p+1]) { lab[p+1] = id; stack[sp++] = p+1; }
      if (y > 0 && m[p-W] && !lab[p-W]) { lab[p-W] = id; stack[sp++] = p-W; }
      if (y < H-1 && m[p+W] && !lab[p+W]) { lab[p+W] = id; stack[sp++] = p+W; } }
    if (n > bestN) { bestN = n; best = id; } }
  if (bestN < W*H*0.12 || bestN > W*H*0.985) return null; // nada claro, o todo claro (papel sobre mesa blanca)
  // contorno: el punto más a la izquierda y a la derecha de cada fila → envolvente convexa
  const pts = [];
  for (let y = 0; y < H; y++) { let a = -1, b = -1; for (let x = 0; x < W; x++) if (lab[y*W+x] === best) { if (a < 0) a = x; b = x; }
    if (a >= 0) { pts.push({ x:a, y }); if (b !== a) pts.push({ x:b, y }); } }
  pts.sort((p, q) => p.x - q.x || p.y - q.y);
  const lo = [], up = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length-2], lo[lo.length-1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length-2], up[up.length-1], p) <= 0) up.pop(); up.push(p); }
  const hull = lo.slice(0, -1).concat(up.slice(0, -1)); if (hull.length < 4) return null;
  // 4 puntos de la envolvente con el área más grande (empieza en los extremos y mejora)
  let q = [
    hull.reduce((a, p) => p.x + p.y < a.x + a.y ? p : a), hull.reduce((a, p) => p.x - p.y > a.x - a.y ? p : a),
    hull.reduce((a, p) => p.x + p.y > a.x + a.y ? p : a), hull.reduce((a, p) => p.y - p.x > a.y - a.x ? p : a)];
  for (let it = 0; it < 3; it++) for (let k = 0; k < 4; k++) { let ba = area(q), bp = q[k];
    for (const p of hull) { const t2 = q.slice(); t2[k] = p; const a2 = area(t2); if (a2 > ba) { ba = a2; bp = p; } } q[k] = bp; }
  if (area(q) < W*H*0.12) return null;
  // ordena: arriba-izq, arriba-der, abajo-der, abajo-izq
  const cx = q.reduce((s, p) => s + p.x, 0) / 4, cy = q.reduce((s, p) => s + p.y, 0) / 4;
  q.sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)); // -π..π: empieza arriba-izq
  const tl = q.reduce((bi, p, i) => p.x + p.y < q[bi].x + q[bi].y ? i : bi, 0); q = q.slice(tl).concat(q.slice(0, tl));
  return q.map(p => ({ x:(p.x + 0.5) / W, y:(p.y + 0.5) / H }));
}

function smallCanvas(src, w, h, max) {
  const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w*k)); c.height = Math.max(1, Math.round(h*k)); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c;
}
const FULL = [{ x:0, y:0 }, { x:1, y:0 }, { x:1, y:1 }, { x:0, y:1 }];
export function analyze(bmp) { return { q: detectQuad(smallCanvas(bmp, bmp.width, bmp.height, 420)) || FULL.map(p => ({ ...p })) }; }

// Foto → { bmp, a, rot, clean } listo para renderScan
export async function abrirFoto(file) {
  let bmp = await createImageBitmap(file);
  if (Math.max(bmp.width, bmp.height) > MAXSRC) bmp = await createImageBitmap(smallCanvas(bmp, bmp.width, bmp.height, MAXSRC));
  return { bmp, a: analyze(bmp), rot: 0, clean: true };
}

// Homografía: de la página derecha (u,v) al punto de la foto (x,y)
function homography(dst, src) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) { const { x:u, y:v } = dst[i], { x, y } = src[i];
    A.push([u, v, 1, 0, 0, 0, -u*x, -v*x]); b.push(x); A.push([0, 0, 0, u, v, 1, -u*y, -v*y]); b.push(y); }
  for (let c = 0; c < 8; c++) { let p = c; for (let r = c+1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f*A[c][k]; b[r] -= f*b[c]; } }
  return b.map((v, i) => v / A[i][i]);
}

// Proporción real (ancho/alto) del papel visto en ángulo (método de Zhang y He, con la cámara en el centro de la foto).
function proporcion(P, W, H) {
  const m = [P[0], P[1], P[3], P[2]].map(p => [p.x - W/2, p.y - H/2, 1]); // TL, TR, BL, BR
  const cr = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]], dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const k2 = dot(cr(m[0], m[3]), m[2]) / dot(cr(m[1], m[3]), m[2]), k3 = dot(cr(m[0], m[3]), m[1]) / dot(cr(m[2], m[3]), m[1]);
  const n2 = m[1].map(v => v*k2).map((v, i) => v - m[0][i]), n3 = m[2].map(v => v*k3).map((v, i) => v - m[0][i]);
  if (Math.abs(n2[2]) < 1e-6 || Math.abs(n3[2]) < 1e-6) return null; // casi de frente: basta con los lados
  const f2 = -(n2[0]*n3[0] + n2[1]*n3[1]) / (n2[2]*n3[2]);
  if (!(f2 > 0)) return null;
  const r = Math.sqrt((n2[0]**2/f2 + n2[1]**2/f2 + n2[2]**2) / (n3[0]**2/f2 + n3[1]**2/f2 + n3[2]**2));
  return r > 0.3 && r < 3.5 ? r : null;
}

// Página final: endereza (perspectiva), gira y limpia
export function renderScan(bmp, a, rot = 0, clean = true) {
  const W = bmp.width, H = bmp.height, P = a.q.map(p => ({ x:p.x*W, y:p.y*H }));
  const d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  let ow = Math.max(d(P[0], P[1]), d(P[3], P[2])), oh = Math.max(d(P[0], P[3]), d(P[1], P[2]));
  const r = proporcion(P, W, H); if (r) { if (r >= ow / oh) ow = oh * r; else oh = ow / r; } // ancho/alto real del papel
  const k = Math.min(1, MAXOUT / Math.max(ow, oh)); ow = Math.max(1, Math.round(ow*k)); oh = Math.max(1, Math.round(oh*k));
  const sc = document.createElement('canvas'); sc.width = W; sc.height = H; const sx = sc.getContext('2d'); sx.drawImage(bmp, 0, 0);
  const S = sx.getImageData(0, 0, W, H).data;
  const h = homography([{ x:0, y:0 }, { x:ow, y:0 }, { x:ow, y:oh }, { x:0, y:oh }], P);
  const c = document.createElement('canvas'); c.width = ow; c.height = oh; const x = c.getContext('2d');
  const im = x.createImageData(ow, oh), D = im.data;
  for (let v = 0, o = 0; v < oh; v++) for (let u = 0; u < ow; u++, o += 4) {
    const z = h[6]*u + h[7]*v + 1, fx = (h[0]*u + h[1]*v + h[2]) / z, fy = (h[3]*u + h[4]*v + h[5]) / z;
    const x0 = Math.min(W - 2, Math.max(0, fx | 0)), y0 = Math.min(H - 2, Math.max(0, fy | 0)), ax = Math.min(1, Math.max(0, fx - x0)), ay = Math.min(1, Math.max(0, fy - y0));
    const i00 = (y0*W + x0)*4, i10 = i00 + 4, i01 = i00 + W*4, i11 = i01 + 4;
    for (let ch = 0; ch < 3; ch++) D[o+ch] = (S[i00+ch]*(1-ax) + S[i10+ch]*ax)*(1-ay) + (S[i01+ch]*(1-ax) + S[i11+ch]*ax)*ay;
    D[o+3] = 255; }
  x.putImageData(im, 0, 0);
  let out = c; const turn = ((rot % 4) + 4) % 4;
  if (turn) { out = document.createElement('canvas'); out.width = turn % 2 ? oh : ow; out.height = turn % 2 ? ow : oh;
    const ox = out.getContext('2d'); ox.translate(out.width/2, out.height/2); ox.rotate(turn*Math.PI/2); ox.drawImage(c, -ow/2, -oh/2); }
  return clean ? limpiar(out) : out;
}

// Blanco y negro de alto contraste: quita sombras dividiendo por el fondo y oscurece la tinta.
function limpiar(c) {
  const x = c.getContext('2d');
  const s = document.createElement('canvas'); s.width = Math.max(1, Math.round(c.width/24)); s.height = Math.max(1, Math.round(c.height/24));
  const sx = s.getContext('2d'); sx.filter = 'blur(2px)'; sx.drawImage(c, 0, 0, s.width, s.height);
  const b = document.createElement('canvas'); b.width = c.width; b.height = c.height; const bx = b.getContext('2d');
  bx.imageSmoothingEnabled = true; bx.drawImage(s, 0, 0, c.width, c.height);
  const im = x.getImageData(0, 0, c.width, c.height), d = im.data, bg = bx.getImageData(0, 0, c.width, c.height).data;
  for (let i = 0; i < d.length; i += 4) {
    const v = (d[i]*299 + d[i+1]*587 + d[i+2]*114)/1000, w = Math.max(40, (bg[i]*299 + bg[i+1]*587 + bg[i+2]*114)/1000);
    let n = Math.min(1, v / w); n = n > 0.88 ? 1 : Math.pow(Math.max(0, (n - 0.25) / 0.63), 1.6);
    d[i] = d[i+1] = d[i+2] = Math.round(n*255); }
  x.putImageData(im, 0, 0); return c;
}

// ---------- Pantallas (cámara en vivo y ajustar bordes) ----------
const CSS = `.scx{position:fixed;inset:0;background:#000;z-index:9999;display:flex;flex-direction:column;color:#fff;font:16px system-ui,sans-serif;touch-action:none}
.scx .st{position:relative;flex:1;min-height:0;overflow:hidden;display:flex;align-items:center;justify-content:center}
.scx video,.scx .ph{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block}.scx canvas.ov{position:absolute;pointer-events:none}
.scx .scxbar{flex:0 0 auto;background:#000;display:flex;gap:10px;align-items:center;justify-content:space-between;padding:14px 16px calc(14px + env(safe-area-inset-bottom))}
.scx button{font:inherit;border:0;border-radius:999px;padding:12px 18px;background:#333;color:#fff;cursor:pointer}
.scx .shut{width:74px;height:74px;border-radius:50%;background:#fff;border:6px solid #888;padding:0}
.scx .msg{position:absolute;top:14px;left:0;right:0;text-align:center;text-shadow:0 1px 3px #000;font-weight:600}
.scx .ok{background:#1f9d55}`;
function css() { if (!document.getElementById('scx-css')) { const s = document.createElement('style'); s.id = 'scx-css'; s.textContent = CSS; document.head.appendChild(s); } }
// Dónde se dibuja de verdad la imagen dentro del cuadro (object-fit: contain)
function fit(st, w, h) { const r = st.getBoundingClientRect(), k = Math.min(r.width / w, r.height / h), W = w*k, H = h*k;
  return { left:(r.width - W)/2, top:(r.height - H)/2, width:W, height:H, x0:r.left + (r.width - W)/2, y0:r.top + (r.height - H)/2 }; }
function place(ov, f) { ov.width = f.width; ov.height = f.height; ov.style.left = f.left + 'px'; ov.style.top = f.top + 'px'; }
function poly(ctx, q, w, h, color) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height); if (!q) return;
  ctx.beginPath(); q.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x*w, p.y*h)); ctx.closePath();
  ctx.fillStyle = color + '33'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = color; ctx.stroke();
}

// Cámara en vivo: marca el papel y toma la foto sola cuando está quieto. Devuelve un Blob, null (cerró) o undefined (no hay cámara en vivo).
export async function camaraEnVivo() {
  if (!navigator.mediaDevices?.getUserMedia) return undefined;
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio:false, video:{ facingMode:{ ideal:'environment' }, width:{ ideal:3840 }, height:{ ideal:2160 } } }); }
  catch { return undefined; }
  css();
  const el = document.createElement('div'); el.className = 'scx';
  el.innerHTML = `<div class="st"><video playsinline muted autoplay></video><canvas class="ov"></canvas><div class="msg">Pon el papel sobre una mesa oscura</div></div>
    <div class="scxbar"><button data-x="cerrar">✕ Cerrar</button><button class="shut" aria-label="Tomar foto"></button><button data-x="auto" class="ok">Auto ✓</button></div>`;
  document.body.appendChild(el);
  const v = el.querySelector('video'), ov = el.querySelector('canvas'), msg = el.querySelector('.msg'), ctx = ov.getContext('2d');
  v.srcObject = stream; await v.play().catch(() => {});
  let auto = true, last = null, quietoDesde = 0, done = false, timer;
  return new Promise(res => {
    const fin = blob => { if (done) return; done = true; clearInterval(timer); stream.getTracks().forEach(t => t.stop()); el.remove(); res(blob); };
    const tomar = () => { if (!v.videoWidth) return; const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0); msg.textContent = '📸'; c.toBlob(b => fin(b), 'image/jpeg', 0.92); };
    el.querySelector('.shut').onclick = tomar;
    el.querySelector('[data-x=cerrar]').onclick = () => fin(null);
    const ab = el.querySelector('[data-x=auto]'); ab.onclick = () => { auto = !auto; ab.className = auto ? 'ok' : ''; ab.textContent = auto ? 'Auto ✓' : 'Auto ✕'; quietoDesde = 0; };
    timer = setInterval(() => {
      if (!v.videoWidth || done) return;
      place(ov, fit(el.querySelector('.st'), v.videoWidth, v.videoHeight));
      const q = detectQuad(smallCanvas(v, v.videoWidth, v.videoHeight, 320));
      const moved = q && last ? Math.max(...q.map((p, i) => Math.hypot(p.x - last[i].x, p.y - last[i].y))) : 1;
      last = q;
      if (!q) { quietoDesde = 0; poly(ctx, null); msg.textContent = 'Busco el papel… ponlo sobre una mesa oscura'; return; }
      const quieto = moved < 0.02; if (!quieto) quietoDesde = 0; else if (!quietoDesde) quietoDesde = Date.now();
      const listo = auto && quietoDesde && Date.now() - quietoDesde > 1200;
      poly(ctx, q, ov.width, ov.height, quieto ? '#1f9d55' : '#2f80ed');
      msg.textContent = auto ? (quieto ? 'No te muevas…' : 'Papel encontrado. Quédate quieto') : 'Toca el botón blanco para tomar la foto';
      if (listo) tomar();
    }, 250);
  });
}

// Ajustar bordes: muestra la foto con las 4 esquinas para moverlas con el dedo. Cambia a.q y llama onDone().
export function ajustarBordes(sc, onDone) {
  css();
  const el = document.createElement('div'); el.className = 'scx';
  el.innerHTML = `<div class="st"><canvas class="ph"></canvas><canvas class="ov"></canvas><div class="msg">Arrastra las esquinas al borde del papel</div></div>
    <div class="scxbar"><button data-x="todo">Toda la foto</button><button data-x="ok" class="ok">✓ Listo</button></div>`;
  document.body.appendChild(el);
  const ph = el.querySelector('.ph'), ov = el.querySelector('.ov'), st = el.querySelector('.st'), ctx = ov.getContext('2d');
  const sm = smallCanvas(sc.bmp, sc.bmp.width, sc.bmp.height, 1200); ph.width = sm.width; ph.height = sm.height; ph.getContext('2d').drawImage(sm, 0, 0);
  const q = sc.a.q.map(p => ({ ...p }));
  let R;
  const draw = () => { const f = fit(st, ph.width, ph.height); place(ov, f); R = { left:f.x0, top:f.y0, width:f.width, height:f.height };
    poly(ctx, q, R.width, R.height, '#2f80ed');
    q.forEach(p => { ctx.beginPath(); ctx.arc(p.x*R.width, p.y*R.height, 16, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = '#2f80ed'; ctx.stroke(); }); };
  requestAnimationFrame(draw); addEventListener('resize', draw);
  let drag = -1;
  const pos = e => ({ x: Math.min(1, Math.max(0, (e.clientX - R.left) / R.width)), y: Math.min(1, Math.max(0, (e.clientY - R.top) / R.height)) });
  st.addEventListener('pointerdown', e => { const p = pos(e); let bi = -1, bd = 1e9;
    q.forEach((c, i) => { const dd = Math.hypot((c.x - p.x)*R.width, (c.y - p.y)*R.height); if (dd < bd) { bd = dd; bi = i; } });
    if (bd < 60) { drag = bi; st.setPointerCapture(e.pointerId); } });
  st.addEventListener('pointermove', e => { if (drag < 0) return; q[drag] = pos(e); draw(); });
  st.addEventListener('pointerup', () => { drag = -1; });
  const close = () => { removeEventListener('resize', draw); el.remove(); };
  el.querySelector('[data-x=todo]').onclick = () => { FULL.forEach((p, i) => q[i] = { ...p }); draw(); };
  el.querySelector('[data-x=ok]').onclick = () => { sc.a.q = q; close(); onDone(); };
}

// Conecta un botón de escanear (un <label> con su <input type=file>) a la cámara en vivo.
// Si el teléfono no deja usar la cámara en vivo, abre la cámara normal como antes.
export function conectarBoton(label, input) {
  label.addEventListener('click', async e => {
    if (e.target === input || label.dataset.busy) return;
    e.preventDefault(); label.dataset.busy = '1';
    try {
      const blob = await camaraEnVivo();
      if (blob === undefined) { input.click(); return; }
      if (!blob) return;
      const dt = new DataTransfer(); dt.items.add(new File([blob], 'escaneo.jpg', { type:'image/jpeg' })); input.files = dt.files;
      input.dispatchEvent(new Event('change'));
    } finally { delete label.dataset.busy; }
  });
}
