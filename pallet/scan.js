// Escáner de papel (todo en el teléfono, gratis). Lo usan Prime Audit y la página Pallet: mismo escáner en todos lados.
function grayOf(c) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, g = new Uint8Array(c.width*c.height);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i]*299 + d[i+1]*587 + d[i+2]*114) / 1000; return g; }
function otsu(g) { const h = new Array(256).fill(0); g.forEach(v => h[v]++); let sum = 0; for (let i = 0; i < 256; i++) sum += i*h[i];
  let sb = 0, wb = 0, best = 0, t = 128; for (let i = 0; i < 256; i++) { wb += h[i]; if (!wb) continue; const wf = g.length - wb; if (!wf) break;
    sb += i*h[i]; const mb = sb/wb, mf = (sum-sb)/wf, v = wb*wf*(mb-mf)*(mb-mf); if (v > best) { best = v; t = i; } } return t; }
export function analyze(bmp) {
  // Busca el papel (zona clara) y cuánto está torcido. Trabaja en una copia pequeña.
  const k = Math.min(1, 500 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.round(bmp.width*k); c.height = Math.round(bmp.height*k); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const W = c.width, Hh = c.height, g = grayOf(c), t = otsu(g);
  const rowOk = y => { let n = 0; for (let x = 0; x < W; x++) if (g[y*W+x] > t) n++; return n > W*0.45; };
  const colOk = x => { let n = 0; for (let y = 0; y < Hh; y++) if (g[y*W+x] > t) n++; return n > Hh*0.45; };
  let y0 = 0, y1 = Hh-1, x0 = 0, x1 = W-1;
  while (y0 < Hh-1 && !rowOk(y0)) y0++; while (y1 > y0 && !rowOk(y1)) y1--;
  while (x0 < W-1 && !colOk(x0)) x0++; while (x1 > x0 && !colOk(x1)) x1--;
  if ((x1-x0)*(y1-y0) < W*Hh*0.3) { x0 = 0; y0 = 0; x1 = W-1; y1 = Hh-1; }
  // Ángulo: el que deja las líneas de texto más "rectas" (proyección horizontal más marcada).
  const pts = []; const dk = t*0.75;
  for (let y = y0+3; y < y1-3; y++) for (let x = x0+3; x < x1-3; x++) if (g[y*W+x] < dk) pts.push(x, y);
  let ang = 0, bestS = -1;
  if (pts.length > 200) for (let a = -6; a <= 6.001; a += 0.5) {
    const tn = Math.tan(a*Math.PI/180), bins = new Float64Array(Hh*2+W);
    for (let i = 0; i < pts.length; i += 2) bins[Math.round(pts[i+1] - pts[i]*tn + W)]++;
    let sq = 0; for (const b of bins) sq += b*b; if (sq > bestS) { bestS = sq; ang = a; } }
  return { x0:x0/k, y0:y0/k, w:(x1-x0+1)/k, h:(y1-y0+1)/k, ang };
}
export function renderScan(bmp, a, rot, clean) {
  const k = Math.min(1, 2000 / Math.max(a.w, a.h)), turn = ((rot % 4) + 4) % 4, side = turn % 2 === 1;
  const c = document.createElement('canvas'); c.width = Math.round((side ? a.h : a.w)*k); c.height = Math.round((side ? a.w : a.h)*k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.translate(c.width/2, c.height/2); x.rotate(turn*Math.PI/2 - a.ang*Math.PI/180); x.scale(k, k);
  x.drawImage(bmp, -(a.x0 + a.w/2), -(a.y0 + a.h/2)); x.setTransform(1, 0, 0, 1, 0, 0);
  if (!clean) return c;
  // Blanco y negro de alto contraste: quita sombras dividiendo por el fondo y oscurece la tinta.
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
// Foto → { bmp, a } listo para renderScan
export async function abrirFoto(file) { const bmp = await createImageBitmap(file); return { bmp, a: analyze(bmp), rot: 0, clean: true }; }
