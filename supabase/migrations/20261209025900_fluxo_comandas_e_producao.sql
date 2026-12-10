alter table public.atendimentos
  add column garcom_responsavel_id uuid,
  add constraint atendimentos_garcom_responsavel_fk foreign key (restaurante_id,garcom_responsavel_id)
    references public.usuarios(restaurante_id,id);

-- Only infer ownership when the previous system recorded a single participant.
with single_staff as (
  select g.restaurante_id,g.atendimento_id,min(g.garcom_id::text)::uuid as garcom_id
  from public.atendimentos_garcons g
  join public.atendimentos a on (a.restaurante_id,a.id)=(g.restaurante_id,g.atendimento_id)
  where a.encerrado_em is null
  group by g.restaurante_id,g.atendimento_id having count(*)=1
)
update public.atendimentos a set garcom_responsavel_id=g.garcom_id
from single_staff g where (a.restaurante_id,a.id)=(g.restaurante_id,g.atendimento_id);

create or replace function public.abrir_atendimento(p_mesa uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; a public.atendimentos%rowtype;
begin
  select restaurante_id,perfil into rid,papel from public.identidade()
    where perfil in ('GARCOM','GERENTE','PROPRIETARIO');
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
  select restaurante_id into rid from public.identidade() where perfil in ('PROPRIETARIO','GERENTE','CAIXA');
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
  where i.perfil in ('PROPRIETARIO','GERENTE','CAIXA') and u.perfil='GARCOM' and u.ativo
  order by u.nome,u.id
$$;
revoke all on function public.garcons_para_transferencia() from public,anon;
grant execute on function public.garcons_para_transferencia() to authenticated;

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
    when 'CLIENTES' then
      quant:=(p_dados->>'clientes')::integer;
      if quant is null or quant not between 1 and 500 then raise exception 'Quantidade de clientes inválida'; end if;
      if a.clientes=quant then return; end if;
      update public.atendimentos set clientes=quant where id=a.id;
      perform public.registrar_evento_comanda(rid,a.id,'Quantidade de clientes atualizada',jsonb_build_object('descricao',quant::text));
    else raise exception 'Operação inválida';
  end case;
end $$;

create or replace function public.planta_mesas(p_restaurante uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id,'nome',m.nome,'ativo',m.ativo,'capacidade',m.capacidade,'ambiente',m.ambiente,
    'comanda',a.id,'aberto_em',a.aberto_em,'pagamento_solicitado_em',a.pagamento_solicitado_em,
    'total',v.total,'pago',v.pago,'pedidos_ativos',q.total,'atendente',u.nome,'responsavel_definido',a.garcom_responsavel_id is not null
  ) order by m.nome),'[]'::jsonb)
  from public.mesas m
  left join public.atendimentos a on (a.restaurante_id,a.mesa_id)=(m.restaurante_id,m.id) and a.encerrado_em is null
  left join lateral public.valores_comanda(m.restaurante_id,a.id) v on a.id is not null
  left join lateral (select count(distinct p.id) total from public.pedidos p join public.pedido_itens x
    on (x.restaurante_id,x.pedido_id)=(p.restaurante_id,p.id)
    where p.restaurante_id=m.restaurante_id and p.atendimento_id=a.id and x.status in ('NOVO','PREPARANDO','PRONTO')) q on true
  left join lateral (select us.nome from public.atendimentos_garcons ag join public.usuarios us
    on (us.restaurante_id,us.id)=(ag.restaurante_id,ag.garcom_id)
    where ag.restaurante_id=m.restaurante_id and ag.atendimento_id=a.id and us.id=a.garcom_responsavel_id) u on true
  where m.restaurante_id=p_restaurante and public.financeiro_do(p_restaurante)
$$;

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
  elsif p_acao='ENTREGUE' and x.status='PRONTO' and (gestor or papel='GARCOM') then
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
