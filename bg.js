// Fondo blanco automático para fotos de producto. Todo pasa en el teléfono (gratis, sin servicios):
// un modelo abierto (U²-Net "silueta", licencia Apache/MIT, 44 MB) separa el producto del fondo.
// La primera vez se descarga y queda guardado en el equipo. Si algo falla, se usa la foto original.
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
const MODEL = new URL('models/silueta.onnx', location.href).href;
const SIZE = 320;
let ready = null;
async function modelBytes() {
  const c = await caches.open('pi9-modelo-1');
  let r = await c.match(MODEL);
  if (!r) { r = await fetch(MODEL); if (!r.ok) throw new Error('modelo ' + r.status); await c.put(MODEL, r.clone()); }
  return new Uint8Array(await r.arrayBuffer());
}
function load() {
  if (!ready) ready = (async () => {
    const ort = await import(ORT + 'ort.wasm.min.mjs');
    ort.env.wasm.wasmPaths = ORT; ort.env.wasm.numThreads = 1;
    const s = await ort.InferenceSession.create(await modelBytes(), { executionProviders: ['wasm'] });
    return { ort, s };
  })().catch(e => { ready = null; throw e; });
  return ready;
}
// ¿El modelo ya está en el equipo? (para avisar que la primera vez tarda)
export async function bgCached() { try { return !!(await (await caches.open('pi9-modelo-1')).match(MODEL)); } catch { return false; } }
// Devuelve un JPG con el producto sobre fondo blanco, recortado con un margen. max = lado mayor.
// ¿La foto ya tiene fondo blanco? (las 4 esquinas casi blancas)
export async function looksWhite(file) {
  const img = await createImageBitmap(file), c = new OffscreenCanvas(img.width, img.height), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0);
  return [[1, 1], [img.width - 2, 1], [1, img.height - 2], [img.width - 2, img.height - 2]]
    .every(([a, b]) => Math.min(...x.getImageData(a, b, 1, 1).data.slice(0, 3)) > 240);
}
export async function whiteBg(file, max = 1280) {
  const { ort, s } = await load();
  const img = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const W = Math.round(img.width * k), H = Math.round(img.height * k);
  // entrada del modelo: 320x320, normalizada
  const sc = new OffscreenCanvas(SIZE, SIZE), sx = sc.getContext('2d', { willReadFrequently: true }); sx.drawImage(img, 0, 0, SIZE, SIZE);
  const px = sx.getImageData(0, 0, SIZE, SIZE).data, n = SIZE * SIZE, inp = new Float32Array(3 * n);
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) inp[c * n + i] = (px[i * 4 + c] / 255 - mean[c]) / std[c];
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', inp, [1, 3, SIZE, SIZE]) });
  const o = out[s.outputNames[0]].data;
  let lo = Infinity, hi = -Infinity; for (let i = 0; i < n; i++) { if (o[i] < lo) lo = o[i]; if (o[i] > hi) hi = o[i]; }
  // máscara con más contraste (quita sombras grises) y caja del producto
  const mc = new OffscreenCanvas(SIZE, SIZE), mx = mc.getContext('2d'), md = mx.createImageData(SIZE, SIZE);
  let x0 = SIZE, y0 = SIZE, x1 = -1, y1 = -1;
  for (let i = 0; i < n; i++) {
    const v = Math.min(1, Math.max(0, ((o[i] - lo) / (hi - lo + 1e-6) - 0.35) / 0.3));
    md.data[i * 4 + 3] = Math.round(v * 255);
    if (v > 0.5) { const x = i % SIZE, y = (i / SIZE) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0 || (x1 - x0) * (y1 - y0) < n * 0.01) throw new Error('no se encontró el producto');
  mx.putImageData(md, 0, 0);
  // producto recortado por la máscara (agrandada a la foto) y pegado sobre blanco
  const fc = new OffscreenCanvas(W, H), fx = fc.getContext('2d');
  fx.drawImage(mc, 0, 0, W, H); fx.globalCompositeOperation = 'source-in'; fx.drawImage(img, 0, 0, W, H);
  const pad = 0.06, bx = Math.max(0, (x0 / SIZE - pad) * W), by = Math.max(0, (y0 / SIZE - pad) * H);
  const bw = Math.min(W, ((x1 + 1) / SIZE + pad) * W) - bx, bh = Math.min(H, ((y1 + 1) / SIZE + pad) * H) - by;
  const rc = new OffscreenCanvas(Math.round(bw), Math.round(bh)), rx = rc.getContext('2d');
  rx.fillStyle = '#fff'; rx.fillRect(0, 0, rc.width, rc.height); rx.drawImage(fc, bx, by, bw, bh, 0, 0, rc.width, rc.height);
  return rc.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
}
