// Almacén del equipo (IndexedDB). Lo pendiente nunca se borra hasta que la central lo confirma.
const DB = 'pi9', VER = 1;
let dbp;
function db() {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      if (!d.objectStoreNames.contains('entries')) d.createObjectStore('entries', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const kvGet = k => tx('kv', 'readonly', s => req(s.get(k)));
export const kvSet = (k, v) => tx('kv', 'readwrite', s => { s.put(v, k); });
export const allEntries = () => tx('entries', 'readonly', s => req(s.getAll()));
export const putEntry = e => tx('entries', 'readwrite', s => { s.put(e); });

// Guarda registros de la central sin pisar un pendiente local con el mismo id.
export async function mergeServer(list) {
  return tx('entries', 'readwrite', async s => {
    for (const e of list) s.put({ ...e, state: 'ok' });
  });
}
export async function markConfirmed(ok, rejected) {
  return tx('entries', 'readwrite', async s => {
    for (const o of ok) {
      const cur = await req(s.get(o.id));
      if (cur) s.put({ ...cur, state: 'ok', seq: o.seq });
    }
    for (const b of rejected) {
      const cur = await req(s.get(b.id));
      if (cur && cur.state === 'local') s.put({ ...cur, state: 'rejected', error: b.error });
    }
  });
}
export async function askPersistent() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}
