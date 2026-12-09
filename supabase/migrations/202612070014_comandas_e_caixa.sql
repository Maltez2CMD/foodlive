begin;

alter table public.mesas add column capacidade integer check(capacidade between 1 and 500);
alter table public.mesas add column ambiente text check(length(ambiente)<=80);
grant update(capacidade,ambiente) on public.mesas to authenticated;
alter table public.atendimentos add column clientes integer check(clientes between 1 and 500);
alter table public.atendimentos add column pagamento_solicitado_em timestamptz;
alter table public.atendimentos add column desconto numeric(18,2) not null default 0 check(desconto>=0);
alter table public.atendimentos add column servico numeric(18,2) not null default 0 check(servico>=0);

create table public.caixas (
  id uuid primary key default gen_random_uuid(), restaurante_id uuid not null references public.restaurantes(id),
  abertura numeric(18,2) not null check(abertura>=0), aberto_em timestamptz not null default now(),
  aberto_por uuid not null, fechado_em timestamptz, fechado_por uuid, valor_contado numeric(18,2) check(valor_contado>=0),
  unique(restaurante_id,id),
  foreign key(restaurante_id,aberto_por) references public.usuarios(restaurante_id,id),
  foreign key(restaurante_id,fechado_por) references public.usuarios(restaurante_id,id)
);
create unique index caixas_abertos on public.caixas(restaurante_id) where fechado_em is null;
create table public.pagamentos_comanda (
  id uuid primary key,
  restaurante_id uuid not null, atendimento_id uuid not null, caixa_id uuid not null,
  operador uuid not null, valor numeric(18,2) not null check(valor>0),
  forma text not null check(forma in ('DINHEIRO','PIX','DEBITO','CREDITO','OUTRO')),
  criado_em timestamptz not null default now(), estornado_em timestamptz, estornado_por uuid, motivo_estorno text,
  foreign key(restaurante_id,atendimento_id) references public.atendimentos(restaurante_id,id),
  foreign key(restaurante_id,caixa_id) references public.caixas(restaurante_id,id),
  foreign key(restaurante_id,operador) references public.usuarios(restaurante_id,id),
  foreign key(restaurante_id,estornado_por) references public.usuarios(restaurante_id,id)
);
create index pagamentos_por_comanda on public.pagamentos_comanda(restaurante_id,atendimento_id);
create index pagamentos_por_caixa on public.pagamentos_comanda(restaurante_id,caixa_id);
create index pagamentos_por_data on public.pagamentos_comanda(restaurante_id,criado_em);
create table public.movimentos_caixa (
  id uuid primary key, restaurante_id uuid not null, caixa_id uuid not null, operador uuid not null,
  tipo text not null check(tipo in ('SANGRIA','SUPRIMENTO')),
  valor numeric(18,2) not null check(valor>0), motivo text not null check(length(motivo) between 2 and 240),
  criado_em timestamptz not null default now(),
  foreign key(restaurante_id,caixa_id) references public.caixas(restaurante_id,id),
  foreign key(restaurante_id,operador) references public.usuarios(restaurante_id,id)
);
create index movimentos_por_caixa on public.movimentos_caixa(restaurante_id,caixa_id);
create table public.eventos_comanda (
  id bigint generated always as identity primary key,
  restaurante_id uuid not null, atendimento_id uuid not null, operador uuid not null, acao text not null,
  criado_em timestamptz not null default now(), dados jsonb not null default '{}',
  foreign key(restaurante_id,atendimento_id) references public.atendimentos(restaurante_id,id),
  foreign key(restaurante_id,operador) references public.usuarios(restaurante_id,id)
);
create index eventos_por_comanda on public.eventos_comanda(restaurante_id,atendimento_id,criado_em);

