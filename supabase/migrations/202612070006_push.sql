begin;
create or replace function public.registrar_proprietario(p_id uuid,p_restaurante uuid,p_nome text,p_login text)
returns void language plpgsql security definer set search_path='' as $$
declare s text;
begin
  if not exists(select 1 from public.identidade() where perfil='SUPER_ADMIN') then raise exception 'Sem permissão'; end if;
  select slug into s from public.restaurantes where id=p_restaurante and ativo for update;
  if s is null or coalesce(length(trim(p_nome)),0) not between 2 and 100 or not exists(
    select 1 from auth.users where id=p_id and email_confirmed_at is not null
    and (lower(email)=lower(p_login) and lower(email) not like '%.interno' or email=p_login||'@'||s||'.interno')
  ) then raise exception 'Usuário inválido'; end if;
  if exists(select 1 from public.usuarios where restaurante_id=p_restaurante and perfil='PROPRIETARIO') then raise exception 'Proprietário já cadastrado'; end if;
  insert into public.usuarios(id,restaurante_id,nome,login,perfil) values(p_id,p_restaurante,trim(p_nome),lower(p_login),'PROPRIETARIO');
end $$;
create or replace function public.criar_restaurante(p_nome text,p_slug text) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
  if not exists(select 1 from public.identidade() where perfil='SUPER_ADMIN') then raise exception 'Sem permissão'; end if;
  if coalesce(length(trim(p_nome)),0) not between 2 and 100 or coalesce(length(p_slug),0) not between 3 and 48
    or p_slug='plataforma' or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then raise exception 'Dados do restaurante inválidos'; end if;
  insert into public.restaurantes(nome,slug) values(trim(p_nome),p_slug) returning id into rid;
  insert into public.setores(restaurante_id,nome) values(rid,'Cozinha'),(rid,'Bar');
  return rid;
end $$;

alter table public.push_subscriptions add column endpoint_hash text;
create unique index gastroflow_push_endpoint on public.push_subscriptions(endpoint_hash) where endpoint_hash is not null;
alter table public.notificacoes add column push_finalizado_em timestamptz;
alter table public.notificacoes add column push_reservado_ate timestamptz;
alter table public.notificacoes add column push_tentativas integer not null default 0;
alter table public.notificacoes add column push_falhou boolean not null default false;
create unique index gastroflow_alerta_atraso on public.notificacoes(usuario_id,item_id) where tipo='ATRASO';
create index gastroflow_push_fila on public.notificacoes(criado_em) where push_finalizado_em is null;

create function public.salvar_push(p_subscription jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; endpoint text := p_subscription->>'endpoint'; chave text := p_subscription#>>'{keys,p256dh}'; token text := p_subscription#>>'{keys,auth}';
begin
  select restaurante_id into rid from public.identidade();
  if rid is null or coalesce(length(endpoint),0) not between 24 and 2048
    or endpoint !~ '^https://(fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com|web[.]push[.]apple[.]com|[a-z0-9-]+[.]notify[.]windows[.]com)/[A-Za-z0-9_./:~%+?&=-]+$'
    or coalesce(chave,'') !~ '^[A-Za-z0-9_-]{87}$' or coalesce(token,'') !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'Inscrição de notificação inválida';
  end if;
  insert into public.push_subscriptions(restaurante_id,usuario_id,subscription,endpoint_hash)
  values(rid,auth.uid(),jsonb_build_object('endpoint',endpoint,'keys',jsonb_build_object('p256dh',chave,'auth',token)),encode(sha256(convert_to(endpoint,'UTF8')),'hex'))
  on conflict(endpoint_hash) where endpoint_hash is not null do update
  set restaurante_id=excluded.restaurante_id,usuario_id=excluded.usuario_id,subscription=excluded.subscription;
end $$;
create function public.remover_push(p_endpoint text) returns void
language sql security definer set search_path='' as $$
  delete from public.push_subscriptions where usuario_id=auth.uid() and endpoint_hash=encode(sha256(convert_to(p_endpoint,'UTF8')),'hex')
$$;
create function public.reservar_push() returns table(id uuid,tipo text,tentativa integer,inscricoes jsonb)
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
    select jsonb_agg(jsonb_build_object('id',s.id,'subscription',s.subscription))
    from public.push_subscriptions s join public.usuarios u on (u.restaurante_id,u.id)=(s.restaurante_id,s.usuario_id)
    join public.restaurantes r on r.id=s.restaurante_id
    where s.usuario_id=n.usuario_id and s.restaurante_id=n.restaurante_id and s.endpoint_hash is not null and u.ativo and r.ativo
      and n.lida_em is null and n.criado_em>now()-interval '12 hours'
  ),'[]'::jsonb) from reserved n;
end $$;
create function public.concluir_push(p_id uuid,p_tentativa integer,p_falhou boolean) returns void
language sql security definer set search_path='' as $$
  update public.notificacoes set push_finalizado_em=now(),push_falhou=p_falhou
  where id=p_id and push_tentativas=p_tentativa
$$;
revoke all on function public.salvar_push(jsonb),public.remover_push(text),public.reservar_push(),public.concluir_push(uuid,integer,boolean) from public,anon,authenticated;
grant execute on function public.salvar_push(jsonb),public.remover_push(text) to authenticated;
grant execute on function public.reservar_push(),public.concluir_push(uuid,integer,boolean) to service_role;
grant select,delete on public.push_subscriptions to service_role;
commit;
