begin;
create or replace function public.ver_item(rid uuid,pid uuid,sid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.perfil_do(rid) in ('PROPRIETARIO','GERENTE','BALCAO'),false)
    or (public.perfil_do(rid)='GARCOM' and exists(
      select 1 from public.pedidos p where p.restaurante_id=rid and p.id=pid and p.garcom_id=auth.uid()
    ))
    or public.producao_do(rid,sid)
$$;

create or replace function public.ver_pedido(rid uuid,pid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.perfil_do(rid) in ('PROPRIETARIO','GERENTE','BALCAO'),false)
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
      using(public.perfil_do(restaurante_id) in ('GARCOM','GERENTE','PROPRIETARIO'))
    $policy$,t);
  end loop;
end $$;
drop policy operacao_leitura on public.atendimentos_garcons;
create policy operacao_leitura on public.atendimentos_garcons for select to authenticated
using(public.perfil_do(restaurante_id) in ('GERENTE','PROPRIETARIO','BALCAO')
  or (public.perfil_do(restaurante_id)='GARCOM' and garcom_id=auth.uid()));

create or replace function public.encerrar_atendimento(p_atendimento uuid) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('GERENTE','PROPRIETARIO');
  if rid is null then raise exception 'Somente a administração pode encerrar a mesa'; end if;
  perform 1 from public.atendimentos where restaurante_id=rid and id=p_atendimento and encerrado_em is null for update;
  if not found then raise exception 'Atendimento encerrado ou indisponível'; end if;
  if exists(select 1 from public.pedidos p join public.pedido_itens x on (x.restaurante_id,x.pedido_id)=(p.restaurante_id,p.id)
    where p.restaurante_id=rid and p.atendimento_id=p_atendimento and x.status in ('NOVO','PREPARANDO','PRONTO')) then
    raise exception 'Há itens pendentes neste atendimento';
  end if;
  update public.atendimentos set encerrado_em=clock_timestamp(),encerrado_por=auth.uid() where id=p_atendimento;
end $$;

create or replace function public.movimentar_item(p_item uuid,p_acao text,p_motivo text default null) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; x public.pedido_itens%rowtype; prox public.status_item;
  garcom uuid; aid uuid; retirante uuid; gestor boolean;
begin
  select restaurante_id,perfil into rid,papel from public.identidade();
  if rid is null or papel in ('COZINHA','BAR') then raise exception 'Ação indisponível para este perfil'; end if;
  select * into x from public.pedido_itens where id=p_item and restaurante_id=rid for update;
  if not found then raise exception 'Item indisponível'; end if;
  gestor := papel in ('PROPRIETARIO','GERENTE');
  select p.garcom_id,p.atendimento_id into garcom,aid from public.pedidos p where p.id=x.pedido_id and p.restaurante_id=rid;
  if papel='GARCOM' and garcom is distinct from auth.uid() then raise exception 'Item indisponível'; end if;

  if gestor and x.status in ('NOVO','PREPARANDO') then
    if p_acao='PREPARANDO' and x.status='NOVO' then prox:='PREPARANDO';
    elsif p_acao='PRONTO' then prox:='PRONTO';
    elsif p_acao='CANCELADO' then prox:='CANCELADO';
    elsif p_acao='RECUSADO' and length(trim(coalesce(p_motivo,''))) between 1 and 500 then prox:='RECUSADO';
    end if;
  elsif p_acao='RETIRADA' and x.status='PRONTO' and (papel='BALCAO' or gestor) then
    retirante := nullif(p_motivo,'')::uuid;
    if not exists(select 1 from public.atendimentos_garcons a join public.usuarios u on (u.restaurante_id,u.id)=(a.restaurante_id,a.garcom_id)
      where a.restaurante_id=rid and a.atendimento_id=aid and a.garcom_id=retirante and u.ativo and u.perfil in ('GARCOM','GERENTE','PROPRIETARIO')) then
      raise exception 'Selecione um atendente ativo vinculado à mesa';
    end if;
    insert into public.entregas(item_id,restaurante_id,retirado_por,retirado_em,retirada_confirmada_por)
      values(p_item,rid,retirante,clock_timestamp(),auth.uid()) on conflict do nothing;
    if not found then raise exception 'Retirada já confirmada ou entrega encerrada'; end if;
    return;
  elsif p_acao='ENTREGUE' and x.status='PRONTO' and (gestor or papel='GARCOM') then
    insert into public.entregas(item_id,restaurante_id,entregue_por,entregue_em)
      values(p_item,rid,auth.uid(),clock_timestamp())
      on conflict(item_id) do update set entregue_por=excluded.entregue_por,entregue_em=excluded.entregue_em;
    prox:='ENTREGUE';
  end if;

  if prox is null then raise exception 'Ação indisponível para este item'; end if;
  update public.pedido_itens set status=prox where id=p_item;
  insert into public.movimentacoes_itens(restaurante_id,item_id,usuario_id,anterior,novo,motivo)
    values(rid,p_item,auth.uid(),x.status,prox,case when prox='RECUSADO' then trim(p_motivo) end);
  if prox in ('PRONTO','RECUSADO') then
    insert into public.notificacoes(restaurante_id,usuario_id,item_id,tipo)
    select rid,u.id,p_item,prox::text from public.usuarios u
    where u.restaurante_id=rid and u.id=garcom and u.ativo;
  end if;
end $$;

create function public.movimentar_pedido(p_pedido uuid,p_acao text) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; responsavel uuid; item record; alterados integer:=0;
begin
  select restaurante_id,perfil into rid,papel from public.identidade();
  if rid is null or p_acao is null or p_acao not in ('PRONTO','ENTREGUE')
    or papel not in ('GERENTE','PROPRIETARIO','GARCOM')
    or (papel='GARCOM' and p_acao<>'ENTREGUE') then
    raise exception 'Ação indisponível para este perfil';
  end if;
  select garcom_id into responsavel from public.pedidos where id=p_pedido and restaurante_id=rid;
  if not found or (papel='GARCOM' and responsavel is distinct from auth.uid()) then raise exception 'Pedido indisponível'; end if;
  for item in
    select id,status from public.pedido_itens where restaurante_id=rid and pedido_id=p_pedido
      order by id for update
  loop
    if item.status in ('ENTREGUE','RECUSADO','CANCELADO') or (p_acao='PRONTO' and item.status='PRONTO') then continue; end if;
    if p_acao='ENTREGUE' and item.status<>'PRONTO' then raise exception 'Aguarde todos os itens ficarem prontos'; end if;
    perform public.movimentar_item(item.id,p_acao);
    alterados:=alterados+1;
  end loop;
  if alterados=0 then raise exception 'O pedido não tem itens para atualizar'; end if;
end $$;
revoke all on function public.movimentar_pedido(uuid,text) from public,anon;
grant execute on function public.movimentar_pedido(uuid,text) to authenticated;

create or replace function public.ler_notificacao(p_id uuid) returns void
language sql security definer set search_path='' as $$
  update public.notificacoes set lida_em=coalesce(lida_em,now())
  where id=p_id and usuario_id=auth.uid() and public.perfil_do(restaurante_id) in ('GARCOM','GERENTE','PROPRIETARIO','BALCAO')
$$;
commit;
