// read-number: lee el número de la orden (factura, SO o estimate) en la foto del papel. Haiku. No guarda la foto.
// Lo pueden usar: el titular desde Prime Audit (con su sesión), o la página Pallet (con el script de pallets
// registrado por el titular + su clave, que se comprueba preguntándole al script).
import Anthropic from "npm:@anthropic-ai/sdk@1.23.0";
import { createClient } from "npm:@supabase/supabase-js@2";
import { jsonSchemaOutputFormat } from "npm:@anthropic-ai/sdk@1.23.0/helpers/json-schema";

const MODEL = "claude-haiku-5-5";
const PRICE_IN = 0.10 / 1e6, PRICE_OUT = 0.50 / 1e6;
const LIMITE_MES = 20; // USD, compartido con las otras funciones de IA
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-pwc-key", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const out = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const URL_RE = /^https:\/\/script\.google\.com\/(a\/[^/]+\/)?macros\/s\/[A-Za-z0-9_-]+\/exec$/;

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["factura", "so", "estimate", "cliente", "legible"],
  properties: {
    factura: { type: "string" }, so: { type: "string" }, estimate: { type: "string" },
    cliente: { type: "string" }, legible: { type: "boolean" },
  },
} as const;
const SYSTEM = `You read a photo of a printed warehouse paper from Zoho Inventory (Prime Hookah): an invoice, a sales order or an estimate (also called quote), sometimes a packing slip.
Return the document numbers printed on it, exactly as printed:
- factura: the invoice number (like "INV-18846"), or "".
- so: the sales order number (like "SO-09014"), or "". Invoices often show it as "Sales Order#" or "Order Number".
- estimate: the estimate or quote number (like "EST-00678" or "QT-00678"), or "".
- cliente: the customer name in "Bill To"/"Ship To", or "".
- legible: false if the photo is too blurry or is not one of these papers.
Never guess digits you cannot read: use "" instead. Ignore handwriting.`;

// ¿Es el mismo cliente? Compara palabras (sin LLC, INC, etc.).
function mismoCliente(a: string, b: string) {
  const w = (s: string) => new Set(String(s).toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter(x => x.length > 1 && !["LLC", "INC", "CORP", "CO", "THE", "AND", "OF"].includes(x)));
  const A = w(a), B = w(b); if (!A.size || !B.size) return null;
  let n = 0; A.forEach(x => { if (B.has(x)) n++; });
  return n / Math.min(A.size, B.size) >= 0.5;
}

