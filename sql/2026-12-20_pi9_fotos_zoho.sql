-- PI9 · Fotos de productos (2026-12-20, pedido por Christian)
-- Fotos copiadas de Zoho (solo lectura) a Storage pi9-fotos/zoho/, en 2 tamaños: -t.jpg (lista) y -m.jpg (grande).
-- El titular puede cambiar una foto equivocada con el teléfono (pi9/ source 'phone'); la copia automática no la pisa.

create table if not exists pi9.item_photo (
  zoho_id text primary key,
  base text not null,               -- ruta sin sufijo: zoho/<id>-<doc> o pic/<id>-<rand>
  doc_id text,                      -- image_document_id de Zoho (null si es foto del teléfono)
  source text not null default 'zoho' check (source in ('zoho','phone')),
  bytes int,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create table if not exists pi9.item_photo_src (   -- índice de fotos que tiene Zoho
  zoho_id text primary key,
  doc_id text,
  seen_at timestamptz not null default now(),
  fails int not null default 0
);
create table if not exists pi9.zoho_token (       -- token de acceso de Zoho (1 hora) para no pedir uno por foto
  id int primary key default 1 check (id = 1),
  token text, exp timestamptz
);
alter table pi9.item_photo enable row level security;
alter table pi9.item_photo_src enable row level security;
alter table pi9.zoho_token enable row level security;
revoke all on pi9.item_photo, pi9.item_photo_src, pi9.zoho_token from anon, authenticated;

-- Trabajo de la copia (solo service_role, lo llama la función zoho-item-images)
create or replace function public.pi9_photo_job(op text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare ans jsonb;
begin
  if op = 'state' then
    return jsonb_build_object(
      'token', (select token from pi9.zoho_token where id = 1 and exp > now() + interval '5 minutes'),
      'index_age_h', (select extract(epoch from now() - max(seen_at)) / 3600 from pi9.item_photo_src),
      'pending', (select count(*) from pi9.item_photo_src s
                   where s.fails < 3 and s.doc_id is not null
                     and exists (select 1 from pi9.items i where i.zoho_id = s.zoho_id and i.kind in ('eligible','review','pending_arrival'))
                     and not exists (select 1 from pi9.item_photo ph where ph.zoho_id = s.zoho_id and (ph.source = 'phone' or ph.doc_id = s.doc_id))));
  elsif op = 'token' then
    insert into pi9.zoho_token(id, token, exp) values (1, p->>'token', now() + make_interval(secs => least(coalesce((p->>'secs')::int, 3600), 3600)))
      on conflict (id) do update set token = excluded.token, exp = excluded.exp;
    return '{"ok":true}';
  elsif op = 'index' then
    insert into pi9.item_photo_src(zoho_id, doc_id, seen_at)
      select e->>'z', nullif(e->>'d', ''), now() from jsonb_array_elements(p->'items') e
      on conflict (zoho_id) do update set seen_at = now(),
        fails = case when pi9.item_photo_src.doc_id is distinct from excluded.doc_id then 0 else pi9.item_photo_src.fails end,
        doc_id = excluded.doc_id;
    return jsonb_build_object('ok', true, 'n', jsonb_array_length(p->'items'));
  elsif op = 'pending' then
    select coalesce(jsonb_agg(jsonb_build_object('z', s.zoho_id, 'd', s.doc_id)), '[]') into ans from (
      select s.zoho_id, s.doc_id from pi9.item_photo_src s
       where s.fails < 3 and s.doc_id is not null
         and exists (select 1 from pi9.items i where i.zoho_id = s.zoho_id and i.kind in ('eligible','review','pending_arrival'))
         and not exists (select 1 from pi9.item_photo ph where ph.zoho_id = s.zoho_id and (ph.source = 'phone' or ph.doc_id = s.doc_id))
       order by s.zoho_id limit least(coalesce((p->>'n')::int, 5), 50)) s;
    return ans;
  elsif op = 'done' then
    insert into pi9.item_photo(zoho_id, base, doc_id, source, bytes, updated_at)
      values (p->>'z', p->>'base', p->>'d', 'zoho', (p->>'bytes')::int, now())
      on conflict (zoho_id) do update set base = excluded.base, doc_id = excluded.doc_id, bytes = excluded.bytes, updated_at = now()
      where pi9.item_photo.source = 'zoho';
    return '{"ok":true}';
  elsif op = 'fail' then
    update pi9.item_photo_src set fails = fails + 1 where zoho_id = p->>'z';
    return '{"ok":true}';
  end if;
  raise exception 'OP';
end $$;
revoke all on function public.pi9_photo_job(text, jsonb) from public, anon, authenticated;
grant execute on function public.pi9_photo_job(text, jsonb) to service_role;

-- Cambios en public.pi9() (versión anterior guardada en pi9.fn_versions):
--  * 'tasks' devuelve también 'zoho' (zoho_id) y 'pic' (ruta base de la foto).
--  * op nueva 'set_pic' (solo titular): foto tomada con el teléfono reemplaza la de Zoho.

-- Aplicado también el mismo día (ver migraciones pi9_fotos_zoho y pi9_fotos_internet en Supabase):
--  * pi9.item_photo_cand: foto de internet sugerida por Claude, queda 'pending' hasta que el titular
--    la aprueba en PI9 (op 'pic_decide'); aprobada → la función la baja, la achica y la guarda en web/.
--  * pi9.item_photo.source admite 'web'. Si después Zoho tiene foto, la de Zoho reemplaza la de internet;
--    la del teléfono ('phone') nunca se reemplaza sola.
--  * 'tasks' del titular devuelve 'cand' (url + página) para mostrar "¿Es este producto?".
--  * cron 'pi9-fotos-zoho' cada minuto → edge fn zoho-item-images (4 fotos por vez; cuando no queda nada
--    no llama a Zoho; una vez al día relee qué fotos tiene Zoho).
