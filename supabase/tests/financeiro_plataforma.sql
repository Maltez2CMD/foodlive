begin;
-- Dados locais à transação. Rodar somente em homologação.
do $$
declare
  plataforma uuid:=gen_random_uuid(); dono uuid:=gen_random_uuid(); gerente uuid:=gen_random_uuid();
  empresa uuid; empregado uuid:=gen_random_uuid(); cobranca uuid; pagamento uuid; chave uuid:=gen_random_uuid();
  mes date:=date_trunc('month',current_date)::date; resultado record;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (plataforma,plataforma||'@teste.interno',now()),(dono,dono||'@example.org',now()),
    (gerente,'gerente@teste-'||plataforma||'.interno',now()),(empregado,'garcom@teste-'||plataforma||'.interno',now());
  insert into public.usuarios(id,nome,login,perfil) values(plataforma,'Admin teste',plataforma::text,'SUPER_ADMIN');
  perform set_config('request.jwt.claim.sub',plataforma::text,true);
  perform set_config('request.jwt.claims','{"aal":"aal2"}',true);
  empresa:=public.criar_restaurante('Homologação','teste-'||plataforma);
  perform public.registrar_proprietario(dono,empresa,'Dono teste',dono||'@example.org');
  perform public.plataforma_salvar_contrato(empresa,80,0,10,false,15,'PIX',mes,'Teste');
  cobranca:=public.plataforma_gerar_cobranca(empresa,mes);
  if public.plataforma_gerar_cobranca(empresa,mes)<>cobranca then raise exception 'Cobrança duplicada'; end if;
  pagamento:=public.plataforma_receber(cobranca,30,now(),'PIX',null,null,chave);
  if pagamento<>public.plataforma_receber(cobranca,30,now(),'PIX',null,null,chave) then raise exception 'Recebimento duplicado'; end if;
  select * into strict resultado from public.plataforma_cobrancas(empresa);
  if resultado.saldo<>40 or resultado.recebido<>30 then raise exception 'Saldo parcial incorreto'; end if;
  begin
    perform public.plataforma_receber(cobranca,41,now(),'PIX',null,null,gen_random_uuid());
    raise exception 'Sobrepagamento aceito';
  exception when raise_exception then if sqlerrm not like 'Valor, data%' then raise; end if; end;
  perform public.plataforma_estornar(pagamento,'Ajuste de teste',gen_random_uuid());
  select * into strict resultado from public.plataforma_cobrancas(empresa);
  if resultado.saldo<>70 then raise exception 'Estorno incorreto'; end if;
  if (public.plataforma_resumo(current_date,true)->>'pendente')::numeric is null
    or (public.plataforma_resumo(current_date,true)->>'pendente')::numeric<70 then
    raise exception 'O resumo global não inclui o saldo pendente';
  end if;
  perform set_config('request.jwt.claim.sub',dono::text,true);
  perform public.salvar_perfil_privado(empresa,gerente,'Gerente teste','GERENTE',true,'{}','gerente',true);
  perform set_config('request.jwt.claim.sub',gerente::text,true);
  if exists(select 1 from public.identidade()) then raise exception 'Senha inicial liberou operação'; end if;
  update auth.users set encrypted_password='hash-de-fixture' where id=gerente;
  perform public.salvar_perfil_privado(empresa,empregado,'Garçom teste','GARCOM',true,'{}','garcom',false);
  begin
    perform public.salvar_perfil_privado(empresa,gerente,'Gerente teste','GERENTE',true,'{}');
    raise exception 'Gerente editou gerente';
  exception when raise_exception then if sqlerrm not like 'Gerentes não podem%' then raise; end if; end;
  begin
    perform public.plataforma_resumo();
    raise exception 'Gerente acessou financeiro global';
  exception when raise_exception then if sqlerrm<>'Acesso exclusivo do Super-admin' then raise; end if; end;
  perform set_config('request.jwt.claim.sub',plataforma::text,true);
  perform public.plataforma_alterar_acesso(empresa,false,'Suspensão de teste');
  perform set_config('request.jwt.claim.sub',dono::text,true);
  if exists(select 1 from public.identidade()) then raise exception 'Sessão continuou ativa'; end if;
end $$;
rollback;
