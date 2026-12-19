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
