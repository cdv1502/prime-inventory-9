-- Audit · Guardián de Zoho: no revivir una factura vieja que el conteo ya arregló.
-- Caso real (30 dic): la 18872 dejó AL 50G WATERMELON en −1, y la 18856, ya arreglada por el ajuste del conteo, volvió a salir; además salía un «+1» que no existe.
-- Ahora la diferencia se explica primero con lo más nuevo. Lo que sobra ya estaba arreglado y no sale.
-- Solo cambia audit.guardian_casos(). La versión anterior queda en pi9.fn_versions. Se aplica después de 2026-12-30_audit_creditos.sql. Si se vuelve a aplicar ese o audit_guardian.sql, este va otra vez después.
do $do$
declare d text := pg_get_functiondef('audit.guardian_casos()'::regprocedure);
  viejo text := $v$  ml as (select 'inv' kind, mi.* from mi union all select 'bill', bm.* from bm),$v$;
  nuevo text := $n$  ml0 as (select 'inv' kind, mi.* from mi union all select 'bill', bm.* from bm),
  ml as (select r.kind, r.doc_id, r.item_id, r.name, r.zoho, r.real, r.dif, r.zdif, r.motivo, r.t
    from (select m.*, coalesce(sum(abs(m.dif)) over (partition by m.item_id order by m.t desc nulls last, m.doc_id desc rows between unbounded preceding and 1 preceding), 0) antes from ml0 m) r
    where r.zdif is null or r.antes < abs(r.zdif)),$n$;
begin
  if strpos(d, 'ml0 as (') > 0 then return; end if;
  if strpos(d, viejo) = 0 then raise exception 'audit.guardian_casos() no es la versión esperada'; end if;
  insert into pi9.fn_versions(fn, def, why) values ('audit.guardian_casos()', d, 'antes de 2026-12-31_audit_guardian_viejas');
  execute replace(d, viejo, nuevo);
end $do$;
