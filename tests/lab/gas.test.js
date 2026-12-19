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
const outside = G.File('secreto.pdf', G.Folder('Otra', null).getId(), 'application/pdf', Buffer.from('x'));
ok('bajar fuera de pallets se niega', P({ a: 'bajar', id: outside.getId() }).error === 'FUERA');
// scan copy from Audit with desc marker is not re-imported
const sc = P({ a: 'start', doc: '18846', sub: 'invoice', desc: 1, name: 'scan.jpg', mime: 'image/jpeg', size: 4 }); P({ a: 'chunk', id: sc.id, start: 0, data: Buffer.from('abcd').toString('base64') });
ok('copia de Audit no vuelve a importarse', P({ a: 'nuevos' }).files.length === 0);
ok('sesión vencida → SESION', P({ a: 'chunk', id: 'nope', start: 0, data: '' }).error === 'SESION');
