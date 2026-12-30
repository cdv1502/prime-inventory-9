// audit-sync con Zoho simulado: los créditos (Credit Notes) se listan, se leen y se dan por borrados solo si Zoho dice que no existen.
const ok = (n, c, i = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); if (!c) process.exitCode = 1; };
const K = 'k'.repeat(40); let fn; globalThis.Deno = { env:{ get:k => ({ SUPABASE_URL:'http://sb', PWC_SYNC_KEY:K }[k] || 'x') }, serve:f => { fn = f; } };
const S = {}, R = (b, s = 200) => new Response(typeof b === 'string' ? b : JSON.stringify(b), { status:s });
globalThis.fetch = async (u, o = {}) => {
  if (u.startsWith('http://sb')) { const { op, p } = JSON.parse(o.body), f = u.split('/').pop(); S.rpc.push([f, op, p]);
    if (f === 'audit_cn') return S.sinSql ? R({ message:'no function' }, 404) : R(op === 'lista' ? S.faltan : { ok:true });
    if (op === 'take') return R(S.take);
    return R(op === 'need' ? (f === 'audit_history' ? [] : { known:1, need:[] }) : op === 'token' ? { refresh:'r' } : op === 'run' ? { pending:0 } : ['candidatos', 'faltan'].includes(op) ? [] : {}); }
  if (u.includes('/oauth/')) return R({ access_token:'t' });
  S.zoho.push(`${o.method || 'GET'} ${u}`);
  if (/\/creditnotes\/\d+\?/.test(u)) return R(S.uno[1], S.uno[0]);
  if (/\/creditnotes\?/.test(u)) return R(S.lista[1], S.lista[0]);
  return R({ code:0, x:[], page_context:{ has_more_page:false } }); };
await import('../../supabase/functions/audit-sync/index.ts');
// El id va como número grande: tiene que llegar completo.
const CN = '{"code":0,"creditnote":{"creditnote_id":173635000067933482,"creditnote_number":"CN-1029","customer_name":"CLIENTE","status":"open","date":"2026-12-30","created_time":"2026-12-30T14:03:04-0500","last_modified_time":"2026-12-30T14:03:04-0500","line_items":[{"item_id":173635000011131444,"name":"DUD JELLY TIP","quantity":3},{"name":"","quantity":2}]}}';
const LISTA = [200, { code:0, creditnotes:[{ creditnote_id:'173635000067933482', last_modified_time:'2026-12-30T14:03:04-0500', created_time:'2026-12-30T14:03:04-0500' }, { creditnote_id:'5', last_modified_time:'2026-12-21T18:52:32-0500', created_time:'2026-07-08T16:53:51-0400' }], page_context:{ has_more_page:true } }], NO = [404, { code:1002, message:'Credit Note does not exist.' }];
const corre = async (x = {}) => { Object.assign(S, { rpc:[], zoho:[], faltan:[], take:[], uno:[200, CN], lista:LISTA, sinSql:false }, x); const r = await fn(new Request('http://f/', { method:'POST', headers:{ 'x-pwc-key':K }, body:'{"limit":12,"pages":2}' }));
  return { st:r.status, j:await r.json(), c:S.rpc.filter(x => x[0] === 'audit_cn'), in:S.rpc.filter(x => x[1] === 'ingest').map(x => x[2]), fin:S.rpc.some(x => x[1] === 'run') }; };
let r = await corre(); const base = S.zoho.length;
ok('manda los créditos que vinieron y hasta qué fecha', r.c.length === 1 && r.c[0][2].docs.length === 2 && r.c[0][2].docs[0].id === '173635000067933482' && r.c[0][2].desde === '2026-12-21T23:52:32.000Z', JSON.stringify(r.c));
ok('una sola llamada más a Zoho', S.zoho.filter(x => /creditnotes/.test(x)).length === 1); ok('sin errores', !r.j.skipped.length, JSON.stringify(r.j));
r = await corre({ take:[{ kind:'cn', id:'173635000067933482' }] }); const d = r.in[0];
ok('lee el crédito con sus productos', d?.kind === 'cn' && d.doc.number === 'CN-1029' && d.doc.party === 'CLIENTE' && d.doc.status === 'open' && d.doc.created === '2026-12-30T14:03:04-0500' && d.lines[0].item_id === '173635000011131444' && d.lines[0].qty === 3 && d.lines[1].item_id === '', JSON.stringify(d));
r = await corre({ faltan:['99'], uno:NO }); ok('Zoho dice que no existe: borrado', JSON.stringify(r.c[1]) === '["audit_cn","resultado",{"id":"99","existe":false}]' && S.zoho.length === base + 1, JSON.stringify(r.c));
r = await corre({ faltan:['99'] }); ok('Zoho dice que sí existe', r.c[1][2].existe === true);
r = await corre({ faltan:['99'], uno:[500, { code:9 }] }); ok('error de Zoho al preguntar: no se toca nada', r.c.length === 1 && r.fin);
for (const [n, x] of [['sin permiso', { lista:[401, { code:57 }] }], ['lista vacía', { lista:[200, { code:0, creditnotes:[], page_context:{ has_more_page:false } }] }], ['lista rara', { lista:[200, { code:0, creditnotes:[{ creditnote_id:'1' }], page_context:{ has_more_page:false } }] }], ['sin el SQL instalado', { sinSql:true }]]) { r = await corre(x); ok(`${n}: lo demás se lee igual`, r.st === 200 && r.fin && S.zoho.length === base && S.zoho.some(x => /salesorders/.test(x)), JSON.stringify(r.j)); }
ok('a Zoho solo GET', S.zoho.every(x => x.startsWith('GET ')));
