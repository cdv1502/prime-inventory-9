// Prime | zoho-item-images: copia las fotos de los productos de Zoho a PI9 (Storage pi9-fotos/zoho/).
// Zoho solo se LEE. Lo llama el cron "pi9-fotos-zoho" con x-pwc-key. Cada vez hace un poco:
//  1) una vez al día: lee la lista de productos de Zoho y anota qué foto tiene cada uno;
//  2) baja las fotos de internet aprobadas por el titular y unas pocas de Zoho, las achica (lista 160 px, grande 640 px) y las guarda.
// La foto que el titular cambió con el teléfono (source 'phone') nunca se pisa.
import { decode, Image } from "https://deno.land/x/imagescript@1.3.0/mod.ts";

const env = (k: string) => Deno.env.get(k)?.trim() || "";
const reply = (d: unknown, s = 200) => Response.json(d, { status: s, headers: { "Cache-Control": "no-store" } });

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply({ error: "POST" }, 405);
  const key = env("PWC_SYNC_KEY");
  if (key.length < 32 || req.headers.get("x-pwc-key") !== key) return reply({ error: "Acceso denegado" }, 403);
  const body = await req.json().catch(() => ({}));
  const svc = env("SUPABASE_SERVICE_ROLE_KEY"), base = env("SUPABASE_URL"), org = env("ZOHO_ORGANIZATION_ID");
  const sh = { apikey: svc, Authorization: "Bearer " + svc };
  const job = async (op: string, p: unknown = {}) => {
    const r = await fetch(base + "/rest/v1/rpc/pi9_photo_job", { method: "POST", headers: { ...sh, "Content-Type": "application/json" }, body: JSON.stringify({ op, p }) });
    if (!r.ok) throw Error("db " + op + " " + r.status);
    return await r.json();
  };
  const t0 = Date.now();
  try {
    const st = await job("state");
    const needIndex = st.index_age_h === null || st.index_age_h > 20 || body.reindex === true;
    if (!needIndex && !st.pending && !st.web) return reply({ nada: true });
    let token: string = st.token;
    if (!token && (needIndex || st.pending)) {
      const t = await (await fetch("https://accounts.zoho.com/oauth/v2/token", { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", client_id: env("ZOHO_CLIENT_ID"), client_secret: env("ZOHO_CLIENT_SECRET"), refresh_token: env("ZOHO_REFRESH_TOKEN") }) })).json();
      if (!t.access_token) return reply({ error: "oauth", z: t.error ?? null }, 502);
      token = t.access_token;
      await job("token", { token, secs: Number(t.expires_in) || 3600 });
    }
    const zh = { Authorization: "Zoho-oauthtoken " + token };
    if (needIndex) {
      const items: { z: string; d: string }[] = [];
      for (let page = 1; page <= 40; page++) {
        const d = await (await fetch(`https://www.zohoapis.com/inventory/v1/items?organization_id=${org}&filter_by=Status.All&per_page=200&page=${page}`, { headers: zh })).json();
        if (d.code !== 0 || !Array.isArray(d.items)) return reply({ error: "zoho lista", code: d.code ?? null }, 502);
        for (const it of d.items) items.push({ z: String(it.item_id), d: it.image_document_id ? String(it.image_document_id) : "" });
        if (!d.page_context?.has_more_page) break;
      }
      await job("index", { items });
      return reply({ indice: items.length, ms: Date.now() - t0 });
    }
    // Achica una foto: grande 640 px y lista 160 px, fondo blanco (para PNG transparentes). Devuelve [lista, grande].
    const shrink = async (raw: Uint8Array) => {
      const src = await decode(raw) as Image;
      const fit = (im: Image, max: number) => {
        const k = Math.min(1, max / Math.max(im.width, im.height));
        return k < 1 ? im.resize(Math.max(1, Math.round(im.width * k)), Math.max(1, Math.round(im.height * k))) : im;
      };
      const flat = (im: Image) => { const bg = new Image(im.width, im.height).fill(0xffffffff); bg.composite(im, 0, 0); return bg; };
      const m = flat(fit(src, 640));
      const t = fit(m.clone(), 160);
      return [await t.encodeJPEG(78), await m.encodeJPEG(78)] as const;
    };
    const save = async (path: string, t: Uint8Array, m: Uint8Array) => {
      for (const [suf, bytes] of [["-t.jpg", t], ["-m.jpg", m]] as const) {
        const u = await fetch(`${base}/storage/v1/object/pi9-fotos/${path}${suf}`, { method: "POST", headers: { ...sh, "Content-Type": "image/jpeg", "x-upsert": "true" }, body: bytes });
        if (!u.ok) throw Error("storage " + u.status);
      }
    };
    // Tamaño (ancho×alto) leyendo solo la cabecera JPEG/PNG, sin abrir la foto (abrir una muy grande tumba la función).
    const dims = (b: Uint8Array): number => {
      if (b[0] === 0x89 && b[1] === 0x50) return ((b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0) * ((b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0);
      if (b[0] === 0xff && b[1] === 0xd8) {
        let i = 2;
        while (i + 9 < b.length) {
          if (b[i] !== 0xff) { i++; continue; }
          const mk = b[i + 1], len = b[i + 2] << 8 | b[i + 3];
          if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) return (b[i + 5] << 8 | b[i + 6]) * (b[i + 7] << 8 | b[i + 8]);
          i += 2 + len;
        }
      }
      return 0;
    };
    let cpu = 0; const ok: string[] = [], bad: string[] = [];
    // 1) Fotos de internet que el titular ya aprobó
    if (st.web) {
      const web: { z: string; u: string }[] = await job("pending_web");
      for (const it of web) {
        await job("fail_web", { z: it.z }); // se marca antes: si la función se cae con esta foto, no se reintenta sin fin
        try {
          if (!/^https:\/\//.test(it.u)) throw Error("url");
          const r = await fetch(it.u, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) });
          if (!r.ok || !(r.headers.get("content-type") || "").startsWith("image/")) throw Error("web " + r.status);
          const raw = new Uint8Array(await r.arrayBuffer());
          if (raw.length > 8_000_000) throw Error("grande");
          const c0 = performance.now(); const [t, m] = await shrink(raw); cpu += performance.now() - c0;
          const path = `web/${it.z}-${Date.now().toString(16)}`;
          await save(path, t, m);
          await job("done_web", { z: it.z, base: path, bytes: t.length + m.length });
          ok.push("web " + it.z);
        } catch (e) {
          bad.push("web " + it.z + ": " + String((e as Error).message).slice(0, 60));
        }
      }
    }
    // 2) Fotos de Zoho
    const list: { z: string; d: string }[] = st.pending ? await job("pending", { n: Math.min(Number(body.n) || 4, 8) }) : [];
    for (const it of list) {
      if (cpu > 700 || Date.now() - t0 > 90000) break;
      await job("fail", { z: it.z }); // se cuenta antes: una foto que tumba la función se deja tras 3 intentos
      try {
        const r = await fetch(`https://www.zohoapis.com/inventory/v1/items/${it.z}/image?organization_id=${org}`, { headers: zh });
        if (!r.ok || !(r.headers.get("content-type") || "").startsWith("image/")) throw Error("zoho " + r.status);
        const raw = new Uint8Array(await r.arrayBuffer());
        const path = `zoho/${it.z}-${it.d}`;
        if (dims(raw) > 4_000_000) {
          // Foto enorme: no se puede achicar aquí. Si pesa poco se guarda tal cual; si no, queda sin foto (se toma con el teléfono).
          if (raw.length > 1_500_000) throw Error("muy grande " + raw.length);
          const ct = (r.headers.get("content-type") || "image/jpeg").split(";")[0];
          for (const suf of ["-t.jpg", "-m.jpg"]) {
            const u = await fetch(`${base}/storage/v1/object/pi9-fotos/${path}${suf}`, { method: "POST", headers: { ...sh, "Content-Type": ct, "x-upsert": "true" }, body: raw });
            if (!u.ok) throw Error("storage " + u.status);
          }
          await job("done", { z: it.z, d: it.d, base: path, bytes: raw.length * 2 });
          ok.push(it.z + " (original)"); continue;
        }
        const c0 = performance.now(); const [t, m] = await shrink(raw); cpu += performance.now() - c0;
        await save(path, t, m);
        await job("done", { z: it.z, d: it.d, base: path, bytes: t.length + m.length });
        ok.push(it.z);
      } catch (e) {
        bad.push(it.z + ": " + String((e as Error).message).slice(0, 60));
      }
    }
    return reply({ hechas: ok.length, fallas: bad, quedan: st.pending - ok.length, cpu_ms: Math.round(cpu), ms: Date.now() - t0 });
  } catch (e) {
    return reply({ error: String((e as Error).message).slice(0, 200) }, 502);
  }
});
