const fs = require('fs'); const { makeGas } = require('./gas.js');
const KEY = 'k'.repeat(40); const G = makeGas(fs.readFileSync(require('path').join(__dirname, '../../') + 'pallet/apps-script.gs', 'utf8'), KEY);
const ok = (n, c, i = '') => console.log(c ? 'PASS' : 'FAIL', n, i);
const P = b => G.doPost(JSON.stringify({ key: KEY, ...b }));
// existing layout like Christian's
const mes = new Date().toLocaleString('en-CA', { timeZone: 'America/New_York' }).slice(0, 7);
const m = G.root.createFolder(mes); const f1 = m.createFolder('18846'); const inv1 = f1.createFolder('invoice'); f1.createFolder('videos');
const fso = m.createFolder('so 09014'); fso.createFolder('videos'); fso.createFolder('invoice');
G.File('Scanned_20261218.pdf', inv1.getId(), 'application/pdf', Buffer.from('%PDF-1.4 test'));
G.File('ya.pdf', inv1.getId(), 'application/pdf', Buffer.from('%PDF'), 'Prime Audit ✓ 2026');
ok('clave mala', G.doPost(JSON.stringify({ key: 'x', a: 'ping' })).error === 'CLAVE');
ok('ping', P({ a: 'ping' }).ok);
let s = P({ a: 'status', docs: [{ id: 'INV-18846' }, { id: 'INV-18848', alt: ['SO-09014'] }, { id: 'INV-1' }] }).docs;
ok('status encuentra 18846 y la de SO por alt', s['INV-18846'].found && s['INV-18848'].found && s['INV-18848'].name === 'so 09014' && !s['INV-1'].found, JSON.stringify(s));
// upload 9 MB video in 4MB chunks to existing folder
const data = Buffer.alloc(9 * 1024 * 1024, 7);
let st = P({ a: 'start', doc: '18846', alt: [], sub: 'videos', name: '18846 pallet 1 de 2.mp4', mime: 'video/mp4', size: data.length });
ok('start', st.ok && st.folder === '18846', JSON.stringify(st));
let next = 0, r; while (true) { r = P({ a: 'chunk', id: st.id, start: next, data: data.slice(next, next + st.chunk).toString('base64') }); if (r.done || !r.ok) break; next = r.next; }
ok('video subido completo', r.done && G.files[r.fileId].bytes.length === data.length);
ok('offset después de terminar', P({ a: 'offset', id: st.id }).done);
s = P({ a: 'status', docs: [{ id: 'INV-18846' }] }).docs['INV-18846'];
ok('status cuenta 1 video de 2 esperadas', s.videos === 1 && s.esperadas === 2, JSON.stringify(s));
// new number creates folder in current month with subfolders
st = P({ a: 'start', doc: '99999', sub: 'videos', name: 'LAB.mp4', mime: 'video/mp4', size: 10 });
const nf = Object.values(G.folders).find(f => f.name === '99999');
ok('número nuevo crea carpeta 99999 con videos+invoice', nf && ['invoice', 'videos'].every(n => nf.getFoldersByName(n).hasNext()));
const est = P({ a: 'start', doc: 'est 678', sub: 'videos', name: 'x.mp4', mime: 'video/mp4', size: 10 });
ok('estimate crea "est 678"', est.folder === 'est 678');
ok('tipo no permitido', P({ a: 'start', doc: '1', sub: 'videos', name: 'x.exe', mime: 'application/x-msdownload', size: 10 }).error === 'TIPO');
ok('número inválido', P({ a: 'start', doc: 'abc', sub: 'videos', name: 'x', mime: 'video/mp4', size: 10 }).error === 'NUMERO');
// nuevos / bajar / marcar
let n = P({ a: 'nuevos' }).files;
ok('nuevos: solo el PDF sin marca', n.length === 1 && n[0].name === 'Scanned_20261218.pdf' && n[0].carpeta === '18846', JSON.stringify(n));
const b = P({ a: 'bajar', id: n[0].id }); ok('bajar trae el PDF', Buffer.from(b.data, 'base64').toString() === '%PDF-1.4 test');
ok('marcar', P({ a: 'marcar', id: n[0].id }).ok); ok('ya no sale en nuevos', P({ a: 'nuevos' }).files.length === 0);
const pf = P({ a: 'status', docs: [{ id: 'INV-18846', files: true }, { id: 'INV-1', files: true }] }).docs;
ok('status con files: trae también los papeles ya marcados', pf['INV-18846'].files.length === 2 && pf['INV-18846'].files.every(x => x.id && x.mime === 'application/pdf') && !pf['INV-1'].found, JSON.stringify(pf));
ok('status sin files no los manda', !('files' in P({ a: 'status', docs: [{ id: 'INV-18846' }] }).docs['INV-18846']));
const outside = G.File('secreto.pdf', G.Folder('Otra', null).getId(), 'application/pdf', Buffer.from('x'));
ok('bajar fuera de pallets se niega', P({ a: 'bajar', id: outside.getId() }).error === 'FUERA');
// scan copy from Audit with desc marker is not re-imported
const sc = P({ a: 'start', doc: '18846', sub: 'invoice', desc: 1, name: 'scan.jpg', mime: 'image/jpeg', size: 4 }); P({ a: 'chunk', id: sc.id, start: 0, data: Buffer.from('abcd').toString('base64') });
ok('copia de Audit no vuelve a importarse', P({ a: 'nuevos' }).files.length === 0);
ok('sesión vencida → SESION', P({ a: 'chunk', id: 'nope', start: 0, data: '' }).error === 'SESION');
// ---- Papeles mal guardados (caso real 19-dic: "18847.pdf" quedó suelto en pallets/2026-12) ----
{
  const mon = Object.values(G.folders).find(f => f.name === mes && f.parent === G.root.getId());
  const f47 = mon.createFolder('18847'); f47.createFolder('invoice'); f47.createFolder('videos');
  const suelto = G.File('18847.pdf', mon.getId(), 'application/pdf', Buffer.from('%PDF 47'));
  const enRaiz = G.File('foto factura.jpg', fso.getId(), 'image/jpeg', Buffer.from('jpg'));
  const nuevoNum = G.File('SO 9020 firmado.pdf', mon.getId(), 'application/pdf', Buffer.from('%PDF so'));
  const sinNum = G.File('Scanned_20261220-1012.pdf', mon.getId(), 'application/pdf', Buffer.from('%PDF ?'));
  const video = G.File('algo.mp4', mon.getId(), 'video/mp4', Buffer.from('v'));
  const n2 = P({ a: 'nuevos' }).files;
  const padre = f => G.folders[f.parent], abuelo = f => G.folders[padre(f).parent];
  ok('18847.pdf suelto → 18847/invoice', padre(suelto).name === 'invoice' && abuelo(suelto).name === '18847');
  ok('papel en raíz de "so 09014" → so 09014/invoice', padre(enRaiz).name === 'invoice' && abuelo(enRaiz).name === 'so 09014');
  ok('"SO 9020 firmado.pdf" → carpeta nueva "so 09020"/invoice', padre(nuevoNum).name === 'invoice' && abuelo(nuevoNum).name === 'so 09020', abuelo(nuevoNum).name);
  ok('sin número en el nombre: se queda y se avisa', padre(sinNum) === mon && n2.some(x => x.id === sinNum.getId() && x.suelto === mes && x.carpeta === ''));
  ok('video suelto no se toca', padre(video) === mon);
  ok('nuevos trae 18847, so 09014, so 09020 y el suelto', ['18847', 'so 09014', 'so 09020', ''].every(c => n2.some(x => x.carpeta === c)), JSON.stringify(n2.map(x => [x.name, x.carpeta])));
  ok('bajar funciona para el suelto', Buffer.from(P({ a: 'bajar', id: sinNum.getId() }).data, 'base64').toString() === '%PDF ?');
  P({ a: 'marcar', id: sinNum.getId() });
  ok('suelto marcado ya no se avisa', !P({ a: 'nuevos' }).files.some(x => x.id === sinNum.getId()));
  const st2 = P({ a: 'status', docs: [{ id: 'INV-18847' }] }).docs['INV-18847'];
  ok('status 18847 cuenta el papel movido', st2.papeles === 1, JSON.stringify(st2));
}
// ---- Más casos de subida ----
{
  // corte a mitad: Google recibió el pedazo pero la respuesta se perdió → offset dice dónde seguir
  const big = Buffer.alloc(10 * 1024 * 1024 + 123, 5);
  const s1 = P({ a: 'start', doc: '18846', sub: 'videos', name: 'Pallet 2 · 18846.mp4', mime: 'video/mp4', size: big.length });
  P({ a: 'chunk', id: s1.id, start: 0, data: big.slice(0, s1.chunk).toString('base64') });
  const o = P({ a: 'offset', id: s1.id });
  ok('offset tras corte = 4 MB', o.ok && !o.done && o.next === s1.chunk, JSON.stringify(o));
  const dup = P({ a: 'chunk', id: s1.id, start: 0, data: big.slice(0, s1.chunk).toString('base64') });
  ok('pedazo repetido no se pega dos veces (Drive lo rechaza)', !dup.ok);
  let nx = o.next, rr; while (true) { rr = P({ a: 'chunk', id: s1.id, start: nx, data: big.slice(nx, nx + s1.chunk).toString('base64') }); if (rr.done || !rr.ok) break; nx = rr.next; }
  ok('video de 10 MB completo e idéntico', rr.done && Buffer.compare(Buffer.from(G.files[rr.fileId].bytes), big) === 0);
  // iPhone .mov y nombre con caracteres raros
  const mov = P({ a: 'start', doc: '18846', sub: 'videos', name: 'Pallet 3 / 18846: "x"?.mov', mime: 'video/quicktime', size: 3 });
  ok('video de iPhone (.mov) aceptado', mov.ok);
  // sub raro → siempre videos; INV-0018846 → misma carpeta
  const raro = P({ a: 'start', doc: 'INV-0018846', sub: '../../otra', name: 'x.mp4', mime: 'video/mp4', size: 3 });
  ok('"INV-0018846" va a la misma carpeta 18846', raro.ok && raro.folder === '18846');
  const vf = Object.values(G.folders).filter(f => f.name === '18846');
  ok('no se duplicó la carpeta 18846', vf.length === 1);
  ok('tamaño 0 rechazado', P({ a: 'start', doc: '18846', sub: 'videos', name: 'x.mp4', mime: 'video/mp4', size: 0 }).error === 'TAMANO');
  ok('acción desconocida', P({ a: 'borrar' }).error === 'ACCION');
  ok('marcar fuera de pallets se niega', P({ a: 'marcar', id: outside.getId() }).error === 'FUERA');
  // SO con alt: la factura INV-18850 cuyo SO es 09014 usa la carpeta "so 09014"
  const alt = P({ a: 'start', doc: '18850', alt: ['SO-09014'], sub: 'invoice', name: 'p.jpg', mime: 'image/jpeg', size: 3 });
  ok('factura con SO usa la carpeta del SO', alt.folder === 'so 09014');
}
console.log('FIN', require('util').format('%d carpetas', Object.keys(G.folders).length));
// Copias con marcas de Prime Audit: queda solo la más nueva de cada factura. Lo demás no se toca.
{ const c = m.createFolder('18871'), ci = c.createFolder('invoice'), cv = c.createFolder('videos'), A = 'Prime Audit ✓', pon = (n, d = A, t = new Date()) => G.File(n, ci.getId(), 'application/pdf', Buffer.from('%PDF'), d, t);
  const hay = () => Object.values(G.files).filter(f => f.parent === ci.getId()).map(f => f.name).sort();
  pon('18871 con marcas · 2026-12-30 12.10 · M107.pdf'); pon('18871 con marcas · 2026-12-30 13.46 · M107-1798656381.pdf'); pon('18871 con marcas · 2026-12-30 13.46 · M107-1798656397.pdf', A, new Date(Date.now() - 60000));
  pon('18872 con marcas · 2026-12-30 11.10 · M105.pdf'); // dos facturas en la carpeta de la misma orden
  pon('Scanned_1.pdf'); pon('Papel INV-18871 · 2026-12-30 12.00.pdf'); pon('18871 con marcas · 2026-12-29 10.00 · M90.pdf', 'puesto a mano'); G.File('Pallet 1 · 18871.mp4', cv.getId(), 'video/mp4', Buffer.from('v'));
  P({ a: 'nuevos' });
  const q = ['18871 con marcas · 2026-12-29 10.00 · M90.pdf', '18871 con marcas · 2026-12-30 13.46 · M107-1798656397.pdf', '18872 con marcas · 2026-12-30 11.10 · M105.pdf', 'Papel INV-18871 · 2026-12-30 12.00.pdf', 'Scanned_1.pdf'].sort();
  ok('copias: queda la más nueva; papeles, videos, otra factura y lo puesto a mano no se tocan', JSON.stringify(hay()) === JSON.stringify(q) && Object.values(G.files).some(f => f.parent === cv.getId()), JSON.stringify(hay()));
  ok('copias: las viejas van a la papelera, no se borran', Object.values(G.trash).length === 2);
  const sube = n => { const d = Buffer.from('%PDF-n'), s = P({ a: 'start', doc: 'INV-18871', sub: 'invoice', name: n, mime: 'application/pdf', size: d.length, desc: 1 }); return P({ a: 'chunk', id: s.id, start: 0, data: d.toString('base64') }); };
  sube('18871 con marcas · 2026-12-30 14.00 · M107-1798657200.pdf'); ok('copias: al terminar de subir la nueva se quita la anterior', hay().length === 5 && hay().includes('18871 con marcas · 2026-12-30 14.00 · M107-1798657200.pdf'), JSON.stringify(hay()));
  sube('18871 con marcas · 2026-12-30 13.00 · M106.pdf'); ok('copias: una vieja que llega tarde no quita la nueva', hay().includes('18871 con marcas · 2026-12-30 14.00 · M107-1798657200.pdf') && !hay().some(n => /M106/.test(n)), JSON.stringify(hay()));
  sube('18871 con marcas · 2026-12-30 14.30 · M106-1798659000.pdf'); ok('copias: al deshacer una marca vuelve la anterior, más nueva por la hora', hay().some(n => /M106-/.test(n)) && !hay().some(n => /M107/.test(n)), JSON.stringify(hay())); }
