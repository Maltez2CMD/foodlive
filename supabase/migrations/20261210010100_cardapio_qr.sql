alter table public.mesas add column qr_token uuid not null default gen_random_uuid() unique;
alter table public.mesas add column qr_vaga smallint check(qr_vaga between 1 and 10), add unique(restaurante_id,qr_vaga);
alter table public.atendimentos add column qr_sessao uuid not null default gen_random_uuid() unique;
alter table public.pedidos add column origem text not null default 'GARCOM' check (origem in ('GARCOM','QR'));

create table foodlive_private.solicitacoes_qr (
  id uuid primary key,
  restaurante_id uuid not null,
  mesa_id uuid not null,
  atendimento_id uuid not null,
  cliente uuid not null,
  itens jsonb not null,
  resumo jsonb not null,
  situacao text not null default 'PENDENTE' check(situacao in ('PENDENTE','ACEITA','RECUSADA')),
  criado_em timestamptz not null default clock_timestamp(),
  decidido_em timestamptz,
  foreign key(restaurante_id,mesa_id) references public.mesas(restaurante_id,id),
  foreign key(restaurante_id,atendimento_id) references public.atendimentos(restaurante_id,id)
);
create index solicitacoes_qr_atendimento on foodlive_private.solicitacoes_qr(atendimento_id,criado_em desc);
create index solicitacoes_qr_cliente on foodlive_private.solicitacoes_qr(mesa_id,cliente,criado_em desc);
create table foodlive_private.chamadas_qr (
  mesa_id uuid primary key references public.mesas(id) on delete cascade,
  chamada_em timestamptz not null,
  atendida_em timestamptz
);
alter table foodlive_private.solicitacoes_qr enable row level security;
alter table foodlive_private.chamadas_qr enable row level security;

create function foodlive_private.qr_produtos(p_restaurante uuid)
returns setof public.produtos language sql stable set search_path='' as $$
  select p.* from public.produtos p
  join public.categorias c on (c.restaurante_id,c.id)=(p.restaurante_id,p.categoria_id)
  join public.setores s on (s.restaurante_id,s.id)=(p.restaurante_id,p.setor_id)
  where p.restaurante_id=p_restaurante and p.disponivel and c.ativo and s.ativo
$$;

create function foodlive_private.qr_foto_publicada(p_foto text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.restaurantes r
    join lateral foodlive_private.qr_produtos(r.id) p on p.foto=p_foto
    where r.ativo and split_part(p_foto,'/',1)=r.id::text
      and exists(select 1 from public.mesas m where m.restaurante_id=r.id and m.ativo and m.qr_vaga is not null))
$$;
revoke all on function foodlive_private.qr_foto_publicada(text) from public;
grant execute on function foodlive_private.qr_foto_publicada(text) to anon,authenticated;
create policy fotos_cardapio_qr on storage.objects for select to anon,authenticated
using (bucket_id='cardapio' and storage.allow_any_operation(array['object.sign','object.sign_many'])
  and foodlive_private.qr_foto_publicada(name));

create function public.qr_mesa_estado(p_token uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('restaurante',r.nome,'mesa',m.nome,'plano',r.plano,
    'sessao',case when r.plano='PDV' and a.pagamento_solicitado_em is null then a.qr_sessao end)
  from public.mesas m join public.restaurantes r on r.id=m.restaurante_id
  left join public.atendimentos a on (a.restaurante_id,a.mesa_id)=(r.id,m.id) and a.encerrado_em is null
  where m.qr_token=p_token and m.ativo and m.qr_vaga is not null and r.ativo
$$;

create function public.qr_cardapio(p_token uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select public.qr_mesa_estado(p_token) || jsonb_build_object(
    'categorias',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'nome',c.nome) order by c.ordem,c.nome,c.id)
      from public.categorias c where c.restaurante_id=m.restaurante_id and c.ativo),'[]'::jsonb),
    'produtos',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'nome',p.nome,'descricao',p.descricao,
      'categoria_id',p.categoria_id,'preco',p.preco,
      'foto',case when split_part(p.foto,'/',1)=m.restaurante_id::text then p.foto end,
      'grupos',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'nome',g.nome,'minimo',g.minimo,
        'maximo',g.maximo,'obrigatorio',g.obrigatorio,
        'opcoes',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'nome',o.nome,'preco',o.preco) order by o.nome,o.id)
          from public.opcoes_adicionais o where o.restaurante_id=g.restaurante_id and o.grupo_id=g.id and o.disponivel),'[]'::jsonb))
        order by g.nome,g.id) from public.grupos_adicionais g
        where g.restaurante_id=p.restaurante_id and g.produto_id=p.id and g.ativo),'[]'::jsonb))
      order by p.nome,p.id) from foodlive_private.qr_produtos(m.restaurante_id) p),'[]'::jsonb))
  from public.mesas m where m.qr_token=p_token and m.ativo and m.qr_vaga is not null
