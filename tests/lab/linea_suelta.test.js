// Hoja del invoice cuando el jefe escribió una línea a mano en Zoho (sin elegir el producto) y Christian agregó ese producto en Audit. Caso real: 18871, línea 63.
//   node tests/lab/serve.js "$PWD" 8099 &   NODE_PATH=<carpeta con pdfjs-dist y playwright> node tests/lab/linea_suelta.test.js
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
const PJ = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'build'), OUT = process.env.FOTOS; let mal = 0; const ok = (n, c, i = '') => { if (!c) mal++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); };
(async () => {
  const br = await chromium.launch(), p = await br.newPage(), L = [['ADALYA 250G HAWAII', 1], ['ALFAKHER KILO MINT', 6], ['AFZAL 250G BANARAS PAN 24/CASE', 1]];
  await p.setContent(`<style>@page{size:612pt 792pt;margin:0}body{margin:0;font:8.5pt Arial}i{position:absolute;font-style:normal;white-space:nowrap}</style><i style="left:500pt;top:90pt"># INV-18871</i>${L.map(([n, q], i) => { const y = 250 + i * 42, d = (x, s) => `<i style="right:${612 - x}pt;top:${y}pt">${s}</i>`; return `<i style="left:52pt;top:${y}pt">${i + 1}</i><i style="left:149pt;top:${y}pt">${n}</i>${d(448, q.toFixed(2))}${d(505, '10.00')}${d(570, (q * 10).toFixed(2))}`; }).join('')}`);
  const pdf = (await p.pdf({ width:'8.5in', height:'11in' })).toString('base64');
  await p.route('https://cdn.jsdelivr.net/npm/pdfjs-dist**', r => r.fulfill({ contentType:'text/javascript', headers:{ 'access-control-allow-origin':'*' }, body:fs.readFileSync(path.join(PJ, r.request().url().split('/').pop())) }));
  await p.goto('http://localhost:8099/audit/manifest.webmanifest');
  const hoja = async (extras, nombre) => { const r = await p.evaluate(async ({ pdf, extras }) => { const { hojasMarcadas } = await import('/audit/papel.js'), T = [], f = CanvasRenderingContext2D.prototype.fillText; let marcas = 0; const s = CanvasRenderingContext2D.prototype.stroke;
       CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { T.push(t); return f.call(this, t, ...a); }; CanvasRenderingContext2D.prototype.stroke = function (...a) { if (this.lineJoin === 'round') marcas++; return s.apply(this, a); };
      const lineas = [{ item_id:'1', pos:1, qty:1, name:'HAWAII' }, { item_id:'2', pos:2, qty:6, name:'MINT' }], copia = JSON.stringify([lineas, extras]);
      const H = await hojasMarcadas(Uint8Array.from(atob(pdf), c => c.charCodeAt(0)), { lineas, extras, number:'INV-18871', marca:[{ item_id:'1', facturado:1, salio:1 }, { item_id:'2', facturado:6, salio:6 }] });
      CanvasRenderingContext2D.prototype.fillText = f; CanvasRenderingContext2D.prototype.stroke = s; return { T:T.join(' | '), marcas, igual:copia === JSON.stringify([lineas, extras]), png:H[0].toDataURL('image/png') }; }, { pdf, extras });
    if (OUT) fs.writeFileSync(`${OUT}/suelta_${nombre}.png`, Buffer.from(r.png.split(',')[1], 'base64')); return r; };
  const DUD = { item_id:'8', name:'DUD COCONUTS CUBE', qty:110 }, BAN = { item_id:'9', name:'AFZAL 250 BANARAS PAN', qty:1 };
  let r = await hoja([DUD, BAN], 'caso'); ok('lo que ya está escrito en la factura lleva ✓ y no se pide agregar', r.marcas === 3 && /DUD COCONUTS CUBE/.test(r.T) && !/BANARAS/.test(r.T) && /THIS ITEM/.test(r.T) && r.igual, r.marcas + r.T);
  r = await hoja([{ ...BAN, qty:2 }], 'otra_cantidad'); ok('otra cantidad: se pide agregar y no se marca', r.marcas === 2 && /BANARAS/.test(r.T), r.marcas + r.T);
  r = await hoja([{ ...BAN, name:'AFZAL KILO BANARAS PAN' }], 'otro_tamano'); ok('otro tamaño: no lo confunde', r.marcas === 2 && /KILO BANARAS/.test(r.T), r.marcas + r.T);
  r = await hoja([DUD], 'sin'); ok('línea desconocida que nadie agregó: sigue sin marca', r.marcas === 2, r.marcas);
  await br.close(); process.exitCode = mal ? 1 : 0;
})();
