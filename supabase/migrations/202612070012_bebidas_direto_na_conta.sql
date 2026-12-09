begin;

alter table public.produtos add column direto_na_conta boolean not null default false;
alter table public.pedido_itens add column direto_na_conta boolean not null default false;
alter table public.vendas_itens add column cancelado_em timestamptz;
grant update(direto_na_conta) on public.produtos to authenticated;

update public.produtos p set direto_na_conta=true
where exists(select 1 from public.setores s where (s.restaurante_id,s.id)=(p.restaurante_id,p.setor_id) and lower(trim(s.nome))='bar')
  or exists(select 1 from public.categorias c where (c.restaurante_id,c.id)=(p.restaurante_id,p.categoria_id)
    and lower(c.nome) ~ '(^|[^a-z])(bebidas?|refrigerantes?)([^a-z]|$)')
  or lower(p.nome) ~ '(^|[^a-z])pepsi([^a-z]|$)';

create function public.registrar_item_direto_na_conta(p_item uuid,p_registrado_em timestamptz) returns void
language sql security definer set search_path='' as $$
  insert into public.vendas_itens(restaurante_id,item_id,pedido_id,data_local,registrado_em,valor,quantidade)
  select x.restaurante_id,x.id,x.pedido_id,
    (p_registrado_em at time zone coalesce(fuso.name,'America/Sao_Paulo'))::date,
    p_registrado_em,x.quantidade*(x.preco+coalesce(adicionais.valor,0)),x.quantidade
  from public.pedido_itens x
  join public.restaurantes r on r.id=x.restaurante_id
  left join pg_catalog.pg_timezone_names fuso on fuso.name=r.fuso
  left join lateral (
    select sum(a.preco) valor from public.pedido_item_adicionais a
    where (a.restaurante_id,a.item_id)=(x.restaurante_id,x.id)
  ) adicionais on true
  where x.id=p_item and x.direto_na_conta and x.status='ENTREGUE'
  on conflict(restaurante_id,item_id) do nothing
$$;
revoke all on function public.registrar_item_direto_na_conta(uuid,timestamptz) from public,anon,authenticated;

-- Move pending drinks to the tab without inventing a pickup or delivery.
with atualizados as (
  update public.pedido_itens x set direto_na_conta=true,status='ENTREGUE'
  from public.produtos p
  join public.restaurantes r on r.id=p.restaurante_id
  where (p.restaurante_id,p.id)=(x.restaurante_id,x.produto_id)
    and p.direto_na_conta and x.status in ('NOVO','PREPARANDO','PRONTO')
  returning x.restaurante_id,x.id,x.pedido_id,x.criado_em,x.quantidade,x.preco,r.fuso
)
insert into public.vendas_itens(restaurante_id,item_id,pedido_id,data_local,registrado_em,valor,quantidade)
select x.restaurante_id,x.id,x.pedido_id,
  (x.criado_em at time zone coalesce(fuso.name,'America/Sao_Paulo'))::date,
  x.criado_em,x.quantidade*(x.preco+coalesce(adicionais.valor,0)),x.quantidade
from atualizados x
left join pg_catalog.pg_timezone_names fuso on fuso.name=x.fuso
left join lateral (
  select sum(a.preco) valor from public.pedido_item_adicionais a
  where (a.restaurante_id,a.item_id)=(x.restaurante_id,x.id)
) adicionais on true
on conflict(restaurante_id,item_id) do nothing;

create function public.cancelar_item_da_conta(p_item uuid) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; atendimento uuid; item public.pedido_itens%rowtype;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('PROPRIETARIO','GERENTE');
  if rid is null then raise exception 'Acesso reservado à administração'; end if;
  select p.atendimento_id into atendimento from public.pedido_itens x
  join public.pedidos p on (p.restaurante_id,p.id)=(x.restaurante_id,x.pedido_id)
  where x.restaurante_id=rid and x.id=p_item and x.direto_na_conta;
  if not found then raise exception 'Item da conta não encontrado'; end if;
  perform 1 from public.atendimentos where restaurante_id=rid and id=atendimento and encerrado_em is null for update;
  if not found then raise exception 'A mesa já foi encerrada'; end if;
  select * into item from public.pedido_itens where restaurante_id=rid and id=p_item for update;
  if item.status<>'ENTREGUE' then raise exception 'Item já removido da conta'; end if;
  update public.pedido_itens set status='CANCELADO' where id=p_item and restaurante_id=rid;
  update public.vendas_itens set cancelado_em=clock_timestamp() where restaurante_id=rid and item_id=p_item;
  insert into public.movimentacoes_itens(restaurante_id,item_id,usuario_id,anterior,novo,motivo)
    values(rid,p_item,auth.uid(),item.status,'CANCELADO','Remoção da conta da mesa');
end $$;
revoke all on function public.cancelar_item_da_conta(uuid) from public,anon;
grant execute on function public.cancelar_item_da_conta(uuid) to authenticated;


create or replace function public.enviar_pedido(p_id uuid,p_atendimento uuid,p_itens jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid; produto public.produtos%rowtype; item jsonb; iid uuid;
  hash text; anterior public.pedidos%rowtype; adicional jsonb; opcao public.opcoes_adicionais%rowtype;
  grupo public.grupos_adicionais%rowtype; escolhas integer; quantidade integer;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('GARCOM','GERENTE','PROPRIETARIO');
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

create or replace function public.resumo_vendas_diarias(p_restaurante uuid,p_inicio date,p_fim date)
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
    where x.restaurante_id=p_restaurante and x.cancelado_em is null and x.data_local between p_inicio and p_fim
    group by x.data_local
  ) v on v.data_local=p_inicio+g.n
  order by g.n;
end $$;

commit;
