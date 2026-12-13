begin;
insert into auth.users(id,email) values
 ('a1000000-0000-0000-0000-000000000001','garcom@fluxo-teste.interno'),
 ('a1000000-0000-0000-0000-000000000002','cozinha@fluxo-teste.interno'),
 ('a1000000-0000-0000-0000-000000000003','balcao@fluxo-teste.interno'),
 ('a1000000-0000-0000-0000-000000000004','bar@fluxo-teste.interno'),
 ('a1000000-0000-0000-0000-000000000005','garcom@outra-fluxo-teste.interno'),
 ('a1000000-0000-0000-0000-000000000006','gerente@fluxo-teste.interno'),
 ('a1000000-0000-0000-0000-000000000007','outro-garcom@fluxo-teste.interno'),
 ('a1000000-0000-0000-0000-000000000008','proprietario@fluxo-teste.interno');
insert into public.restaurantes(id,nome,slug) values
 ('a2000000-0000-0000-0000-000000000001','Fluxo de teste','fluxo-teste-operacao'),
 ('a2000000-0000-0000-0000-000000000002','Outro restaurante','fluxo-teste-outra');
insert into public.usuarios(id,restaurante_id,nome,login,perfil) values
 ('a1000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','Garçom','garcom','GARCOM'),
 ('a1000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','Cozinha','cozinha','COZINHA'),
 ('a1000000-0000-0000-0000-000000000003','a2000000-0000-0000-0000-000000000001','Balcão','balcao','BALCAO'),
 ('a1000000-0000-0000-0000-000000000004','a2000000-0000-0000-0000-000000000001','Bar','bar','BAR'),
 ('a1000000-0000-0000-0000-000000000005','a2000000-0000-0000-0000-000000000002','Garçom','garcom','GARCOM'),
 ('a1000000-0000-0000-0000-000000000006','a2000000-0000-0000-0000-000000000001','Gerente','gerente','GERENTE'),
 ('a1000000-0000-0000-0000-000000000007','a2000000-0000-0000-0000-000000000001','Outro garçom','outro','GARCOM'),
 ('a1000000-0000-0000-0000-000000000008','a2000000-0000-0000-0000-000000000001','Proprietário','proprietario','PROPRIETARIO');
insert into public.setores(id,restaurante_id,nome) values
 ('a3000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','Cozinha'),
 ('a3000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','Bar');
insert into public.usuarios_setores values
 ('a2000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000002','a3000000-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000004','a3000000-0000-0000-0000-000000000002');
insert into public.mesas(id,restaurante_id,nome) values ('a4000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','Mesa 1');
insert into public.categorias(id,restaurante_id,nome) values ('a5000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','Pratos');
insert into public.produtos(id,restaurante_id,categoria_id,setor_id,nome,descricao,preco)
values ('a6000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a5000000-0000-0000-0000-000000000001','a3000000-0000-0000-0000-000000000001','Prato','Descrição original',20);
insert into public.produtos(id,restaurante_id,categoria_id,setor_id,nome,preco,direto_na_conta)
values ('a6000000-0000-0000-0000-000000000002','a2000000-0000-0000-0000-000000000001','a5000000-0000-0000-0000-000000000001','a3000000-0000-0000-0000-000000000002','Pepsi',5,true);
update public.usuarios set exigir_troca_senha=false where restaurante_id in ('a2000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000002');
set local role authenticated;
do $$
declare
  mesa uuid:='a4000000-0000-0000-0000-000000000001';
  pid uuid:='a7000000-0000-0000-0000-000000000001';
  iid uuid:='a8000000-0000-0000-0000-000000000001';
  garcom text:='a1000000-0000-0000-0000-000000000001';
  itens jsonb:='[{"id":"a8000000-0000-0000-0000-000000000001","produto_id":"a6000000-0000-0000-0000-000000000001","preco":20,"quantidade":1,"adicionais":[]}]';
  atendimento uuid;
  gerente text:='a1000000-0000-0000-0000-000000000006';
  bebida uuid:='a8000000-0000-0000-0000-000000000002';
  caixa text:='a1000000-0000-0000-0000-000000000003';
  outro text:='a1000000-0000-0000-0000-000000000007';
  proprietario text:='a1000000-0000-0000-0000-000000000008';
  via uuid:=gen_random_uuid();
  resumo jsonb;
  turno uuid:='a9000000-0000-0000-0000-000000000001';
  proximo uuid;
  passagem jsonb;
