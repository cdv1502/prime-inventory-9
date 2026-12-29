// Prime Audit | audit-zoho-pdf v3: devuelve el PDF original de una factura, una Sales Order o una P.O. de Zoho, para imprimirla con las marcas.
// Solo lectura (GET). Solo el titular (su sesión de Audit) y solo documentos que Audit ya conoce. No guarda nada.
// POST {"doc_id":"<invoice_id>"} o {"so_id":"<salesorder_id>","number":"SO-09027"} o {"po":"PO-01392"} con Authorization: Bearer <sesión>.
const env = (k: string) => Deno.env.get(k)?.trim() || "";
const ORG = "5505754";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const err = (error: string, s = 400) => new Response(JSON.stringify({ error }), { status: s, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cache: Record<string, { t: string; hasta: number }> = {};
type Doc = "invoices" | "salesorders" | "purchaseorders";
const NOM: Record<Doc, [string, string]> = { invoices: ["factura", "el invoice"], salesorders: ["orden", "la orden"], purchaseorders: ["P.O.", "la P.O."] };

// Las Sales Orders tienen su propio permiso de lectura (guardado en la central); las facturas y las P.O. usan el de siempre.
async function permisos(tipo: Doc): Promise<[string, string, string][]> {
  if (tipo !== "salesorders") return [[env("ZOHO_CLIENT_ID"), env("ZOHO_CLIENT_SECRET"), env("ZOHO_DOCS_REFRESH_TOKEN")]];
  const svc = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(env("SUPABASE_URL") + "/rest/v1/rpc/audit_so", { method: "POST", signal: AbortSignal.timeout(15000),
    headers: { apikey: svc, Authorization: "Bearer " + svc, "Content-Type": "application/json" }, body: JSON.stringify({ op: "token", p: {} }) });
  const refresh = r.ok ? (await r.json())?.refresh : "";
  if (!refresh) throw new Error("Zoho todavía no dio permiso para leer órdenes.");
  return ([[env("ZOHO_CLIENT_ID"), env("ZOHO_CLIENT_SECRET"), refresh], [env("PWC_BILLS_CLIENT_ID"), env("PWC_BILLS_CLIENT_SECRET"), refresh]] as [string, string, string][]).filter(([c, s]) => c && s);
}
async function token(tipo: Doc) {
  if (cache[tipo]?.hasta > Date.now()) return cache[tipo].t;
  const P = await permisos(tipo);
  // Zoho rechaza dos permisos a la vez (audit-sync puede estar pidiendo el suyo): se intenta 3 veces.
  for (let i = 0; i < 3; i++) {
    for (const [client_id, client_secret, refresh_token] of P) {
      const r = await fetch("https://accounts.zoho.com/oauth/v2/token", { method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
        body: new URLSearchParams({ grant_type: "refresh_token", client_id, client_secret, refresh_token }) });
      const x = await r.json().catch(() => null);
      if (x?.access_token) { cache[tipo] = { t: x.access_token, hasta: Date.now() + 45 * 60000 }; return x.access_token as string; }
    }
    if (i < 2) await espera(2500 * (i + 1));
  }
  throw new Error("Zoho está ocupado. Prueba en un minuto.");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return err("Método inválido", 405);
  try {
    const auth = req.headers.get("authorization") || "", body = (await req.json().catch(() => null)) ?? {};
    const tipo: Doc = body.po ? "purchaseorders" : body.so_id ? "salesorders" : "invoices";
    let id = String(body.so_id ?? body.doc_id ?? "");
    if (tipo === "purchaseorders" ? !/^PO-\d{1,10}$/i.test(String(body.po)) : !/^\d{5,25}$/.test(id)) return err(`${tipo === "invoices" ? "Factura" : tipo === "salesorders" ? "Orden" : "P.O."} inválida`);
    // La central solo contesta al titular, y solo se piden a Zoho facturas u órdenes que Audit ya conoce.
    const [fn, args] = tipo === "invoices" ? ["audit_simple", { op: "ver", p: { doc_id: id } }] : tipo === "purchaseorders" ? ["audit_po_recibo", { op: "ver", p: { po: String(body.po) } }] : ["audit_ordenes", { op: "lista", p: { q: String(body.number ?? "").slice(0, 40) } }];
    const v = await fetch(env("SUPABASE_URL") + "/rest/v1/rpc/" + fn, { method: "POST", signal: AbortSignal.timeout(15000),
      headers: { apikey: env("SUPABASE_ANON_KEY"), Authorization: auth, "Content-Type": "application/json" }, body: JSON.stringify(args) });
    if (!v.ok) return err(`Solo el titular puede ver esta ${NOM[tipo][0]}.`, 403);
    // El número interno de la P.O. lo pone la central, no el teléfono.
    if (tipo === "purchaseorders") { id = String((await v.json())?.po_id ?? ""); if (!/^\d{5,25}$/.test(id)) return err("No encuentro esa P.O. en Audit.", 404); }
    if (tipo === "salesorders" && !((await v.json()) as { so_id: string }[] | null)?.some((o) => o.so_id === id)) return err("Esa orden ya no está pendiente. Si ya tiene factura, imprime la factura.", 404);
    const r = await fetch(`https://www.zohoapis.com/inventory/v1/${tipo}/${id}?organization_id=${ORG}&accept=pdf`, { redirect: "error", signal: AbortSignal.timeout(30000),
      headers: { Authorization: "Zoho-oauthtoken " + await token(tipo), Accept: "application/pdf" } });
    const b = new Uint8Array(await r.arrayBuffer());
    if (r.status === 429) return err("Zoho llegó a su límite de consultas de hoy. Prueba mañana, o imprímelo desde Zoho.", 429);
    if (r.status === 401) delete cache[tipo];
    if (!r.ok || new TextDecoder().decode(b.slice(0, 5)) !== "%PDF-") return err(`Zoho no dio ${NOM[tipo][1]}. Prueba en un minuto.`, 502);
    // Con la orden o la P.O. va también qué producto es cada línea del PDF, leído en el mismo momento: así ninguna marca cae en la línea equivocada.
    const extra: Record<string, string> = {};
    if (tipo !== "invoices") {
      const j = await fetch(`https://www.zohoapis.com/inventory/v1/${tipo}/${id}?organization_id=${ORG}`, { redirect: "error", signal: AbortSignal.timeout(20000), headers: { Authorization: "Zoho-oauthtoken " + await token(tipo) } });
      const x = JSON.parse((await j.text()).replace(/"item_id":\s*(\d+)/g, '"item_id":"$1"')), L = (x?.salesorder ?? x?.purchaseorder)?.line_items;
      if (!j.ok || !Array.isArray(L)) return err(`Zoho no dio ${NOM[tipo][1]}. Prueba en un minuto.`, 502);
      extra["X-Lineas"] = JSON.stringify(L.map((l: { item_id?: string; quantity?: number; quantity_invoiced?: number }) => [String(l.item_id ?? ""), Number(l.quantity) || 0, Number(l.quantity_invoiced) || 0]));
      extra["Access-Control-Expose-Headers"] = "X-Lineas";
    }
    return new Response(b, { headers: { ...CORS, ...extra, "Content-Type": "application/pdf", "Cache-Control": "no-store" } });
  } catch (e) {
    return err((e as Error).message.startsWith("Zoho") ? (e as Error).message : "No se pudo traer el documento. Prueba en un minuto.", 502);
  }
});