async function verifyPallet(u: string, k: string, db: any) {
  if (!URL_RE.test(u) || !k || k.length < 20) return false;
  const { data } = await db.rpc("audit_numero", { op: "script_ok", p: { u } });
  if (!data?.ok) return false;
  try {
    const r = await fetch(u, { method: "POST", body: JSON.stringify({ a: "ping", key: k }), redirect: "follow" });
    const j = await r.json().catch(() => null);
    return j?.ok === true;
  } catch { return false; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const db = createClient(url, svc);
    const body = await req.json().catch(() => ({}));
    const sk = Deno.env.get("PWC_SYNC_KEY")?.trim() ?? "";
    const test = sk.length >= 32 && req.headers.get("x-pwc-key") === sk;
    let origen = "test";
    if (!test) {
      if (body.pallet) {
        if (!(await verifyPallet(String(body.pallet.u ?? ""), String(body.pallet.k ?? ""), db))) return out({ error: "Esta página no está conectada. Abre otra vez el enlace de conexión." }, 403);
        origen = "pallet";
      } else {
        const user = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
        const { data: owner, error: oe } = await user.rpc("audit_is_owner");
        if (oe || owner !== true) return out({ error: "Solo el titular puede usar esto" }, 403);
        origen = "audit";
      }
    }
    // Pallet: las órdenes que Christian está preparando (número y nombre del cliente; nada más de Zoho). No usa IA ni cuesta.
    if (body.op === "ordenes") {
      if (origen === "audit") return out({ error: "Solo para Pallet" }, 400);
      const { data, error } = await db.rpc("audit_numero", { op: "pallet_ordenes" });
      if (error) return out({ error: "No pude leer las órdenes." }, 500);
      const ordenes = (data?.ordenes ?? []).map((o: any) => ({ n: String(o.n).replace(/[^0-9A-Za-z -]/g, "").slice(0, 12), c: String(o.c ?? "").slice(0, 80), fin: !!o.fin, ini: !!o.ini, prueba: !!o.prueba }));
      // Peso de las pallets: guarda lo que manda el teléfono y contesta lo que falta pesar. Si falla, el teléfono lo guarda y lo manda otra vez.
      const cambios = Array.isArray(body.cambios) ? body.cambios.slice(0, 200) : [];
      const { data: w, error: we } = await db.rpc("audit_numero", { op: "pallet_pesos", p: { cambios } });
      // Orden escrita a mano en Pallet: el nombre de su cliente, para que confirme que es esa.
      const md = String(body.doc ?? "").match(/^(so )?(\d{2,7})$/);
      let nombre: string | undefined;
      if (md) {
        const { data: v } = await db.rpc("audit_numero", { op: "verificar", p: md[1] ? { so: md[2] } : { factura: md[2] } });
        nombre = String((md[1] ? v?.so : v?.factura)?.party ?? "").slice(0, 80);
      }
      return out({ ordenes, ...(we ? {} : { pesar: w?.pesar ?? [] }), ...(nombre ? { nombre } : {}) });
    }
    let img = String(body.image ?? "").replace(/^data:image\/\w+;base64,/, "");
    if (test && body.path) { // prueba interna: una página ya guardada en Prime Audit
      const { data: f } = await db.storage.from("audit-evidence").download(String(body.path));
      if (f) { const b = new Uint8Array(await f.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); img = btoa(s); }
    }
    if (img.length < 1000 || img.length > 6_000_000) return out({ error: "La foto no llegó bien. Toma otra." }, 400);
    if (!Deno.env.get("ANTHROPIC_API_KEY")) return out({ error: "Falta la clave de la IA en Supabase." }, 400);
    const { data: g } = await db.rpc("audit_numero", { op: "gasto" });
    if (Number(g?.gasto_mes ?? 0) >= LIMITE_MES) return out({ error: `Se llegó al límite de $${LIMITE_MES} de IA este mes. Escribe el número a mano.` }, 400);

    const client = new Anthropic({ apiKey: (Deno.env.get("ANTHROPIC_API_KEY") ?? "").trim().replace(/^["']|["']$/g, "") });
    let r: any;
    try {
      r = await client.messages.parse({
        model: MODEL, max_tokens: 400, system: SYSTEM,
        output_config: { format: jsonSchemaOutputFormat(SCHEMA) },
        messages: [{ role: "user", content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: img } },
          { type: "text", text: "Read the document numbers on this paper." },
        ] }],
      });
    } catch (e) {
      await db.rpc("audit_numero", { op: "log", p: { origen, model: MODEL, input_tokens: 0, output_tokens: 0, cost_usd: 0, ok: false, error: String(e).slice(0, 300) } });
      const st = (e as any)?.status;
      return out({ error: st === 401 ? "La clave de la IA no sirve." : /credit/i.test(String(e)) ? "No hay saldo en la cuenta de la IA." : "La IA no respondió. Escribe el número a mano." }, 502);
    }
    const u = r.usage ?? {}, cost = (u.input_tokens ?? 0) * PRICE_IN + (u.output_tokens ?? 0) * PRICE_OUT;
    const x = r.parsed_output ?? null, ok = r.stop_reason !== "refusal" && !!x;
    // Solo dígitos: "INV-18846" → "18846", "SO-09014" → "09014", "EST-00678" → "00678"
    const dig = (s: unknown) => { const m = String(s ?? "").match(/(\d{2,})\s*$/); return m ? m[1] : null; };
    const res = ok ? { factura: dig(x.factura), so: dig(x.so), estimate: dig(x.estimate), cliente: x.cliente ? String(x.cliente).slice(0, 80) : null, legible: !!x.legible } : null;
    await db.rpc("audit_numero", { op: "log", p: { origen, model: MODEL, input_tokens: u.input_tokens ?? 0, output_tokens: u.output_tokens ?? 0, cost_usd: cost.toFixed(5), ok, error: ok ? null : String(r.stop_reason), resultado: res } });
    if (!ok) return out({ error: "La IA no pudo leer el papel." }, 502);
    // Comprueba el número contra lo que Prime Audit ya leyó de Zoho (factura por número; SO por las referencias).
    const { data: v } = await db.rpc("audit_numero", { op: "verificar", p: { factura: res!.factura ?? "", so: res!.so ?? "" } });
    const tipo = res!.factura ? "factura" : res!.so ? "so" : res!.estimate ? "estimate" : null;
    const z = tipo === "factura" ? v?.factura : tipo === "so" ? v?.so : null;
    const conflicto = !!(v?.factura && v?.so && v.factura.number !== v.so.number); // el SO del papel es de otra factura
    const verificacion = {
      tipo,
      existe: tipo === "estimate" ? null : !!z,            // estimates no se pueden comprobar (Zoho no los da)
      cliente_ok: z && res!.cliente ? mismoCliente(res!.cliente, z.party) : null,
      conflicto,
      ...(origen !== "pallet" && z ? { zoho: z } : {}),   // la página Pallet no recibe datos de Zoho
    };
    return out({ ...res, verificacion, costo_usd: Number(cost.toFixed(5)) });
  } catch (e) {
    return out({ error: String((e as Error).message ?? e).slice(0, 200) }, 500);
  }
});
