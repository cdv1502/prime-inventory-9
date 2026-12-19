// Conexión con la central (Supabase · esquema pi9 de PWC). Solo usa la función pública pi9().
import { CONFIG } from './config.js';

const SESSION = 'pi9.session';
const headers = token => ({ apikey: CONFIG.key, 'Content-Type': 'application/json',
  Authorization: `Bearer ${token || CONFIG.key}` });

export const session = () => { try { return JSON.parse(localStorage.getItem(SESSION)); } catch { return null; } };
const save = s => localStorage.setItem(SESSION, JSON.stringify(s));
export const signOut = () => localStorage.removeItem(SESSION);

async function token(grant, body) {
  const r = await fetch(`${CONFIG.url}/auth/v1/token?grant_type=${grant}`, {
    method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.msg || 'No se pudo entrar');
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
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.msg || j.error_description || `Error ${r.status}`); }
}
export async function setPassword(password) {
  const r = await fetch(`${CONFIG.url}/auth/v1/user`, { method: 'PUT', headers: headers(await fresh()), body: JSON.stringify({ password }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.msg || j.error_description || `Error ${r.status}`);
  const s = session(); if (s) { delete s.recovery; s.email = j.email; save(s); }
}
