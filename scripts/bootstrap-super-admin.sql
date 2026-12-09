-- Execute no SQL Editor do projeto novo após criar a conta no Supabase Auth.
-- Ajuste somente o e-mail abaixo. A conta precisa estar confirmada.
do $$
declare
  email_admin constant text := 'admin@plataforma.interno';
  conta uuid;
begin
  select id into conta from auth.users
    where lower(email) = lower(email_admin) and email_confirmed_at is not null;

  if conta is null then
    raise exception 'Crie e confirme a conta % em Authentication → Users.', email_admin;
  end if;

  if exists(select 1 from public.usuarios where id=conta) then
    if not exists(select 1 from public.usuarios where id=conta
      and perfil='SUPER_ADMIN' and ativo and restaurante_id is null) then
      raise exception 'Esta conta já tem outro vínculo. Use uma conta dedicada ao Super-admin.';
    end if;
  else
    insert into public.usuarios(id,nome,login,perfil)
      values(conta,'Administração FoodLive','admin','SUPER_ADMIN');
  end if;
end $$;
