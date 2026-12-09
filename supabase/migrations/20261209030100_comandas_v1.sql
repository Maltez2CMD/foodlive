alter table public.atendimentos
  add column garcom_responsavel_id uuid,
  add column cancelado_em timestamptz check (cancelado_em is null or encerrado_em is not null),
  add foreign key (restaurante_id,garcom_responsavel_id) references public.usuarios(restaurante_id,id);

-- Prefer the first recorded order. Recover historical ownership only when unambiguous.
update public.atendimentos a set garcom_responsavel_id=coalesce(
  (select p.garcom_id from public.pedidos p where p.restaurante_id=a.restaurante_id and p.atendimento_id=a.id
    order by p.criado_em,p.id limit 1),
  (select min(g.garcom_id::text)::uuid from public.atendimentos_garcons g
    where g.restaurante_id=a.restaurante_id and g.atendimento_id=a.id having count(*)=1)
);

create or replace function public.abrir_atendimento(p_mesa uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; a public.atendimentos%rowtype;
begin
  select restaurante_id,perfil into rid,papel from public.identidade()
    where perfil in ('GARCOM','GERENTE','PROPRIETARIO','BALCAO','CAIXA');
  perform 1 from public.mesas where restaurante_id=rid and id=p_mesa and ativo for update;
  if not found then raise exception 'Mesa indisponível'; end if;
  select * into a from public.atendimentos where restaurante_id=rid and mesa_id=p_mesa and encerrado_em is null;
  if found then
    if papel='GARCOM' and a.garcom_responsavel_id is distinct from auth.uid() then
      raise exception 'Mesa em atendimento por outra pessoa';
    end if;
    return a.id;
  end if;
  insert into public.atendimentos(restaurante_id,mesa_id,garcom_responsavel_id)
    values(rid,p_mesa,auth.uid()) returning * into a;
  insert into public.atendimentos_garcons values(rid,a.id,auth.uid());
  return a.id;
end $$;

create or replace function public.bloquear_pedido_em_pagamento() returns trigger
language plpgsql security definer set search_path='' as $$
declare a public.atendimentos%rowtype;
begin
  select * into a from public.atendimentos where id=new.atendimento_id and restaurante_id=new.restaurante_id for update;
  if not found or a.encerrado_em is not null then raise exception 'Comanda encerrada ou indisponível'; end if;
  if a.pagamento_solicitado_em is not null then raise exception 'Pagamento solicitado. Reabra a comanda antes de incluir pedidos'; end if;
  if public.perfil_do(a.restaurante_id)='GARCOM' and a.garcom_responsavel_id is distinct from auth.uid() then
    raise exception 'Comanda indisponível';
  end if;
  return new;
end $$;

create function public.transferir_responsavel(p_comanda uuid,p_garcom uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; a public.atendimentos%rowtype;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('PROPRIETARIO','GERENTE','BALCAO','CAIXA');
  if rid is null then raise exception 'Sem permissão para transferir a comanda'; end if;
  if coalesce(length(trim(p_motivo)),0) not between 2 and 240 then raise exception 'Informe o motivo da transferência'; end if;
  select * into a from public.atendimentos where restaurante_id=rid and id=p_comanda and encerrado_em is null for update;
  if not found then raise exception 'Comanda indisponível'; end if;
  perform 1 from public.usuarios where restaurante_id=rid and id=p_garcom and ativo and perfil='GARCOM' for share;
  if not found then raise exception 'Garçom indisponível'; end if;
  if a.garcom_responsavel_id=p_garcom then return; end if;
  update public.atendimentos set garcom_responsavel_id=p_garcom where id=a.id;
  insert into public.atendimentos_garcons values(rid,a.id,p_garcom) on conflict do nothing;
  perform public.registrar_evento_comanda(rid,a.id,'Responsável transferido',
    jsonb_build_object('anterior',a.garcom_responsavel_id,'novo',p_garcom,'descricao',trim(p_motivo)));
end $$;

revoke all on function public.transferir_responsavel(uuid,uuid,text) from public,anon;
grant execute on function public.transferir_responsavel(uuid,uuid,text) to authenticated;

create function public.garcons_para_transferencia() returns table(id uuid,nome text)
language sql stable security definer set search_path='' as $$
  select u.id,u.nome from public.identidade() i join public.usuarios u on u.restaurante_id=i.restaurante_id
  where i.perfil in ('PROPRIETARIO','GERENTE','BALCAO','CAIXA') and u.perfil='GARCOM' and u.ativo
  order by u.nome,u.id
$$;
revoke all on function public.garcons_para_transferencia() from public,anon;
grant execute on function public.garcons_para_transferencia() to authenticated;

create or replace function public.financeiro_do(rid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.identidade() where restaurante_id=rid and perfil in ('PROPRIETARIO','GERENTE','CAIXA','BALCAO'))
$$;

create or replace function public.planta_mesas(p_restaurante uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id,'nome',m.nome,'ativo',m.ativo,'capacidade',m.capacidade,'ambiente',m.ambiente,
    'comanda',a.id,'aberto_em',a.aberto_em,'pagamento_solicitado_em',a.pagamento_solicitado_em,
    'total',v.total,'pago',v.pago,'pedidos_ativos',q.total,'atendente',u.nome
  ) order by m.nome),'[]'::jsonb)
  from public.mesas m
  left join public.atendimentos a on (a.restaurante_id,a.mesa_id)=(m.restaurante_id,m.id) and a.encerrado_em is null
  left join lateral public.valores_comanda(m.restaurante_id,a.id) v on a.id is not null
  left join lateral (select count(distinct p.id) total from public.pedidos p join public.pedido_itens x
    on (x.restaurante_id,x.pedido_id)=(p.restaurante_id,p.id)
    where p.restaurante_id=m.restaurante_id and p.atendimento_id=a.id and x.status in ('NOVO','PREPARANDO','PRONTO')) q on true
  left join lateral (select us.nome from public.atendimentos_garcons ag join public.usuarios us
    on (us.restaurante_id,us.id)=(ag.restaurante_id,ag.garcom_id)
    where ag.restaurante_id=m.restaurante_id and ag.atendimento_id=a.id
    order by (us.id=a.garcom_responsavel_id) desc nulls last, us.nome limit 1) u on true
  where m.restaurante_id=p_restaurante and public.financeiro_do(p_restaurante)
