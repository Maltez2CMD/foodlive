begin;
create function public.validar_setores_funcionario(p_restaurante uuid,p_perfil public.perfil,p_ativo boolean,p_setores uuid[])
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_restaurante is null or p_setores is null or cardinality(p_setores)>50 then raise exception 'Seleção de setores inválida'; end if;
  if p_perfil in ('COZINHA','BAR') then
    if cardinality(p_setores)=0 or exists(
      select 1 from unnest(p_setores) as escolhido(id) where not exists(
        select 1 from public.setores s where s.id=escolhido.id and s.restaurante_id=p_restaurante and (s.ativo or not p_ativo)
      )
    ) then raise exception 'Selecione setores válidos'; end if;
  elsif cardinality(p_setores)>0 then
    raise exception 'Setores são aplicáveis aos perfis de produção';
  end if;
end $$;
create function public.vincular_funcionario_setores(p_actor uuid,p_id uuid,p_nome text,p_login text,p_perfil public.perfil,p_setores uuid[])
returns void language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
  select u.restaurante_id into rid from public.usuarios u join public.restaurantes r on r.id=u.restaurante_id
    where u.id=p_actor and u.ativo and r.ativo and u.perfil='PROPRIETARIO' for update of u,r;
  perform public.validar_setores_funcionario(rid,p_perfil,true,p_setores);
  perform public.vincular_funcionario(p_actor,p_id,p_nome,p_login,p_perfil,p_setores[1]);
  insert into public.usuarios_setores(restaurante_id,usuario_id,setor_id)
    select rid,p_id,s.id from unnest(p_setores) as s(id) on conflict do nothing;
end $$;
create function public.editar_funcionario_setores(p_id uuid,p_nome text,p_perfil public.perfil,p_ativo boolean,p_setores uuid[])
returns void language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
  select restaurante_id into rid from public.identidade() where perfil='PROPRIETARIO';
  perform public.validar_setores_funcionario(rid,p_perfil,p_ativo,p_setores);
  perform public.editar_funcionario(p_id,p_nome,p_perfil,p_ativo,p_setores[1]);
  insert into public.usuarios_setores(restaurante_id,usuario_id,setor_id)
    select rid,p_id,s.id from unnest(p_setores) as s(id) on conflict do nothing;
end $$;
revoke all on function public.validar_setores_funcionario(uuid,public.perfil,boolean,uuid[]),
  public.vincular_funcionario_setores(uuid,uuid,text,text,public.perfil,uuid[]),
  public.editar_funcionario_setores(uuid,text,public.perfil,boolean,uuid[])
  from public,anon,authenticated;
grant execute on function public.vincular_funcionario_setores(uuid,uuid,text,text,public.perfil,uuid[]) to service_role;
grant execute on function public.editar_funcionario_setores(uuid,text,public.perfil,boolean,uuid[]) to authenticated;
commit;
