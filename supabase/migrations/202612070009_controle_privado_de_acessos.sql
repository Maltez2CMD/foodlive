begin;
drop trigger if exists gastroflow_confirmar_cadastro on auth.users;
revoke execute on function public.autocadastrar(text,text,text,text,text),
  public.editar_funcionario(uuid,text,public.perfil,boolean,uuid),
  public.editar_funcionario_setores(uuid,text,public.perfil,boolean,uuid[]),
  public.autorizar_redefinicao(uuid) from authenticated;
revoke execute on function public.vincular_funcionario(uuid,uuid,text,text,public.perfil,uuid),
  public.vincular_funcionario_setores(uuid,uuid,text,text,public.perfil,uuid[]) from service_role;

create policy plataforma_usuarios on public.usuarios for select to authenticated
  using(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'));
create policy plataforma_setores on public.setores for select to authenticated
  using(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'));
create policy plataforma_vinculos on public.usuarios_setores for select to authenticated
  using(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'));

create function public.salvar_perfil_privado(p_restaurante uuid,p_id uuid,p_nome text,p_perfil public.perfil,
  p_ativo boolean,p_setores uuid[],p_login text default null) returns void
language plpgsql security definer set search_path='' as $$
declare identificador text;
begin
  if not exists(select 1 from public.identidade() where perfil='SUPER_ADMIN') then
    raise exception 'Acesso exclusivo do administrador';
  end if;
  if p_perfil is null or p_perfil not in ('GERENTE','GARCOM','COZINHA','BAR','BALCAO')
    or p_ativo is null or coalesce(length(trim(p_nome)),0) not between 2 and 100 then
    raise exception 'Nome, perfil ou situação inválidos';
  end if;
  select slug into identificador from public.restaurantes where id=p_restaurante for update;
  if identificador is null then raise exception 'Restaurante não encontrado'; end if;
  perform public.validar_setores_funcionario(p_restaurante,p_perfil,p_ativo,p_setores);
  if p_login is not null then
    if not exists(select 1 from public.restaurantes where id=p_restaurante and ativo)
      then raise exception 'Ative o restaurante antes de criar a conta'; end if;
    if p_login !~ '^[a-z0-9][a-z0-9._-]{1,39}$' or not exists(
      select 1 from auth.users where id=p_id and email=p_login||'@'||identificador||'.interno' and email_confirmed_at is not null)
      then raise exception 'Conta de equipe inválida'; end if;
    insert into public.usuarios(id,restaurante_id,nome,login,perfil,ativo)
      values(p_id,p_restaurante,trim(p_nome),p_login,p_perfil,p_ativo);
  else
    update public.usuarios set nome=trim(p_nome),perfil=p_perfil,ativo=p_ativo
      where id=p_id and restaurante_id=p_restaurante and perfil in ('GERENTE','GARCOM','COZINHA','BAR','BALCAO');
    if not found then raise exception 'Funcionário não encontrado'; end if;
    delete from public.usuarios_setores where restaurante_id=p_restaurante and usuario_id=p_id;
  end if;
  insert into public.usuarios_setores(restaurante_id,usuario_id,setor_id)
    select p_restaurante,p_id,s.id from unnest(p_setores) as s(id) on conflict do nothing;
end $$;

create function public.autorizar_senha_privada(p_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
  if not exists(select 1 from public.identidade() where perfil='SUPER_ADMIN') then
    raise exception 'Acesso exclusivo do administrador';
  end if;
  select restaurante_id into rid from public.usuarios where id=p_id and perfil<>'SUPER_ADMIN';
  if rid is null then raise exception 'Conta não encontrada'; end if;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
    values(rid,auth.uid(),'usuarios','SOLICITAR_REDEFINICAO',jsonb_build_object('id',p_id));
  return p_id;
end $$;
revoke all on function public.salvar_perfil_privado(uuid,uuid,text,public.perfil,boolean,uuid[],text),
  public.autorizar_senha_privada(uuid) from public,anon,authenticated;
grant execute on function public.salvar_perfil_privado(uuid,uuid,text,public.perfil,boolean,uuid[],text),
  public.autorizar_senha_privada(uuid) to authenticated;
commit;
