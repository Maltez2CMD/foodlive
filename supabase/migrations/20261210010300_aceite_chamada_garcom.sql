alter table foodlive_private.chamadas_qr add column atendida_por uuid, add column comanda_id uuid;
create table foodlive_private.push_config (
  id boolean primary key default true check(id),
  chave_publica text not null check(chave_publica ~ '^[A-Za-z0-9_-]{87}$')
);
alter table foodlive_private.push_config enable row level security;
create function public.chave_publica_push() returns text
language sql stable security definer set search_path='' as $$
  select chave_publica from foodlive_private.push_config where exists(select 1 from public.identidade())
$$;
revoke all on function public.chave_publica_push() from public,anon;
grant execute on function public.chave_publica_push() to authenticated;
alter table public.notificacoes alter column item_id drop not null;
alter table public.notificacoes add column mesa_id uuid,
  add foreign key(restaurante_id,mesa_id) references public.mesas(restaurante_id,id),
  add constraint notificacoes_origem check (
    (tipo='CHAMADA_MESA' and mesa_id is not null and item_id is null)
    or (tipo<>'CHAMADA_MESA' and item_id is not null and mesa_id is null)
  );

create function foodlive_private.notificar_chamada_qr() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.notificacoes(restaurante_id,usuario_id,mesa_id,tipo,criado_em)
  select m.restaurante_id,u.id,m.id,'CHAMADA_MESA',new.chamada_em
  from public.mesas m join public.usuarios u on u.restaurante_id=m.restaurante_id
  left join public.atendimentos a on a.mesa_id=m.id and a.encerrado_em is null
  where m.id=new.mesa_id and u.ativo and not u.exigir_troca_senha and u.perfil='GARCOM'
    and (a.id is null or a.garcom_responsavel_id=u.id);
  return null;
end $$;
create trigger notificar_chamada_qr after insert or update of chamada_em on foodlive_private.chamadas_qr
for each row execute function foodlive_private.notificar_chamada_qr();

revoke all on function public.qr_atender(uuid) from authenticated;

create function public.qr_aceitar_chamada(p_mesa uuid,p_chamada_em timestamptz) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid; chamada foodlive_private.chamadas_qr; a public.atendimentos;
begin
  select restaurante_id into rid from public.identidade() where perfil='GARCOM';
  if rid is null then raise exception 'Somente o garçom pode aceitar chamados'; end if;
  perform 1 from public.mesas where id=p_mesa and restaurante_id=rid and ativo and qr_vaga is not null for update;
  if not found then raise exception 'Mesa indisponível'; end if;
  perform 1 from public.restaurantes where id=rid and ativo and plano='PDV' for share;
  if not found then raise exception 'Atendimento indisponível'; end if;
  select * into chamada from foodlive_private.chamadas_qr where mesa_id=p_mesa for update;
  if not found or chamada.chamada_em is distinct from p_chamada_em
    or chamada.chamada_em<=now()-interval '30 minutes' then raise exception 'O chamado não está mais disponível'; end if;
  if chamada.atendida_em is not null then
    if chamada.atendida_por=auth.uid() then return p_mesa; end if;
    raise exception 'Outro garçom já aceitou o chamado';
  end if;
  select * into a from public.atendimentos where mesa_id=p_mesa and restaurante_id=rid and encerrado_em is null for update;
  if found and a.garcom_responsavel_id is distinct from auth.uid() then
    raise exception 'Essa mesa já tem um responsável';
  end if;
  update foodlive_private.chamadas_qr set atendida_em=clock_timestamp(),atendida_por=auth.uid(),comanda_id=a.id where mesa_id=p_mesa;
  update public.notificacoes set lida_em=coalesce(lida_em,clock_timestamp())
    where restaurante_id=rid and mesa_id=p_mesa and tipo='CHAMADA_MESA' and criado_em=p_chamada_em;
  return p_mesa;
end $$;
revoke all on function public.qr_aceitar_chamada(uuid,timestamptz) from public,anon;
grant execute on function public.qr_aceitar_chamada(uuid,timestamptz) to authenticated;

