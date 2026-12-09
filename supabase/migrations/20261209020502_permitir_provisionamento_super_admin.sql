create or replace function public.limitar_cadastro_equipe() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- The global administrator may provision employees, but delegation belongs to the owner.
  if public.plataforma_admin_ok() and new.pode_gerenciar_equipe then
    if tg_op='INSERT' or not old.pode_gerenciar_equipe then
      raise exception 'Somente o proprietário pode delegar a gestão da equipe';
    end if;
  end if;
  return new;
end $$;
