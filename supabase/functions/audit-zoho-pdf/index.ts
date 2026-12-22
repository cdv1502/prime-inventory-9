// Prime Audit | audit-zoho-pdf v1: devuelve el PDF original de una factura de Zoho, para imprimirla con las marcas.
// Solo lectura (GET). Solo el titular (su sesión de Audit) y solo facturas que Audit ya conoce. No guarda nada.
// POST {"doc_id":"<invoice_id>"} con Authorization: Bearer <sesión>.
const env = (k: string) => Deno.env.get(k)?.trim() || "";
const ORG = "5505754";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const err = (error: string, s = 400) => new Response(JSON.stringify({ error }), { status: s, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
let cache: { t: string; hasta: number } | null = null;

async function token() {
  if (cache && cache.hasta > Date.now()) return cache.t;
  // Zoho rechaza dos permisos a la vez (audit-sync puede estar pidiendo el suyo): se intenta 3 veces.
  for (let i = 0; i < 3; i++) {
    const r = await fetch("https://accounts.zoho.com/oauth/v2/token", { method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({ grant_type: "refresh_token", client_id: env("ZOHO_CLIENT_ID"), client_secret: env("ZOHO_CLIENT_SECRET"), refresh_token: env("ZOHO_DOCS_REFRESH_TOKEN") }) });
    const x = await r.json().catch(() => null);
    if (x?.access_token) { cache = { t: x.access_token, hasta: Date.now() + 45 * 60000 }; return cache.t; }
    if (i < 2) await espera(2500 * (i + 1));
  }
  throw new Error("Zoho está ocupado. Prueba en un minuto.");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return err("Método inválido", 405);
  try {
    const auth = req.headers.get("authorization") || "", id = String((await req.json().catch(() => ({})))?.doc_id ?? "");
    if (!/^\d{5,25}$/.test(id)) return err("Factura inválida");
    // audit_simple('ver') solo contesta al titular y solo si la factura existe en Audit.
    const v = await fetch(env("SUPABASE_URL") + "/rest/v1/rpc/audit_simple", { method: "POST", signal: AbortSignal.timeout(15000),
      headers: { apikey: env("SUPABASE_ANON_KEY"), Authorization: auth, "Content-Type": "application/json" }, body: JSON.stringify({ op: "ver", p: { doc_id: id } }) });
    if (!v.ok) return err("Solo el titular puede ver esta factura.", 403);
    const r = await fetch(`https://www.zohoapis.com/inventory/v1/invoices/${id}?organization_id=${ORG}&accept=pdf`, { redirect: "error", signal: AbortSignal.timeout(30000),
      headers: { Authorization: "Zoho-oauthtoken " + await token(), Accept: "application/pdf" } });
    const b = new Uint8Array(await r.arrayBuffer());
    if (r.status === 429) return err("Zoho llegó a su límite de consultas de hoy. Prueba mañana, o imprímelo desde Zoho.", 429);
    if (r.status === 401) cache = null;
    if (!r.ok || new TextDecoder().decode(b.slice(0, 5)) !== "%PDF-") return err("Zoho no dio el invoice. Prueba en un minuto.", 502);
    return new Response(b, { headers: { ...CORS, "Content-Type": "application/pdf", "Cache-Control": "no-store" } });
  } catch (e) {
    return err((e as Error).message.startsWith("Zoho") ? (e as Error).message : "No se pudo traer el invoice. Prueba en un minuto.", 502);
  }
});
