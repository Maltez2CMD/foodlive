alter table public.caixas add column if not exists passagem_turno jsonb;

create or replace function foodlive_private.pendencias_do_turno(p_restaurante uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'mesa_id',m.id,'mesa',m.nome,'comanda_id',a.id,
      'em_producao',exists(select 1 from public.pedidos p join public.pedido_itens i on (i.restaurante_id,i.pedido_id)=(p.restaurante_id,p.id)
        where p.restaurante_id=a.restaurante_id and p.atendimento_id=a.id and i.status in ('NOVO','PREPARANDO','PRONTO'))
    ) order by m.nome,a.id),'[]'::jsonb)
  from public.atendimentos a
  join public.mesas m on (m.restaurante_id,m.id)=(a.restaurante_id,a.mesa_id)
  where a.restaurante_id=p_restaurante and a.encerrado_em is null
$$;
revoke all on function foodlive_private.pendencias_do_turno(uuid) from public,anon,authenticated;

create or replace function public.pendencias_fechamento_caixa() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare rid uuid;
begin
  select restaurante_id into rid from public.identidade()
  where perfil in ('BALCAO','CAIXA','GERENTE','PROPRIETARIO');
  if rid is null then raise exception 'Acesso reservado ao caixa'; end if;
  return foodlive_private.pendencias_do_turno(rid);
end $$;
revoke all on function public.pendencias_fechamento_caixa() from public,anon;
grant execute on function public.pendencias_fechamento_caixa() to authenticated;

-- Serialize new tabs with the closure's pending-table snapshot.
create or replace function foodlive_private.sincronizar_comanda_caixa() returns trigger
language plpgsql set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('caixa:'||new.restaurante_id::text,0));
  return new;
end $$;
revoke all on function foodlive_private.sincronizar_comanda_caixa() from public,anon,authenticated;
create or replace trigger sincronizar_comanda_caixa before insert on public.atendimentos
for each row execute function foodlive_private.sincronizar_comanda_caixa();

create or replace function public.operar_caixa(p_id uuid,p_acao text,p_dados jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; pendencias jsonb; sucessor uuid; fundo numeric; atual public.caixas%rowtype; valor numeric; motivo text; anterior public.movimentos_caixa%rowtype; disponivel numeric;
begin
  select restaurante_id, perfil into rid, papel from public.identidade();
  if rid is null or (papel not in ('BALCAO','CAIXA','PROPRIETARIO') and not (papel='GERENTE' and p_acao='FECHAR')) then
    raise exception 'Acesso reservado ao caixa';
  end if;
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
    pendencias:=foodlive_private.pendencias_do_turno(rid);
    if jsonb_array_length(pendencias)>0 then
      if papel not in ('GERENTE','PROPRIETARIO') then
        raise exception 'Há comandas abertas. Peça ao gerente ou proprietário para registrar a passagem de turno.';
      end if;
      motivo:=trim(p_dados->>'motivo');
      fundo:=(p_dados->>'fundo_proximo_turno')::numeric;
      if coalesce(length(motivo),0) not between 5 and 240
        or fundo is null or fundo<0 or fundo>100000000 or fundo<>round(fundo,2) then
        raise exception 'Informe o motivo da passagem e o fundo do próximo turno.';
      end if;
      if (select jsonb_agg(m->'comanda_id') from jsonb_array_elements(pendencias) m)
        is distinct from p_dados->'comandas_conferidas' then
        raise exception 'As comandas pendentes mudaram. Confira a lista novamente.';
      end if;
      sucessor:=gen_random_uuid();
    end if;
    update public.caixas set fechado_em=clock_timestamp(),fechado_por=auth.uid(),valor_contado=valor,
      passagem_turno=case when sucessor is not null then jsonb_build_object(
        'motivo',motivo,'autorizado_por',auth.uid(),'mesas',pendencias,'proximo_caixa_id',sucessor) end
    where id=p_id;
    if sucessor is not null then
      insert into public.caixas(id,restaurante_id,abertura,aberto_por,aberto_em)
      values(sucessor,rid,fundo,auth.uid(),clock_timestamp());
    end if;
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

create or replace function public.qr_decisao_estado(p_id uuid) returns text
language sql stable security definer set search_path='' as $$
  select q.situacao::text
  from public.identidade() i
  join foodlive_private.solicitacoes_qr q on q.restaurante_id=i.restaurante_id
  join public.atendimentos a on (a.restaurante_id,a.id)=(q.restaurante_id,q.atendimento_id)
  where q.id=p_id and i.perfil in ('GARCOM','GERENTE','PROPRIETARIO','CAIXA','BALCAO')
    and (i.perfil<>'GARCOM' or a.garcom_responsavel_id=i.id)
$$;
revoke all on function public.qr_decisao_estado(uuid) from public,anon;
grant execute on function public.qr_decisao_estado(uuid) to authenticated;