$$;

create or replace function public.fila_do_caixa() returns table(mesa_id uuid,mesa text,motivo text,detalhe text,desde timestamptz)
language sql stable security definer set search_path='' as $$
  with abertas as (
    select a.*,m.nome from public.identidade() u join public.atendimentos a on a.restaurante_id=u.restaurante_id
    join public.mesas m on (m.restaurante_id,m.id)=(a.restaurante_id,a.mesa_id)
    where u.perfil in ('PROPRIETARIO','GERENTE','CAIXA','BALCAO') and a.encerrado_em is null
  )
  select a.mesa_id,a.nome,'Conta solicitada','Fechar comanda',a.pagamento_solicitado_em from abertas a where a.pagamento_solicitado_em is not null
  union all
  select a.mesa_id,a.nome,'Pronto',i.quantidade||' × '||i.nome,i.criado_em from abertas a
  join public.pedidos p on (p.restaurante_id,p.atendimento_id)=(a.restaurante_id,a.id)
  join public.pedido_itens i on (i.restaurante_id,i.pedido_id)=(p.restaurante_id,p.id)
  where i.status='PRONTO' order by 5,2
$$;

create or replace function public.operar_comanda(p_comanda uuid,p_acao text,p_dados jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; a public.atendimentos%rowtype; v record; destino uuid; quant integer;
  valor numeric; taxa numeric;
begin
  select restaurante_id,perfil into rid,papel from public.identidade();
  if rid is null or (not public.financeiro_do(rid) and not (papel='GARCOM' and p_acao='SOLICITAR')) then
    raise exception 'Ação indisponível para este perfil';
  end if;
  select * into a from public.atendimentos where restaurante_id=rid and id=p_comanda and encerrado_em is null for update;
  if not found then raise exception 'Comanda encerrada ou indisponível'; end if;
  if papel='GARCOM' and a.garcom_responsavel_id is distinct from auth.uid() then raise exception 'Comanda indisponível'; end if;
  select * into v from public.valores_comanda(rid,a.id);
  case p_acao
    when 'SOLICITAR' then
      if a.pagamento_solicitado_em is not null then return; end if;
      update public.atendimentos set pagamento_solicitado_em=clock_timestamp() where id=a.id;
      perform public.registrar_evento_comanda(rid,a.id,'Pagamento solicitado');
    when 'REABRIR' then
      if v.pago<>0 then raise exception 'Estorne os pagamentos antes de reabrir para pedidos'; end if;
      if a.pagamento_solicitado_em is null then return; end if;
      update public.atendimentos set pagamento_solicitado_em=null where id=a.id;
      perform public.registrar_evento_comanda(rid,a.id,'Comanda reaberta para pedidos');
    when 'AJUSTAR' then
      if papel not in ('PROPRIETARIO','GERENTE') then raise exception 'Somente a administração pode aplicar descontos e taxas'; end if;
      if v.pago<>0 then raise exception 'Ajuste a conta antes de receber pagamentos'; end if;
      valor:=(p_dados->>'desconto')::numeric; taxa:=(p_dados->>'servico')::numeric;
      if valor is null or taxa is null or valor not between 0 and v.subtotal or taxa not between 0 and v.subtotal
        or valor<>round(valor,2) or taxa<>round(taxa,2) then raise exception 'Valores de desconto ou serviço inválidos'; end if;
      if (a.desconto,a.servico)=(valor,taxa) then return; end if;
      update public.atendimentos set desconto=valor,servico=taxa where id=a.id;
      perform public.registrar_evento_comanda(rid,a.id,'Conta ajustada',jsonb_build_object('descricao','Desconto: R$ '||valor||' · Serviço: R$ '||taxa));
    when 'TRANSFERIR' then
      if papel not in ('PROPRIETARIO','GERENTE') then raise exception 'Somente a administração pode transferir mesas'; end if;
      destino:=(p_dados->>'mesa_id')::uuid;
      if destino=a.mesa_id then return; end if;
      perform 1 from public.mesas where restaurante_id=rid and id=destino and ativo for update;
      if not found or exists(select 1 from public.atendimentos where restaurante_id=rid and mesa_id=destino and encerrado_em is null)
        then raise exception 'Escolha uma mesa disponível'; end if;
      update public.atendimentos set mesa_id=destino where id=a.id;
      perform public.registrar_evento_comanda(rid,a.id,'Comanda transferida',jsonb_build_object(
        'descricao', (select nome from public.mesas where id=a.mesa_id)||' → '||(select nome from public.mesas where id=destino)));
    when 'CANCELAR_COMANDA' then
      if papel not in ('BALCAO','CAIXA') then raise exception 'Somente o caixa ou o balcão pode cancelar a comanda'; end if;
      if coalesce(length(trim(p_dados->>'motivo')),0) not between 2 and 240 then raise exception 'Informe o motivo do cancelamento'; end if;
      if v.pago<>0 or exists(select 1 from public.pedidos p join public.pedido_itens x
        on (x.restaurante_id,x.pedido_id)=(p.restaurante_id,p.id)
        where p.restaurante_id=rid and p.atendimento_id=a.id and x.status not in ('CANCELADO','RECUSADO'))
        then raise exception 'Cancele os itens e estorne os pagamentos antes de cancelar a comanda'; end if;
      update public.atendimentos set encerrado_em=clock_timestamp(),cancelado_em=clock_timestamp(),encerrado_por=auth.uid() where id=a.id;
      perform public.registrar_evento_comanda(rid,a.id,'Comanda cancelada',jsonb_build_object('descricao',trim(p_dados->>'motivo')));
    when 'CLIENTES' then
      quant:=(p_dados->>'clientes')::integer;
      if quant is null or quant not between 1 and 500 then raise exception 'Quantidade de clientes inválida'; end if;
      if a.clientes=quant then return; end if;
      update public.atendimentos set clientes=quant where id=a.id;
      perform public.registrar_evento_comanda(rid,a.id,'Quantidade de clientes atualizada',jsonb_build_object('descricao',quant::text));
    else raise exception 'Operação inválida';
  end case;
end $$;

create or replace function public.encerrar_atendimento(p_atendimento uuid) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; a public.atendimentos%rowtype; v record;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('BALCAO','CAIXA');
  if rid is null then raise exception 'Somente o caixa ou o balcão pode encerrar a mesa'; end if;
  select * into a from public.atendimentos where restaurante_id=rid and id=p_atendimento for update;
  if not found then raise exception 'Atendimento indisponível'; end if;
  if a.encerrado_em is not null then return; end if;
  select * into v from public.valores_comanda(rid,a.id);
  if v.pendentes>0 then raise exception 'Há itens pendentes neste atendimento'; end if;
  if v.pago<v.total then raise exception 'Registre o saldo pendente antes de encerrar a mesa'; end if;
  update public.atendimentos set encerrado_em=clock_timestamp(),encerrado_por=auth.uid() where id=a.id;
end $$;

create or replace function public.operar_caixa(p_id uuid,p_acao text,p_dados jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; atual public.caixas%rowtype; valor numeric; motivo text; anterior public.movimentos_caixa%rowtype; disponivel numeric;
begin
  select restaurante_id into rid from public.identidade();
  if not exists(select 1 from public.identidade() where restaurante_id=rid and perfil in ('BALCAO','CAIXA')) then raise exception 'Acesso reservado ao caixa'; end if;
  if p_id is null then raise exception 'Identificador de operação obrigatório'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('caixa:'||rid::text,0));
  select * into atual from public.caixas where restaurante_id=rid and fechado_em is null for update;
  valor:=(p_dados->>'valor')::numeric;
  if valor is null or valor<0 or valor>100000000 or valor<>round(valor,2) then raise exception 'Valor inválido'; end if;
  if p_acao='ABRIR' then
    if exists(select 1 from public.caixas where id=p_id and restaurante_id=rid and abertura=valor) then return; end if;
    if atual.id is not null then raise exception 'Já existe um caixa aberto'; end if;
    insert into public.caixas(id,restaurante_id,abertura,aberto_por) values(p_id,rid,valor,auth.uid());
  elsif p_acao='FECHAR' then
    if exists(select 1 from public.caixas where id=p_id and restaurante_id=rid and fechado_em is not null and valor_contado=valor) then return; end if;
    if atual.id is distinct from p_id then raise exception 'O caixa mudou. Atualize a tela'; end if;
    update public.caixas set fechado_em=clock_timestamp(),fechado_por=auth.uid(),valor_contado=valor where id=p_id;
  elsif p_acao in ('SANGRIA','SUPRIMENTO') then
    motivo:=trim(p_dados->>'motivo');
    if valor=0 or coalesce(length(motivo),0) not between 2 and 240 then raise exception 'Informe o valor e o motivo'; end if;
    select * into anterior from public.movimentos_caixa where id=p_id and restaurante_id=rid;
    if found then
      if (anterior.tipo,anterior.valor,anterior.motivo)=(p_acao,valor,motivo) then return; end if;
      raise exception 'Identificador de operação já utilizado';
    end if;
    if atual.id is null then raise exception 'Abra o caixa antes de registrar movimentos'; end if;
    if p_acao='SANGRIA' then
      select atual.abertura
        + coalesce((select sum(p.valor) from public.pagamentos_comanda p where p.restaurante_id=rid and p.caixa_id=atual.id and p.forma='DINHEIRO' and p.estornado_em is null),0)
        + coalesce((select sum(case m.tipo when 'SUPRIMENTO' then m.valor else -m.valor end) from public.movimentos_caixa m where m.restaurante_id=rid and m.caixa_id=atual.id),0)
        into disponivel;
      if valor>disponivel then raise exception 'A sangria excede o dinheiro disponível no caixa'; end if;
    end if;
    insert into public.movimentos_caixa(id,restaurante_id,caixa_id,operador,tipo,valor,motivo)
      values(p_id,rid,atual.id,auth.uid(),p_acao,valor,motivo);
  else raise exception 'Operação de caixa inválida';
  end if;
end $$;

create or replace function public.receber_comanda(p_id uuid,p_comanda uuid,p_valor numeric,p_forma text) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; a public.atendimentos%rowtype; v record; turno uuid; anterior public.pagamentos_comanda%rowtype;
begin
  select restaurante_id into rid from public.identidade();
  if not exists(select 1 from public.identidade() where restaurante_id=rid and perfil in ('BALCAO','CAIXA')) then raise exception 'Acesso reservado ao caixa'; end if;
  if p_id is null or p_valor is null or p_valor<=0 or p_valor<>round(p_valor,2)
    or coalesce(p_forma,'') not in ('DINHEIRO','PIX','DEBITO','CREDITO','OUTRO') then raise exception 'Pagamento inválido'; end if;
  select * into a from public.atendimentos where restaurante_id=rid and id=p_comanda for update;
  if not found then raise exception 'Comanda indisponível'; end if;
  select * into anterior from public.pagamentos_comanda where id=p_id and restaurante_id=rid;
  if found then
    if (anterior.atendimento_id,anterior.valor,anterior.forma)=(p_comanda,p_valor,p_forma) then return; end if;
    raise exception 'Identificador de pagamento já utilizado';
  end if;
  if a.encerrado_em is not null then raise exception 'Comanda encerrada'; end if;
  select * into v from public.valores_comanda(rid,a.id);
  if v.pendentes>0 then raise exception 'Conclua os itens em aberto antes de registrar o pagamento'; end if;
  if p_valor>v.total-v.pago then raise exception 'O pagamento excede o saldo da comanda'; end if;
  select id into turno from public.caixas where restaurante_id=rid and fechado_em is null for update;
  if turno is null then raise exception 'Abra o caixa antes de registrar um recebimento'; end if;
  if a.pagamento_solicitado_em is null then
    update public.atendimentos set pagamento_solicitado_em=clock_timestamp() where id=a.id;
    perform public.registrar_evento_comanda(rid,a.id,'Pagamento solicitado');
  end if;
  insert into public.pagamentos_comanda(id,restaurante_id,atendimento_id,caixa_id,operador,valor,forma)
    values(p_id,rid,p_comanda,turno,auth.uid(),p_valor,p_forma);
  perform public.registrar_evento_comanda(rid,a.id,'Pagamento registrado',jsonb_build_object('descricao','R$ '||p_valor||' · '||p_forma));
end $$;

create or replace function public.enviar_pedido(p_id uuid,p_atendimento uuid,p_itens jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid; produto public.produtos%rowtype; item jsonb; iid uuid;
  hash text; anterior public.pedidos%rowtype; adicional jsonb; opcao public.opcoes_adicionais%rowtype;
  grupo public.grupos_adicionais%rowtype; escolhas integer; quantidade integer;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('GARCOM','GERENTE','PROPRIETARIO','BALCAO','CAIXA');
  if rid is null or p_id is null or p_atendimento is null then raise exception 'Pedido inválido ou acesso suspenso'; end if;
  if jsonb_typeof(p_itens) is distinct from 'array' then raise exception 'Itens inválidos'; end if;
  if jsonb_array_length(p_itens) not between 1 and 100 then raise exception 'Quantidade de itens inválida'; end if;
  hash := encode(sha256(convert_to(p_itens::text,'UTF8')),'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text,0));
  select * into anterior from public.pedidos where id=p_id;
  if found then
    if anterior.restaurante_id=rid and anterior.garcom_id=auth.uid() and anterior.atendimento_id=p_atendimento and anterior.payload_hash=hash then return p_id; end if;
    raise exception 'Identificador de pedido já utilizado';
  end if;
  perform 1 from public.atendimentos where restaurante_id=rid and id=p_atendimento and encerrado_em is null for update;
  if not found then raise exception 'Atendimento encerrado ou indisponível'; end if;
  insert into public.atendimentos_garcons values(rid,p_atendimento,auth.uid()) on conflict do nothing;
  insert into public.pedidos(id,restaurante_id,atendimento_id,garcom_id,payload_hash) values(p_id,rid,p_atendimento,auth.uid(),hash);
  for item in select value from jsonb_array_elements(p_itens) loop
    select p.* into produto from public.produtos p
    join public.categorias c on (c.restaurante_id,c.id)=(p.restaurante_id,p.categoria_id)
    join public.setores s on (s.restaurante_id,s.id)=(p.restaurante_id,p.setor_id)
    where p.id=(item->>'produto_id')::uuid and p.restaurante_id=rid and p.disponivel and c.ativo and s.ativo
    for share of p,c,s;
    if not found then raise exception 'Produto indisponível'; end if;
    if produto.preco is distinct from (item->>'preco')::numeric then raise exception 'Preço atualizado para %',produto.nome; end if;
    quantidade := (item->>'quantidade')::integer;
    iid := (item->>'id')::uuid;
    if iid is null or quantidade is null or quantidade not between 1 and 99 or length(coalesce(item->>'observacoes',''))>500
      or jsonb_typeof(item->'adicionais') is distinct from 'array' then raise exception 'Item inválido'; end if;
    if jsonb_array_length(item->'adicionais')>100 or exists(
      select 1 from jsonb_array_elements(item->'adicionais') a group by a->>'id' having count(*)>1
    ) then raise exception 'Seleção de adicionais inválida'; end if;
    insert into public.pedido_itens(id,restaurante_id,pedido_id,produto_id,setor_id,nome,descricao,quantidade,preco,observacoes,direto_na_conta,status)
      values(iid,rid,p_id,produto.id,produto.setor_id,produto.nome,produto.descricao,quantidade,produto.preco,item->>'observacoes',produto.direto_na_conta,case when produto.direto_na_conta then 'ENTREGUE'::public.status_item else 'NOVO'::public.status_item end);
    for grupo in select * from public.grupos_adicionais where restaurante_id=rid and produto_id=produto.id and ativo for share loop
      select count(*) into escolhas from jsonb_array_elements(item->'adicionais') a join public.opcoes_adicionais o
        on o.id=(a->>'id')::uuid where o.restaurante_id=rid and o.grupo_id=grupo.id;
      if escolhas>grupo.maximo or ((grupo.obrigatorio or escolhas>0) and escolhas<grupo.minimo) then
        raise exception 'Confira as escolhas do grupo %',grupo.nome;
      end if;
    end loop;
    for adicional in select value from jsonb_array_elements(item->'adicionais') loop
      select o.* into opcao from public.opcoes_adicionais o join public.grupos_adicionais g
        on (g.restaurante_id,g.id)=(o.restaurante_id,o.grupo_id)
        where o.id=(adicional->>'id')::uuid and o.restaurante_id=rid and o.disponivel and g.ativo and g.produto_id=produto.id
        for share of o,g;
      if not found then raise exception 'Adicional indisponível'; end if;
      if opcao.preco is distinct from (adicional->>'preco')::numeric then raise exception 'Preço atualizado para %',opcao.nome; end if;
      insert into public.pedido_item_adicionais(restaurante_id,item_id,nome,preco) values(rid,iid,opcao.nome,opcao.preco);
    end loop;
    if produto.direto_na_conta then
      perform public.registrar_item_direto_na_conta(iid,clock_timestamp());
      insert into public.movimentacoes_itens(restaurante_id,item_id,usuario_id,novo,motivo)
        values(rid,iid,auth.uid(),'ENTREGUE','Lançado diretamente na conta');
      continue;
    end if;
    insert into public.movimentacoes_itens(restaurante_id,item_id,usuario_id,novo) values(rid,iid,auth.uid(),'NOVO');
    insert into public.notificacoes(restaurante_id,usuario_id,item_id,tipo)
      select rid,u.id,iid,'NOVO' from public.usuarios u join public.usuarios_setores s
      on (s.restaurante_id,s.usuario_id)=(u.restaurante_id,u.id)
      where u.restaurante_id=rid and u.ativo and u.perfil in ('COZINHA','BAR') and s.setor_id=produto.setor_id;
  end loop;
  return p_id;
end $$;

create or replace function public.movimentar_item(p_item uuid,p_acao text,p_motivo text default null) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; x public.pedido_itens%rowtype; prox public.status_item;
  garcom uuid; gestor boolean;
begin
  select restaurante_id,perfil into rid,papel from public.identidade();
  if rid is null then raise exception 'Ação indisponível para este perfil'; end if;
  select * into x from public.pedido_itens where id=p_item and restaurante_id=rid for update;
  if not found then raise exception 'Item indisponível'; end if;
  gestor := papel in ('PROPRIETARIO','GERENTE');
  select p.garcom_id into garcom from public.pedidos p where p.id=x.pedido_id and p.restaurante_id=rid;
  if papel='GARCOM' and garcom is distinct from auth.uid() then raise exception 'Item indisponível'; end if;

  if papel in ('COZINHA','BAR') and (p_acao not in ('PREPARANDO','PRONTO') or not public.producao_do(rid,x.setor_id)) then
    raise exception 'Ação indisponível para este perfil';
  end if;
  if (gestor or papel in ('COZINHA','BAR')) and x.status in ('NOVO','PREPARANDO') then
    if p_acao='PREPARANDO' and x.status='NOVO' then prox:='PREPARANDO';
    elsif p_acao='PRONTO' then prox:='PRONTO';
    elsif gestor and p_acao='CANCELADO' and length(trim(coalesce(p_motivo,''))) between 2 and 500 then prox:='CANCELADO';
    elsif gestor and p_acao='RECUSADO' and length(trim(coalesce(p_motivo,''))) between 1 and 500 then prox:='RECUSADO';
    end if;
  elsif p_acao='ENTREGUE' and x.status='PRONTO' and (gestor or papel in ('GARCOM','BALCAO','CAIXA')) then
    if garcom is distinct from auth.uid() then raise exception 'Somente quem lançou o pedido pode confirmar a entrega'; end if;
    insert into public.entregas(item_id,restaurante_id,entregue_por,entregue_em)
      values(p_item,rid,auth.uid(),clock_timestamp())
      on conflict(item_id) do update set entregue_por=excluded.entregue_por,entregue_em=excluded.entregue_em;
    prox:='ENTREGUE';
  end if;

  if prox is null then raise exception 'Ação indisponível para este item'; end if;
  update public.pedido_itens set status=prox where id=p_item;
  insert into public.movimentacoes_itens(restaurante_id,item_id,usuario_id,anterior,novo,motivo)
    values(rid,p_item,auth.uid(),x.status,prox,case when prox in ('RECUSADO','CANCELADO') then trim(p_motivo) end);
  if prox in ('PRONTO','RECUSADO') then
    insert into public.notificacoes(restaurante_id,usuario_id,item_id,tipo)
    select rid,u.id,p_item,prox::text from public.usuarios u
    where u.restaurante_id=rid and u.id=garcom and u.ativo;
  end if;
end $$;

create or replace function public.movimentar_pedido(p_pedido uuid,p_acao text) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; responsavel uuid; item record; alterados integer:=0;
begin
  select restaurante_id,perfil into rid,papel from public.identidade();
  if rid is null or p_acao is null or p_acao not in ('PREPARANDO','PRONTO','ENTREGUE')
    or papel not in ('GERENTE','PROPRIETARIO','GARCOM','BALCAO','CAIXA')
    or (papel in ('GARCOM','BALCAO','CAIXA') and p_acao<>'ENTREGUE') then
    raise exception 'Ação indisponível para este perfil';
  end if;
  select garcom_id into responsavel from public.pedidos where id=p_pedido and restaurante_id=rid;
  if not found or ((papel='GARCOM' or p_acao='ENTREGUE') and responsavel is distinct from auth.uid()) then raise exception 'Pedido indisponível'; end if;
  for item in
    select id,status from public.pedido_itens where restaurante_id=rid and pedido_id=p_pedido
      order by id for update
  loop
    if item.status in ('ENTREGUE','RECUSADO','CANCELADO')
      or (p_acao='PREPARANDO' and item.status<>'NOVO')
      or (p_acao='PRONTO' and item.status='PRONTO') then continue; end if;
    if p_acao='ENTREGUE' and item.status<>'PRONTO' then raise exception 'Aguarde todos os itens ficarem prontos'; end if;
    perform public.movimentar_item(item.id,p_acao);
    alterados:=alterados+1;
  end loop;
  if alterados=0 then raise exception 'O pedido não tem itens para atualizar'; end if;
end $$;

create or replace function public.ver_item(rid uuid,pid uuid,sid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.perfil_do(rid) in ('PROPRIETARIO','GERENTE','BALCAO','CAIXA'),false)
    or (public.perfil_do(rid)='GARCOM' and exists(
      select 1 from public.pedidos p where p.restaurante_id=rid and p.id=pid and p.garcom_id=auth.uid()
    ))
    or public.producao_do(rid,sid)
$$;

create or replace function public.ver_pedido(rid uuid,pid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.perfil_do(rid) in ('PROPRIETARIO','GERENTE','BALCAO','CAIXA'),false)
    or (public.perfil_do(rid)='GARCOM' and exists(
      select 1 from public.pedidos p where p.restaurante_id=rid and p.id=pid and p.garcom_id=auth.uid()
    ))
    or exists(select 1 from public.pedido_itens x where x.restaurante_id=rid and x.pedido_id=pid
      and public.producao_do(rid,x.setor_id))
$$;

do $$
declare t text;
begin
  foreach t in array array['categorias','produtos','grupos_adicionais','opcoes_adicionais'] loop
    execute format('drop policy operacao_leitura on public.%I',t);
    execute format($policy$
      create policy operacao_leitura on public.%I for select to authenticated
      using(public.perfil_do(restaurante_id) in ('GARCOM','GERENTE','PROPRIETARIO','BALCAO','CAIXA'))
    $policy$,t);
  end loop;
end $$;
