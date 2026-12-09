begin;
revoke execute on function public.autocadastrar(text,text,text,text,text) from authenticated;

create function public.autorizar_redefinicao(p_funcionario uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
  select restaurante_id into rid from public.identidade() where perfil='PROPRIETARIO';
  if rid is null or not exists(select 1 from public.usuarios where id=p_funcionario and restaurante_id=rid
    and perfil in ('GERENTE','GARCOM','COZINHA','BAR','BALCAO')) then
    raise exception 'Funcionário indisponível ou acesso negado';
  end if;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
  values(rid,auth.uid(),'usuarios','SOLICITAR_REDEFINICAO',jsonb_build_object('id',p_funcionario));
  return p_funcionario;
end $$;
revoke all on function public.autorizar_redefinicao(uuid) from public,anon;
grant execute on function public.autorizar_redefinicao(uuid) to authenticated;
commit;
