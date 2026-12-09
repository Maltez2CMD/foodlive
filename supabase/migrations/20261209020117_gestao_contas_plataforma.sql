create function public.plataforma_excluir_usuario(p_id uuid, p_confirmacao text, p_justificativa text)
returns void language plpgsql security definer set search_path='' as $$
declare
  alvo public.usuarios%rowtype;
begin
  if not public.plataforma_admin_ok() then
    raise exception using errcode='42501', message='Acesso exclusivo do Super-admin.';
  end if;
  if p_id is null or p_id=auth.uid() or coalesce(length(trim(p_justificativa)),0) not between 5 and 500 then
    raise exception 'Informe uma conta e uma justificativa entre 5 e 500 caracteres.';
  end if;

  perform 1 from auth.users where id=p_id for update;
  if not found then raise exception 'Conta não encontrada.'; end if;
  select * into alvo from public.usuarios where id=p_id for update;
  if not found then raise exception 'Conta não encontrada.'; end if;
  if alvo.perfil='SUPER_ADMIN' then raise exception 'Contas Super-admin são protegidas contra exclusão.'; end if;
  if trim(p_confirmacao) is distinct from alvo.login then raise exception 'Digite o usuário exato para confirmar.'; end if;
  if exists(select 1 from storage.objects where owner_id=p_id::text) then
    raise exception 'Há arquivos vinculados a esta conta. Use Desativar para preservar o histórico.';
  end if;

  -- Only disposable access settings are removed. Operational references veto the deletion.
  delete from public.push_subscriptions where restaurante_id=alvo.restaurante_id and usuario_id=p_id;
  delete from public.usuarios_setores where restaurante_id=alvo.restaurante_id and usuario_id=p_id;
  delete from public.usuarios where id=p_id;
  delete from auth.users where id=p_id;

  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
    values(alvo.restaurante_id,auth.uid(),'usuarios','EXCLUIR_USUARIO',
      jsonb_build_object('id',p_id,'perfil',alvo.perfil,'justificativa',trim(p_justificativa)));
exception when foreign_key_violation then
  raise exception using errcode='23503', message='Esta conta tem histórico vinculado. Use Desativar para preservar os registros.';
end $$;

revoke all on function public.plataforma_excluir_usuario(uuid,text,text) from public,anon;
grant execute on function public.plataforma_excluir_usuario(uuid,text,text) to authenticated;
