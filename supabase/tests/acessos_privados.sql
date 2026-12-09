begin;
do $$
begin
  if has_function_privilege('anon','public.salvar_perfil_privado(uuid,uuid,text,public.perfil,boolean,uuid[],text,boolean)','EXECUTE') then
    raise exception 'Visitante tem acesso ao gerenciamento privado';
  end if;
  if has_function_privilege('authenticated','public.editar_funcionario_setores(uuid,text,public.perfil,boolean,uuid[])','EXECUTE')
     or has_function_privilege('authenticated','public.autocadastrar(text,text,text,text,text)','EXECUTE')
     or has_function_privilege('authenticated','public.autorizar_redefinicao(uuid)','EXECUTE') then
    raise exception 'Um caminho antigo de provisionamento continua liberado';
  end if;
  if exists(select 1 from pg_trigger where tgrelid='auth.users'::regclass
    and tgname='gastroflow_confirmar_cadastro' and tgenabled in ('O','A')) then
    raise exception 'Autocadastro de restaurante continua habilitado';
  end if;
end $$;

set local role authenticated;
do $$
begin
  begin
    perform public.salvar_perfil_privado(null,null,'Teste','GARCOM',true,'{}');
    raise exception 'Teste permitiu alterar perfil sem identidade Super-admin';
  exception when raise_exception then
    if sqlerrm<>'Sessão inválida' then raise; end if;
  end;
  begin
    perform public.autorizar_senha_privada(null);
    raise exception 'Teste permitiu redefinir senha sem identidade Super-admin';
  exception when raise_exception then
    if sqlerrm<>'Conta indisponível para redefinição' then raise; end if;
  end;
end $$;
rollback;
