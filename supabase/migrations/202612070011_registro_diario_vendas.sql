begin;

create table public.vendas_itens (
  restaurante_id uuid not null,
  item_id uuid not null,
  pedido_id uuid not null,
  data_local date not null,
  registrado_em timestamptz not null,
  valor numeric(18,2) not null check(valor>=0),
  quantidade integer not null check(quantidade>0),
  primary key(restaurante_id,item_id),
  foreign key(restaurante_id,item_id) references public.pedido_itens(restaurante_id,id),
  foreign key(restaurante_id,pedido_id) references public.pedidos(restaurante_id,id)
);
create index vendas_itens_por_dia on public.vendas_itens(restaurante_id,data_local);
alter table public.vendas_itens enable row level security;
revoke all on public.vendas_itens from anon,authenticated;
grant select on public.vendas_itens to authenticated;
create policy vendas_administracao on public.vendas_itens for select to authenticated
using(public.admin_do(restaurante_id));

create function public.registrar_valor_entregue(p_item uuid) returns void
language sql security definer set search_path='' as $$
  insert into public.vendas_itens(restaurante_id,item_id,pedido_id,data_local,registrado_em,valor,quantidade)
  select x.restaurante_id,x.id,x.pedido_id,
    (e.entregue_em at time zone coalesce(fuso.name,'America/Sao_Paulo'))::date,
    e.entregue_em,
    x.quantidade * (x.preco + coalesce(adicionais.valor,0)),
    x.quantidade
  from public.entregas e
  join public.pedido_itens x on (x.restaurante_id,x.id)=(e.restaurante_id,e.item_id)
  join public.restaurantes r on r.id=x.restaurante_id
  left join pg_catalog.pg_timezone_names fuso on fuso.name=r.fuso
  left join lateral (
    select sum(a.preco) as valor
    from public.pedido_item_adicionais a where a.restaurante_id=x.restaurante_id and a.item_id=x.id
  ) adicionais on true
  where e.item_id=p_item and e.entregue_em is not null
  on conflict(restaurante_id,item_id) do nothing
$$;
revoke all on function public.registrar_valor_entregue(uuid) from public,anon,authenticated;

create function public.registrar_venda_apos_entrega() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform public.registrar_valor_entregue(new.item_id);
  return new;
end $$;
revoke all on function public.registrar_venda_apos_entrega() from public,anon,authenticated;
create trigger vendas_apos_entrega
after insert or update of entregue_em on public.entregas
for each row when (new.entregue_em is not null)
execute function public.registrar_venda_apos_entrega();

-- Preserve historical prices and the original delivery date during the backfill.
insert into public.vendas_itens(restaurante_id,item_id,pedido_id,data_local,registrado_em,valor,quantidade)
select x.restaurante_id,x.id,x.pedido_id,
  (e.entregue_em at time zone coalesce(fuso.name,'America/Sao_Paulo'))::date,
  e.entregue_em,
  x.quantidade * (x.preco + coalesce(adicionais.valor,0)),
  x.quantidade
from public.entregas e
join public.pedido_itens x on (x.restaurante_id,x.id)=(e.restaurante_id,e.item_id)
join public.restaurantes r on r.id=x.restaurante_id
left join pg_catalog.pg_timezone_names fuso on fuso.name=r.fuso
left join (
  select restaurante_id,item_id,sum(preco) as valor
  from public.pedido_item_adicionais group by restaurante_id,item_id
) adicionais on (adicionais.restaurante_id,adicionais.item_id)=(x.restaurante_id,x.id)
where e.entregue_em is not null and x.status='ENTREGUE'
on conflict(restaurante_id,item_id) do nothing;

create function public.resumo_vendas_diarias(p_restaurante uuid,p_inicio date,p_fim date)
returns table(dia date,pedidos bigint,unidades bigint,total numeric)
language plpgsql stable security invoker set search_path='' as $$
begin
  if not public.admin_do(p_restaurante) then raise exception 'Acesso reservado à administração do restaurante'; end if;
  if p_inicio is null or p_fim is null or p_fim<p_inicio or p_fim-p_inicio>365 then
    raise exception 'Selecione um período de até 366 dias';
  end if;
  return query select p_inicio+g.n,coalesce(v.pedidos,0),coalesce(v.unidades,0),coalesce(v.total,0::numeric)
  from generate_series(0,p_fim-p_inicio) as g(n)
  left join (
    select x.data_local,count(distinct x.pedido_id) as pedidos,sum(x.quantidade) as unidades,sum(x.valor) as total
    from public.vendas_itens x
    where x.restaurante_id=p_restaurante and x.data_local between p_inicio and p_fim
    group by x.data_local
  ) v on v.data_local=p_inicio+g.n
  order by g.n;
end $$;
revoke all on function public.resumo_vendas_diarias(uuid,date,date) from public,anon;
grant execute on function public.resumo_vendas_diarias(uuid,date,date) to authenticated;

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
  if not found or (papel='GARCOM' and responsavel is distinct from auth.uid()) then raise exception 'Pedido indisponível'; end if;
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

commit;
