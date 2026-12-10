alter table public.pagamentos_comanda add column dinheiro_entregue numeric(12,2)
  check (dinheiro_entregue is null or (forma='DINHEIRO' and dinheiro_entregue>=valor));

create index atendimentos_fechados_por_data on public.atendimentos(restaurante_id,encerrado_em)
  where encerrado_em is not null and cancelado_em is null;

create or replace function public.receber_comanda_v1(p_id uuid,p_comanda uuid,p_valor numeric,p_forma text,p_dinheiro_entregue numeric) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; a public.atendimentos%rowtype; v record; turno uuid; anterior public.pagamentos_comanda%rowtype;
begin
  select restaurante_id into rid from public.identidade();
  if not exists(select 1 from public.identidade() where restaurante_id=rid and perfil in ('BALCAO','CAIXA')) then raise exception 'Acesso reservado ao caixa'; end if;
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

revoke all on function public.receber_comanda_v1(uuid,uuid,numeric,text,numeric) from public,anon;
grant execute on function public.receber_comanda_v1(uuid,uuid,numeric,text,numeric) to authenticated;

create or replace function public.receber_comanda(p_id uuid,p_comanda uuid,p_valor numeric,p_forma text) returns void
language sql security invoker set search_path='' as $$
  select public.receber_comanda_v1(p_id,p_comanda,p_valor,p_forma,null)
$$;

create table public.tentativas_impressao (
  id uuid primary key,
  restaurante_id uuid not null,
  atendimento_id uuid not null,
  operador uuid not null references public.usuarios(id),
  solicitada_em timestamptz not null default clock_timestamp(),
  final boolean not null,
  segunda_via boolean not null,
  falhou_em timestamptz,
  foreign key (restaurante_id,atendimento_id) references public.atendimentos(restaurante_id,id)
);
create index tentativas_impressao_comanda on public.tentativas_impressao(restaurante_id,atendimento_id);
alter table public.tentativas_impressao enable row level security;
revoke all on public.tentativas_impressao from public,anon,authenticated;
grant select on public.tentativas_impressao to authenticated;
create policy leitura_impressao on public.tentativas_impressao for select to authenticated using (public.financeiro_do(restaurante_id));

create function public.registrar_impressao(p_id uuid,p_comanda uuid,p_falha boolean default false) returns boolean
language plpgsql security definer set search_path='' as $$
declare rid uuid; anterior public.tentativas_impressao%rowtype; via boolean; encerrada boolean;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('BALCAO','CAIXA');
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
revoke all on function public.registrar_impressao(uuid,uuid,boolean) from public,anon;
grant execute on function public.registrar_impressao(uuid,uuid,boolean) to authenticated;

create function public.resumo_financeiro_restaurante(p_restaurante uuid,p_inicio date,p_fim date) returns jsonb
language sql stable security invoker set search_path='' as $$
  with limites as (
    select p_inicio::timestamp at time zone coalesce(tz.name,'America/Sao_Paulo') as inicio,
           (p_fim+1)::timestamp at time zone coalesce(tz.name,'America/Sao_Paulo') as fim
    from public.restaurantes r left join pg_catalog.pg_timezone_names tz on tz.name=r.fuso
    where r.id=p_restaurante and public.admin_do(p_restaurante) and p_fim-p_inicio between 0 and 365
  ), formas as (
    select p.forma,sum(p.valor) total
    from public.pagamentos_comanda p cross join limites l
    where p.restaurante_id=p_restaurante and p.estornado_em is null and p.criado_em>=l.inicio and p.criado_em<l.fim
    group by p.forma
  ), comandas as (
    select a.id,sum(p.valor) total from public.atendimentos a
    join public.pagamentos_comanda p on (p.restaurante_id,p.atendimento_id)=(a.restaurante_id,a.id) and p.estornado_em is null
    cross join limites l
    where a.restaurante_id=p_restaurante and a.cancelado_em is null and a.encerrado_em>=l.inicio and a.encerrado_em<l.fim
    group by a.id
  )
  select jsonb_build_object('ticket_medio',(select round(avg(total),2) from comandas),
    'formas',coalesce((select jsonb_agg(to_jsonb(formas) order by formas.forma) from formas),'[]'::jsonb))
  from limites
$$;
revoke all on function public.resumo_financeiro_restaurante(uuid,date,date) from public,anon;
grant execute on function public.resumo_financeiro_restaurante(uuid,date,date) to authenticated;

create function public.historico_comandas(p_busca text default '')
returns table(id uuid,mesa_id uuid,mesa text,encerrado_em timestamptz,cancelado_em timestamptz,pago numeric,atendente text)
language sql stable security definer set search_path='' as $$
  select a.id,a.mesa_id,m.nome,a.encerrado_em,a.cancelado_em,
    coalesce((select sum(p.valor) from public.pagamentos_comanda p
      where (p.restaurante_id,p.atendimento_id)=(a.restaurante_id,a.id) and p.estornado_em is null),0),u.nome
  from public.identidade() i join public.atendimentos a on a.restaurante_id=i.restaurante_id
  join public.mesas m on (m.restaurante_id,m.id)=(a.restaurante_id,a.mesa_id)
  left join public.usuarios u on (u.restaurante_id,u.id)=(a.restaurante_id,a.garcom_responsavel_id)
  where i.perfil in ('BALCAO','CAIXA','PROPRIETARIO','GERENTE') and a.encerrado_em is not null
    and position(lower(left(trim(coalesce(p_busca,'')),80)) in lower(concat_ws(' ',m.nome,a.id,u.nome)))>0
  order by a.encerrado_em desc,a.id limit 100
$$;
revoke all on function public.historico_comandas(text) from public,anon;
grant execute on function public.historico_comandas(text) to authenticated;
