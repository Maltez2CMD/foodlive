alter policy operacao_notificacoes on public.notificacoes
  using (usuario_id=auth.uid() and public.perfil_do(restaurante_id)='GARCOM');

create or replace function public.ler_notificacao(p_id uuid) returns void
language sql security definer set search_path='' as $$
  update public.notificacoes set lida_em=coalesce(lida_em,now())
  where id=p_id and usuario_id=auth.uid() and public.perfil_do(restaurante_id)='GARCOM'
$$;

create or replace function public.salvar_push(p_subscription jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid; endpoint text := p_subscription->>'endpoint'; chave text := p_subscription#>>'{keys,p256dh}'; token text := p_subscription#>>'{keys,auth}';
begin
  select restaurante_id into rid from public.identidade() where perfil='GARCOM';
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

create or replace function public.reservar_push() returns table(id uuid,tipo text,tentativa integer,inscricoes jsonb)
language plpgsql security definer set search_path='' as $$
begin
  insert into public.notificacoes(restaurante_id,usuario_id,item_id,tipo)
  select x.restaurante_id,u.id,x.id,'ATRASO'
  from public.pedido_itens x join public.restaurantes r on r.id=x.restaurante_id and r.ativo
  join public.pedidos p on (p.restaurante_id,p.id)=(x.restaurante_id,x.pedido_id)
  join public.usuarios u on (u.restaurante_id,u.id)=(p.restaurante_id,p.garcom_id)
    and u.ativo and not u.exigir_troca_senha and u.perfil='GARCOM'
  where x.status in ('NOVO','PREPARANDO') and x.criado_em+make_interval(mins=>r.limite_atraso)<=now()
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
    where s.usuario_id=n.usuario_id and s.restaurante_id=n.restaurante_id and s.endpoint_hash is not null and u.ativo and not u.exigir_troca_senha and u.perfil='GARCOM' and r.ativo
      and n.lida_em is null and n.criado_em>now()-interval '12 hours'
  ),'[]'::jsonb) from reserved n;
end $$;
