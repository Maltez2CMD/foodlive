create or replace function public.plataforma_resumo(p_mes date default current_date,p_ativo boolean default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare resultado jsonb;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  with restaurantes as (select * from public.restaurantes where p_ativo is null or ativo=p_ativo),
  usuarios as (select * from public.usuarios where restaurante_id in(select id from restaurantes) or (p_ativo is null and restaurante_id is null)),
  contratos_plataforma as (select * from public.contratos_plataforma where restaurante_id in(select id from restaurantes)),
  cobrancas_plataforma as (select * from public.cobrancas_plataforma where restaurante_id in(select id from restaurantes)),
  recebimentos_plataforma as (select * from public.recebimentos_plataforma where cobranca_id in(select id from cobrancas_plataforma)),
  auditoria as (select * from public.auditoria where restaurante_id in(select id from restaurantes) or (p_ativo is null and restaurante_id is null))
  select jsonb_build_object(
    'restaurantes',(select count(*) from restaurantes),
    'ativos',(select count(*) from restaurantes where ativo),
    'suspensos',(select count(*) from restaurantes where not ativo),
    'novos_mes',(select count(*) from restaurantes where criado_em>=date_trunc('month',p_mes) and criado_em<date_trunc('month',p_mes)+interval '1 month'),
    'isentos',(select count(*) from contratos_plataforma where vigente_desde<=current_date and (vigente_ate is null or vigente_ate>=current_date) and isento),
    'proprietarios',(select count(*) from usuarios where perfil='PROPRIETARIO'),
    'funcionarios',(select count(*) from usuarios where perfil not in ('PROPRIETARIO','SUPER_ADMIN')),
    'usuarios_ativos',(select count(*) from usuarios where ativo),
    'mensalidade_contratada',(select coalesce(sum(mensalidade-desconto),0) from contratos_plataforma where vigente_desde<=current_date and (vigente_ate is null or vigente_ate>=current_date) and not isento),
    'previsto_mes',(select coalesce(sum(valor_final),0) from cobrancas_plataforma where status='PENDENTE' and competencia=date_trunc('month',p_mes)::date),
    'recebido_mes',(select coalesce(sum(case when tipo='RECEBIMENTO' then valor else -valor end),0) from recebimentos_plataforma where date_trunc('month',data_pagamento)=date_trunc('month',p_mes)),
    'recebido_ano',(select coalesce(sum(case when tipo='RECEBIMENTO' then valor else -valor end),0) from recebimentos_plataforma where date_trunc('year',data_pagamento)=date_trunc('year',p_mes)),
    'pendente',(select coalesce(sum(saldo),0) from (select greatest(0,f.valor_final-coalesce(sum(case when p.tipo='RECEBIMENTO' then p.valor else -p.valor end),0)) saldo
      from cobrancas_plataforma f left join recebimentos_plataforma p on p.cobranca_id=f.id where f.status='PENDENTE' group by f.id,f.valor_final)x),
    'vencido',(select coalesce(sum(saldo),0) from (select greatest(0,f.valor_final-coalesce(sum(case when p.tipo='RECEBIMENTO' then p.valor else -p.valor end),0)) saldo
      from cobrancas_plataforma f left join recebimentos_plataforma p on p.cobranca_id=f.id where f.status='PENDENTE' and f.vencimento<current_date group by f.id,f.valor_final)x),
    'inadimplentes',(select count(distinct x.restaurante_id) from (select f.restaurante_id,f.id,f.valor_final,
      coalesce(sum(case when p.tipo='RECEBIMENTO' then p.valor else -p.valor end),0) pago from cobrancas_plataforma f
      left join recebimentos_plataforma p on p.cobranca_id=f.id where f.status='PENDENTE' and f.vencimento<current_date group by f.id,f.restaurante_id,f.valor_final) x where x.valor_final>x.pago),
    'tendencia_restaurantes',(select coalesce(jsonb_agg(jsonb_build_object('mes',m.mes,'total',coalesce(r.total,0)) order by m.mes),'[]'::jsonb) from
      (select generate_series(date_trunc('month',p_mes)-interval '11 months',date_trunc('month',p_mes),interval '1 month')::date mes)m
      left join lateral(select count(*) total from restaurantes x where date_trunc('month',x.criado_em)=m.mes)r on true),
    'tendencia_recebimentos',(select coalesce(jsonb_agg(jsonb_build_object('mes',m.mes,'total',coalesce(r.total,0)) order by m.mes),'[]'::jsonb) from
      (select generate_series(date_trunc('month',p_mes)-interval '11 months',date_trunc('month',p_mes),interval '1 month')::date mes)m
      left join lateral(select coalesce(sum(case when x.tipo='RECEBIMENTO' then x.valor else -x.valor end),0) total from recebimentos_plataforma x where date_trunc('month',x.data_pagamento)=m.mes)r on true),
    'proximos_vencimentos',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'restaurante',r.nome,'vencimento',f.vencimento,'saldo',f.valor_final-coalesce(x.pago,0)) order by f.vencimento),'[]'::jsonb)
      from cobrancas_plataforma f join restaurantes r on r.id=f.restaurante_id left join lateral
      (select sum(case when p.tipo='RECEBIMENTO' then p.valor else -p.valor end) pago from recebimentos_plataforma p where p.cobranca_id=f.id)x on true
      where f.status='PENDENTE' and f.vencimento between current_date and current_date+30 and f.valor_final>coalesce(x.pago,0)),
    'atividades',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'restaurante_id',a.restaurante_id,'usuario_id',a.usuario_id,'tabela',a.tabela,'acao',a.acao,'criado_em',a.criado_em) order by a.criado_em desc),'[]'::jsonb) from (select * from auditoria order by criado_em desc limit 30)a)
  ) into resultado;
  return resultado;
end $$;
