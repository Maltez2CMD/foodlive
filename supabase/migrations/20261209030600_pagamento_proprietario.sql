create or replace function public.encerrar_atendimento(p_atendimento uuid) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; a public.atendimentos%rowtype; v record;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('BALCAO','CAIXA','PROPRIETARIO');
  if rid is null then raise exception 'Somente o caixa, o balcão ou o proprietário pode encerrar a mesa'; end if;
  select * into a from public.atendimentos where restaurante_id=rid and id=p_atendimento for update;
  if not found then raise exception 'Atendimento indisponível'; end if;
  if a.encerrado_em is not null then return; end if;
  select * into v from public.valores_comanda(rid,a.id);
  if v.pendentes>0 then raise exception 'Há itens pendentes neste atendimento'; end if;
  if v.pago<v.total then raise exception 'Registre o saldo pendente antes de encerrar a mesa'; end if;
  update public.atendimentos set encerrado_em=clock_timestamp(),encerrado_por=auth.uid() where id=a.id;
end $$;

create or replace function public.operar_caixa(p_id uuid,p_acao text,p_dados jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; atual public.caixas%rowtype; valor numeric; motivo text; anterior public.movimentos_caixa%rowtype; disponivel numeric;
begin
  select restaurante_id into rid from public.identidade();
  if not exists(select 1 from public.identidade() where restaurante_id=rid and perfil in ('BALCAO','CAIXA','PROPRIETARIO')) then raise exception 'Acesso reservado ao caixa'; end if;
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

create or replace function public.receber_comanda_v1(p_id uuid,p_comanda uuid,p_valor numeric,p_forma text,p_dinheiro_entregue numeric) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; a public.atendimentos%rowtype; v record; turno uuid; anterior public.pagamentos_comanda%rowtype;
begin
  select restaurante_id into rid from public.identidade();
  if not exists(select 1 from public.identidade() where restaurante_id=rid and perfil in ('BALCAO','CAIXA','PROPRIETARIO')) then raise exception 'Acesso reservado ao caixa'; end if;
  if p_id is null or p_valor is null or p_valor<=0 or p_valor<>round(p_valor,2)
    or (p_dinheiro_entregue is not null and (p_forma<>'DINHEIRO' or p_dinheiro_entregue not between p_valor and 9999999999.99 or p_dinheiro_entregue<>round(p_dinheiro_entregue,2)))
    or coalesce(p_forma,'') not in ('DINHEIRO','PIX','DEBITO','CREDITO','OUTRO') then raise exception 'Pagamento inválido'; end if;
  select * into a from public.atendimentos where restaurante_id=rid and id=p_comanda for update;
  if not found then raise exception 'Comanda indisponível'; end if;
  select * into anterior from public.pagamentos_comanda where id=p_id and restaurante_id=rid;
  if found then
    if (anterior.atendimento_id,anterior.valor,anterior.forma)=(p_comanda,p_valor,p_forma)
      and anterior.dinheiro_entregue is not distinct from p_dinheiro_entregue then return; end if;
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
  insert into public.pagamentos_comanda(id,restaurante_id,atendimento_id,caixa_id,operador,valor,forma,dinheiro_entregue)
    values(p_id,rid,p_comanda,turno,auth.uid(),p_valor,p_forma,p_dinheiro_entregue);
  perform public.registrar_evento_comanda(rid,a.id,'Pagamento registrado',jsonb_build_object('descricao','R$ '||p_valor||' · '||p_forma));
end $$;

create or replace function public.registrar_impressao(p_id uuid,p_comanda uuid,p_falha boolean default false) returns boolean
language plpgsql security definer set search_path='' as $$
declare rid uuid; anterior public.tentativas_impressao%rowtype; via boolean; encerrada boolean;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('BALCAO','CAIXA','PROPRIETARIO');
  if rid is null or p_id is null then raise exception 'Acesso reservado ao caixa'; end if;
  select encerrado_em is not null into encerrada from public.atendimentos
    where restaurante_id=rid and id=p_comanda and encerrado_em is not null and cancelado_em is null for update;
  if not found then raise exception 'Comanda indisponível'; end if;
  select * into anterior from public.tentativas_impressao where id=p_id and restaurante_id=rid and atendimento_id=p_comanda and operador=auth.uid();
  if found then
    if p_falha then
      update public.tentativas_impressao set falhou_em=coalesce(falhou_em,clock_timestamp()) where id=p_id;
    end if;
    return anterior.segunda_via;
  end if;
  if p_falha then raise exception 'Solicitação de impressão indisponível'; end if;
  select exists(select 1 from public.tentativas_impressao where restaurante_id=rid and atendimento_id=p_comanda and final=encerrada and falhou_em is null)
    into via;
  insert into public.tentativas_impressao(id,restaurante_id,atendimento_id,operador,final,segunda_via)
    values(p_id,rid,p_comanda,auth.uid(),encerrada,via);
  return via;
end $$;