begin
  perform set_config('request.jwt.claim.sub',garcom,true);
  atendimento:=public.abrir_atendimento(mesa);
  if public.abrir_atendimento(mesa) is distinct from atendimento then raise exception 'Mais de um atendimento ativo'; end if;
  begin
    perform public.enviar_pedido(pid,atendimento,jsonb_set(itens,'{0,preco}','19'));
    raise exception 'Teste aceitou preço desatualizado';
  exception when raise_exception then
    if sqlerrm not like 'Preço atualizado%' then raise; end if;
  end;
  perform public.enviar_pedido(pid,atendimento,itens);
  perform public.enviar_pedido(pid,atendimento,itens);
  if (select count(*) from public.pedido_itens where pedido_id=pid)<>1 then raise exception 'Duplicidade ou ausência de item'; end if;
  if (select descricao from public.pedido_itens where id=iid) is distinct from 'Descrição original' then raise exception 'Descrição não preservada'; end if;
  begin
    perform public.encerrar_atendimento(atendimento);
    raise exception 'Teste encerrou mesa com pendências';
  exception when raise_exception then
    if sqlerrm<>'Somente o caixa, o balcão ou o proprietário pode encerrar a mesa' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub','a1000000-0000-0000-0000-000000000004',true);
  if exists(select 1 from public.pedido_itens where id=iid) then raise exception 'Bar enxerga item da Cozinha'; end if;
  begin
    perform public.movimentar_item(iid,'PREPARANDO');
    raise exception 'Teste deixou setor indevido iniciar preparo';
  exception when raise_exception then
    if sqlerrm<>'Ação indisponível para este perfil' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub','a1000000-0000-0000-0000-000000000005',true);
  if exists(select 1 from public.pedidos where id=pid) then raise exception 'Outro restaurante enxerga pedido'; end if;
  perform set_config('request.jwt.claim.sub',outro,true);
  begin
    perform public.abrir_atendimento(mesa);
    raise exception 'Garçom assumiu mesa alheia';
  exception when raise_exception then
    if sqlerrm<>'Mesa em atendimento por outra pessoa' then raise; end if;
  end;
  begin
    perform public.enviar_pedido(gen_random_uuid(),atendimento,itens);
    raise exception 'Garçom adicionou itens em comanda alheia';
  exception when raise_exception then
    if sqlerrm<>'Comanda indisponível' then raise; end if;
  end;
  begin
    perform public.operar_comanda(atendimento,'SOLICITAR');
    raise exception 'Garçom solicitou fechamento da comanda alheia';
  exception when raise_exception then
    if sqlerrm<>'Comanda indisponível' then raise; end if;
  end;
  if exists(select 1 from public.pedidos where id=pid)
    or exists(select 1 from public.pedido_itens where id=iid) then
    raise exception 'Garçom da mesma empresa enxerga o pedido de outro';
  end if;
  begin
    perform public.movimentar_item(iid,'ENTREGUE');
    raise exception 'Teste permitiu entrega por outro garçom';
  exception when raise_exception then
    if sqlerrm<>'Item indisponível' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub','a1000000-0000-0000-0000-000000000002',true);
  if not exists(select 1 from public.pedido_itens where id=iid) then raise exception 'Cozinha não visualiza seu setor'; end if;
  perform set_config('request.jwt.claim.sub',gerente,true);
  perform public.transferir_responsavel(atendimento,outro::uuid,'Troca de turno');
  perform set_config('request.jwt.claim.sub',outro,true);
  perform public.operar_comanda(atendimento,'SOLICITAR');
  perform set_config('request.jwt.claim.sub',gerente,true);
  perform public.operar_comanda(atendimento,'REABRIR');
  perform set_config('request.jwt.claim.sub',caixa,true);
  begin
    perform public.encerrar_atendimento(atendimento);
    raise exception 'Teste deixou encerrar com itens pendentes';
  exception when raise_exception then
    if sqlerrm<>'Há itens pendentes neste atendimento' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub','a1000000-0000-0000-0000-000000000002',true);
  perform public.movimentar_item(iid,'PREPARANDO');
  if (select status from public.pedido_itens where id=iid) is distinct from 'PREPARANDO'
    then raise exception 'O pedido não avançou para preparo'; end if;
  perform set_config('request.jwt.claim.sub',caixa,true);
  if not exists(select 1 from public.pedido_itens where id=iid and status='PREPARANDO') then
    raise exception 'Balcão não enxerga item para liberar';
  end if;
  perform public.movimentar_item(iid,'PRONTO');
  perform set_config('request.jwt.claim.sub',gerente,true);
  begin
    perform public.movimentar_item(iid,'RETIRADA',garcom::text);
    raise exception 'Teste permitiu atribuir retirada no balcão';
  exception when raise_exception then
    if sqlerrm<>'Ação indisponível para este item' then raise; end if;
  end;
  begin
    perform public.movimentar_item(iid,'ENTREGUE');
    raise exception 'Teste permitiu que o gerente confirmasse a entrega de outro usuário';
  exception when raise_exception then
    if sqlerrm<>'Somente o responsável pela comanda pode confirmar a entrega' then raise; end if;
  end;
  begin
    perform public.movimentar_pedido(pid,'ENTREGUE');
    raise exception 'Teste permitiu que o gerente entregasse o pedido de outro usuário';
  exception when raise_exception then
    if sqlerrm<>'Pedido indisponível' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub',garcom,true);
  begin
    perform public.movimentar_pedido(pid,'ENTREGUE');
    raise exception 'Teste permitiu entrega pelo responsável anterior';
  exception when raise_exception then
    if sqlerrm<>'Pedido indisponível' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub',outro,true);
  if not exists(select 1 from public.pedido_itens where id=iid) then raise exception 'Novo responsável não lê o pedido transferido'; end if;
  if not exists(select 1 from public.notificacoes where item_id=iid and tipo='PRONTO') then raise exception 'Notificação ausente'; end if;
  perform public.movimentar_pedido(pid,'ENTREGUE');
  if not exists(select 1 from public.entregas where item_id=iid and entregue_por=auth.uid() and retirado_em is null)
    then raise exception 'Entrega direta do garçom não registrada'; end if;
  if (select status from public.pedidos_status where id=pid) is distinct from 'FINALIZADO' then raise exception 'Status geral incorreto'; end if;
  perform set_config('request.jwt.claim.sub',gerente,true);
  if not exists(select 1 from public.vendas_itens where item_id=iid and valor=20 and quantidade=1)
    then raise exception 'Valor da venda não registrado'; end if;
  if not exists(
    select 1 from public.vendas_itens v
    cross join lateral public.resumo_vendas_diarias(v.restaurante_id,v.data_local,v.data_local) d
    where v.item_id=iid and d.pedidos>=1 and d.total>=20
  ) then raise exception 'Resumo diário não inclui o item entregue'; end if;
  perform set_config('request.jwt.claim.sub',caixa,true);
  begin
    perform public.encerrar_atendimento(atendimento);
    raise exception 'Teste permitiu fechar com saldo';
  exception when raise_exception then
    if sqlerrm<>'Registre o saldo pendente antes de encerrar a mesa' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub',proprietario,true);
  perform public.operar_caixa('a9000000-0000-0000-0000-000000000001','ABRIR','{"valor":20}');
  perform set_config('request.jwt.claim.sub',caixa,true);
  perform public.receber_comanda('a9100000-0000-0000-0000-000000000001',atendimento,10,'PIX');
  perform public.receber_comanda('a9100000-0000-0000-0000-000000000001',atendimento,10,'PIX');
  if (select sum(valor) from public.pagamentos_comanda where atendimento_id=atendimento) is distinct from 10
    then raise exception 'Pagamento duplicado'; end if;
  begin
    perform public.receber_comanda('a9100000-0000-0000-0000-000000000003',atendimento,11,'DINHEIRO');
    raise exception 'Teste permitiu pagamento maior que o saldo';
  exception when raise_exception then
    if sqlerrm<>'O pagamento excede o saldo da comanda' then raise; end if;
  end;
  begin
    perform public.receber_e_fechar_comanda(gen_random_uuid(),atendimento,9,'DINHEIRO',20);
    raise exception 'Teste encerrou a comanda sem quitar o saldo';
  exception when raise_exception then
    if sqlerrm<>'Registre o saldo pendente antes de encerrar a mesa' then raise; end if;
  end;
  if (select sum(valor) from public.pagamentos_comanda where atendimento_id=atendimento) is distinct from 10
    then raise exception 'Tentativa de fechamento gravou pagamento parcial'; end if;
  perform set_config('request.jwt.claim.sub',proprietario,true);
  perform public.receber_e_fechar_comanda('a9100000-0000-0000-0000-000000000002',atendimento,10,'DINHEIRO',20);
  perform public.receber_e_fechar_comanda('a9100000-0000-0000-0000-000000000002',atendimento,10,'DINHEIRO',20);
  if not exists(select 1 from public.atendimentos where id=atendimento and encerrado_em is not null)
    then raise exception 'Quitação não encerrou a comanda'; end if;
  perform set_config('request.jwt.claim.sub',gerente,true);
  select public.resumo_financeiro_restaurante(restaurante_id,current_date-1,current_date+1)
    into resumo from public.identidade();
  if (resumo->>'ticket_medio')::numeric is distinct from 20 or jsonb_array_length(resumo->'formas') is distinct from 2 then
    raise exception 'Relatório de ticket e formas de pagamento incorreto';
  end if;
  perform set_config('request.jwt.claim.sub',proprietario,true);
  if public.registrar_impressao(via,atendimento) then raise exception 'Primeira impressão marcada como segunda via'; end if;
  perform public.registrar_impressao(via,atendimento,true);
  if public.registrar_impressao(gen_random_uuid(),atendimento) then raise exception 'Falha local contou como via impressa'; end if;
  if not public.registrar_impressao(gen_random_uuid(),atendimento) then raise exception 'Segunda solicitação não identificada'; end if;
  perform set_config('request.jwt.claim.sub',garcom,true);
  if public.enviar_pedido(pid,atendimento,itens) is distinct from pid then raise exception 'Reenvio idempotente após encerramento falhou'; end if;
  atendimento:=public.abrir_atendimento(mesa);
  perform public.enviar_pedido('a7000000-0000-0000-0000-000000000002',atendimento,
    '[{"id":"a8000000-0000-0000-0000-000000000002","produto_id":"a6000000-0000-0000-0000-000000000002","preco":5,"quantidade":2,"adicionais":[]}]');
  if not exists(select 1 from public.pedido_itens where id=bebida and status='ENTREGUE' and direto_na_conta)
    or exists(select 1 from public.entregas where item_id=bebida)
    then raise exception 'Bebida deveria ir direto à conta sem registrar entrega'; end if;
  perform set_config('request.jwt.claim.sub',gerente,true);
  if not exists(select 1 from public.vendas_itens where item_id=bebida and valor=10 and cancelado_em is null)
    then raise exception 'Valor da bebida não lançado na conta'; end if;
  if exists(select 1 from public.notificacoes where item_id=bebida and tipo='NOVO')
    then raise exception 'Bebida enviada indevidamente à produção'; end if;
  perform public.operar_item_comanda(bebida,'CANCELAR','Item lançado por engano');
  if not exists(select 1 from public.vendas_itens where item_id=bebida and valor=10 and cancelado_em is not null)
    then raise exception 'Cancelamento da bebida não registrado'; end if;
  perform set_config('request.jwt.claim.sub',caixa,true);
  perform public.operar_comanda(atendimento,'CANCELAR_COMANDA',jsonb_build_object('motivo','Pedido removido a pedido do cliente'));
  if not exists(select 1 from public.atendimentos where id=atendimento and cancelado_em is not null and encerrado_em is not null) then
    raise exception 'Cancelamento da comanda não foi registrado';
  end if;
  perform set_config('request.jwt.claim.sub',garcom,true);
  atendimento:=public.abrir_atendimento(mesa);
  perform public.enviar_pedido(gen_random_uuid(),atendimento,jsonb_set(itens,'{0,id}',to_jsonb(gen_random_uuid())));
  perform set_config('request.jwt.claim.sub',caixa,true);
  if not (public.pendencias_fechamento_caixa()->0 @> jsonb_build_object('comanda_id',atendimento,'em_producao',true)) then
    raise exception 'Mesa com produção pendente ficou fora do fechamento';
  end if;
  passagem:=jsonb_build_object('valor',20,'motivo','Troca de equipe no meio do atendimento',
    'fundo_proximo_turno',10,'comandas_conferidas',jsonb_build_array(atendimento));
  begin
    perform public.operar_caixa(turno,'FECHAR',passagem);
    raise exception 'Balcão fechou turno com comanda aberta';
  exception when raise_exception then
    if sqlerrm not like 'Há comandas abertas.%' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub',gerente,true);
  begin
    perform public.operar_caixa(turno,'FECHAR',passagem||'{"comandas_conferidas":[]}'::jsonb);
    raise exception 'Gerente fechou turno com uma lista desatualizada';
  exception when raise_exception then
    if sqlerrm not like 'As comandas pendentes mudaram.%' then raise; end if;
  end;
  perform public.operar_caixa(turno,'FECHAR',passagem);
  perform public.operar_caixa(turno,'FECHAR',passagem);
  select (passagem_turno->>'proximo_caixa_id')::uuid into proximo from public.caixas
    where id=turno and fechado_em is not null and fechado_por=auth.uid()
      and passagem_turno->'mesas'->0->>'comanda_id'=atendimento::text;
  if proximo is null or not exists(select 1 from public.caixas where id=proximo and fechado_em is null and abertura=10)
    or not exists(select 1 from public.atendimentos where id=atendimento and encerrado_em is null) then
    raise exception 'Passagem não abriu o sucessor ou perdeu a comanda';
  end if;
end $$;
rollback;
