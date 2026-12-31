// Prime Audit | audit-sync v24: {"po":true} reads the P.O. list on any minute (button «Leer Zoho ahora»). Without it, everything as before.
// Prime Audit | audit-sync v23: deleted Bills. The Bill list of each run (no extra call) is compared with audit.docs; one that should be there
// and is not gets asked once (GET bills/{id}); only a 404 marks it deleted (audit_gone_bill).
// Prime Audit | audit-sync v20: saves city/state of each invoice's shipping address (audit_entrega). The invoice list already brings it: no extra calls.
// Sales Orders: taken from the detail; pending ones without it are opened once (max 3 per run).
// Prime Audit | audit-sync v19: Zoho 429/code 45 = daily limit -> run stops and logs "zoho_limite"; before each run
// audit_gone("presupuesto") says if Audit must pause (limit hit today, or Audit used 450 calls while PI9 syncs, Mon-Fri 9:00-17:30 ET: then max 1 run/hour).
// Prime Audit | audit-sync v18: each run checks a few invoices still exist in Zoho (GET invoices/{id}); 404 = deleted
// (audit_gone marks it 'deleted' and its lines stop counting). Boss often deletes an invoice and redoes it with the same number.
// Prime Audit | audit-sync v16: POST {"item":"<item_id>"} = full Zoho history of one product (read-only): lists P.O., Bills,
// invoices, credit notes, adjustments and transfer orders that have it, reads each new/changed one once, saves in audit.tx_docs.
// Prime Audit | audit-sync v15: POST {"read":"<path>","q":{...}} = one read-only GET to Zoho (whitelisted paths and query
// params), returned as-is (max 80 KB), saves nothing. Used to trace one item (POs, bills, receives, invoices, adjustments).
// Prime Audit | audit-sync v14: each run also lists invoices in Draft (filter Status.Draft, 1 call), so a Draft invoice
// (does not deduct stock in Zoho) is never missed. Also done in {"so_only":true}.
// Prime Audit | audit-sync v13: also reads Zoho Sales Orders (read-only, own token "zoho_so_refresh" in vault) into
// audit.so_orders, to see orders not invoiced yet (Draft / not invoiced). A pending one-time code from the page
// (audit.so_auth) is exchanged here for that token. POST {"so_only":true} runs only the Sales Order part.
// Prime Audit | audit-sync v12: each run also reads the P.O. list (1 call) into audit.po_status (received_status).
// v11: purchase receives (PR) and bills also save refs (P.O. number + linked bill / receive numbers), so the
// page can show which P.O./Bill Zoho already received. Probe also reads purchasereceives/bills/purchaseorders (read-only).
// v10: invoices also save refs (SO numbers + reference). v6: Also saves each invoice/bill Zoho history (comments) into audit.doc_history ("hist" per run, default 10).
// POST {"history":"<invoice_id>"} returns one invoice's Zoho history without saving.
// Prime Audit | audit-sync v4. Reads Zoho documents (read-only) and stores each version in schema audit.
// POST {"limit":10,"pages":3,"since":"2026-12-01"} with header x-pwc-key.
const env=(k:string)=>Deno.env.get(k)?.trim()||"";
const ORG="5505754";
const reply=(x:unknown,s=200)=>Response.json(x,{status:s,headers:{"Cache-Control":"no-store"}});
type Kind={path:string,single:string[],id:string[],num:string[],tok:"docs"|"bills"|"so"};
const KINDS:Record<string,Kind>={
  inv:{path:"invoices",single:["invoice"],id:["invoice_id"],num:["invoice_number"],tok:"docs"},
  bill:{path:"bills",single:["bill"],id:["bill_id"],num:["bill_number"],tok:"bills"},
  adj:{path:"inventoryadjustments",single:["inventory_adjustment","inventoryadjustment"],id:["inventory_adjustment_id","inventoryadjustment_id"],num:["reference_number"],tok:"docs"},
  pr:{path:"purchasereceives",single:["purchasereceive","purchase_receive"],id:["purchasereceive_id","receive_id"],num:["purchasereceive_number","receive_number"],tok:"docs"},
};
// Credit notes (v22): one list call per run, apart from KINDS so a failure here never stops invoices or Bills. audit_cn queues only those made after the 2026 count.
const CN:Kind={path:"creditnotes",single:["creditnote"],id:["creditnote_id"],num:["creditnote_number"],tok:"so"};
const kindOf=(k:string)=>k==="cn"?CN:KINDS[k];
const pick=(d:any,keys:string[])=>{for(const k of keys) if(d?.[k]!=null&&d[k]!=="") return d[k]; return undefined;};
const arr=(x:any)=>Array.isArray(x)?x:[];
const uniq=(xs:any[])=>[...new Set(xs.map(x=>String(x??"").trim()).filter(Boolean))].join(" · ").slice(0,300);
// Otros números con que se conoce el documento.
// inv: sales orders + referencia (para buscar por SO). pr: P.O. + Bills ligados. bill: P.O. + recibos ligados + referencia.
const refsOf=(k:string,d:any)=>{
  if(k==="inv") return uniq([d.salesorder_number,...arr(d.salesorders).map((s:any)=>s?.salesorder_number),d.reference_number]);
  if(k==="pr") return uniq([d.purchaseorder_number,...arr(d.purchaseorders).map((s:any)=>s?.purchaseorder_number),
    ...arr(d.bills).map((b:any)=>b?.bill_number)].map(x=>x?String(x):x)) || null;
  if(k==="bill") return uniq([d.purchaseorder_number,...arr(d.purchaseorders).map((s:any)=>s?.purchaseorder_number),
    ...arr(d.purchasereceives).map((r:any)=>r?.receive_number??r?.purchasereceive_number),d.reference_number]) || null;
  return undefined;
};
const ids=(t:string)=>JSON.parse(t,(k,v,ctx?:{source?:string})=>(typeof v==="number"&&k.endsWith("_id")&&ctx?.source)?ctx.source:v);
Deno.serve(async(req)=>{
  const key=env("PWC_SYNC_KEY");
  if(req.method!=="POST"||key.length<32||req.headers.get("x-pwc-key")!==key) return reply({error:"denied"},403);
  const body=await req.json().catch(()=>({}));
  const limit=Math.min(Math.max(Number(body?.limit)||10,0),80);
  const since=Date.parse(body?.since||"2026-12-01T00:00:00-05:00");
  const maxPages=Math.min(Number(body?.pages)||3,10);
  let calls=0,listed=0,fetched=0; const skipped:string[]=[];
  const svc=env("SUPABASE_SERVICE_ROLE_KEY");
  const rpc=async(op:string,p:unknown,fn="audit_sync")=>{
    const r=await fetch(env("SUPABASE_URL")+"/rest/v1/rpc/"+fn,{method:"POST",signal:AbortSignal.timeout(30000),
      headers:{apikey:svc,Authorization:"Bearer "+svc,"Content-Type":"application/json"},body:JSON.stringify({op,p})});
    if(!r.ok) throw Error("rpc_"+op+"_"+r.status+"_"+(await r.text()).slice(0,200));
    return await r.json();
  };
  const toks:Record<string,string>={};
  const token=async(t:"docs"|"bills")=>{
    if(toks[t]) return toks[t];
    const [c,s,r]=t==="docs"?[env("ZOHO_CLIENT_ID"),env("ZOHO_CLIENT_SECRET"),env("ZOHO_DOCS_REFRESH_TOKEN")]:[env("PWC_BILLS_CLIENT_ID"),env("PWC_BILLS_CLIENT_SECRET"),env("PWC_BILLS_REFRESH_TOKEN")];
    const res=await fetch("https://accounts.zoho.com/oauth/v2/token",{method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),body:new URLSearchParams({grant_type:"refresh_token",client_id:c,client_secret:s,refresh_token:r})});
    const x=await res.json().catch(()=>null);
    if(!x?.access_token) throw Error("oauth_"+t+"_"+(x?.error||res.status));
    return toks[t]=x.access_token;
  };
  let limite="";
  const get=async(t:"docs"|"bills"|"so",path:string,q="")=>{
    if(limite) throw Error(limite);
    calls++;
    const r=await fetch("https://www.zohoapis.com/inventory/v1/"+path+"?organization_id="+ORG+q,{redirect:"error",signal:AbortSignal.timeout(20000),headers:{Authorization:"Zoho-oauthtoken "+await (t==="so"?soToken():token(t))}});
    const x=ids(await r.text());
    if(r.status===429||x?.code===45){ limite="zoho_limite_"+String(x?.message??r.status).slice(0,120); throw Error(limite); }
    if(!r.ok||x?.code!==0) throw Error("zoho_"+path.split("/")[0]+"_"+r.status+"_"+(x?.code??"")+"_"+String(x?.message??"").slice(0,80));
    return x;
  };
  // Ciudad y estado de entrega. Si falla, no detiene la lectura.
  const entrega=async(kind:string,list:any[])=>{
    const docs=list.filter((d:any)=>d&&(kind==="so"||d.shipping_address)).map((d:any)=>{const a=d.shipping_address??{}; return {id:String(d.invoice_id??d.salesorder_id??""),number:d.invoice_number??d.salesorder_number??"",
      city:a.city??"",state:a.state??"",drop:/drop\s*-?ship/i.test(String(a.address??""))};});
    try{ if(docs.length) await rpc("guardar",{kind,docs},"audit_entrega"); }catch(e){ skipped.push("entrega:"+String((e as Error).message).slice(0,60)); }
  };
  // --- Sales Orders (solo lectura) ---
  const CLIENTS:Record<string,[string,string]>={docs:[env("ZOHO_CLIENT_ID"),env("ZOHO_CLIENT_SECRET")],bills:[env("PWC_BILLS_CLIENT_ID"),env("PWC_BILLS_CLIENT_SECRET")]};
  const oauth=async(params:Record<string,string>)=>{
    const res=await fetch("https://accounts.zoho.com/oauth/v2/token",{method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),body:new URLSearchParams(params)});
    return await res.json().catch(()=>null);
  };
  let soInfo:{refresh?:string,code?:string}|null=null;
  const soToken=async()=>{
    if(toks.so) return toks.so;
    if(!soInfo) soInfo=await rpc("token",{},"audit_so");
    if(soInfo?.code){
      // Código de un solo uso pegado en Audit: probar con cada cliente de Zoho que ya tenemos.
      const code=soInfo.code; soInfo.code=undefined; let last="";
      for(const [name,[c,s]] of Object.entries(CLIENTS)){
        if(!c||!s) continue;
        const x=await oauth({grant_type:"authorization_code",client_id:c,client_secret:s,code});
        if(x?.refresh_token){
          await rpc("conectado",{refresh:x.refresh_token,client:name},"audit_so");
          soInfo.refresh=x.refresh_token; if(x.access_token) return toks.so=x.access_token; break;
        }
        last=String(x?.error||"sin_respuesta");
      }
      if(!soInfo.refresh){ await rpc("conectado",{error:"Zoho no aceptó el código ("+last+"). Genera uno nuevo y pégalo antes de 10 minutos."},"audit_so"); }
    }
    if(!soInfo?.refresh) throw Error("so_sin_permiso");
    for(const [c,s] of Object.values(CLIENTS)){
      if(!c||!s) continue;
      const x=await oauth({grant_type:"refresh_token",client_id:c,client_secret:s,refresh_token:soInfo.refresh});
      if(x?.access_token) return toks.so=x.access_token;
    }
    throw Error("oauth_so");
  };
  let soListed=0,soFetched=0;
  const syncSO=async()=>{
    for(let page=1;page<=3;page++){
      const x=await get("so","salesorders","&per_page=200&page="+page+"&sort_column=last_modified_time&sort_order=D&filter_by=Status.All");
      const sos=arr(x.salesorders).map((o:any)=>({id:String(o.salesorder_id??""),number:o.salesorder_number??"",date:o.date??"",
        status:o.order_status??o.status??"",invoiced:o.invoiced_status??"",shipped:o.shipped_status??"",customer:o.customer_name??"",
        reference:o.reference_number??"",created:o.created_time??"",modified:o.last_modified_time??""}));
      soListed+=sos.length;
      const r=sos.length?await rpc("save",{sos,limit:page===1?(body?.so_only?40:15):0},"audit_so"):{need:[]};
      if(page===1) for(const id of (r.need||[]) as string[]){
        try{
          const d=(await get("so","salesorders/"+id)).salesorder;
          if(!d||String(d.salesorder_id)!==id) throw Error("detail_mismatch");
          const lines=arr(d.line_items).map((l:any)=>({item_id:l.item_id?String(l.item_id):"",name:l.name??l.item_name??"",sku:l.sku??"",
            qty:Number(l.quantity)||0,qty_inv:Number(l.quantity_invoiced)||0}));
          await entrega("so",[d]);
          await rpc("lines",{id,lines,modified:d.last_modified_time??"",status:d.order_status??d.status??"",invoiced:d.invoiced_status??"",created:d.created_time??""},"audit_so");
          soFetched++;
        }catch(e){skipped.push("so:"+String((e as Error).message).slice(0,60));}
      }
      const last=sos[sos.length-1];
      // Página 2-3 solo la primera vez (tabla casi vacía), hasta cubrir 45 días.
      if(!x.page_context?.has_more_page||!last||Date.parse(last.date||"2000-01-01")<Date.now()-45*864e5||Number(r.antes)>=250) break;
    }
    try{ for(const id of await rpc("faltan",{},"audit_entrega") as string[]){
      try{ await entrega("so",[(await get("so","salesorders/"+id)).salesorder]); }
      catch(e){ if(!/_40[04]_/.test(String((e as Error).message))) throw e; await entrega("so",[{salesorder_id:id}]); } // ya no existe: no volver a preguntar
    } }catch(e){ skipped.push("entrega:"+String((e as Error).message).slice(0,60)); }
  };
  // Facturas en Draft: 1 llamada. Se encolan para leer sus líneas (no bajan stock en Zoho).
  const syncDraft=async()=>{
    const x=await get("docs","invoices","&per_page=200&page=1&filter_by=Status.Draft&sort_column=last_modified_time&sort_order=D");
    await entrega("inv",arr(x.invoices));
    const docs=arr(x.invoices).map((d:any)=>({id:String(d.invoice_id??""),modified:d.last_modified_time})).filter((d:any)=>d.id&&d.modified);
    listed+=docs.length;
    if(docs.length) await rpc("need",{kind:"inv",docs});
    return docs.length;
  };
  if(body?.so_only){
    let drafts=0;
    try{ drafts=await syncDraft(); const todo=await rpc("take",{limit:20});
      for(const q of todo as {kind:string,id:string}[]){
        try{ const c=kindOf(q.kind); const d=pick(await get(c.tok,c.path+"/"+q.id),c.single);
          if(!d||String(pick(d,c.id))!==q.id) throw Error("detail_mismatch");
          const lines=(d.line_items||[]).map((l:any)=>({item_id:l.item_id?String(l.item_id):"",name:l.name??l.item_name??"",sku:l.sku??"",
            qty:Number(q.kind==="adj"?l.quantity_adjusted:(q.kind==="pr"?(l.quantity_received??l.quantity):l.quantity))||0}));
          await rpc("ingest",{kind:q.kind,doc:{id:q.id,number:pick(d,c.num)??"",date:d.date??d.receive_date??"",status:d.status??"",
            party:d.customer_name??d.vendor_name??d.reason??"",refs:refsOf(q.kind,d),modified:d.last_modified_time||new Date().toISOString(),created:d.created_time??""},lines});
          fetched++;
        }catch(e){skipped.push(q.kind+":"+String((e as Error).message).slice(0,60));}
      }
    }catch(e){ skipped.push("draft:"+String((e as Error).message).slice(0,80)); }
    try{ await syncSO(); }catch(e){ skipped.push("so:"+String((e as Error).message).slice(0,80)); }
    return reply({calls,drafts,fetched,soListed,soFetched,skipped});
  }
  if(body?.item){
    const it=String(body.item); if(!/^\d{6,25}$/.test(it)) return reply({error:"item"},400);
    const started=new Date().toISOString(); let saved=0;
    const T:{kind:string,path:string,list:string,single:string,id:string,num:string,tok:"docs"|"bills"|"so",party:string}[]=[
      {kind:"po",path:"purchaseorders",list:"purchaseorders",single:"purchaseorder",id:"purchaseorder_id",num:"purchaseorder_number",tok:"docs",party:"vendor_name"},
      {kind:"bill",path:"bills",list:"bills",single:"bill",id:"bill_id",num:"bill_number",tok:"bills",party:"vendor_name"},
      {kind:"inv",path:"invoices",list:"invoices",single:"invoice",id:"invoice_id",num:"invoice_number",tok:"docs",party:"customer_name"},
      {kind:"cn",path:"creditnotes",list:"creditnotes",single:"creditnote",id:"creditnote_id",num:"creditnote_number",tok:"so",party:"customer_name"},
      {kind:"adj",path:"inventoryadjustments",list:"inventory_adjustments",single:"inventory_adjustment",id:"inventory_adjustment_id",num:"reference_number",tok:"docs",party:"reason"},
      {kind:"to",path:"transferorders",list:"transfer_orders",single:"transfer_order",id:"transfer_order_id",num:"transfer_order_number",tok:"so",party:"from_location_name"},
    ];
    try{
      for(const t of T){
        let all:any[]=[];
        try{
          for(let page=1;page<=10;page++){
            const x=await get(t.tok,t.path,"&per_page=200&page="+page+"&item_id="+it);
            const L=arr(x[t.list]??Object.values(x).find(v=>Array.isArray(v)));
            all=all.concat(L.map((d:any)=>({kind:t.kind,id:String(d[t.id]??""),modified:d.last_modified_time??""})).filter((d:any)=>d.id));
            if(!x.page_context?.has_more_page) break;
          }
        }catch(e){ skipped.push(t.kind+":"+String((e as Error).message).slice(0,60)); continue; }
        const need=all.length?await rpc("need",{docs:all},"audit_tx"):[];
        for(const n of need as {id:string,modified:string}[]){
          if(calls>=150){ skipped.push("faltan_"+t.kind); break; }
          try{
            const x=await get(t.tok,t.path+"/"+n.id); const d=x[t.single]??Object.values(x).find((v:any)=>v&&typeof v==="object"&&!Array.isArray(v)&&(v as any).line_items);
            if(!d) throw Error("detail");
            const lines=arr(d.line_items).map((l:any)=>({item_id:l.item_id?String(l.item_id):"",name:l.name??l.item_name??"",
              qty:Number(t.kind==="adj"?l.quantity_adjusted:(t.kind==="to"?(l.quantity_transfer??l.quantity):l.quantity))||0,
              rec:t.kind==="po"?(Number(l.quantity_received)||0):undefined}));
            await rpc("save",{kind:t.kind,id:n.id,number:d[t.num]??d.reference_number??"",date:d.date??d.adjustment_date??"",status:d.status??d.order_status??"",
              party:d[t.party]??"",refs:t.kind==="inv"?refsOf("inv",d):(d.reference_number??""),modified:d.last_modified_time||n.modified||"",lines},"audit_tx");
            saved++;
          }catch(e){ skipped.push(t.kind+":"+String((e as Error).message).slice(0,60)); }
        }
      }
      await rpc("job",{item_id:it,started,finished:new Date().toISOString(),docs:saved,calls,error:skipped.length?skipped.slice(0,8).join(" | "):null},"audit_tx");
      return reply({calls,saved,skipped});
    }catch(e){
      const msg=String((e as Error).message).slice(0,200);
      try{ await rpc("job",{item_id:it,started,finished:new Date().toISOString(),docs:saved,calls,error:msg},"audit_tx"); }catch{}
      return reply({error:msg},502);
    }
  }
  if(body?.read){
    // Lectura puntual de solo lectura (GET). No guarda nada.
    try{
      const P=String(body.read);
      if(!/^(items|invoices|bills|purchaseorders|purchasereceives|inventoryadjustments|salesorders|creditnotes|salesreturns|transferorders|packages|shipmentorders)(\/\d+)?(\/(comments|transactions))?$/.test(P)) return reply({error:"path"},400);
      const ok=["item_id","page","per_page","filter_by","sort_column","sort_order","date_start","date_end","search_text","status"];
      const q=Object.entries(body.q||{}).filter(([k])=>ok.includes(k)).map(([k,v])=>"&"+k+"="+encodeURIComponent(String(v))).join("");
      const root=P.split("/")[0];
      const t=root==="bills"?"bills":["salesorders","creditnotes","salesreturns","transferorders","packages","shipmentorders"].includes(root)?"so":"docs";
      const x=await get(t as any,P,q);
      return new Response(JSON.stringify(x).slice(0,80000),{headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
    }catch(e){return reply({error:String((e as Error).message).slice(0,200)},502);}
  }
  if(body?.history){
    try{
      const x=await get("docs","invoices/"+encodeURIComponent(String(body.history))+"/comments");
      return reply({comments:(x.comments||[]).map((c:any)=>({when:c.date_formatted??c.date,time:c.time,who:c.commented_by,type:c.comment_type,text:c.description}))});
    }catch(e){return reply({error:String((e as Error).message).slice(0,200)},502);}
  }
  if(body?.probe){
    // Prueba de solo lectura: qué devuelve Zoho (resumen de campos). No guarda nada.
    try{
      const P=String(body.probe);
      if(!/^(estimates|salesorders|invoices|purchasereceives|bills|purchaseorders)(\/\d+)?$/.test(P)) return reply({error:"path"},400);
      const x=await get(P.startsWith("bills")?"bills":"docs",P,P.includes("/")?"":"&per_page=3");
      const list=(Object.values(x).find(v=>Array.isArray(v))||[]) as any[];
      const one=list[0]??Object.values(x).find(v=>v&&typeof v==="object"&&!Array.isArray(v)&&(v as any).line_items);
      const slim=(o:any)=>o&&Object.fromEntries(Object.entries(o).filter(([k,v])=>typeof v!=="object"||v===null).slice(0,80));
      const nested=one&&Object.fromEntries(Object.entries(one).filter(([k,v])=>Array.isArray(v)&&k!=="line_items").map(([k,v])=>[k,(v as any[]).slice(0,3).map(slim)]));
      return reply({count:list.length,keys:one?Object.keys(one):[],sample:slim(one),nested});
    }catch(e){return reply({error:String((e as Error).message).slice(0,200)},502);}
  }
  // Límite diario de Zoho: si ya se llegó hoy, o si Audit ya gastó su parte del día, no lee (PI9 tiene prioridad).
  try{ const pz=await rpc("presupuesto",{},"audit_gone"); if(pz?.pausa) return reply({pausa:pz.motivo}); }catch{}
  try{
    let faltanBills:string[]=[];
    for(const [k,c] of Object.entries(KINDS)){
      for(let page=1;page<=maxPages;page++){
        const x=await get(c.tok,c.path,"&per_page=200&page="+page+"&sort_column=last_modified_time&sort_order=D"+(k==="inv"||k==="bill"?"&filter_by=Status.All":""));
        const list=(Object.values(x).find(v=>Array.isArray(v))||[]) as any[];
        const docs=list.map(d=>({id:String(pick(d,c.id)??""),modified:d.last_modified_time})).filter(d=>d.id&&d.modified&&Date.parse(d.modified)>=since);
        listed+=docs.length;
        if(k==="inv") await entrega(k,list);
        // Bills que deberían venir en esta lista y no vienen: quizá los borró. Se preguntan abajo, uno por uno.
        if(k==="bill"&&page===1) try{
          const mods=list.map(d=>Date.parse(d.last_modified_time)).filter(n=>n>0), idsB=list.map(d=>String(d.bill_id??"")).filter(Boolean);
          if(mods.length&&mods.length===list.length&&idsB.length===list.length&&typeof x.page_context?.has_more_page==="boolean") faltanBills=await rpc("lista",{ids:idsB,
            desde:x.page_context.has_more_page?new Date(Math.min(...mods)).toISOString():null},"audit_gone_bill");
        }catch(e){ skipped.push("gone_bill:"+String((e as Error).message).slice(0,60)); }
        const r=docs.length?await rpc("need",{kind:k,docs}):{known:0};
        if(docs.length<list.length||r.known>0||!x.page_context?.has_more_page) break;
      }
    }
    try{ await syncDraft(); }catch(e){ skipped.push("draft:"+String((e as Error).message).slice(0,60)); }
    // Créditos: 1 llamada. Los que faltan en la lista quizá los borró: se preguntan uno por uno, y solo «no existe» los da por borrados.
    try{
      const x=await get("so",CN.path,"&per_page=200&page=1&sort_column=last_modified_time&sort_order=D"), L=arr(x.creditnotes);
      const docs=L.map((d:any)=>({id:String(d.creditnote_id??""),modified:d.last_modified_time??"",created:d.created_time??""})).filter((d:any)=>d.id&&Date.parse(d.modified)>0&&Date.parse(d.created)>0);
      if(docs.length&&docs.length===L.length&&typeof x.page_context?.has_more_page==="boolean"){
        listed+=docs.length;
        const faltan=await rpc("lista",{docs,desde:x.page_context.has_more_page?new Date(Math.min(...docs.map((d:any)=>Date.parse(d.modified)))).toISOString():null},"audit_cn");
        for(const id of faltan as string[]){
          let existe=true;
          try{ await get("so",CN.path+"/"+id); }catch(e){ if(!/^zoho_creditnotes_404_1002_/.test(String((e as Error).message))) throw e; existe=false; }
          await rpc("resultado",{id,existe},"audit_cn");
        }
      }else if(L.length) skipped.push("cn:lista");
    }catch(e){ skipped.push("cn:"+String((e as Error).message).slice(0,60)); }
    // P.O.: 1 llamada cada media hora (no en las corridas de :25 y :55), y siempre con el botón «Leer Zoho ahora». Guarda si Zoho ya la recibió.
    if(body?.po===true||new Date().getUTCMinutes()%30<20) try{
      const x=await get("docs","purchaseorders","&per_page=200&page=1&sort_column=last_modified_time&sort_order=D");
      const pos=arr(x.purchaseorders).map((o:any)=>({id:String(o.purchaseorder_id??""),number:o.purchaseorder_number??"",vendor:o.vendor_name??"",date:o.date??"",
        received:o.received_status??"",billed:o.billed_status??"",order:o.order_status??o.status??"",qty:o.total_ordered_quantity??"",yet:o.quantity_yet_to_receive??"",modified:o.last_modified_time??""}));
      if(pos.length) await rpc("save",{pos},"audit_po");
    }catch(e){skipped.push("po:"+String((e as Error).message).slice(0,60));}
    // Sales Orders: solo si ya hay permiso (o un código pendiente).
    try{ await syncSO(); }catch(e){ const m=String((e as Error).message); if(m!=="so_sin_permiso") skipped.push("so:"+m.slice(0,60)); }
    const todo=limit?await rpc("take",{limit}):[];
    for(const q of todo as {kind:string,id:string}[]){
      try{
        const c=kindOf(q.kind);
        const x=await get(c.tok,c.path+"/"+q.id);
        const d=pick(x,c.single);
        if(!d||String(pick(d,c.id))!==q.id) throw Error("detail_mismatch");
        const lines=(d.line_items||[]).map((l:any)=>({item_id:l.item_id?String(l.item_id):"",name:l.name??l.item_name??"",sku:l.sku??"",
          qty:Number(q.kind==="adj"?l.quantity_adjusted:(q.kind==="pr"?(l.quantity_received??l.quantity):l.quantity))||0}));
        await rpc("ingest",{kind:q.kind,doc:{id:q.id,number:pick(d,c.num)??"",date:d.date??d.receive_date??"",status:d.status??"",
          party:d.customer_name??d.vendor_name??d.reason??"",refs:refsOf(q.kind,d),modified:d.last_modified_time||new Date().toISOString(),created:d.created_time??""},lines});
        fetched++;
      }catch(e){skipped.push(q.kind+":"+String((e as Error).message).slice(0,60));}
    }
    // Facturas borradas: Zoho no avisa. Pregunta por unas pocas cada corrida (primero las que tienen otra más nueva con el mismo número).
    try{
      const cands=await rpc("candidatos",{},"audit_gone");
      for(const id of cands as string[]){
        try{ await get("docs","invoices/"+id); await rpc("resultado",{id,existe:true},"audit_gone"); }
        catch(e){ const m=String((e as Error).message); if(/^zoho_invoices_404_/.test(m)) await rpc("resultado",{id,existe:false},"audit_gone"); else skipped.push("gone:"+m.slice(0,60)); }
      }
    }catch(e){ skipped.push("gone:"+String((e as Error).message).slice(0,60)); }
    for(const id of faltanBills){
      try{
        let existe=true;
        try{ await get("bills","bills/"+id); }catch(e){ if(!/^zoho_bills_404_1002_/.test(String((e as Error).message))) throw e; existe=false; }
        await rpc("resultado",{id,existe},"audit_gone_bill");
      }catch(e){ skipped.push("gone_bill:"+String((e as Error).message).slice(0,60)); }
    }
    const hist=Math.min(Math.max(Number(body?.hist??10)||0,0),40);
    const hneed=hist?await rpc("need",{limit:hist},"audit_history"):[];
    for(const h of hneed as {kind:string,id:string}[]){
      try{
        const c=KINDS[h.kind];
        const x=await get(c.tok,c.path+"/"+h.id+"/comments");
        const items=(x.comments||[]).map((m:any)=>({when:m.date_formatted??m.date,time:m.time,who:m.commented_by,type:m.comment_type,text:m.description}));
        await rpc("save",{kind:h.kind,id:h.id,items},"audit_history");
      }catch(e){skipped.push("hist_"+h.kind+":"+String((e as Error).message).slice(0,60));}
    }
    const end=await rpc("run",{calls,listed,fetched,error:limite||(skipped.length?skipped.slice(0,10).join(" | "):null)});
    return reply({calls,listed,fetched,pending:end.pending,skipped});
  }catch(e){
    const msg=String((e as Error).message).slice(0,300);
    try{await rpc("run",{calls,listed,fetched,error:msg})}catch{}
    return reply({error:msg,calls,listed,fetched},502);
  }
});
