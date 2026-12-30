// audit-sync con Zoho simulado: un Bill que ya no viene en la lista se pregunta, y solo «no existe» lo da por borrado.
const ok = (n, c, i = '') => { console.log(c ? 'PASS' : 'FAIL', n, c ? '' : i); if (!c) process.exitCode = 1; };
const K = 'k'.repeat(40); let fn; globalThis.Deno = { env:{ get:k => ({ SUPABASE_URL:'http://sb', PWC_SYNC_KEY:K }[k] || 'x') }, serve:f => { fn = f; } };
const S = {}; const R = (b, s = 200) => new Response(JSON.stringify(b), { status:s });
globalThis.fetch = async (u, o = {}) => {
  if (u.startsWith('http://sb')) { const { op, p } = JSON.parse(o.body), f = u.split('/').pop(); S.rpc.push([f, op, p]);
    if (f === 'audit_gone_bill') return S.sinSql ? R({ message:'no function' }, 404) : R(op === 'lista' ? S.faltan : { ok:true });
    return R(op === 'need' ? (f === 'audit_history' ? [] : { known:1, need:[] }) : op === 'token' ? {} : op === 'run' ? { pending:0 } : ['take', 'candidatos', 'faltan'].includes(op) ? [] : {}); }
  if (u.includes('/oauth/')) return R({ access_token:'t' });
  S.zoho.push(`${o.method || 'GET'} ${u}`);
  const m = u.match(/\/bills\/(\d+)\?/); if (m) return R(S.uno[1], S.uno[0]);
  if (/\/bills\?/.test(u)) return R(S.lista);
  return R({ code:0, x:[], page_context:{ has_more_page:false } }); };
await import('../../supabase/functions/audit-sync/index.ts');
const NO = [404, { code:1002, message:'Bill does not exist.' }], LISTA = { code:0, bills:[{ bill_id:'11', last_modified_time:'2026-12-30T13:18:52-0500' }, { bill_id:'12', last_modified_time:'2026-12-25T11:11:06-0500' }], page_context:{ has_more_page:true } };
const corre = async (x = {}) => { Object.assign(S, { rpc:[], zoho:[], faltan:[], uno:NO, lista:LISTA, sinSql:false }, x); const r = await fn(new Request('http://f/', { method:'POST', headers:{ 'x-pwc-key':K }, body:'{"limit":12,"pages":2}' }));
  return { st:r.status, j:await r.json(), g:S.rpc.filter(x => x[0] === 'audit_gone_bill') }; };
let r = await corre(); const base = S.zoho.length;
ok('manda los Bills que vinieron y hasta qué fecha', JSON.stringify(r.g) === '[["audit_gone_bill","lista",{"ids":["11","12"],"desde":"2026-12-25T16:11:06.000Z"}]]', JSON.stringify(r.g));
ok('sin faltantes no hace ninguna consulta de más', !S.zoho.some(x => /bills\/\d/.test(x)));
r = await corre({ faltan:['99'] }); ok('Zoho dice que no existe: borrado, con 1 sola consulta', JSON.stringify(r.g[1]) === '["audit_gone_bill","resultado",{"id":"99","existe":false}]' && S.zoho.length === base + 1, JSON.stringify(r.g));
r = await corre({ faltan:['99'], uno:[200, { code:0, bill:{ bill_id:'99' } }] }); ok('Zoho dice que sí existe: no se borra', r.g[1][2].existe === true);
for (const [n, uno] of [['error 500', [500, { code:9 }]], ['sin permiso', [401, { code:57 }]], ['404 de otra cosa', [404, { code:5, message:'Invalid URL' }]], ['límite diario', [429, { code:45 }]]]) { r = await corre({ faltan:['99'], uno }); ok(`${n}: no se toca nada y la lectura termina`, r.g.length === 1 && r.st === 200, JSON.stringify([r.st, r.g])); }
r = await corre({ lista:{ code:0, bills:[], page_context:{ has_more_page:false } } }); ok('lista vacía: no se pregunta por ninguno', !r.g.length);
r = await corre({ lista:{ code:0, bills:LISTA.bills } }); ok('no se sabe si hay más páginas: no se pregunta', !r.g.length);
r = await corre({ lista:{ ...LISTA, page_context:{ has_more_page:false } } }); ok('vinieron todos: sin fecha', r.g[0][2].desde === null);
r = await corre({ sinSql:true }); ok('sin el SQL instalado, la lectura sigue igual', r.st === 200 && S.zoho.length === base);
ok('a Zoho solo GET', S.zoho.every(x => x.startsWith('GET ')));
