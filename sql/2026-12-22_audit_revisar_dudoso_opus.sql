-- Lectura dudosa nunca cuenta como segura: si la segunda lectura (Opus) dice seguro=false, o la primera dijo
-- "no se ve" y no hubo segunda lectura, la línea queda ❓ (caso INV-18813, THREE KING 33MM: Opus dijo 1 sin estar seguro).
do $$
declare s text := pg_get_functiondef('audit.revisar(text)'::regprocedure);
  a text := $a$'dudoso', q is null or (x->>'estado' = 'cantidad_cambiada' and (v is null or not coalesce((v->>'seguro')::boolean, false)))));$a$;
  b text := $b$'dudoso', q is null or (v is not null and not coalesce((v->>'seguro')::boolean, false))
          or (v is null and x->>'estado' in ('cantidad_cambiada', 'no_se_ve'))));$b$;
begin
  if position(a in s) = 0 then raise exception 'revisar: patrón no encontrado'; end if;
  execute replace(s, a, b);
end $$;
select audit.revisar_auto();
