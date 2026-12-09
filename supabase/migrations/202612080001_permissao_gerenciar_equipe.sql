begin;

alter table public.usuarios
  add column if not exists pode_gerenciar_equipe boolean not null default false;

drop function if exists public.salvar_perfil_privado(uuid,uuid,text,public.perfil,boolean,uuid[],text);

create function public.salvar_perfil_privado(
  p_restaurante uuid,
  p_id uuid,
  p_nome text,
  p_perfil public.perfil,
  p_ativo boolean,
  p_setores uuid[],
  p_login text default null,
  p_pode_gerenciar_equipe boolean default false
) returns void
language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid;
  actor_restaurant uuid;
  actor_role public.perfil;
  actor_can_manage boolean := false;
  target_role public.perfil;
  restaurant_slug text;
begin
  select i.id,i.restaurante_id,i.perfil into actor_id,actor_restaurant,actor_role
  from public.identidade() i;

  if actor_id is null then raise exception 'Sessão inválida'; end if;
  if actor_role='SUPER_ADMIN' then
    actor_can_manage := true;
  elsif actor_restaurant=p_restaurante and actor_role='PROPRIETARIO' then
    actor_can_manage := true;
  elsif actor_restaurant=p_restaurante and actor_role='GERENTE' then
    select u.pode_gerenciar_equipe into actor_can_manage
      from public.usuarios u where u.id=actor_id and u.restaurante_id=p_restaurante and u.ativo;
    actor_can_manage := coalesce(actor_can_manage,false);
  end if;
  if not actor_can_manage then raise exception 'Sem permissão para gerenciar a equipe'; end if;
  if p_restaurante is null or p_id is null or p_ativo is null or p_perfil is null or p_pode_gerenciar_equipe is null
    or p_perfil not in ('GERENTE','GARCOM','COZINHA','BAR','BALCAO','CAIXA')
    or coalesce(length(trim(p_nome)),0) not between 2 and 100 then
    raise exception 'Nome, perfil ou situação inválidos';
  end if;

  if actor_role='GERENTE' and p_perfil='GERENTE' then
    raise exception 'Gerentes não podem criar ou editar outros gerentes';
  end if;
  if p_pode_gerenciar_equipe and (p_perfil<>'GERENTE' or actor_role not in ('PROPRIETARIO','SUPER_ADMIN')) then
    raise exception 'Somente o proprietário pode liberar a gestão da equipe para um gerente';
  end if;

  select r.slug into restaurant_slug from public.restaurantes r
    where r.id=p_restaurante and (r.ativo or p_login is null) for update;
  if restaurant_slug is null then raise exception 'Restaurante indisponível'; end if;
  perform public.validar_setores_funcionario(p_restaurante,p_perfil,p_ativo,p_setores);

  if p_login is not null then
    if p_login !~ '^[a-z0-9][a-z0-9._-]{1,39}$'
      or not exists(select 1 from auth.users au where au.id=p_id
        and au.email=p_login||'@'||restaurant_slug||'.interno' and au.email_confirmed_at is not null)
      then raise exception 'Conta de equipe inválida'; end if;
    insert into public.usuarios(id,restaurante_id,nome,login,perfil,ativo,pode_gerenciar_equipe)
      values(p_id,p_restaurante,trim(p_nome),p_login,p_perfil,p_ativo,p_pode_gerenciar_equipe);
  else
    select u.perfil into target_role from public.usuarios u
      where u.id=p_id and u.restaurante_id=p_restaurante and u.perfil in ('GERENTE','GARCOM','COZINHA','BAR','BALCAO','CAIXA')
      for update;
    if not found then raise exception 'Funcionário não encontrado'; end if;
    if actor_role='GERENTE' and target_role='GERENTE' then raise exception 'Somente o proprietário pode editar gerentes'; end if;
    update public.usuarios set nome=trim(p_nome),perfil=p_perfil,ativo=p_ativo,
      pode_gerenciar_equipe=case when actor_role in ('PROPRIETARIO','SUPER_ADMIN') then p_pode_gerenciar_equipe else false end
      where id=p_id and restaurante_id=p_restaurante;
    delete from public.usuarios_setores where restaurante_id=p_restaurante and usuario_id=p_id;
  end if;
  insert into public.usuarios_setores(restaurante_id,usuario_id,setor_id)
    select p_restaurante,p_id,s.id from unnest(p_setores) as s(id) on conflict do nothing;
end $$;

create or replace function public.autorizar_senha_privada(p_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid;
  actor_restaurant uuid;
  actor_role public.perfil;
  actor_can_manage boolean := false;
  target_role public.perfil;
  target_restaurant uuid;
begin
  select i.id,i.restaurante_id,i.perfil into actor_id,actor_restaurant,actor_role from public.identidade() i;
  select u.restaurante_id,u.perfil into target_restaurant,target_role from public.usuarios u where u.id=p_id;
  if actor_role='SUPER_ADMIN' then
    actor_can_manage := true;
  elsif actor_restaurant=target_restaurant and actor_role='PROPRIETARIO' then
    actor_can_manage := true;
  elsif actor_restaurant=target_restaurant and actor_role='GERENTE' and target_role in ('GARCOM','COZINHA','BAR','BALCAO','CAIXA') then
    select u.pode_gerenciar_equipe into actor_can_manage from public.usuarios u where u.id=actor_id;
    actor_can_manage := coalesce(actor_can_manage,false);
  end if;
  if not actor_can_manage or target_role is null or target_role='SUPER_ADMIN'
    or (actor_role<>'SUPER_ADMIN' and target_role='PROPRIETARIO') then
    raise exception 'Conta indisponível para redefinição';
  end if;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
    values(target_restaurant,actor_id,'usuarios','REDEFINIR_SENHA',jsonb_build_object('id',p_id));
  return p_id;
end $$;

revoke all on function public.salvar_perfil_privado(uuid,uuid,text,public.perfil,boolean,uuid[],text,boolean),
  public.autorizar_senha_privada(uuid) from public,anon;
grant execute on function public.salvar_perfil_privado(uuid,uuid,text,public.perfil,boolean,uuid[],text,boolean),
  public.autorizar_senha_privada(uuid) to authenticated;

commit;
