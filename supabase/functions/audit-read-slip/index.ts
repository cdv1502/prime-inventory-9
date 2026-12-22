// audit-read-slip: lee las fotos/escaneos de una factura con Claude y sugiere qué salió.
// POST {kind, doc_id} con el JWT del dueño. Solo sugiere: la persona revisa y guarda.
// v13: POST {kind, doc_id, auto:true} con x-pwc-key = lectura sola de un papel ya subido (cron audit-leer-papeles). Guarda en ai_runs.
// Paso 1 (Haiku, barato): lee todas las líneas (check / sin check / cantidad a mano).
// Paso 2 (Opus, solo si hay cantidades escritas a mano o líneas dudosas): vuelve a leer SOLO las
// páginas con esas líneas, con más cuidado. Si los dos no están de acuerdo, la línea queda con ❓.
import Anthropic from "npm:@anthropic-ai/sdk@1.23.0";
import { createClient } from "npm:@supabase/supabase-js@2";
import { jsonSchemaOutputFormat } from "npm:@anthropic-ai/sdk@1.23.0/helpers/json-schema";

const MODEL = "claude-haiku-5-5";
const PRICE_IN = 0.10 / 1e6, PRICE_OUT = 0.50 / 1e6; // USD por token (Haiku 5.5, prompts < 100K)
const MODEL_V = "claude-opus-5-5";
const PRICE_IN_V = 4 / 1e6, PRICE_OUT_V = 20 / 1e6; // USD por token (Opus 5.5)
const LIMITE_MES = 20; // USD: deja de leer si el mes pasa de esto
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const out = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["lineas", "comentario"],
  properties: {
    comentario: { type: "string" },
    lineas: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["pos", "pagina", "estado", "cantidad_salio", "nota"],
      properties: {
        pos: { type: "integer" },
        pagina: { type: "integer" },
        estado: { type: "string", enum: ["check", "sin_check", "cantidad_cambiada", "no_se_ve"] },
        cantidad_salio: { type: ["number", "null"] },
        nota: { type: "string" },
      } } },
  },
} as const;
const ESTADOS = new Set(["check", "sin_check", "cantidad_cambiada", "no_se_ve"]);

const REGLAS_MANO = `HANDWRITTEN QUANTITIES (very important):
- The warehouse rule is: when the printed quantity has an X on it, a number handwritten on THE SAME ROW is what REALLY shipped. It can be lower or higher than the printed quantity (higher = extra units sent, often to replace a missing flavor).
- Scan the WHOLE ROW, not only the area next to the quantity. Handwritten numbers are often written further LEFT, in the empty space at the end of the product description, far from the quantity column.
- People correct themselves: a first number is often highlighted and then scribbled over / overwritten / blacked out (it looks like a messy blob of several digits on top of each other), and the NEW number is written cleanly further left. The messy overwritten number is CANCELLED. The real quantity is the CLEAN handwritten number, even if it is far from the quantity.
- If a row has a messy/overwritten number AND a clean number, always use the clean number. If it only has a messy number, you are not sure.
- Look at each handwritten digit closely. Common confusions: 5 vs 2 vs 3, 1 vs 7, 4 vs 9, 6 vs 0.
- A handwritten number with a dash in front, like "-8", written next to or near the quantity, means that number SHIPPED (the dash is just a mark, NOT a minus). Printed qty 10 with "-8" = 8 shipped, never 10-8. Report it as cantidad_cambiada with that number.`;

const SYSTEM = `You read scanned warehouse packing slips (printed invoices) for Prime Hookah.
Each printed line has a line number on the left, a product description and a quantity (Qty) on the right.
Warehouse rule: a handwritten pen check mark next to the quantity means the line SHIPPED in full.
A line with NO pen check did NOT ship (quantity shipped 0).
${REGLAS_MANO}
If the printed quantity is crossed out and a handwritten number is next to it, report cantidad_cambiada with the real (not cancelled) handwritten number. In "nota" say every handwritten number you saw and which one was cancelled (for example: "2 tachado, escrito 5").
Highlighter alone is not a check. Horizontal pen lines that separate groups are not checks.
If a line is not visible in any page or you cannot tell, use no_se_ve with cantidad_salio null.
"pagina" is the page (1 = first image) where the line is printed.
Return one entry for EVERY line number in the list you are given, in Spanish for "nota" (short, simple words).`;

