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
  on conflict do nothing;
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
