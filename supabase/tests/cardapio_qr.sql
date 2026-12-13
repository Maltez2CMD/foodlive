begin;
insert into public.restaurantes(id,nome,slug) values
 ('b2000000-0000-0000-0000-000000000001','QR A','qr-teste-a'),
 ('b2000000-0000-0000-0000-000000000002','QR B','qr-teste-b');
insert into auth.users(id,email)
select ('b1000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'qr-'||n||'@teste.interno'
from generate_series(1,14) n;
insert into public.usuarios(id,restaurante_id,nome,login,perfil,exigir_troca_senha) values
 ('b1000000-0000-0000-0000-000000000001','b2000000-0000-0000-0000-000000000001','Proprietário A','dono','PROPRIETARIO',false),
 ('b1000000-0000-0000-0000-000000000002','b2000000-0000-0000-0000-000000000002','Proprietário B','dono','PROPRIETARIO',false),
 ('b1000000-0000-0000-0000-000000000003','b2000000-0000-0000-0000-000000000001','Garçom A','garcom','GARCOM',false),
 ('b1000000-0000-0000-0000-000000000004',null,'Admin','admin-qr','SUPER_ADMIN',false);
insert into public.usuarios(id,restaurante_id,nome,login,perfil)
select ('b1000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,
 'b2000000-0000-0000-0000-000000000001','Equipe '||n,'equipe-'||n,'GARCOM' from generate_series(5,13) n;
insert into public.usuarios(id,restaurante_id,nome,login,perfil,ativo) values
 ('b1000000-0000-0000-0000-000000000014','b2000000-0000-0000-0000-000000000001','Reserva','reserva','GARCOM',false);
update public.usuarios set exigir_troca_senha=false where restaurante_id in ('b2000000-0000-0000-0000-000000000001','b2000000-0000-0000-0000-000000000002');
insert into public.mesas(id,restaurante_id,nome,qr_token,qr_vaga) values
 ('b4000000-0000-0000-0000-000000000001','b2000000-0000-0000-0000-000000000001','Mesa A','b7000000-0000-0000-0000-000000000001',1),
 ('b4000000-0000-0000-0000-000000000002','b2000000-0000-0000-0000-000000000002','Mesa B','b7000000-0000-0000-0000-000000000002',1);
insert into public.setores(id,restaurante_id,nome) values
 ('b3000000-0000-0000-0000-000000000001','b2000000-0000-0000-0000-000000000001','Bar'),
 ('b3000000-0000-0000-0000-000000000002','b2000000-0000-0000-0000-000000000002','Bar');
insert into public.categorias(id,restaurante_id,nome) values
 ('b5000000-0000-0000-0000-000000000001','b2000000-0000-0000-0000-000000000001','Bebidas A'),
 ('b5000000-0000-0000-0000-000000000002','b2000000-0000-0000-0000-000000000002','Bebidas B');
insert into public.produtos(id,restaurante_id,categoria_id,setor_id,nome,preco,direto_na_conta) values
 ('b6000000-0000-0000-0000-000000000001','b2000000-0000-0000-0000-000000000001','b5000000-0000-0000-0000-000000000001','b3000000-0000-0000-0000-000000000001','Suco A',5,true),
 ('b6000000-0000-0000-0000-000000000002','b2000000-0000-0000-0000-000000000002','b5000000-0000-0000-0000-000000000002','b3000000-0000-0000-0000-000000000002','Suco B',9,true);

do $$
declare
  ra constant uuid:='b2000000-0000-0000-0000-000000000001';
  rb constant uuid:='b2000000-0000-0000-0000-000000000002';
  mesa_a constant uuid:='b4000000-0000-0000-0000-000000000001';
  mesa_b constant uuid:='b4000000-0000-0000-0000-000000000002';
  token_a constant uuid:='b7000000-0000-0000-0000-000000000001';
  token_b constant uuid:='b7000000-0000-0000-0000-000000000002';
  cliente_a uuid:=gen_random_uuid(); cliente_b uuid:=gen_random_uuid();
  pedido_a uuid:=gen_random_uuid(); pedido_b uuid:=gen_random_uuid(); pedido_expirado uuid:=gen_random_uuid();
  atendimento uuid; sessao uuid; cartao jsonb; chamada_em timestamptz;
  itens constant jsonb:='[{"produto_id":"b6000000-0000-0000-0000-000000000001","preco":5,"quantidade":1,"observacoes":"Sem gelo","adicionais":[]}]';
begin
  if (select funcionarios_ativos from public.restaurantes where id=ra)<>10 then raise exception 'Proprietário ocupou uma vaga'; end if;
  begin
    update public.usuarios set ativo=true where id='b1000000-0000-0000-0000-000000000014';
    raise exception 'Décima primeira vaga aceita';
  exception when raise_exception then
    if sqlerrm not like '%vagas%' then raise; end if;
  end;
  update public.usuarios set ativo=false where id='b1000000-0000-0000-0000-000000000013';
  update public.usuarios set ativo=true where id='b1000000-0000-0000-0000-000000000014';
  if (select funcionarios_ativos from public.restaurantes where id=ra)<>10 then raise exception 'Vaga não liberada'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000004',true);
  perform set_config('request.jwt.claims','{"aal":"aal2"}',true);
  perform public.plataforma_alterar_plano(rb,'CARDAPIO_QR');
  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000002',true);
  begin
    perform public.abrir_atendimento(mesa_b);
    raise exception 'Plano básico abriu comanda';
  exception when raise_exception then
    if sqlerrm not like '%requer o plano%' and sqlerrm not like 'Somente o garçom%' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000003',true);
  atendimento:=public.abrir_atendimento(mesa_a);
  reset role;
  update public.atendimentos set garcom_responsavel_id=null where id=atendimento;
  set local role anon;
  perform set_config('request.jwt.claim.sub','',true);
  cartao:=public.qr_cardapio(token_a);
  if cartao->>'restaurante' is distinct from 'QR A' or jsonb_array_length(cartao->'produtos') is distinct from 1
    or cartao->'produtos'->0->>'nome' is distinct from 'Suco A'
    or cartao ?| array['restaurante_id','garcom','pagamentos','comanda'] then raise exception 'Cardápio expôs dados de outro contexto'; end if;
  if public.qr_cardapio(token_b)->>'plano' is distinct from 'CARDAPIO_QR'
    or public.qr_cardapio(token_b)->'produtos'->0->>'nome' is distinct from 'Suco B'
    or public.qr_mesa_estado(token_b)->>'sessao' is not null then raise exception 'Cardápio básico incorreto'; end if;
  sessao:=(cartao->>'sessao')::uuid;
  if not public.qr_chamar(token_a) or public.qr_chamar(token_a) then raise exception 'Chamadas duplicadas'; end if;
  begin
    perform public.qr_chamar(token_b);
    raise exception 'Plano básico chamou garçom';
  exception when raise_exception then
    if sqlerrm<>'Chamada indisponível' then raise; end if;
  end;
  begin
    perform public.qr_enviar(token_a,sessao,cliente_a,gen_random_uuid(),
      jsonb_set(itens,'{0,produto_id}',to_jsonb('b6000000-0000-0000-0000-000000000002'::text)));
    raise exception 'Pedido com produto de outro restaurante aceito';
  exception when raise_exception then
    if sqlerrm<>'Produto indisponível' then raise; end if;
  end;
  begin
    perform public.qr_enviar(token_a,sessao,cliente_a,gen_random_uuid(),jsonb_set(itens,'{0,preco}','4'));
    raise exception 'Preço obsoleto aceito';
  exception when raise_exception then
    if sqlerrm not like 'Preço atualizado%' then raise; end if;
  end;
  perform public.qr_enviar(token_a,sessao,cliente_a,pedido_a,itens);
  perform public.qr_enviar(token_a,sessao,cliente_a,pedido_a,itens);
  if jsonb_array_length(public.qr_status(token_a,cliente_a))<>1 or public.qr_status(token_a,cliente_b)<>'[]'::jsonb
    or public.qr_status(token_b,cliente_a)<>'[]'::jsonb then raise exception 'Status público sem isolamento'; end if;
  perform public.qr_enviar(token_a,sessao,cliente_b,pedido_b,itens);
  perform public.qr_enviar(token_a,sessao,cliente_b,pedido_expirado,itens);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000002',true);
  if (public.qr_fila()->'pedidos')<>'[]'::jsonb then raise exception 'Fila exposta a outro restaurante'; end if;
  if public.qr_decisao_estado(pedido_a) is not null then raise exception 'Estado QR exposto a outro restaurante'; end if;
  begin
    perform public.qr_decidir(pedido_a,true);
    raise exception 'Outro restaurante aprovou solicitação';
  exception when raise_exception then
    if sqlerrm<>'Solicitação indisponível' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000003',true);
  if exists(select 1 from public.pedidos where id in (pedido_a,pedido_b)) then raise exception 'Pedido gravado antes de aprovação'; end if;
  if jsonb_array_length(public.qr_fila()->'pedidos')<>0 or jsonb_array_length(public.qr_fila()->'chamadas')<>1 then
    raise exception 'Fila do garçom incompleta';
  end if;
  chamada_em:=(public.qr_fila()->'chamadas'->0->>'criado_em')::timestamptz;
  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000001',true);
  begin
    perform public.qr_aceitar_chamada(mesa_a,chamada_em);
    raise exception 'Proprietário aceitou chamado';
  exception when raise_exception then
    if sqlerrm<>'Somente o garçom pode aceitar chamados' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000003',true);
  if public.qr_aceitar_chamada(mesa_a,chamada_em) is distinct from atendimento then raise exception 'Chamado não reaproveitou a comanda aberta'; end if;
  if not exists(select 1 from public.atendimentos where id=atendimento and garcom_responsavel_id=auth.uid())
    or jsonb_array_length(public.qr_fila()->'pedidos')<>3 then raise exception 'Garçom não assumiu a comanda e seus pedidos'; end if;
  if public.qr_decisao_estado(pedido_a) is distinct from 'PENDENTE' then raise exception 'Consulta QR não encontrou pedido pendente'; end if;
  if jsonb_array_length(public.qr_fila()->'chamadas')<>0 then raise exception 'Chamada atendida ainda visível'; end if;
  reset role;
  update public.produtos set disponivel=false where id='b6000000-0000-0000-0000-000000000001';
  set local role authenticated;
  begin
    perform public.qr_decidir(pedido_a,true);
    raise exception 'Produto desativado foi aprovado';
  exception when raise_exception then
    if sqlerrm<>'Produto indisponível' then raise; end if;
  end;
  reset role;
  update public.produtos set disponivel=true where id='b6000000-0000-0000-0000-000000000001';
  set local role authenticated;
  perform public.qr_decidir(pedido_a,true);
  perform public.qr_decidir(pedido_a,true);
  if public.qr_decisao_estado(pedido_a) is distinct from 'ACEITA' then raise exception 'Consulta QR não encontrou o aceite confirmado'; end if;
  perform public.qr_decidir(pedido_b,true);
  perform public.enviar_pedido(gen_random_uuid(),atendimento,jsonb_set(itens,'{0,id}',to_jsonb(gen_random_uuid())));
  if (select count(*) from public.pedidos where atendimento_id=atendimento and origem='QR')<>2
    or (select count(*) from public.pedido_itens where pedido_id in (pedido_a,pedido_b))<>2 then raise exception 'Pedido QR duplicado'; end if;
  perform public.operar_comanda(atendimento,'SOLICITAR');
  begin
    perform public.qr_enviar(token_a,sessao,cliente_a,gen_random_uuid(),itens);
    raise exception 'Pedido aceito durante pagamento';
  exception when raise_exception then
    if sqlerrm<>'Esta mesa não está recebendo pedidos' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000001',true);
  perform public.operar_caixa(gen_random_uuid(),'ABRIR','{"valor":0}');
  perform public.receber_e_fechar_comanda(gen_random_uuid(),atendimento,15,'PIX',null);
  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000003',true);
  perform public.abrir_atendimento(mesa_a);
  if exists(select 1 from jsonb_array_elements(public.qr_fila()->'pedidos') q where q->>'id'=pedido_expirado::text)
    or not exists(select 1 from jsonb_array_elements(public.qr_status(token_a,cliente_b)) q where q->>'situacao'='EXPIRADA')
    then raise exception 'Solicitação antiga reapareceu no novo atendimento'; end if;
  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000004',true);
  perform public.plataforma_alterar_plano(ra,'CARDAPIO_QR');
  if public.qr_cardapio(token_a)->>'plano' is distinct from 'CARDAPIO_QR' then raise exception 'QR mudou com o plano'; end if;
  reset role;
  insert into public.mesas(restaurante_id,nome) select ra,'Limite QR '||n from generate_series(1,10) n;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000001',true);
  declare extra uuid; ultima uuid;
  begin
    for extra in select id from public.mesas where restaurante_id=ra and nome like 'Limite QR %' and nome<>'Limite QR 10' loop
      perform public.qr_configurar_mesa(extra,true);
    end loop;
    select id into ultima from public.mesas where restaurante_id=ra and nome='Limite QR 10';
    begin
      perform public.qr_configurar_mesa(ultima,true);
      raise exception 'Décimo primeiro QR aceito';
    exception when raise_exception then
      if sqlerrm<>'O restaurante já utiliza os dez QRs' then raise; end if;
    end;
    perform public.qr_configurar_mesa(mesa_a,false);
    if public.qr_cardapio(token_a) is not null then raise exception 'QR desativado abriu cardápio'; end if;
    perform public.qr_configurar_mesa(ultima,true);
  end;
end $$;
rollback;
