// Minimal Google Apps Script emulator to run pallet/apps-script.gs locally (in-memory Drive).
const vm = require('vm'), fs = require('fs'), crypto = require('crypto');
function makeGas(code, key) {
  let nid = 0; const files = {}, trash = {}, folders = {}, cache = {}, uploads = {};
  const iter = arr => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
  function Folder(name, parent, fixed) { const id = fixed || 'F' + (++nid); const f = { id, name, parent, desc: '' };
    f.getId = () => id; f.getName = () => name; f.getUrl = () => 'https://drive.google.com/drive/folders/' + id;
    f.getFoldersByName = n => iter(Object.values(folders).filter(x => x.parent === id && x.name === n));
    f.getFolders = () => iter(Object.values(folders).filter(x => x.parent === id));
    f.getFiles = () => iter(Object.values(files).filter(x => x.parent === id));
    f.getFilesCount = () => Object.values(files).filter(x => x.parent === id).length;
    f.createFolder = n => Folder(n, id);
    f.getParents = () => iter(parent ? [folders[parent]] : []);
    folders[id] = f; return f; }
  function File(name, parent, mime, bytes, desc = '', created = new Date()) { const id = 'D' + (++nid); const f = { id, name, parent, mime, bytes, desc, created };
    f.getId = () => id; f.getName = () => name; f.getMimeType = () => mime; f.getSize = () => bytes.length; f.getDescription = () => f.desc;
    f.setDescription = d => { f.desc = d; return f; }; f.getDateCreated = () => created; f.getParents = () => iter([folders[parent]]);
    f.setTrashed = v => { if (v) { trash[id] = f; delete files[id]; } return f; };
    f.moveTo = d => { f.parent = d.getId(); parent = d.getId(); return f; }; f.getParents = () => iter([folders[f.parent]]);
    f.getBlob = () => ({ getBytes: () => [...bytes].map(b => b > 127 ? b - 256 : b) });
    files[id] = f; return f; }
  const root = Folder('pallets', null, '1U06U8-75wBHujm_T_yq-qgTYRGk7hRrb');
  const PALLETS = root.getId();
  const ctx = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => k === 'PALLET_KEY' ? key : null, setProperty() {}, deleteProperty() {} }) },
    DriveApp: { getFolderById: id => { const f = id === '1U06U8-75wBHujm_T_yq-qgTYRGk7hRrb' ? root : folders[id]; if (!f) throw new Error('no folder'); return f; },
      getFileById: id => { const f = files[id]; if (!f) throw new Error('No item with the given ID'); return f; } },
    Utilities: { getUuid: () => crypto.randomUUID(), base64Decode: s => Buffer.from(s, 'base64'), base64Encode: a => Buffer.from(a.map(b => b & 255)).toString('base64'),
      formatDate: (d, tz, f) => { const s = d.toLocaleString('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }); const [Y, M, D] = s.slice(0, 10).split('-'); return f === 'yyyy-MM' ? `${Y}-${M}` : `${Y}-${M}-${D} ${s.slice(12, 17)}`; } },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ put: (k, v) => { cache[k] = v; }, get: k => cache[k] ?? null }) },
    ScriptApp: { getOAuthToken: () => 'oauth' },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ setMimeType: () => ({ text: t }) }) },
    UrlFetchApp: { fetch: (url, o) => {
      if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files')) { const meta = JSON.parse(o.payload); const uid = 'U' + (++nid);
        uploads[uid] = { meta, mime: o.headers['X-Upload-Content-Type'], size: +o.headers['X-Upload-Content-Length'], got: Buffer.alloc(0) };
        return { getResponseCode: () => 200, getAllHeaders: () => ({ Location: 'https://up/' + uid }), getContentText: () => '' }; }
      const up = uploads[url.split('/').pop()]; if (!up) return { getResponseCode: () => 404, getAllHeaders: () => ({}), getContentText: () => '' };
      const cr = o.headers['Content-Range'];
      if (!cr.startsWith('bytes */')) { const m = cr.match(/bytes (\d+)-(\d+)\/(\d+)/); if (+m[1] !== up.got.length) return { getResponseCode: () => 400, getAllHeaders: () => ({}), getContentText: () => '' };
        up.got = Buffer.concat([up.got, Buffer.from(o.payload)]); }
      if (up.got.length >= up.size) { if (!up.fileId) up.fileId = File(up.meta.name, up.meta.parents[0], up.mime, up.got, up.meta.description).getId();
        return { getResponseCode: () => 200, getAllHeaders: () => ({}), getContentText: () => JSON.stringify({ id: up.fileId }) }; }
      return { getResponseCode: () => 308, getAllHeaders: () => (up.got.length ? { Range: 'bytes=0-' + (up.got.length - 1) } : {}), getContentText: () => '' }; } },
    Logger: { log() {} }, JSON, Date, String, Number, Object, Math, Error,
  };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  const doPost = body => JSON.parse(ctx.doPost({ postData: { contents: body } }).text);
  return { doPost, root, folders, files, trash, Folder, File, ctx };
}
module.exports = { makeGas };