// Segunda lectura: solo las líneas con números a mano o dudosas.
const SCHEMA_V = {
  type: "object", additionalProperties: false, required: ["lineas"],
  properties: {
    lineas: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["pos", "numeros_a_mano", "cantidad_salio", "seguro", "nota"],
      properties: {
        pos: { type: "integer" },
        numeros_a_mano: { type: "array", items: { type: "object", additionalProperties: false, required: ["valor", "tachado", "limpio", "donde"],
          properties: { valor: { type: "string" }, tachado: { type: "boolean" }, limpio: { type: "boolean" }, donde: { type: "string" } } } },
        cantidad_salio: { type: ["number", "null"] },
        seguro: { type: "boolean" },
        nota: { type: "string" },
      } } },
  },
} as const;
const SYSTEM_V = `You double-check specific lines of scanned warehouse packing slips (printed invoices) for Prime Hookah.
You get some page images and a short list of line numbers to check. For each of those lines only:
- Find the printed line by its line number on the left.
- Read the row from its left edge to its right edge. List EVERY handwritten number anywhere on that row (numeros_a_mano): "donde" = where it is (e.g. "after the description", "next to the qty", "on the qty"); tachado=true if it is scribbled over, struck through, overwritten, blacked out or looks like several digits on top of each other; limpio=true if it is written cleanly once.
- cantidad_salio = how many units REALLY shipped: a pen check with no handwritten number = the printed qty; no check and no handwritten number = 0; otherwise the clean (not cancelled) handwritten number. A clean number always beats a messy one on the same row.
- seguro=false if you are not sure of the digit.
${REGLAS_MANO}
"nota": short, in simple Spanish (for example: "2 rayado, escrito 5").`;

