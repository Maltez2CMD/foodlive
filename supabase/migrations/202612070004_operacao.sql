begin;
alter table public.pedido_itens add column descricao text;
alter table public.atendimentos add column encerrado_por uuid;
alter table public.atendimentos add foreign key(restaurante_id,encerrado_por) references public.usuarios(restaurante_id,id);
alter table public.entregas add column retirada_confirmada_por uuid;
alter table public.entregas add foreign key(restaurante_id,retirada_confirmada_por) references public.usuarios(restaurante_id,id);

create function public.perfil_do(rid uuid) returns public.perfil
language sql stable security definer set search_path='' as $$
  select perfil from public.identidade() where restaurante_id=rid
$$;
create function public.producao_do(rid uuid, sid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.identidade() i join public.usuarios_setores s
    on (s.restaurante_id,s.usuario_id)=(i.restaurante_id,i.id)
    where i.restaurante_id=rid and i.perfil in ('COZINHA','BAR') and s.setor_id=sid
  )
$$;
create function public.ver_item(rid uuid, pid uuid, sid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.perfil_do(rid) in ('PROPRIETARIO','GERENTE','GARCOM','BALCAO'),false)
         or public.producao_do(rid,sid)
$$;
create function public.ver_pedido(rid uuid, pid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.perfil_do(rid) in ('PROPRIETARIO','GERENTE','GARCOM','BALCAO'),false)
    or exists(select 1 from public.pedido_itens x where x.restaurante_id=rid and x.pedido_id=pid and public.producao_do(rid,x.setor_id))
$$;

do $$ declare t text; begin
  foreach t in array array['mesas','setores','categorias','produtos','grupos_adicionais','opcoes_adicionais','atendimentos','atendimentos_garcons'] loop
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy operacao_leitura on public.%I for select to authenticated using(public.perfil_do(restaurante_id) is not null)',t);
  end loop;
