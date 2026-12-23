-- Activa TANYA KIT GAGE #3 en "Conteo oficial 2026" (estaba 'excluded' por una decisión vieja).
-- El candado del corte (pi9.cut_guard) no deja pasar un producto excluido a "se cuenta". Aquí se le agrega
-- un permiso solo para este producto y esta campaña, se hace el cambio y se vuelve a poner el candado original.
-- Todo es una sola operación: si algo no cuadra, no queda ningún cambio.
do $do$
declare
  ref constant text := '173635000016592439';
  camp uuid;
  duenio uuid;
  def text := pg_get_functiondef('pi9.cut_guard()'::regprocedure);
  marca constant text := $m$  raise exception 'INMUTABLE';$m$;
  permiso text;
  antes pi9.cut; despues pi9.cut;
  item_antes jsonb;
  resto text; conteos text; tope bigint; n int;
begin
  select id into strict camp from pi9.campaigns where status = 'open' and mode = 'official' and name = 'Conteo oficial 2026';
  select user_id into strict duenio from pi9.members where role = 'owner' and active;
  select * into strict antes from pi9.cut where campaign_id = camp and item_ref = ref for update;
  if antes.kind <> 'excluded' or antes.name <> 'TANYA KIT GAGE   #3' or antes.count_unit is distinct from 'MC' then raise exception 'NO_ES_LO_ESPERADO'; end if;
  if (length(def) - length(replace(def, marca, ''))) <> length(marca) then raise exception 'CANDADO_DISTINTO'; end if;

  select md5(string_agg(c::text, '|' order by campaign_id, item_ref)) into resto from pi9.cut c where not (campaign_id = camp and item_ref = ref);
  select coalesce(max(seq), 0) into tope from pi9.entries;
  select md5(string_agg(e::text, '|' order by seq)) into conteos from pi9.entries e where seq <= tope;

  permiso := format($p$  if tg_op = 'UPDATE' and old.campaign_id = %L and old.item_ref = %L and old.kind = 'excluded' and new.kind = 'eligible'
     and (to_jsonb(new) - array['kind','added_by','added_at']) = (to_jsonb(old) - array['kind','added_by','added_at']) then
    return new;
  end if;
$p$, camp, ref);
  execute replace(def, marca, permiso || marca);
  update pi9.cut set kind = 'eligible', added_by = duenio, added_at = now() where campaign_id = camp and item_ref = ref;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FILAS'; end if;
  execute def;

  -- La decisión también queda para las próximas campañas, con su historia.
  select to_jsonb(i) - 'updated_at' into strict item_antes from pi9.items i where item_ref = ref;
  update pi9.items set kind = 'eligible', note = null, source = 'Decision titular', updated_at = now(), updated_by = duenio where item_ref = ref;
  insert into pi9.item_history (item_ref, before, after, reason, by_user)
  select item_ref, item_antes, to_jsonb(i) - 'updated_at', 'Christian lo activa para el conteo oficial 2026 (2026-12-23): se sigue vendiendo', duenio from pi9.items i where item_ref = ref;

  select * into strict despues from pi9.cut where campaign_id = camp and item_ref = ref;
  if despues.kind <> 'eligible' or despues.zoho_stock is distinct from antes.zoho_stock then raise exception 'PRODUCTO_MAL'; end if;
  if pg_get_functiondef('pi9.cut_guard()'::regprocedure) <> def then raise exception 'CANDADO_NO_VOLVIO'; end if;
  if resto is distinct from (select md5(string_agg(c::text, '|' order by campaign_id, item_ref)) from pi9.cut c where not (campaign_id = camp and item_ref = ref)) then raise exception 'OTROS_CAMBIARON'; end if;
  if conteos is distinct from (select md5(string_agg(e::text, '|' order by seq)) from pi9.entries e where seq <= tope) then raise exception 'CONTEOS_CAMBIARON'; end if;
end $do$;
