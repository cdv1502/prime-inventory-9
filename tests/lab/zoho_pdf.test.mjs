// Función audit-zoho-pdf con Zoho simulado: solo lectura, solo el titular, y mensajes claros cuando Zoho falla.
const ok = (n, c, i = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); if (!c) process.exitCode = 1; };
let fn; globalThis.Deno = { env:{ get:k => ({ SUPABASE_URL:'http://sb', SUPABASE_ANON_KEY:'anon' }[k] || 'x') }, serve:f => { fn = f; } };
const S = { duenio:true, tokenMal:0, zoho:200, llamadas:[] }; const R = (b, s = 200) => new Response(typeof b === 'string' ? b : JSON.stringify(b), { status:s });
globalThis.fetch = async (u, o = {}) => { S.llamadas.push(`${o.method || 'GET'} ${u}`);
  if (u.endsWith('/audit_so')) return R({ refresh:'r' });
  if (u.endsWith('/audit_ordenes')) return S.duenio ? R(JSON.parse(o.body).p.q === 'SO-1' ? [{ so_id:'173635000009', number:'SO-1' }] : []) : R({ message:'Solo el titular' }, 400);
  if (u.endsWith('/audit_po_recibo')) return S.duenio ? R(JSON.parse(o.body).p.po === 'PO-1' ? { po:'PO-1', po_id:'173635000011' } : null) : R({ message:'Solo el titular' }, 400);
  if (u.startsWith('http://sb')) return S.duenio ? R({ version:1 }) : R({ message:'Solo el titular' }, 400);
  if (u.includes('/oauth/')) return S.tokenMal-- > 0 ? R({ error:'Access Denied' }, 400) : R({ access_token:'t' });
  if (/salesorders\/\d+\?organization_id=\d+$/.test(u)) return R('{"code":0,"salesorder":{"line_items":[{"item_id":173635000067774001,"quantity":2,"quantity_invoiced":0},{"item_id":"7","quantity":1}]}}');
  if (/purchaseorders\/\d+\?organization_id=\d+$/.test(u)) return R('{"code":0,"purchaseorder":{"line_items":[{"item_id":173635000067774001,"quantity":4}]}}');
  return S.zoho === 200 ? R('%PDF-1.4 x') : R({ code:1 }, S.zoho); };
const st = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => st(f, ms > 1000 && ms < 9000 ? 1 : ms, ...a);
await import('../../supabase/functions/audit-zoho-pdf/index.ts');
const pide = (b, m = 'POST') => fn(new Request('http://f/', { method:m, headers:{ authorization:'Bearer s' }, ...(m === 'POST' ? { body:JSON.stringify(b) } : {}) }));
let r = await pide({ doc_id:'../x' }); ok('número inválido: no llama a nadie', r.status === 400 && !S.llamadas.length);
S.duenio = false; r = await pide({ doc_id:'173635000001' }); ok('otra persona: no', r.status === 403 && !S.llamadas.some(x => /zoho/.test(x)));
S.duenio = true; S.tokenMal = 2; r = await pide({ doc_id:'173635000001' }); ok('titular: PDF, aunque Zoho rechace el permiso 2 veces', r.status === 200 && r.headers.get('content-type') === 'application/pdf' && (await r.text()).startsWith('%PDF-'));
ok('a los documentos de Zoho solo GET', S.llamadas.filter(x => /inventory/.test(x)).every(x => x.startsWith('GET ')), S.llamadas.join());
S.zoho = 429; r = await pide({ doc_id:'173635000001' }); ok('límite de Zoho: lo dice', r.status === 429 && /límite/.test((await r.json()).error));
S.zoho = 500; r = await pide({ doc_id:'173635000001' }); ok('Zoho falla: lo dice', r.status === 502 && /Prueba en un minuto/.test((await r.json()).error));
r = await pide(null, 'OPTIONS'); ok('permiso del navegador', r.status === 200 && r.headers.get('access-control-allow-origin') === '*');
// Sales Order sin factura: con su propio permiso, y con el producto de cada línea.
S.zoho = 200; S.llamadas = []; r = await pide({ so_id:'173635000009', number:'SO-1' });
ok('orden sin factura: PDF y qué producto es cada línea, sin redondear números', r.status === 200 && (await r.text()).startsWith('%PDF-') && r.headers.get('x-lineas') === '[["173635000067774001",2,0],["7",1,0]]' && /X-Lineas/.test(r.headers.get('access-control-expose-headers')), r.headers.get('x-lineas'));
ok('orden: a Zoho solo GET', S.llamadas.filter(x => /inventory/.test(x)).every(x => x.startsWith('GET ')));
S.llamadas = []; r = await pide({ so_id:'173635000010', number:'SO-1' }); ok('orden que Audit no tiene pendiente: no', r.status === 404 && !S.llamadas.some(x => /inventory/.test(x)));
S.duenio = false; r = await pide({ so_id:'173635000009', number:'SO-1' }); ok('orden, otra persona: no', r.status === 403);

// P.O.: el número interno lo da la central.
S.duenio = true; S.llamadas = []; r = await pide({ po:'PO-1' }); ok('P.O.: PDF y sus líneas', r.status === 200 && r.headers.get('x-lineas') === '[["173635000067774001",4,0]]' && S.llamadas.some(x => /purchaseorders\/173635000011.*accept=pdf/.test(x)) && S.llamadas.filter(x => /inventory/.test(x)).every(x => x.startsWith('GET ')), S.llamadas.join());
S.llamadas = []; r = await pide({ po:'PO-2' }); ok('P.O. que Audit no tiene: no', r.status === 404 && !S.llamadas.some(x => /inventory/.test(x)));
r = await pide({ po:'../items' }); ok('P.O. inválida', r.status === 400);
S.duenio = false; r = await pide({ po:'PO-1' }); ok('P.O., otra persona: no', r.status === 403);