create or replace function public.qr_fila() returns jsonb
language sql stable security definer set search_path='' as $$
  with ator as (
    select i.* from public.identidade() i join public.restaurantes r on r.id=i.restaurante_id
    where r.plano='PDV' and i.perfil in ('GARCOM','GERENTE','PROPRIETARIO','CAIXA','BALCAO')
  )
  select jsonb_build_object('chamadas',coalesce((
    select jsonb_agg(jsonb_build_object('mesa_id',m.id,'mesa',m.nome,'criado_em',c.chamada_em) order by c.chamada_em)
    from ator i join public.mesas m on m.restaurante_id=i.restaurante_id and m.ativo
    join foodlive_private.chamadas_qr c on c.mesa_id=m.id
    where i.perfil='GARCOM' and c.atendida_em is null and c.chamada_em>now()-interval '30 minutes'
      and not exists(select 1 from public.atendimentos a where a.mesa_id=m.id and a.encerrado_em is null
        and a.garcom_responsavel_id is not null and a.garcom_responsavel_id<>i.id)
  ),'[]'::jsonb),'reservas',coalesce((
    select jsonb_agg(jsonb_build_object('mesa_id',m.id,'mesa',m.nome) order by c.chamada_em)
    from ator i join public.mesas m on m.restaurante_id=i.restaurante_id and m.ativo and m.qr_vaga is not null
    join foodlive_private.chamadas_qr c on c.mesa_id=m.id and c.atendida_por=i.id
    where i.perfil='GARCOM' and c.comanda_id is null and c.chamada_em>now()-interval '30 minutes'
  ),'[]'::jsonb),'pedidos',coalesce((
    select jsonb_agg(jsonb_build_object('id',q.id,'mesa_id',m.id,'mesa',m.nome,'atendimento_id',a.id,
      'criado_em',q.criado_em,'itens',q.resumo) order by q.criado_em)
    from ator i join public.atendimentos a on a.restaurante_id=i.restaurante_id and a.encerrado_em is null
    join public.mesas m on m.id=a.mesa_id and m.ativo
    join foodlive_private.solicitacoes_qr q on q.atendimento_id=a.id and q.mesa_id=m.id
    where q.situacao='PENDENTE' and (i.perfil<>'GARCOM' or a.garcom_responsavel_id=i.id)
  ),'[]'::jsonb))
$$;

create or replace function public.reservar_push() returns table(id uuid,tipo text,tentativa integer,inscricoes jsonb)
language plpgsql security definer set search_path='' as $$
begin
  insert into public.notificacoes(restaurante_id,usuario_id,item_id,tipo)
  select x.restaurante_id,u.id,x.id,'ATRASO'
  from public.pedido_itens x join public.restaurantes r on r.id=x.restaurante_id and r.ativo
  join public.usuarios u on u.restaurante_id=r.id and u.ativo
  where x.status in ('NOVO','PREPARANDO') and x.criado_em+make_interval(mins=>r.limite_atraso)<=now()
  and (u.perfil in ('GERENTE','PROPRIETARIO') or
    (u.perfil in ('COZINHA','BAR') and exists(select 1 from public.usuarios_setores s
     where (s.restaurante_id,s.usuario_id,s.setor_id)=(x.restaurante_id,u.id,x.setor_id))))
  on conflict (usuario_id,item_id) where tipo='ATRASO' do nothing;
  return query with selected as (
    select n.id from public.notificacoes n
    where n.push_finalizado_em is null and coalesce(n.push_reservado_ate,'-infinity')<=now()
    order by n.criado_em limit 20 for update skip locked
  ), reserved as (
    update public.notificacoes n set push_reservado_ate=now()+interval '2 minutes',push_tentativas=n.push_tentativas+1
    from selected s where s.id=n.id returning n.*
  )
  select n.id,n.tipo,n.push_tentativas,coalesce((
    select jsonb_agg(jsonb_build_object('id',s.id,'subscription',s.subscription,'mesa',m.nome))
    from public.push_subscriptions s join public.usuarios u on (u.restaurante_id,u.id)=(s.restaurante_id,s.usuario_id)
    join public.restaurantes r on r.id=s.restaurante_id left join public.mesas m on m.id=n.mesa_id and m.restaurante_id=n.restaurante_id
    where s.usuario_id=n.usuario_id and s.restaurante_id=n.restaurante_id and s.endpoint_hash is not null and u.ativo and r.ativo
      and n.lida_em is null and n.criado_em>now()-interval '12 hours'
      and (n.tipo<>'CHAMADA_MESA' or (r.plano='PDV' and u.perfil='GARCOM' and m.ativo and m.qr_vaga is not null
        and exists(select 1 from foodlive_private.chamadas_qr c where c.mesa_id=m.id and c.chamada_em=n.criado_em
          and c.atendida_em is null and c.chamada_em>now()-interval '30 minutes')))
  ),'[]'::jsonb) from reserved n;
