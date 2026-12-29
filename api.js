// Conexión con la central (Supabase · esquema pi9 de PWC). Solo usa la función pública pi9().
import { CONFIG } from './config.js';

const SESSION = 'pi9.session';
const headers = token => ({ apikey: CONFIG.key, 'Content-Type': 'application/json',
  Authorization: `Bearer ${token || CONFIG.key}` });

export const session = () => { try { return JSON.parse(localStorage.getItem(SESSION)); } catch { return null; } };
// Mensajes de la central en español, para que se entiendan.
export function es(msg) {
  const m = String(msg || '');
  if (/invalid login credentials/i.test(m)) return 'Correo o contraseña incorrectos. Revisa y vuelve a intentar, o toca "Olvidé mi contraseña".';
  if (/missing email|missing.*phone/i.test(m)) return 'Escribe tu correo.';
  if (/email not confirmed/i.test(m)) return 'Este correo todavía no está confirmado.';
  if (/rate limit|too many|only request this after|security purposes/i.test(m)) return 'Demasiados intentos seguidos. Espera un minuto y vuelve a intentar.';
  if (/password should be|weak password/i.test(m)) return 'Esa contraseña es muy débil. Usa al menos 8 caracteres, con letras y números.';
  if (/same.*password|different from the old/i.test(m)) return 'La contraseña nueva debe ser distinta de la anterior.';
  if (/failed to fetch|networkerror/i.test(m)) return 'Sin conexión con la central. Revisa el internet.';
  return m;
}
const save = s => localStorage.setItem(SESSION, JSON.stringify(s));
export const signOut = () => localStorage.removeItem(SESSION);

