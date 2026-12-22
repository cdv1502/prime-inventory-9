-- «⏳ Esperando mercancía»: Christian anota qué producto está esperando (texto libre, opcional).
alter table audit.prep add column if not exists nota text;

do $$
declare s text := pg_get_functiondef('public.audit_prep(text,jsonb)'::regprocedure);
begin
  if s not like '%x.nota%' then
    s := replace(s, $a$'refs', d.refs, 'desde', x.at,$a$, $b$'refs', d.refs, 'desde', x.at, 'nota', x.nota,$b$);
    s := replace(s, $a$'manual', (select x.estado from prep x where x.number = d.number))$a$,
                    $b$'manual', (select x.estado from prep x where x.number = d.number), 'nota', (select x.nota from prep x where x.number = d.number))$b$);
    s := replace(s, $a$insert into prep(number, estado) values (p->>'number', p->>'estado')
        on conflict (number) do update set estado = excluded.estado, at = now(), by_user = auth.uid();$a$,
      $b$insert into prep(number, estado, nota) values (p->>'number', p->>'estado', nullif(trim(p->>'nota'), ''))
        on conflict (number) do update set estado = excluded.estado, at = now(), by_user = auth.uid(),
          nota = case when p ? 'nota' then nullif(trim(p->>'nota'), '') else prep.nota end;$b$);
    if (length(s) - length(replace(s, 'nota', ''))) / 4 < 6 then raise exception 'audit_prep: patrón no encontrado'; end if;
    execute s;
  end if;
end $$;
