begin;

insert into auth.users(id,email,email_confirmed_at) values
  ('fa000000-0000-0000-0000-000000000001','gestor-teste@plataforma.interno',now()),
  ('fa000000-0000-0000-0000-000000000002','novo@gestao-contas-teste.interno',now()),
  ('fa000000-0000-0000-0000-000000000003','historico@gestao-contas-teste.interno',now()),
  ('fa000000-0000-0000-0000-000000000004','proprietario-contas@example.com',now());
insert into public.restaurantes(id,nome,slug)
  values ('fa100000-0000-0000-0000-000000000001','Teste de contas','gestao-contas-teste');
insert into public.usuarios(id,nome,login,perfil) values
  ('fa000000-0000-0000-0000-000000000001','Admin de teste','gestor-teste','SUPER_ADMIN');
insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
  values ('fa100000-0000-0000-0000-000000000001','fa000000-0000-0000-0000-000000000003','usuarios','TESTE','{}');

set local role authenticated;
do $$
declare
  gestor constant uuid := 'fa000000-0000-0000-0000-000000000001';
  novo constant uuid := 'fa000000-0000-0000-0000-000000000002';
  historico constant uuid := 'fa000000-0000-0000-0000-000000000003';
  dono constant uuid := 'fa000000-0000-0000-0000-000000000004';
  restaurante constant uuid := 'fa100000-0000-0000-0000-000000000001';
begin
  perform set_config('request.jwt.claim.sub',gestor::text,true);
  perform set_config('request.jwt.claims','{"aal":"aal1"}',true);
  if public.estado_acesso()<>'MFA_OBRIGATORIO' or exists(select 1 from public.identidade()) then
    raise exception 'Superadmin sem MFA teve acesso';
  end if;
  begin
    perform public.criar_restaurante('Sem MFA','sem-mfa');
    raise exception 'Operação administrativa aceitou AAL1';
  exception when raise_exception then
    if sqlerrm<>'Sem permissão' then raise; end if;
  end;
  perform set_config('request.jwt.claims','{"aal":"aal2"}',true);
  for tentativa in 1..30 loop
    if not public.limitar_provisionamento() then raise exception 'Bloqueio antes do limite'; end if;
  end loop;
  if public.limitar_provisionamento() then raise exception 'Limite de provisionamento excedido'; end if;
  perform public.registrar_proprietario(dono,restaurante,'Titular de teste','proprietario-contas@example.com');
  perform public.salvar_perfil_privado(restaurante,novo,'Novo garçom','GARCOM',true,'{}'::uuid[],'novo');
  perform public.salvar_perfil_privado(restaurante,historico,'Garçom com histórico','GARCOM',true,'{}'::uuid[],'historico');

  perform set_config('request.jwt.claim.sub',dono::text,true);
  perform public.salvar_perfil_privado(restaurante,novo,'Novo garçom','GARCOM',false,'{}'::uuid[],null);
  perform set_config('request.jwt.claim.sub',novo::text,true);
  if exists(select 1 from public.identidade()) or public.estado_acesso()<>'INATIVO' then
    raise exception 'Sessão de funcionário desativado manteve acesso';
  end if;
  perform set_config('request.jwt.claim.sub',dono::text,true);
  begin
    perform public.plataforma_excluir_usuario(novo,'novo','Teste de autorização');
    raise exception 'O proprietário conseguiu executar exclusão global';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',gestor::text,true);
  begin
    perform public.plataforma_excluir_usuario(novo,'outro','Teste de confirmação');
    raise exception 'A exclusão aceitou confirmação incorreta';
  exception when raise_exception then
    if sqlerrm<>'Digite o usuário exato para confirmar.' then raise; end if;
  end;
  begin
    perform public.plataforma_excluir_usuario(historico,'historico','Teste de histórico');
    raise exception 'A exclusão apagou uma conta com histórico';
  exception when foreign_key_violation then null;
  end;

  perform public.plataforma_excluir_usuario(novo,'novo','Conta sem histórico');
  if exists(select 1 from public.usuarios where id=novo) or not exists(
    select 1 from public.auditoria where acao='EXCLUIR_USUARIO' and registro->>'id'=novo::text
  ) then raise exception 'Falha na exclusão ou auditoria'; end if;
end $$;
reset role;

do $$ begin
  if exists(select 1 from auth.users where id='fa000000-0000-0000-0000-000000000002')
    or not exists(select 1 from public.usuarios where id='fa000000-0000-0000-0000-000000000003') then
    raise exception 'O Auth ou o histórico ficou inconsistente';
  end if;
end $$;
rollback;