$$;

create function foodlive_private.qr_validar_itens(p_restaurante uuid,p_itens jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare i jsonb; a jsonb; p public.produtos; o public.opcoes_adicionais; g public.grupos_adicionais;
  extras jsonb; resumo jsonb:='[]'; escolhas integer; quantidade integer;
begin
  if jsonb_typeof(p_itens) is distinct from 'array' or octet_length(p_itens::text)>96000 then
    raise exception 'Pedido inválido';
  end if;
  if jsonb_array_length(p_itens) not between 1 and 40 then raise exception 'Quantidade de itens inválida'; end if;
  for i in select value from jsonb_array_elements(p_itens) loop
    select * into p from foodlive_private.qr_produtos(p_restaurante) where id=(i->>'produto_id')::uuid;
    if not found then raise exception 'Produto indisponível'; end if;
    if p.preco is distinct from (i->>'preco')::numeric then raise exception 'Preço atualizado para %',p.nome; end if;
    quantidade:=(i->>'quantidade')::integer;
    if quantidade is null or quantidade not between 1 and 99 or length(coalesce(i->>'observacoes',''))>500
      or jsonb_typeof(i->'adicionais') is distinct from 'array' then raise exception 'Item inválido'; end if;
    if jsonb_array_length(i->'adicionais')>40 or exists(
      select 1 from jsonb_array_elements(i->'adicionais') x group by x->>'id' having count(*)>1
    ) then raise exception 'Seleção de adicionais inválida'; end if;
    for g in select * from public.grupos_adicionais
      where restaurante_id=p_restaurante and produto_id=p.id and ativo loop
      select count(*) into escolhas from jsonb_array_elements(i->'adicionais') x join public.opcoes_adicionais op
        on op.id=(x->>'id')::uuid and op.restaurante_id=g.restaurante_id and op.grupo_id=g.id;
      if escolhas>g.maximo or ((g.obrigatorio or escolhas>0) and escolhas<g.minimo) then
        raise exception 'Confira as escolhas do grupo %',g.nome;
      end if;
    end loop;
    extras:='[]';
    for a in select value from jsonb_array_elements(i->'adicionais') loop
      select op.* into o from public.opcoes_adicionais op join public.grupos_adicionais gr
        on (gr.restaurante_id,gr.id)=(op.restaurante_id,op.grupo_id)
      where op.id=(a->>'id')::uuid and op.restaurante_id=p_restaurante and op.disponivel and gr.ativo and gr.produto_id=p.id;
      if not found then raise exception 'Adicional indisponível'; end if;
      if o.preco is distinct from (a->>'preco')::numeric then raise exception 'Preço atualizado para %',o.nome; end if;
      extras:=extras || jsonb_build_array(jsonb_build_object('nome',o.nome,'preco',o.preco));
    end loop;
    resumo:=resumo || jsonb_build_array(jsonb_build_object('nome',p.nome,'quantidade',quantidade,
      'preco',p.preco,'adicionais',extras,'observacoes',i->>'observacoes'));
  end loop;
  return resumo;
end $$;

create function public.qr_enviar(p_token uuid,p_sessao uuid,p_cliente uuid,p_id uuid,p_itens jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare m public.mesas; a public.atendimentos; anterior foodlive_private.solicitacoes_qr; resumo jsonb;
begin
  if p_cliente is null or p_id is null or p_sessao is null then raise exception 'Pedido inválido'; end if;
  select * into m from public.mesas where qr_token=p_token and ativo and qr_vaga is not null;
  if not found then raise exception 'Mesa indisponível'; end if;
  select * into a from public.atendimentos where restaurante_id=m.restaurante_id and mesa_id=m.id
    and qr_sessao=p_sessao for update;
  if not found then raise exception 'Atendimento indisponível'; end if;
  select * into anterior from foodlive_private.solicitacoes_qr where id=p_id and atendimento_id=a.id and cliente=p_cliente;
  if found then
    if anterior.itens=p_itens then return anterior.id; end if;
    raise exception 'Identificador de solicitação já utilizado';
  end if;
  perform 1 from public.restaurantes where id=m.restaurante_id and ativo and plano='PDV' for share;
  if not found or a.encerrado_em is not null or a.pagamento_solicitado_em is not null then
    raise exception 'Esta mesa não está recebendo pedidos';
  end if;
  if (select count(*) from foodlive_private.solicitacoes_qr where atendimento_id=a.id
    and criado_em>clock_timestamp()-interval '1 minute')>=20
    or (select count(*) from foodlive_private.solicitacoes_qr where mesa_id=m.id and cliente=p_cliente
    and criado_em>clock_timestamp()-interval '1 minute')>=3 then
    raise exception 'Aguarde um minuto antes de enviar de novo';
  end if;
  resumo:=foodlive_private.qr_validar_itens(m.restaurante_id,p_itens);
  insert into foodlive_private.solicitacoes_qr(id,restaurante_id,mesa_id,atendimento_id,cliente,itens,resumo)
    values(p_id,m.restaurante_id,m.id,a.id,p_cliente,p_itens,resumo);
  return p_id;
end $$;

create function public.qr_status(p_token uuid,p_cliente uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(s) order by s.criado_em desc),'[]'::jsonb) from (
    select q.id,q.criado_em,case
      when q.situacao='PENDENTE' and (a.encerrado_em is not null or a.mesa_id<>q.mesa_id) then 'EXPIRADA'
      else q.situacao end as situacao
    from foodlive_private.solicitacoes_qr q
    join public.mesas m on m.id=q.mesa_id
    join public.restaurantes r on r.id=q.restaurante_id and r.ativo
    join public.atendimentos a on a.id=q.atendimento_id
    where m.qr_token=p_token and m.ativo and m.qr_vaga is not null and q.cliente=p_cliente
    order by q.criado_em desc limit 20
  ) s
$$;

create function public.qr_chamar(p_token uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare mesa uuid;
begin
  select m.id into mesa from public.mesas m join public.restaurantes r on r.id=m.restaurante_id
    where m.qr_token=p_token and m.ativo and m.qr_vaga is not null and r.ativo and r.plano='PDV' for share of m,r;
  if not found then raise exception 'Chamada indisponível'; end if;
  insert into foodlive_private.chamadas_qr(mesa_id,chamada_em) values(mesa,clock_timestamp())
    on conflict(mesa_id) do update set chamada_em=excluded.chamada_em,atendida_em=null
    where foodlive_private.chamadas_qr.chamada_em<clock_timestamp()-interval '1 minute'
      and (foodlive_private.chamadas_qr.atendida_em is not null
        or foodlive_private.chamadas_qr.chamada_em<clock_timestamp()-interval '30 minutes');
  return found;
end $$;

create function public.qr_fila() returns jsonb
language sql stable security definer set search_path='' as $$
  with ator as (
    select i.* from public.identidade() i join public.restaurantes r on r.id=i.restaurante_id
    where r.plano='PDV' and i.perfil in ('GARCOM','GERENTE','PROPRIETARIO','CAIXA','BALCAO')
  )
  select jsonb_build_object('chamadas',coalesce((
    select jsonb_agg(jsonb_build_object('mesa_id',m.id,'mesa',m.nome,'criado_em',c.chamada_em) order by c.chamada_em)
    from ator i join public.mesas m on m.restaurante_id=i.restaurante_id and m.ativo
    join foodlive_private.chamadas_qr c on c.mesa_id=m.id
    where c.atendida_em is null and c.chamada_em>now()-interval '30 minutes'
  ),'[]'::jsonb),'pedidos',coalesce((
    select jsonb_agg(jsonb_build_object('id',q.id,'mesa_id',m.id,'mesa',m.nome,'atendimento_id',a.id,
      'criado_em',q.criado_em,'itens',q.resumo) order by q.criado_em)
    from ator i join public.atendimentos a on a.restaurante_id=i.restaurante_id and a.encerrado_em is null
    join public.mesas m on m.id=a.mesa_id and m.ativo
    join foodlive_private.solicitacoes_qr q on q.atendimento_id=a.id and q.mesa_id=m.id
    where q.situacao='PENDENTE' and (i.perfil<>'GARCOM' or a.garcom_responsavel_id=i.id)
  ),'[]'::jsonb))
$$;

create function public.qr_atender(p_mesa uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  update foodlive_private.chamadas_qr c set atendida_em=clock_timestamp()
  from public.mesas m join public.restaurantes r on r.id=m.restaurante_id
  join public.identidade() i on i.restaurante_id=r.id
  where c.mesa_id=m.id and m.id=p_mesa and r.plano='PDV'
    and i.perfil in ('GARCOM','GERENTE','PROPRIETARIO','CAIXA','BALCAO') and c.atendida_em is null;
end $$;

create function public.qr_decidir(p_id uuid,p_aceitar boolean) returns text
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; q foodlive_private.solicitacoes_qr; a public.atendimentos; itens jsonb;
begin
  select restaurante_id,perfil into rid,papel from public.identidade()
    where perfil in ('GARCOM','GERENTE','PROPRIETARIO','CAIXA','BALCAO');
  select * into q from foodlive_private.solicitacoes_qr where id=p_id and restaurante_id=rid;
  if not found or p_aceitar is null then raise exception 'Solicitação indisponível'; end if;
  -- enviar_pedido locks the order id before the attendance.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text,0));
  select * into a from public.atendimentos where id=q.atendimento_id and restaurante_id=rid for update;
  if not found or (papel='GARCOM' and a.garcom_responsavel_id is distinct from auth.uid()) then
    raise exception 'Solicitação indisponível';
  end if;
  select * into q from foodlive_private.solicitacoes_qr where id=p_id and restaurante_id=rid for update;
  if q.situacao<>'PENDENTE' then return q.situacao; end if;
  perform 1 from public.restaurantes where id=rid and ativo and plano='PDV' for share;
  if not found or a.encerrado_em is not null or a.mesa_id<>q.mesa_id then raise exception 'Atendimento indisponível'; end if;
  if p_aceitar then
    if a.pagamento_solicitado_em is not null then raise exception 'Comanda aguardando pagamento'; end if;
    if not exists(select 1 from public.mesas where id=q.mesa_id and ativo) then raise exception 'Mesa indisponível'; end if;
    select jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'produto_id',i->'produto_id','preco',i->'preco',
      'quantidade',i->'quantidade','observacoes',i->'observacoes','adicionais',i->'adicionais'))
      into itens from jsonb_array_elements(q.itens) i;
    perform public.enviar_pedido(q.id,a.id,itens);
    update public.pedidos set origem='QR' where id=q.id and restaurante_id=rid;
  end if;
  update foodlive_private.solicitacoes_qr set situacao=case when p_aceitar then 'ACEITA' else 'RECUSADA' end,
    decidido_em=clock_timestamp() where id=q.id returning situacao into q.situacao;
  return q.situacao;