const b64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const auth = req.headers.get("Authorization") ?? "";
    const user = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const sk = Deno.env.get("PWC_SYNC_KEY")?.trim() ?? "";
    const test = sk.length >= 32 && req.headers.get("x-pwc-key") === sk; // prueba interna (sin guardar nada)
    if (!test) {
      const { data: owner, error: oe } = await user.rpc("audit_is_owner");
      if (oe || owner !== true) return out({ error: "Solo el dueño puede usar esto" }, 403);
    }
    if (!Deno.env.get("ANTHROPIC_API_KEY")) return out({ error: "Falta la clave de la IA en Supabase (ANTHROPIC_API_KEY)." }, 400);

    const body = await req.json().catch(() => ({}));
    const kind = String(body.kind ?? ""), doc_id = String(body.doc_id ?? "");
    const db = createClient(url, svc);
    const { data: inp, error: ie } = await db.rpc("audit_slip", { op: "input", p: { kind, doc_id } });
    if (ie) return out({ error: ie.message }, 400);
    // body.auto (con x-pwc-key): lectura sola de un papel subido (cron de Audit). Usa las páginas reales, sin fotos de prueba.
    if (test && !body.auto) {
      const { data: t } = await db.rpc("audit_slip", { op: "test_imgs", p: {} });
      if (!body.use_paths) inp.paths = []; inp.test_imgs = t ?? [];
    }
    if ((!test || body.auto) && !inp.paths.length) return out({ error: "Primero escanea el papel." }, 400);
    if (Number(inp.gasto_mes) >= LIMITE_MES) return out({ error: `Se llegó al límite de $${LIMITE_MES} este mes.` }, 400);

    // Si el papel se subió más de una vez, usar solo la última subida (fotos tomadas hasta 15 min antes de la más nueva).
    // El nombre de cada foto es la hora en que se subió (milisegundos).
    const ts = (p: string) => Number((p.split("/").pop() ?? "").split(".")[0]) || 0;
    const ult = Math.max(0, ...inp.paths.map(ts));
    const viejas = inp.paths.filter((p: string) => ult && ts(p) && ts(p) < ult - 15 * 60 * 1000).length;
    if (ult) inp.paths = inp.paths.filter((p: string) => !ts(p) || ts(p) >= ult - 15 * 60 * 1000);
    const imgs: any[] = [];
    for (const p of inp.paths) {
      const { data: f, error: fe } = await db.storage.from("audit-evidence").download(p);
      if (fe || !f) continue;
      imgs.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64(new Uint8Array(await f.arrayBuffer())) } });
    }
    for (const t of inp.test_imgs ?? []) imgs.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: t } });
    if (!imgs.length && !test) return out({ error: "No se pudieron abrir las fotos." }, 400);

    const lista = inp.lineas.map((l: any) => `${l.pos}. ${l.name} — qty ${l.qty}`).join("\n");
    const client = new Anthropic({ apiKey: (Deno.env.get("ANTHROPIC_API_KEY") ?? "").trim().replace(/^["']|["']$/g, "") });
    let r: any;
    try {
      r = await client.messages.parse({
        model: MODEL, max_tokens: 16000, system: SYSTEM,
        output_config: { effort: "medium", format: jsonSchemaOutputFormat(SCHEMA) },
        messages: [{ role: "user", content: [...imgs, { type: "text", text: `Invoice ${inp.doc.number} (${inp.doc.party}). ${imgs.length} page(s) above, in order.\nLines in Zoho (line number. product — qty):\n${lista}` }] }],
      });
    } catch (e) {
      await db.rpc("audit_slip", { op: "log", p: { kind, doc_id, model: MODEL, pages: imgs.length, input_tokens: 0, output_tokens: 0, cost_usd: 0, ok: false, error: String(e).slice(0, 300) } });
      const st = (e as any)?.status;
      const k = (Deno.env.get("ANTHROPIC_API_KEY") ?? "");
      if (test) return out({ error: String(e).slice(0, 200), diag: { len: k.length, trimmed: k.trim().length, prefix: k.trim().slice(0, 11) } }, 502);
      return out({ error: st === 401 ? "La clave de la IA no sirve. Revísala en Supabase." : st === 400 && /credit/i.test(String(e)) ? "No hay saldo en la cuenta de la IA." : "La IA no respondió. Intenta otra vez." }, 502);
    }
    const u = r.usage ?? {};
    let cost = (u.input_tokens ?? 0) * PRICE_IN + (u.output_tokens ?? 0) * PRICE_OUT;
    const ok = r.stop_reason !== "refusal" && Array.isArray(r.parsed_output?.lineas);
    await db.rpc("audit_slip", { op: "log", p: { kind, doc_id, model: MODEL, pages: imgs.length, input_tokens: u.input_tokens ?? 0, output_tokens: u.output_tokens ?? 0, cost_usd: cost.toFixed(5), ok, error: ok ? null : String(r.stop_reason), resultado: ok ? r.parsed_output : null } });
    if (!ok) return out({ error: r.stop_reason === "max_tokens" ? "El papel es muy largo. Intenta con menos páginas." : "La IA no pudo leer el papel." }, 502);

    const by = new Map<number, any>(r.parsed_output.lineas.filter((x: any) => Number.isInteger(x?.pos) && ESTADOS.has(x?.estado)).map((x: any) => [x.pos, x]));

    // Paso 2: revisar con más cuidado las líneas con números a mano o que no se vieron.
    // "Buscar el error" de un producto (body.item_id): la segunda lectura (más cara) solo mira la línea de ese producto.
    const foco = body.item_id ? String(body.item_id) : "";
    const revisar = inp.lineas.filter((l: any) => { const x = by.get(l.pos); return (!foco || l.item_id === foco) && x && (x.estado === "cantidad_cambiada" || x.estado === "no_se_ve"); });
    const ver = new Map<number, any>();
    if (revisar.length && imgs.length && Number(inp.gasto_mes) + cost < LIMITE_MES) {
      const pags = [...new Set(revisar.map((l: any) => Number(by.get(l.pos)?.pagina)).filter((n: number) => n >= 1 && n <= imgs.length))].sort((a, b) => a - b);
      const usar = pags.length && !revisar.some((l: any) => by.get(l.pos)?.estado === "no_se_ve") ? pags : imgs.map((_, i) => i + 1);
      const lv = revisar.map((l: any) => `${l.pos}. ${l.name} — printed qty ${l.qty}`).join("\n");
      try {
        const rv: any = await client.messages.parse({
          model: MODEL_V, max_tokens: 16000, system: SYSTEM_V,
          output_config: { effort: "high", format: jsonSchemaOutputFormat(SCHEMA_V) },
          messages: [{ role: "user", content: [...usar.flatMap((n: number) => [{ type: "text", text: `Page ${n}:` }, imgs[n - 1]]),
            { type: "text", text: `Invoice ${inp.doc.number}. Check ONLY these lines:\n${lv}` }] }],
        });
        const uv = rv.usage ?? {}, cv = (uv.input_tokens ?? 0) * PRICE_IN_V + (uv.output_tokens ?? 0) * PRICE_OUT_V;
        cost += cv;
        const okv = rv.stop_reason !== "refusal" && Array.isArray(rv.parsed_output?.lineas);
        await db.rpc("audit_slip", { op: "log", p: { kind, doc_id, model: MODEL_V, pages: usar.length, input_tokens: uv.input_tokens ?? 0, output_tokens: uv.output_tokens ?? 0, cost_usd: cv.toFixed(5), ok: okv, error: okv ? null : String(rv.stop_reason), resultado: okv ? rv.parsed_output : null } });
        if (okv) for (const x of rv.parsed_output.lineas) if (Number.isInteger(x?.pos)) ver.set(x.pos, x);
      } catch (e) {
        // Si la segunda lectura falla, se queda la primera (las líneas a mano quedan con ❓ abajo).
        await db.rpc("audit_slip", { op: "log", p: { kind, doc_id, model: MODEL_V, pages: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0, ok: false, error: String(e).slice(0, 300) } });
      }
    }

    const lineas = inp.lineas.map((l: any) => {
      const x: any = by.get(l.pos);
      let salio = !x || x.estado === "no_se_ve" ? null : x.estado === "check" ? Number(l.qty) : x.estado === "sin_check" ? 0 : (typeof x.cantidad_salio === "number" && x.cantidad_salio >= 0 ? x.cantidad_salio : null);
      let estado = x?.estado ?? "no_se_ve", nota = x?.nota ?? "";
      if (x && (estado === "cantidad_cambiada" || estado === "no_se_ve")) {
        const v: any = ver.get(l.pos);
        const vq = v && typeof v.cantidad_salio === "number" && v.cantidad_salio >= 0 ? v.cantidad_salio : null;
        if (vq === null) {
          // Sin segunda lectura: avisar que se revise a mano.
          if (salio !== null) nota = `❓ Revisa el número a mano · ${nota}`;
        } else {
          const tach = (v.numeros_a_mano ?? []).filter((n: any) => n.tachado).map((n: any) => n.valor);
          const vn = v.nota || (tach.length ? `${tach.join(", ")} tachado, sale ${vq}` : `Escrito a mano: ${vq}`);
          const simple = (v.numeros_a_mano ?? []).length <= 1 && !tach.length; // un solo número, sin correcciones
          if (estado === "cantidad_cambiada" && salio === vq && v.seguro && simple) nota = vn;
          else { nota = `❓ Revisa: ${vn}${salio !== null && salio !== vq ? ` (primera lectura: ${salio})` : ""}`; }
          salio = vq; estado = "cantidad_cambiada"; // así la app muestra la nota
        }
      }
      return { pos: l.pos, item_id: l.item_id, name: l.name, facturado: Number(l.qty), estado, salio, nota };
    });
    return out({ lineas, comentario: r.parsed_output.comentario, paginas: imgs.length, paginas_viejas: viejas, revisadas: ver.size, costo_usd: Number(cost.toFixed(4)), gasto_mes: Number(inp.gasto_mes) + cost });
  } catch (e) {
    return out({ error: String((e as Error).message ?? e).slice(0, 200) }, 500);
  }
});
