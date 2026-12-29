-- Prueba de sql/2026-12-29_audit_revisar_sin_doble.sql en la base LOCAL del laboratorio (datos inventados). Nunca en Supabase.
select set_config('lab.uid','00000000-0000-0000-0000-000000000001',false);
\set ON_ERROR_STOP 0
-- A: 33 agregadas a la SO; factura sin ellas; aceptar; jefe pone 33; aceptar; jefe cambia otra cosa
insert into audit.extras(kind,number,item_id,name,qty,base_qty) values('so','SO-09901','1009','ITEM 9',33,0);
select public.fact('a1','INV-901','SO-09901',now()-interval '5h',public.li('{"1":5,"2":3}'),'sent',now()-interval '5h');
insert into audit.dispatch(kind,doc_id,number,estado,lineas,zoho_modified_al_marcar,marked_at) values('inv','a1','INV-901','completo','[{"item_id":"1001","name":"ITEM 1","salio":5,"facturado":5},{"item_id":"1002","name":"ITEM 2","salio":3,"facturado":3}]',now()-interval '5h',now()-interval '290 min');
select public.fact('a1','INV-901','SO-09901',now()-interval '5h',public.li('{"1":5,"2":3,"3":1}'),'sent',now()-interval '4h');
select 'A1 sin facturar: 9 debe proponer 33' t, (select y->>'salio' from jsonb_array_elements(audit.revisar('a1')->'diffs') y where y->>'item_id'='1009');
insert into audit.dispatch(kind,doc_id,number,estado,lineas,zoho_modified_al_marcar,marked_at) values('inv','a1','INV-901','falto','[{"item_id":"1001","name":"ITEM 1","salio":5,"facturado":5},{"item_id":"1002","name":"ITEM 2","salio":3,"facturado":3},{"item_id":"1003","name":"ITEM 3","salio":0,"facturado":1},{"item_id":"1009","name":"ITEM 9","salio":33,"facturado":33}]',now()-interval '3h',now()-interval '170 min');
select public.fact('a1','INV-901','SO-09901',now()-interval '5h',public.li('{"1":5,"2":3,"9":33,"4":2}'),'sent',now()-interval '2h');
select 'A2 ya facturado: 9 no debe salir' t, (select coalesce(jsonb_agg(y->>'item_id'||':'||coalesce(y->>'salio','?')),'[]') from jsonb_array_elements(audit.revisar('a1')->'diffs') y);
-- B: agregado +2 encima de 3 (base 3)
select public.fact('b1','INV-902',null,now()-interval '5h',public.li('{"1":3}'),'sent',now()-interval '5h');
insert into audit.dispatch(kind,doc_id,number,estado,lineas,zoho_modified_al_marcar,marked_at) values('inv','b1','INV-902','completo','[{"item_id":"1001","name":"ITEM 1","salio":3,"facturado":3}]',now()-interval '5h',now()-interval '290 min');
insert into audit.extras(kind,number,item_id,name,qty,base_qty) values('inv','INV-902','1001','ITEM 1',2,3);
select public.fact('b1','INV-902',null,now()-interval '5h',public.li('{"1":3,"2":1}'),'sent',now()-interval '4h');
select 'B1 +2 sobre 3: debe ser 5' t, (select y->>'salio' from jsonb_array_elements(audit.revisar('b1')->'diffs') y where y->>'item_id'='1001');
select public.fact('b1','INV-902',null,now()-interval '5h',public.li('{"1":5,"2":1}'),'sent',now()-interval '3h');
select 'B2 jefe pone 5: 1 no debe salir' t, (select coalesce(jsonb_agg(y->>'item_id'||':'||coalesce(y->>'salio','?')),'[]') from jsonb_array_elements(audit.revisar('b1')->'diffs') y);
-- C: marca dice salió 5 de 3 y además hay agregado de 2
insert into audit.dispatch(kind,doc_id,number,estado,lineas,zoho_modified_al_marcar,marked_at) values('inv','b1','INV-902','falto','[{"item_id":"1001","name":"ITEM 1","salio":5,"facturado":3}]',now()-interval '3h',now()-interval '170 min');
select public.fact('b1','INV-902',null,now()-interval '5h',public.li('{"1":3,"2":2}'),'sent',now()-interval '1h');
select 'C marca ya trae de mas: 5, no 7' t, (select y->>'salio' from jsonb_array_elements(audit.revisar('b1')->'diffs') y where y->>'item_id'='1001');
-- D: papel leído, luego el jefe agrega una línea
insert into audit.extras(kind,number,item_id,name,qty,base_qty) values('so','SO-09903','1007','ITEM 7',1,0);
select public.fact('d1','INV-903','SO-09903',now()-interval '5h',public.li('{"1":3,"2":1}'),'sent',now()-interval '5h');
insert into audit.ai_runs(kind,doc_id,ok,model,resultado,created_at) values('inv','d1',true,'claude-haiku','{"lineas":[{"pos":1,"estado":"check"},{"pos":2,"estado":"check"},{"pos":3,"estado":"check"}]}',now()-interval '1 min');
select public.fact('d1','INV-903','SO-09903',now()-interval '5h',public.li('{"1":3,"2":1,"7":1}'),'sent',now());
update audit.doc_lines set pos=right(item_id,1)::int where doc_id='d1' and item_id in ('1001','1002'); update audit.doc_lines set pos=3 where doc_id='d1' and item_id='1007';
insert into audit.prep(number,estado) values('INV-903','salio');
select 'D papel viejo + linea nueva: 7 no debe salir' t, (select coalesce(jsonb_agg(y->>'item_id'||':'||coalesce(y->>'salio','?')),'[]') from jsonb_array_elements(audit.revisar('d1')->'diffs') y), (select jsonb_agg(change) from audit.doc_events where doc_id='d1' and item_id='1007');
