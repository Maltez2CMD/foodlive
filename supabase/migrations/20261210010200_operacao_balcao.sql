create or replace function public.movimentar_item(p_item uuid,p_acao text,p_motivo text default null) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; x public.pedido_itens%rowtype; prox public.status_item;
  garcom uuid; gestor boolean;
begin
  select restaurante_id,perfil into rid,papel from public.identidade();
  if rid is null then raise exception 'Ação indisponível para este perfil'; end if;
  gestor := papel in ('PROPRIETARIO','GERENTE');
  select coalesce(a.garcom_responsavel_id,p.garcom_id) into garcom
  from public.pedido_itens i join public.pedidos p
    on (p.restaurante_id,p.id)=(i.restaurante_id,i.pedido_id)
  join public.atendimentos a
    on (a.restaurante_id,a.id)=(p.restaurante_id,p.atendimento_id)
  where i.id=p_item and i.restaurante_id=rid and a.encerrado_em is null
  for share of a;
  if not found or (papel='GARCOM' and garcom is distinct from auth.uid()) then raise exception 'Item indisponível'; end if;
  select * into x from public.pedido_itens where id=p_item and restaurante_id=rid for update;
  if not found then raise exception 'Item indisponível'; end if;

  if papel in ('COZINHA','BAR') and (p_acao not in ('PREPARANDO','PRONTO') or not public.producao_do(rid,x.setor_id)) then
    raise exception 'Ação indisponível para este perfil';
  end if;
  if (gestor or papel in ('COZINHA','BAR') or (papel='BALCAO' and p_acao='PRONTO')) and x.status in ('NOVO','PREPARANDO') then
    if p_acao='PREPARANDO' and x.status='NOVO' then prox:='PREPARANDO';
    elsif p_acao='PRONTO' then prox:='PRONTO';
    elsif gestor and p_acao='CANCELADO' and length(trim(coalesce(p_motivo,''))) between 2 and 500 then prox:='CANCELADO';
    elsif gestor and p_acao='RECUSADO' and length(trim(coalesce(p_motivo,''))) between 1 and 500 then prox:='RECUSADO';
    end if;
  elsif p_acao='ENTREGUE' and x.status='PRONTO' and (gestor or papel in ('GARCOM','BALCAO','CAIXA')) then
    if papel not in ('BALCAO','CAIXA','PROPRIETARIO') and garcom is distinct from auth.uid() then raise exception 'Somente o responsável pela comanda pode confirmar a entrega'; end if;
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

alter policy operacao_itens on public.pedido_itens using(public.ver_item(restaurante_id,pedido_id,setor_id));
