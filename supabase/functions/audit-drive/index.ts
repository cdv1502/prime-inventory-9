// Prime Audit | audit-drive v3: recibe del teléfono el invoice con marcas y lo guarda en Drive con el script de Google de siempre.
// Existe para que el teléfono solo tenga que entregarlo: si se cierra Audit, el servidor termina solo.
// Solo el titular (su sesión de Audit). La clave del script llega en cada pedido, igual que en read-number: no se guarda ni se escribe en el registro.
// POST {"u","k","doc":"INV-18849","alt":["SO-09018"],"name":"18849 con marcas · … · M39.pdf","data":"<PDF en base64>"}
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
const env = (k: string) => Deno.env.get(k)?.trim() || "";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const out = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const URL_RE = /^https:\/\/script\.google\.com\/(a\/[^/]+\/)?macros\/s\/[A-Za-z0-9_-]+\/exec$/;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LIMITE = 130000; // Supabase corta a los 150 segundos
const PEDAZO = 4 * 1024 * 1024; // Google pide múltiplos de 256 KB, menos en el último

type J = Record<string, any>;
class Fijo extends Error {} // no sirve intentarlo otra vez

async function script(u: string, k: string, b: J): Promise<J> {
  const r = await fetch(u, { method: "POST", body: JSON.stringify({ ...b, key: k }), redirect: "follow", signal: AbortSignal.timeout(60000) });
  const j = await r.json().catch(() => null);
  if (!j) throw new Error(`Google respondió ${r.status}`);
  if (j.ok) return j;
  if (j.error === "CLAVE") throw new Fijo("La clave de Drive no es correcta. Conecta este equipo otra vez en Pallet.");
  if (["NUMERO", "TIPO", "TAMANO"].includes(j.error)) throw new Fijo(`Drive no aceptó el archivo (${j.error}).`);
  throw new Error(j.error || "Error de Google");
}

async function guarda(u: string, k: string, m: J, pdf: string) {
  const fin = Date.now() + LIMITE, marca = m.name.match(/ · M\d+(-\d+)?\.pdf$/)![0];
  // El script atiende un pedido a la vez mientras ordena carpetas: si está ocupado, se espera y se intenta otra vez.
  const insiste = async <T>(fn: () => Promise<T>): Promise<T> => {
    for (let i = 1; ; i++) {
      try { return await fn(); }
      catch (e) { if (e instanceof Fijo || (e as Error).message === "SESION" || Date.now() + 3000 * i > fin) throw e; await espera(3000 * i); }
    }
  };
  const st = await insiste(() => script(u, k, { a: "status", docs: [{ id: m.doc, alt: m.alt, files: true }] }));
  if ((st.docs?.[m.doc]?.files || []).some((f: J) => String(f.name).endsWith(marca))) return { ok: true, ya: true };
  const s = await insiste(() => script(u, k, { a: "start", doc: m.doc, alt: m.alt, sub: "invoice", name: m.name, mime: "application/pdf", size: pdf.length, desc: 1 }));
  let next = 0, duda = false;
  for (;;) {
    const j: J = await insiste(async () => {
      if (duda) { const o = await script(u, k, { a: "offset", id: s.id }); duda = false; if (o.done) return o; next = o.next; }
      try { return await script(u, k, { a: "chunk", id: s.id, start: next, data: btoa(pdf.slice(next, next + PEDAZO)) }); }
      catch (e) { duda = true; throw e; } // quizá sí llegó: antes de repetir se le pregunta a Google
    });
    if (j.done) return { ok: true };
    next = j.next;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return out({ error: "Método inválido" }, 405);
  const o = await fetch(env("SUPABASE_URL") + "/rest/v1/rpc/audit_is_owner", { method: "POST", signal: AbortSignal.timeout(15000),
    headers: { apikey: env("SUPABASE_ANON_KEY"), Authorization: req.headers.get("authorization") || "", "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
  if (!o?.ok || (await o.json().catch(() => null)) !== true) return out({ error: "Solo el titular puede guardar en Drive." }, 403);
  const b: J = await req.json().catch(() => ({})), u = String(b.u ?? ""), k = String(b.k ?? ""), data = String(b.data ?? "");
  if (!URL_RE.test(u) || k.length < 20) return out({ error: "Este equipo no está conectado a Drive." }, 400);
  if (!/^INV-\d{3,9}$/.test(b.doc) || !/^\d{3,9} con marcas · [\d .-]+ · M\d+(-\d+)?\.pdf$/.test(b.name)) return out({ error: "Pedido inválido" }, 400);
  let pdf = ""; if (data.length <= 28_000_000) try { pdf = atob(data); } catch { /* no es base64 */ }
  if (!pdf.startsWith("%PDF-")) return out({ error: "El invoice no llegó completo. Prueba otra vez." }, 400);
  const alt = (Array.isArray(b.alt) ? b.alt : []).map(String).filter((x: string) => /^SO-?\d{3,9}$/i.test(x)).slice(0, 5);
  const job = guarda(u, k, { doc: b.doc, alt, name: b.name }, pdf)
    .catch((e) => { const t = String((e as Error).message || e); console.error(`${b.doc}: ${t}`); // sin la dirección ni la clave
      return { error: /lock|bloque|timeout|timed out/i.test(t) ? "Drive está ocupado. Se intenta otra vez en unos minutos." : t.includes("script.google") ? "Google no respondió." : t }; });
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(job); // sigue aunque el teléfono cierre la app
  const r = await job as J;
  return out(r, r.error ? 502 : 200);
});