async function token(grant, body) {
  const r = await fetch(`${CONFIG.url}/auth/v1/token?grant_type=${grant}`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(es(j.error_description || j.msg || 'No se pudo entrar'));
  const s = { access: j.access_token, refresh: j.refresh_token, exp: j.expires_at, email: j.user?.email };
  save(s);
  return s;
}
export const signIn = (email, password) => token('password', { email, password });

async function fresh() {
  let s = session();
  if (!s) throw new Error('SIN_SESION');
  if (!s.exp || s.exp * 1000 - Date.now() < 120000) s = await token('refresh_token', { refresh_token: s.refresh });
  return s.access;
}

// Movimientos de Zoho durante el conteo (Prime Audit, solo lectura). Si falla, el informe sigue igual.
export async function conteoMoves(campaign_id) {
  try {
    const r = await fetch(`${CONFIG.url}/rest/v1/rpc/audit_conteo`, {
      method: 'POST', headers: headers(await fresh()), body: JSON.stringify({ op: 'estado', p: { campaign_id } }) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
// ¿Zoho ya quedó igual al conteo oficial? (Prime Audit, solo titular). Si falla, no se avisa nada.
export async function cuadreResumen(op = 'resumen') {
  try {
    const r = await fetch(`${CONFIG.url}/rest/v1/rpc/audit_cuadre`, {
      method: 'POST', headers: headers(await fresh()), body: JSON.stringify({ op, p: {} }) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
// Cajas apartadas para órdenes en espera, por producto de Zoho: siguen en el warehouse y se cuentan. Si falla, PI9 usa lo último que leyó.
export async function apartado() {
  try {
    const r = await fetch(`${CONFIG.url}/rest/v1/rpc/pi9_apartado`, { method: 'POST', headers: headers(await fresh()), body: '{}' });
    const j = r.ok ? await r.json() : null;
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch { return null; }
}
export async function rpc(op, p = {}) {
  const r = await fetch(`${CONFIG.url}/rest/v1/rpc/pi9`, {
    method: 'POST', headers: headers(await fresh()), body: JSON.stringify({ op, p }) });
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const msg = j?.message || `Error ${r.status}`;
    const err = new Error(msg); err.server = true; throw err;
  }
  return j;
}

// Recuperar contraseña: el correo de Supabase abre una página (hoy localhost) con los datos de acceso
// después de "#". Se pega esa dirección en la app y aquí se lee.
export function sessionFromLink(text) {
  const i = String(text || '').indexOf('#'); if (i < 0) return { error: 'El enlace no trae datos de acceso.' };
  const q = new URLSearchParams(String(text).slice(i + 1));
  if (q.get('error')) return { error: q.get('error_code') === 'otp_expired' ? 'Ese enlace ya se usó o venció. Pide un correo nuevo y ábrelo una sola vez.' : (q.get('error_description') || q.get('error')) };
  if (!q.get('access_token')) return { error: 'El enlace no trae datos de acceso.' };
  const exp = Number(q.get('expires_at')) || Math.floor(Date.now() / 1000) + Number(q.get('expires_in') || 3600);
  const s = { access: q.get('access_token'), refresh: q.get('refresh_token'), exp, email: null, recovery: q.get('type') === 'recovery' };
  save(s); return { session: s };
}
export async function sendRecovery(email) {
  const r = await fetch(`${CONFIG.url}/auth/v1/recover`, { method: 'POST', headers: headers(), body: JSON.stringify({ email }) });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(es(j.msg || j.error_description || `Error ${r.status}`)); }
}
export async function setPassword(password) {
  const r = await fetch(`${CONFIG.url}/auth/v1/user`, { method: 'PUT', headers: headers(await fresh()), body: JSON.stringify({ password }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(es(j.msg || j.error_description || `Error ${r.status}`));
  const s = session(); if (s) { delete s.recovery; s.email = j.email; save(s); }
}

// Titular: clave para el script de respaldo en Google Drive (se muestra una sola vez).
export async function newBackupKey() {
  const r = await fetch(`${CONFIG.url}/rest/v1/rpc/pi9_backup_key`, { method: 'POST', headers: headers(await fresh()), body: '{}' });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.message || `Error ${r.status}`);
  return j;
}

// Fotos de productos nuevos (bucket privado pi9-fotos). Sube un JPG y devuelve su ruta.
export async function uploadPhoto(blob) {
  const path = `new/${crypto.randomUUID()}.jpg`;
  const r = await fetch(`${CONFIG.url}/storage/v1/object/pi9-fotos/${path}`, {
    method: 'POST', headers: { ...headers(await fresh()), 'Content-Type': 'image/jpeg' }, body: blob });
  if (!r.ok) { const j = await r.json().catch(() => null); throw new Error(j?.message || `Foto: error ${r.status}`); }
  return path;
}
// Sube una foto a una ruta dada del bucket pi9-fotos (fotos de producto cambiadas por el titular).
export async function uploadPhotoAt(path, blob) {
  const r = await fetch(`${CONFIG.url}/storage/v1/object/pi9-fotos/${path}`, {
    method: 'POST', headers: { ...headers(await fresh()), 'Content-Type': 'image/jpeg' }, body: blob });
  if (!r.ok) { const j = await r.json().catch(() => null); throw new Error(j?.message || `Foto: error ${r.status}`); }
  return path;
}
// Enlaces temporales para ver las fotos (por defecto 7 días).
export async function photoUrls(paths, expiresIn = 7 * 86400) {
  if (!paths.length) return {};
  const r = await fetch(`${CONFIG.url}/storage/v1/object/sign/pi9-fotos`, {
    method: 'POST', headers: headers(await fresh()), body: JSON.stringify({ expiresIn, paths }) });
  const j = await r.json().catch(() => []);
  if (!r.ok || !Array.isArray(j)) return {};
  return Object.fromEntries(j.filter(x => x.signedURL).map(x => [x.path, `${CONFIG.url}/storage/v1${x.signedURL}`]));
}

// Sugerencias de la IA sobre la causa de cada diferencia (solo titular; no cambia nada).
export async function explainDiffs(body) {
  const r = await fetch(`${CONFIG.url}/functions/v1/pi9-explain`, {
    method: 'POST', headers: headers(await fresh()), body: JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error || `Error ${r.status}`);
  return j;
}
