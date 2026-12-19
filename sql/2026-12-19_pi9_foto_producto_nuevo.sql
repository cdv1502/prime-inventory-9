-- PI9 · arreglo encontrado en las pruebas de laboratorio (19 dic 2026). PENDIENTE de aplicar con el OK de Christian.
-- Problema: "Agregar foto" / "Cambiar foto" en un producto ➕ Nuevo ya creado falla con INMUTABLE,
-- porque el corte (pi9.cut) no acepta ningún cambio. Crear el producto con foto sí funciona.
-- Arreglo: el corte sigue inmutable, salvo cambiar SOLO la foto de un producto nuevo encontrado en el conteo.
create or replace function pi9.cut_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.zoho_status = 'new_in_count'
     and (to_jsonb(new) - 'photo') = (to_jsonb(old) - 'photo') then
    return new;
  end if;
  raise exception 'INMUTABLE';
end $$;
drop trigger if exists cut_immutable on pi9.cut;
create trigger cut_immutable before delete or update on pi9.cut for each row execute function pi9.cut_guard();