create function public.financeiro_do(rid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.identidade() where restaurante_id=rid and perfil in ('PROPRIETARIO','GERENTE','CAIXA'))
$$;
revoke all on function public.financeiro_do(uuid) from public,anon;
grant execute on function public.financeiro_do(uuid) to authenticated;
do $$ declare t text; begin
  foreach t in array array['caixas','pagamentos_comanda','movimentos_caixa','eventos_comanda'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy leitura_financeira on public.%I for select to authenticated using(public.financeiro_do(restaurante_id))',t);
  end loop;
end $$;

create function public.valores_comanda(rid uuid,aid uuid)
returns table(subtotal numeric, total numeric, pago numeric, pendentes bigint)
language sql stable security definer set search_path='' as $$
  select itens.subtotal,greatest(0,itens.subtotal-a.desconto+a.servico),pagos.valor,itens.pendentes
  from public.atendimentos a
  cross join lateral (
    select coalesce(sum(x.quantidade*(x.preco+coalesce(extras.valor,0))) filter(where x.status not in ('CANCELADO','RECUSADO')),0) as subtotal,
      count(*) filter(where x.status in ('NOVO','PREPARANDO','PRONTO')) as pendentes
    from public.pedidos p
    join public.pedido_itens x on (x.restaurante_id,x.pedido_id)=(p.restaurante_id,p.id)
    left join lateral (select sum(y.preco) valor from public.pedido_item_adicionais y
      where (y.restaurante_id,y.item_id)=(x.restaurante_id,x.id)) extras on true
    where p.restaurante_id=rid and p.atendimento_id=aid
  ) itens
  cross join lateral (select coalesce(sum(p.valor),0) valor from public.pagamentos_comanda p
    where p.restaurante_id=rid and p.atendimento_id=aid and p.estornado_em is null) pagos
  where a.restaurante_id=rid and a.id=aid
$$;
revoke all on function public.valores_comanda(uuid,uuid) from public,anon,authenticated;

create function public.registrar_evento_comanda(rid uuid,aid uuid,acao text,dados jsonb default '{}') returns void
language sql security definer set search_path='' as $$
  insert into public.eventos_comanda(restaurante_id,atendimento_id,operador,acao,dados)
  values(rid,aid,auth.uid(),acao,dados)
$$;
revoke all on function public.registrar_evento_comanda(uuid,uuid,text,jsonb) from public,anon,authenticated;

create function public.bloquear_pedido_em_pagamento() returns trigger
language plpgsql security definer set search_path='' as $$
declare a public.atendimentos%rowtype;
begin
  select * into a from public.atendimentos where id=new.atendimento_id and restaurante_id=new.restaurante_id for update;
  if not found or a.encerrado_em is not null then raise exception 'Comanda encerrada ou indisponível'; end if;
  if a.pagamento_solicitado_em is not null then raise exception 'Pagamento solicitado. Reabra a comanda antes de incluir pedidos'; end if;
  return new;
end $$;
revoke all on function public.bloquear_pedido_em_pagamento() from public,anon,authenticated;
create trigger pedido_comanda_aberta before insert on public.pedidos
for each row execute function public.bloquear_pedido_em_pagamento();

create function public.proteger_itens_pagos() returns trigger
language plpgsql security definer set search_path='' as $$
declare aid uuid;
begin
  if new.status is not distinct from old.status or new.status not in ('CANCELADO','RECUSADO') then return new; end if;
  select p.atendimento_id into aid from public.pedidos p where p.restaurante_id=old.restaurante_id and p.id=old.pedido_id;
  perform 1 from public.atendimentos where restaurante_id=old.restaurante_id and id=aid for update;
  if exists(select 1 from public.pagamentos_comanda where restaurante_id=old.restaurante_id and atendimento_id=aid and estornado_em is null) then
    raise exception 'Estorne os pagamentos antes de cancelar itens desta comanda';
  end if;
  return new;
end $$;
revoke all on function public.proteger_itens_pagos() from public,anon,authenticated;
create trigger item_preservar_pagamento before update of status on public.pedido_itens
for each row execute function public.proteger_itens_pagos();

create function public.planta_mesas(p_restaurante uuid) returns jsonb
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
    order by us.nome limit 1) u on true
  where m.restaurante_id=p_restaurante and public.financeiro_do(p_restaurante)
