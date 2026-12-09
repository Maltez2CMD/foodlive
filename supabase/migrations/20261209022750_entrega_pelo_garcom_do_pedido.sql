create or replace function public.movimentar_item(p_item uuid,p_acao text,p_motivo text default null) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; x public.pedido_itens%rowtype; prox public.status_item;
  garcom uuid; gestor boolean;
begin
  select restaurante_id,perfil into rid,papel from public.identidade();
  if rid is null or papel in ('COZINHA','BAR') then raise exception 'Ação indisponível para este perfil'; end if;
  select * into x from public.pedido_itens where id=p_item and restaurante_id=rid for update;
  if not found then raise exception 'Item indisponível'; end if;
  gestor := papel in ('PROPRIETARIO','GERENTE');
  select p.garcom_id into garcom from public.pedidos p where p.id=x.pedido_id and p.restaurante_id=rid;
  if papel='GARCOM' and garcom is distinct from auth.uid() then raise exception 'Item indisponível'; end if;

  if gestor and x.status in ('NOVO','PREPARANDO') then
    if p_acao='PREPARANDO' and x.status='NOVO' then prox:='PREPARANDO';
    elsif p_acao='PRONTO' then prox:='PRONTO';
    elsif p_acao='CANCELADO' and length(trim(coalesce(p_motivo,''))) between 2 and 500 then prox:='CANCELADO';
    elsif p_acao='RECUSADO' and length(trim(coalesce(p_motivo,''))) between 1 and 500 then prox:='RECUSADO';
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

create or replace function public.movimentar_pedido(p_pedido uuid,p_acao text) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; responsavel uuid; item record; alterados integer:=0;
begin
  select restaurante_id,perfil into rid,papel from public.identidade();
  if rid is null or p_acao is null or p_acao not in ('PREPARANDO','PRONTO','ENTREGUE')
    or papel not in ('GERENTE','PROPRIETARIO','GARCOM')
    or (papel='GARCOM' and p_acao<>'ENTREGUE') then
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