end $$;

revoke all on function public.qr_mesa_estado(uuid),public.qr_cardapio(uuid),public.qr_enviar(uuid,uuid,uuid,uuid,jsonb),
  public.qr_status(uuid,uuid),public.qr_chamar(uuid),public.qr_fila(),public.qr_atender(uuid),public.qr_decidir(uuid,boolean) from public,anon,authenticated;
grant execute on function public.qr_mesa_estado(uuid),public.qr_cardapio(uuid),public.qr_enviar(uuid,uuid,uuid,uuid,jsonb),
  public.qr_status(uuid,uuid),public.qr_chamar(uuid) to anon,authenticated;
grant execute on function public.qr_fila(),public.qr_atender(uuid),public.qr_decidir(uuid,boolean) to authenticated;

create function public.qr_configurar_mesa(p_mesa uuid,p_ativar boolean) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; vaga smallint;
begin
  select restaurante_id into rid from public.identidade() where perfil='PROPRIETARIO';
  if rid is null or p_ativar is null then raise exception 'Acesso exclusivo do proprietário'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('qr-mesas:'||rid::text,0));
  select qr_vaga into vaga from public.mesas where id=p_mesa and restaurante_id=rid and (ativo or not p_ativar) for update;
  if not found then raise exception 'Mesa indisponível'; end if;
  if not p_ativar then
    update public.mesas set qr_vaga=null where id=p_mesa and restaurante_id=rid;
  elsif vaga is null then
    select n into vaga from generate_series(1,10) n
      where not exists(select 1 from public.mesas where restaurante_id=rid and qr_vaga=n) order by n limit 1;
    if vaga is null then raise exception 'O restaurante já utiliza os dez QRs'; end if;
    update public.mesas set qr_vaga=vaga where id=p_mesa and restaurante_id=rid;
  end if;
end $$;
revoke all on function public.qr_configurar_mesa(uuid,boolean) from public,anon;
grant execute on function public.qr_configurar_mesa(uuid,boolean) to authenticated;