$$;

create function public.comanda_detalhes(p_restaurante uuid,p_mesa uuid,p_comanda uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare atual public.atendimentos%rowtype; resultado jsonb;
begin
  if not public.financeiro_do(p_restaurante) then raise exception 'Acesso reservado à administração e caixa'; end if;
  if not exists(select 1 from public.mesas where restaurante_id=p_restaurante and id=p_mesa) then
    raise exception 'Mesa indisponível';
  end if;
  select * into atual from public.atendimentos a where a.restaurante_id=p_restaurante and a.mesa_id=p_mesa
    and (a.id=p_comanda or (p_comanda is null and a.encerrado_em is null));
  select jsonb_build_object(
    'comanda',case when atual.id is not null then to_jsonb(atual) end,
    'valores',(select to_jsonb(v) from public.valores_comanda(p_restaurante,atual.id) v),
    'pedidos',coalesce((select jsonb_agg(jsonb_build_object(
      'id',p.id,'criado_em',p.criado_em,'atendente',u.nome,'itens',coalesce((
        select jsonb_agg(to_jsonb(x)||jsonb_build_object(
          'setor',s.nome,
          'preparo_segundos',(select greatest(0,extract(epoch from min(ev.criado_em)-x.criado_em))
            from public.movimentacoes_itens ev where (ev.restaurante_id,ev.item_id)=(x.restaurante_id,x.id) and ev.novo='PRONTO'),
          'adicionais',coalesce((select jsonb_agg(jsonb_build_object('nome',ad.nome,'preco',ad.preco))
            from public.pedido_item_adicionais ad where (ad.restaurante_id,ad.item_id)=(x.restaurante_id,x.id)),'[]')
        ) order by x.criado_em,x.id)
        from public.pedido_itens x join public.setores s on (s.restaurante_id,s.id)=(x.restaurante_id,x.setor_id)
        where (x.restaurante_id,x.pedido_id)=(p.restaurante_id,p.id)
      ),'[]')
    ) order by p.criado_em,p.id)
      from public.pedidos p join public.usuarios u on (u.restaurante_id,u.id)=(p.restaurante_id,p.garcom_id)
      where p.restaurante_id=p_restaurante and p.atendimento_id=atual.id),'[]'),
    'pagamentos',coalesce((select jsonb_agg(to_jsonb(p) order by p.criado_em) from public.pagamentos_comanda p
      where p.restaurante_id=p_restaurante and p.atendimento_id=atual.id),'[]'),
    'historico',coalesce((select jsonb_agg(to_jsonb(h) order by h.criado_em) from (
      select atual.aberto_em criado_em,'Comanda aberta' acao,'' descricao, null::text operador where atual.id is not null
      union all
      select p.criado_em,'Pedido enviado',left(p.id::text,8),u.nome from public.pedidos p
      join public.usuarios u on (u.restaurante_id,u.id)=(p.restaurante_id,p.garcom_id)
      where p.restaurante_id=p_restaurante and p.atendimento_id=atual.id
      union all
      select m.criado_em,
        case m.novo when 'PREPARANDO' then 'Preparo iniciado' when 'PRONTO' then 'Item pronto'
          when 'ENTREGUE' then case when x.direto_na_conta then 'Lançado na conta' else 'Item entregue' end
          when 'RECUSADO' then 'Item recusado' else 'Item cancelado' end,
        x.nome||coalesce(' · '||m.motivo,''),u.nome
      from public.movimentacoes_itens m
      join public.pedido_itens x on (x.restaurante_id,x.id)=(m.restaurante_id,m.item_id)
      join public.pedidos p on (p.restaurante_id,p.id)=(x.restaurante_id,x.pedido_id)
      join public.usuarios u on (u.restaurante_id,u.id)=(m.restaurante_id,m.usuario_id)
      where p.restaurante_id=p_restaurante and p.atendimento_id=atual.id and m.novo<>'NOVO'
      union all
      select e.criado_em,e.acao,coalesce(e.dados->>'descricao',''),u.nome from public.eventos_comanda e
      join public.usuarios u on (u.restaurante_id,u.id)=(e.restaurante_id,e.operador)
      where e.restaurante_id=p_restaurante and e.atendimento_id=atual.id
      union all
      select atual.encerrado_em,'Comanda fechada','',u.nome from public.usuarios u
      where u.restaurante_id=p_restaurante and u.id=atual.encerrado_por and atual.encerrado_em is not null
    ) h),'[]'),
    'anteriores',coalesce((select jsonb_agg(to_jsonb(h) order by h.encerrado_em desc) from (
      select a.id,a.aberto_em,a.encerrado_em,v.total,v.pago from public.atendimentos a
      cross join lateral public.valores_comanda(a.restaurante_id,a.id) v
      where a.restaurante_id=p_restaurante and a.mesa_id=p_mesa and a.encerrado_em is not null
      order by a.encerrado_em desc limit 30
    ) h),'[]')
  ) into resultado;
  return resultado;
end $$;

create function public.operar_comanda(p_comanda uuid,p_acao text,p_dados jsonb default '{}') returns void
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
  if papel='GARCOM' and not exists(select 1 from public.atendimentos_garcons
    where restaurante_id=rid and atendimento_id=a.id and garcom_id=auth.uid()) then raise exception 'Comanda indisponível'; end if;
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

create or replace function public.encerrar_atendimento(p_atendimento uuid) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; a public.atendimentos%rowtype; v record;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('PROPRIETARIO','GERENTE','CAIXA');
  if rid is null then raise exception 'Somente a administração ou o caixa pode encerrar a mesa'; end if;
  select * into a from public.atendimentos where restaurante_id=rid and id=p_atendimento for update;
  if not found then raise exception 'Atendimento indisponível'; end if;
  if a.encerrado_em is not null then return; end if;
  select * into v from public.valores_comanda(rid,a.id);
  if v.pendentes>0 then raise exception 'Há itens pendentes neste atendimento'; end if;
  if v.pago<v.total then raise exception 'Registre o saldo pendente antes de encerrar a mesa'; end if;
  update public.atendimentos set encerrado_em=clock_timestamp(),encerrado_por=auth.uid() where id=a.id;
end $$;

revoke all on function public.planta_mesas(uuid),public.comanda_detalhes(uuid,uuid,uuid),public.operar_comanda(uuid,text,jsonb) from public,anon;
grant execute on function public.planta_mesas(uuid),public.comanda_detalhes(uuid,uuid,uuid),public.operar_comanda(uuid,text,jsonb) to authenticated;
create function public.operar_caixa(p_id uuid,p_acao text,p_dados jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; atual public.caixas%rowtype; valor numeric; motivo text; anterior public.movimentos_caixa%rowtype; disponivel numeric;
begin
  select restaurante_id into rid from public.identidade();
  if not public.financeiro_do(rid) then raise exception 'Acesso reservado ao caixa'; end if;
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

create function public.receber_comanda(p_id uuid,p_comanda uuid,p_valor numeric,p_forma text) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; a public.atendimentos%rowtype; v record; turno uuid; anterior public.pagamentos_comanda%rowtype;
begin
  select restaurante_id into rid from public.identidade();
  if not public.financeiro_do(rid) then raise exception 'Acesso reservado ao caixa'; end if;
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

create function public.estornar_pagamento(p_id uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; p public.pagamentos_comanda%rowtype;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('PROPRIETARIO','GERENTE');
  if rid is null then raise exception 'Somente a administração pode estornar pagamentos'; end if;
  if coalesce(length(trim(p_motivo)),0) not between 2 and 240 then raise exception 'Informe o motivo do estorno'; end if;
  select * into p from public.pagamentos_comanda where restaurante_id=rid and id=p_id;
  if not found then raise exception 'Pagamento indisponível'; end if;
  perform 1 from public.atendimentos where id=p.atendimento_id and restaurante_id=rid and encerrado_em is null for update;
  if not found then raise exception 'Estorno de comanda fechada indisponível'; end if;
  perform 1 from public.caixas where id=p.caixa_id and restaurante_id=rid and fechado_em is null for update;
  if not found then raise exception 'O caixa deste pagamento já foi fechado'; end if;
  update public.pagamentos_comanda set estornado_em=clock_timestamp(),estornado_por=auth.uid(),motivo_estorno=trim(p_motivo)
    where restaurante_id=rid and id=p_id and estornado_em is null;
  if found then perform public.registrar_evento_comanda(rid,p.atendimento_id,'Pagamento estornado',jsonb_build_object('descricao',trim(p_motivo))); end if;
end $$;

create function public.resumo_recebimentos(p_restaurante uuid,p_inicio date,p_fim date)
returns table(dia date,total numeric)
language sql stable security invoker set search_path='' as $$
  select (p.criado_em at time zone coalesce(f.name,'America/Sao_Paulo'))::date dia,sum(p.valor)
  from public.pagamentos_comanda p join public.restaurantes r on r.id=p.restaurante_id
  left join pg_catalog.pg_timezone_names f on f.name=r.fuso
  where p.restaurante_id=p_restaurante and public.financeiro_do(p_restaurante)
    and p.estornado_em is null and p_fim-p_inicio between 0 and 365
    and p.criado_em>=(p_inicio::timestamp at time zone coalesce(f.name,'America/Sao_Paulo'))
    and p.criado_em<((p_fim+1)::timestamp at time zone coalesce(f.name,'America/Sao_Paulo'))
  group by 1 order by 1
$$;

revoke all on function public.operar_caixa(uuid,text,jsonb),public.receber_comanda(uuid,uuid,numeric,text),
  public.estornar_pagamento(uuid,text),public.resumo_recebimentos(uuid,date,date) from public,anon;
grant execute on function public.operar_caixa(uuid,text,jsonb),public.receber_comanda(uuid,uuid,numeric,text),
  public.estornar_pagamento(uuid,text),public.resumo_recebimentos(uuid,date,date) to authenticated;

do $$ declare t text; begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    foreach t in array array['caixas','pagamentos_comanda','movimentos_caixa','eventos_comanda'] loop
      if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t)
        then execute format('alter publication supabase_realtime add table public.%I',t); end if;
    end loop;
  end if;
end $$;
create or replace function public.salvar_perfil_privado(p_restaurante uuid,p_id uuid,p_nome text,p_perfil public.perfil,
  p_ativo boolean,p_setores uuid[],p_login text default null) returns void
language plpgsql security definer set search_path='' as $$
declare identificador text;
begin
  if not exists(select 1 from public.identidade() where perfil='SUPER_ADMIN') then
    raise exception 'Acesso exclusivo do administrador';
  end if;
  if p_perfil is null or p_perfil not in ('GERENTE','GARCOM','COZINHA','BAR','BALCAO','CAIXA')
    or p_ativo is null or coalesce(length(trim(p_nome)),0) not between 2 and 100 then
    raise exception 'Nome, perfil ou situação inválidos';
  end if;
  select slug into identificador from public.restaurantes where id=p_restaurante for update;
  if identificador is null then raise exception 'Restaurante não encontrado'; end if;
  perform public.validar_setores_funcionario(p_restaurante,p_perfil,p_ativo,p_setores);
  if p_login is not null then
    if not exists(select 1 from public.restaurantes where id=p_restaurante and ativo)
      then raise exception 'Ative o restaurante antes de criar a conta'; end if;
    if p_login !~ '^[a-z0-9][a-z0-9._-]{1,39}$' or not exists(
      select 1 from auth.users where id=p_id and email=p_login||'@'||identificador||'.interno' and email_confirmed_at is not null)
      then raise exception 'Conta de equipe inválida'; end if;
    insert into public.usuarios(id,restaurante_id,nome,login,perfil,ativo)
      values(p_id,p_restaurante,trim(p_nome),p_login,p_perfil,p_ativo);
  else
    update public.usuarios set nome=trim(p_nome),perfil=p_perfil,ativo=p_ativo
      where id=p_id and restaurante_id=p_restaurante and perfil in ('GERENTE','GARCOM','COZINHA','BAR','BALCAO','CAIXA');
    if not found then raise exception 'Funcionário não encontrado'; end if;
    delete from public.usuarios_setores where restaurante_id=p_restaurante and usuario_id=p_id;
  end if;
  insert into public.usuarios_setores(restaurante_id,usuario_id,setor_id)
    select p_restaurante,p_id,s.id from unnest(p_setores) as s(id) on conflict do nothing;
end $$;


create function public.operar_item_comanda(p_item uuid,p_acao text,p_texto text) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; aid uuid; x public.pedido_itens%rowtype;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('PROPRIETARIO','GERENTE');
  if rid is null then raise exception 'Ação reservada à administração'; end if;
  select p.atendimento_id into aid from public.pedido_itens i join public.pedidos p
    on (p.restaurante_id,p.id)=(i.restaurante_id,i.pedido_id)
    where i.restaurante_id=rid and i.id=p_item;
  perform 1 from public.atendimentos where restaurante_id=rid and id=aid and encerrado_em is null for update;
  if not found then raise exception 'Comanda indisponível ou encerrada'; end if;
  select * into x from public.pedido_itens where restaurante_id=rid and id=p_item for update;
  if p_acao='OBSERVAR' then
    if x.status<>'NOVO' or coalesce(length(p_texto),0)>500 then raise exception 'A observação pode ser editada apenas antes do preparo'; end if;
    update public.pedido_itens set observacoes=nullif(trim(p_texto),'') where restaurante_id=rid and id=p_item;
    perform public.registrar_evento_comanda(rid,aid,'Observação atualizada',jsonb_build_object('descricao',x.nome));
  elsif p_acao='CANCELAR' then
    if coalesce(length(trim(p_texto)),0) not between 2 and 500 then raise exception 'Informe o motivo do cancelamento'; end if;
    if x.direto_na_conta and x.status='ENTREGUE' then perform public.cancelar_item_da_conta(x.id);
    elsif x.status in ('NOVO','PREPARANDO','PRONTO') then
      update public.pedido_itens set status='CANCELADO' where restaurante_id=rid and id=p_item;
      insert into public.movimentacoes_itens(restaurante_id,item_id,usuario_id,anterior,novo,motivo)
        values(rid,p_item,auth.uid(),x.status,'CANCELADO',trim(p_texto));
    else raise exception 'Item indisponível para cancelamento';
    end if;
    if x.direto_na_conta then
      perform public.registrar_evento_comanda(rid,aid,'Item removido da conta',jsonb_build_object('descricao',x.nome||' · '||trim(p_texto)));
    end if;
  else raise exception 'Ação inválida';
  end if;
end $$;
revoke all on function public.operar_item_comanda(uuid,text,text) from public,anon;
grant execute on function public.operar_item_comanda(uuid,text,text) to authenticated;

revoke execute on function public.cancelar_item_da_conta(uuid) from authenticated;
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
    elsif p_acao='CANCELADO' and length(trim(coalesce(p_motivo,''))) between 2 and 500 then prox:='CANCELADO';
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
    values(rid,p_item,auth.uid(),x.status,prox,case when prox in ('RECUSADO','CANCELADO') then trim(p_motivo) end);
  if prox in ('PRONTO','RECUSADO') then
    insert into public.notificacoes(restaurante_id,usuario_id,item_id,tipo)
    select rid,u.id,p_item,prox::text from public.usuarios u
    where u.restaurante_id=rid and u.id=garcom and u.ativo;
  end if;
end $$;


commit;