end $$;
grant select on public.pedidos,public.pedido_itens,public.pedido_item_adicionais,public.movimentacoes_itens,public.entregas,public.notificacoes,public.auditoria to authenticated;
create policy operacao_pedidos on public.pedidos for select to authenticated using(public.ver_pedido(restaurante_id,id));
create policy operacao_itens on public.pedido_itens for select to authenticated using(public.ver_item(restaurante_id,pedido_id,setor_id) and (public.perfil_do(restaurante_id)<>'BALCAO' or status in ('PRONTO','ENTREGUE')));
create policy operacao_adicionais on public.pedido_item_adicionais for select to authenticated using(exists(select 1 from public.pedido_itens x where x.restaurante_id=pedido_item_adicionais.restaurante_id and x.id=pedido_item_adicionais.item_id));
create policy operacao_eventos on public.movimentacoes_itens for select to authenticated using(exists(select 1 from public.pedido_itens x where x.restaurante_id=movimentacoes_itens.restaurante_id and x.id=movimentacoes_itens.item_id));
create policy operacao_entregas on public.entregas for select to authenticated using(exists(select 1 from public.pedido_itens x where x.restaurante_id=entregas.restaurante_id and x.id=entregas.item_id));
create policy operacao_notificacoes on public.notificacoes for select to authenticated using(usuario_id=auth.uid() and public.perfil_do(restaurante_id) is not null);
create policy operacao_auditoria on public.auditoria for select to authenticated using(public.admin_do(restaurante_id) or exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'));
create policy operacao_fotos on storage.objects for select to authenticated using(bucket_id='cardapio' and exists(select 1 from public.identidade() i where i.restaurante_id::text=(storage.foldername(name))[1]));

create function public.abrir_atendimento(p_mesa uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid; aid uuid;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('GARCOM','GERENTE','PROPRIETARIO');
  perform 1 from public.mesas where restaurante_id=rid and id=p_mesa and ativo for update;
  if not found then raise exception 'Mesa indisponível'; end if;
  select id into aid from public.atendimentos where restaurante_id=rid and mesa_id=p_mesa and encerrado_em is null for update;
  if aid is null then
    insert into public.atendimentos(restaurante_id,mesa_id) values(rid,p_mesa) returning id into aid;
  end if;
  insert into public.atendimentos_garcons values(rid,aid,auth.uid()) on conflict do nothing;
  return aid;
end $$;

create function public.encerrar_atendimento(p_atendimento uuid) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('GARCOM','GERENTE','PROPRIETARIO');
  perform 1 from public.atendimentos where restaurante_id=rid and id=p_atendimento and encerrado_em is null for update;
  if not found then raise exception 'Atendimento encerrado ou indisponível'; end if;
  if exists(select 1 from public.pedidos p join public.pedido_itens x on (x.restaurante_id,x.pedido_id)=(p.restaurante_id,p.id)
    where p.restaurante_id=rid and p.atendimento_id=p_atendimento and x.status in ('NOVO','PREPARANDO','PRONTO')) then
    raise exception 'Há itens pendentes neste atendimento';
  end if;
  update public.atendimentos set encerrado_em=clock_timestamp(),encerrado_por=auth.uid() where id=p_atendimento;
end $$;

create function public.enviar_pedido(p_id uuid,p_atendimento uuid,p_itens jsonb) returns uuid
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
    insert into public.pedido_itens(id,restaurante_id,pedido_id,produto_id,setor_id,nome,descricao,quantidade,preco,observacoes)
      values(iid,rid,p_id,produto.id,produto.setor_id,produto.nome,produto.descricao,quantidade,produto.preco,item->>'observacoes');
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
    insert into public.movimentacoes_itens(restaurante_id,item_id,usuario_id,novo) values(rid,iid,auth.uid(),'NOVO');
    insert into public.notificacoes(restaurante_id,usuario_id,item_id,tipo)
      select rid,u.id,iid,'NOVO' from public.usuarios u join public.usuarios_setores s
      on (s.restaurante_id,s.usuario_id)=(u.restaurante_id,u.id)
      where u.restaurante_id=rid and u.ativo and u.perfil in ('COZINHA','BAR') and s.setor_id=produto.setor_id;
  end loop;
  return p_id;
end $$;

create function public.movimentar_item(p_item uuid,p_acao text,p_motivo text default null) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; x public.pedido_itens%rowtype; prox public.status_item;
  garcom uuid; aid uuid; retirante uuid; gestor boolean;
begin
  select restaurante_id,perfil into rid,papel from public.identidade();
  select * into x from public.pedido_itens where id=p_item and restaurante_id=rid for update;
  if not found then raise exception 'Item indisponível'; end if;
  gestor := papel in ('PROPRIETARIO','GERENTE');
  select p.garcom_id,p.atendimento_id into garcom,aid from public.pedidos p where p.id=x.pedido_id and p.restaurante_id=rid;
  if p_acao in ('PREPARANDO','PRONTO','RECUSADO') and public.producao_do(rid,x.setor_id) then
    if p_acao='PREPARANDO' and x.status='NOVO' then prox:='PREPARANDO';
    elsif p_acao='PRONTO' and x.status='PREPARANDO' then prox:='PRONTO';
    elsif p_acao='RECUSADO' and x.status in ('NOVO','PREPARANDO') and length(trim(coalesce(p_motivo,''))) between 1 and 500 then prox:='RECUSADO';
    end if;
  elsif p_acao='CANCELADO' and ((x.status='NOVO' and (gestor or (papel='GARCOM' and garcom=auth.uid()))) or (x.status='PREPARANDO' and gestor)) then
    prox:='CANCELADO';
  elsif p_acao='RETIRADA' and x.status='PRONTO' and (papel='BALCAO' or gestor) then
    retirante := nullif(p_motivo,'')::uuid;
    if not exists(select 1 from public.atendimentos_garcons a join public.usuarios u on (u.restaurante_id,u.id)=(a.restaurante_id,a.garcom_id)
      where a.restaurante_id=rid and a.atendimento_id=aid and a.garcom_id=retirante and u.ativo and u.perfil in ('GARCOM','GERENTE','PROPRIETARIO')) then
      raise exception 'Selecione um atendente ativo vinculado à mesa';
    end if;
    insert into public.entregas(item_id,restaurante_id,retirado_por,retirado_em,retirada_confirmada_por)
      values(p_item,rid,retirante,clock_timestamp(),auth.uid()) on conflict do nothing;
    if not found then raise exception 'Retirada já confirmada'; end if;
    return;
  elsif p_acao='ENTREGUE' and x.status='PRONTO' and papel in ('GARCOM','GERENTE','PROPRIETARIO') then
    update public.entregas set entregue_por=auth.uid(),entregue_em=clock_timestamp()
      where restaurante_id=rid and item_id=p_item and retirado_em is not null and entregue_em is null and retirado_por=auth.uid();
    if found then prox:='ENTREGUE'; end if;
  end if;
  if prox is null then raise exception 'Ação indisponível para este item'; end if;
  update public.pedido_itens set status=prox where id=p_item;
  insert into public.movimentacoes_itens(restaurante_id,item_id,usuario_id,anterior,novo,motivo)
    values(rid,p_item,auth.uid(),x.status,prox,case when prox='RECUSADO' then trim(p_motivo) end);
  if prox in ('PRONTO','RECUSADO') then
    insert into public.notificacoes(restaurante_id,usuario_id,item_id,tipo)
    select rid,a.garcom_id,p_item,prox::text from public.atendimentos_garcons a
    join public.usuarios u on (u.restaurante_id,u.id)=(a.restaurante_id,a.garcom_id)
    where a.restaurante_id=rid and a.atendimento_id=aid and u.ativo;
  end if;
end $$;

create function public.ler_notificacao(p_id uuid) returns void
language sql security definer set search_path='' as $$
  update public.notificacoes set lida_em=coalesce(lida_em,now())
  where id=p_id and usuario_id=auth.uid() and public.perfil_do(restaurante_id) is not null
$$;

create view public.pedidos_status with (security_invoker=true) as
select p.*, case
  when count(x.id)=0 then 'SEM_ITENS'
  when bool_and(x.status in ('ENTREGUE','CANCELADO','RECUSADO')) then 'FINALIZADO'
  when bool_or(x.status='PREPARANDO') then 'PREPARANDO'
  when bool_or(x.status='NOVO') then 'NOVO'
  else 'PRONTO' end as status
from public.pedidos p left join public.pedido_itens x on (x.restaurante_id,x.pedido_id)=(p.restaurante_id,p.id)
where public.perfil_do(p.restaurante_id) in ('GARCOM','BALCAO','GERENTE','PROPRIETARIO')
group by p.id;
grant select on public.pedidos_status to authenticated;

revoke all on function public.perfil_do(uuid),public.producao_do(uuid,uuid),public.ver_item(uuid,uuid,uuid),public.ver_pedido(uuid,uuid),
  public.abrir_atendimento(uuid),public.encerrar_atendimento(uuid),public.enviar_pedido(uuid,uuid,jsonb),public.movimentar_item(uuid,text,text),public.ler_notificacao(uuid)
  from public,anon;
grant execute on function public.perfil_do(uuid),public.producao_do(uuid,uuid),public.ver_item(uuid,uuid,uuid),public.ver_pedido(uuid,uuid),
  public.abrir_atendimento(uuid),public.encerrar_atendimento(uuid),public.enviar_pedido(uuid,uuid,jsonb),public.movimentar_item(uuid,text,text),public.ler_notificacao(uuid)
  to authenticated;

do $$ declare t text; begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    foreach t in array array['atendimentos','pedido_itens','entregas','notificacoes','mesas','produtos'] loop
      if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
        execute format('alter publication supabase_realtime add table public.%I',t);
      end if;
    end loop;
  end if;
end $$;
commit;