end $$;

create or replace function public.abrir_atendimento(p_mesa uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid; papel public.perfil; a public.atendimentos%rowtype;
begin
  select restaurante_id,perfil into rid,papel from public.identidade()
    where perfil in ('GARCOM','GERENTE','PROPRIETARIO','BALCAO','CAIXA');
  perform 1 from public.mesas where restaurante_id=rid and id=p_mesa and ativo for update;
  if not found then raise exception 'Mesa indisponível'; end if;
  select * into a from public.atendimentos where restaurante_id=rid and mesa_id=p_mesa and encerrado_em is null;
  if found then
    if papel='GARCOM' and a.garcom_responsavel_id is distinct from auth.uid() then
      raise exception 'Mesa em atendimento por outra pessoa';
    end if;
    return a.id;
  end if;
  if exists(select 1 from public.mesas where id=p_mesa and restaurante_id=rid and qr_vaga is not null) then
    if papel<>'GARCOM' then raise exception 'Somente o garçom pode abrir a comanda desta mesa'; end if;
    if exists(select 1 from foodlive_private.chamadas_qr c where c.mesa_id=p_mesa and c.comanda_id is null
      and c.atendida_por is not null and c.atendida_por<>auth.uid() and c.chamada_em>now()-interval '30 minutes') then
      raise exception 'Outro garçom já aceitou o chamado';
    end if;
  end if;
  insert into public.atendimentos(restaurante_id,mesa_id,garcom_responsavel_id)
    values(rid,p_mesa,auth.uid()) returning * into a;
  insert into public.atendimentos_garcons values(rid,a.id,auth.uid());
  update foodlive_private.chamadas_qr set comanda_id=a.id
    where mesa_id=p_mesa and atendida_por=auth.uid() and comanda_id is null;
  return a.id;
end $$;

create or replace function public.qr_chamar(p_token uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare mesa uuid;
begin
  select m.id into mesa from public.mesas m join public.restaurantes r on r.id=m.restaurante_id
    where m.qr_token=p_token and m.ativo and m.qr_vaga is not null and r.ativo and r.plano='PDV' for share of m,r;
  if not found then raise exception 'Chamada indisponível'; end if;
  insert into foodlive_private.chamadas_qr(mesa_id,chamada_em) values(mesa,clock_timestamp())
    on conflict(mesa_id) do update set chamada_em=excluded.chamada_em,atendida_em=null,atendida_por=null,comanda_id=null
    where foodlive_private.chamadas_qr.chamada_em<clock_timestamp()-interval '1 minute'
      and ((foodlive_private.chamadas_qr.atendida_em is not null and foodlive_private.chamadas_qr.comanda_id is not null)
        or foodlive_private.chamadas_qr.chamada_em<clock_timestamp()-interval '30 minutes');
  return found;
end $$;

create or replace function public.registrar_impressao(p_id uuid,p_comanda uuid,p_falha boolean default false) returns boolean
language plpgsql security definer set search_path='' as $$
declare rid uuid; anterior public.tentativas_impressao%rowtype; via boolean; encerrada boolean;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('BALCAO','CAIXA','PROPRIETARIO');
  if rid is null or p_id is null then raise exception 'Acesso reservado ao caixa'; end if;
  select encerrado_em is not null into encerrada from public.atendimentos
    where restaurante_id=rid and id=p_comanda and cancelado_em is null for update;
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
