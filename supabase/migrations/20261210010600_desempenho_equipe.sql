create function public.desempenho_equipe(p_restaurante uuid,p_inicio date,p_fim date)
returns table(garcom_id uuid,nome text,comandas bigint,total numeric,formas jsonb)
language sql stable security invoker set search_path='' as $$
  with limites as (
    select p_inicio::timestamp at time zone coalesce(tz.name,'America/Sao_Paulo') as inicio,
           (p_fim+1)::timestamp at time zone coalesce(tz.name,'America/Sao_Paulo') as fim
    from public.restaurantes r
    left join pg_catalog.pg_timezone_names tz on tz.name=r.fuso
    where r.id=p_restaurante and r.plano='PDV'
      and public.perfil_do(r.id)='PROPRIETARIO'
      and p_fim-p_inicio between 0 and 365
  ), recebimentos as (
    select a.garcom_responsavel_id as responsavel,a.id as comanda,p.forma,p.valor
    from limites l
    join public.pagamentos_comanda p on p.restaurante_id=p_restaurante
      and p.criado_em>=l.inicio and p.criado_em<l.fim and p.estornado_em is null
    join public.atendimentos a on (a.restaurante_id,a.id)=(p.restaurante_id,p.atendimento_id)
    where a.encerrado_em is not null and a.cancelado_em is null
  ), agregado as (
    select responsavel,forma,count(distinct comanda) as comandas,sum(valor) as total
    from recebimentos
    group by grouping sets ((responsavel),(responsavel,forma))
  )
  select t.responsavel,u.nome,t.comandas,t.total,
    (select jsonb_object_agg(f.forma,jsonb_build_object('comandas',f.comandas,'total',f.total))
     from agregado f where f.forma is not null and f.responsavel is not distinct from t.responsavel)
  from agregado t
  left join public.usuarios u on (u.restaurante_id,u.id)=(p_restaurante,t.responsavel)
  where t.forma is null
  order by t.responsavel is null,t.total desc,u.nome,t.responsavel
$$;

revoke all on function public.desempenho_equipe(uuid,date,date) from public,anon;
grant execute on function public.desempenho_equipe(uuid,date,date) to authenticated;
