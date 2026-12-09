begin;

create table public.ficha_privada_foodlive (
  restaurante_id uuid primary key references public.restaurantes(id),
  razao_social text, documento text, email_contato text, endereco text, observacao_admin text
);
alter table public.ficha_privada_foodlive enable row level security;
revoke all on public.ficha_privada_foodlive from public, anon, authenticated;
-- Commercial and support events are private even when they identify a tenant.
create policy auditoria_privada_foodlive on public.auditoria as restrictive for select to authenticated
using ((tabela not in ('contratos_plataforma','recebimentos_plataforma','cobrancas_plataforma','chamados_suporte','configuracoes_foodlive','ficha_privada_foodlive')
  and acao not in ('EDITAR_DADOS','REATIVAR','SUSPENDER','DESATIVAR_USUARIO','REATIVAR_USUARIO'))
  or exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'));
alter table public.usuarios add column if not exists exigir_troca_senha boolean not null default false;

create or replace function public.marcar_senha_inicial() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.perfil in ('GERENTE','GARCOM','COZINHA','BAR','BALCAO','CAIXA') then new.exigir_troca_senha:=true; end if;
  return new;
end $$;
drop trigger if exists usuarios_senha_inicial on public.usuarios;
create trigger usuarios_senha_inicial before insert on public.usuarios for each row execute function public.marcar_senha_inicial();

create function public.confirmar_senha_alterada() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.usuarios set exigir_troca_senha=false where id=new.id and exigir_troca_senha;
  return new;
end $$;
create trigger foodlive_senha_alterada after update of encrypted_password on auth.users
for each row when (new.encrypted_password is distinct from old.encrypted_password)
execute function public.confirmar_senha_alterada();

create or replace function public.identidade() returns table(id uuid, restaurante_id uuid, perfil public.perfil)
language sql stable security definer set search_path='' as $$
 select u.id,u.restaurante_id,u.perfil from public.usuarios u left join public.restaurantes r on r.id=u.restaurante_id
 where u.id=auth.uid() and u.ativo and not u.exigir_troca_senha and (u.perfil='SUPER_ADMIN' or r.ativo)
$$;
create function public.senha_inicial_pendente() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.usuarios u join public.restaurantes r on r.id=u.restaurante_id
 where u.id=auth.uid() and u.ativo and r.ativo and u.exigir_troca_senha)
$$;

create table if not exists public.contratos_plataforma(
  id uuid primary key default gen_random_uuid(),
  restaurante_id uuid not null references public.restaurantes(id),
  mensalidade numeric(12,2) not null check(mensalidade>=0),
  taxa_implantacao numeric(12,2) not null default 0 check(taxa_implantacao>=0),
  desconto numeric(12,2) not null default 0 check(desconto>=0),
  isento boolean not null default false,
  dia_vencimento integer not null default 10 check(dia_vencimento between 1 and 28),
  forma_preferencial text not null default 'PIX' check(forma_preferencial in ('PIX','DINHEIRO','TRANSFERENCIA','CARTAO','OUTRO')),
  observacoes text,
  vigente_desde date not null default current_date,
  vigente_ate date,
  criado_por uuid not null references auth.users(id),
  criado_em timestamptz not null default now(),
  check(vigente_ate is null or vigente_ate>=vigente_desde)
);
create unique index if not exists contratos_plataforma_vigente on public.contratos_plataforma(restaurante_id) where vigente_ate is null;
create index if not exists contratos_plataforma_periodo on public.contratos_plataforma(restaurante_id,vigente_desde desc);

create table if not exists public.cobrancas_plataforma(
  id uuid primary key default gen_random_uuid(),
  restaurante_id uuid not null references public.restaurantes(id),
  contrato_id uuid references public.contratos_plataforma(id),
  competencia date not null,
  tipo text not null check(tipo in ('MENSALIDADE','IMPLANTACAO','OUTRA')),
  descricao text not null,
  valor_original numeric(12,2) not null check(valor_original>=0),
  desconto numeric(12,2) not null default 0 check(desconto>=0),
  acrescimo numeric(12,2) not null default 0 check(acrescimo>=0),
  valor_final numeric(12,2) not null check(valor_final>=0),
  vencimento date not null,
  status text not null default 'PENDENTE' check(status in ('PENDENTE','CANCELADA','ISENTA')),
  observacoes text,
  idempotencia uuid not null default gen_random_uuid() unique,
  criado_por uuid not null references auth.users(id),
  criado_em timestamptz not null default now(),
  unique(restaurante_id,competencia,tipo),
  check(competencia=date_trunc('month',competencia)::date),
  check(valor_final=greatest(0,valor_original-desconto+acrescimo))
);
create index if not exists cobrancas_plataforma_vencimento on public.cobrancas_plataforma(vencimento) where status='PENDENTE';
create index if not exists cobrancas_plataforma_restaurante on public.cobrancas_plataforma(restaurante_id,competencia desc);

create table if not exists public.recebimentos_plataforma(
  id uuid primary key default gen_random_uuid(),
  cobranca_id uuid not null references public.cobrancas_plataforma(id),
  valor numeric(12,2) not null check(valor>0),
  data_pagamento timestamptz not null default now(),
  forma text not null check(forma in ('PIX','DINHEIRO','TRANSFERENCIA','CARTAO','OUTRO')),
  referencia text,
  tipo text not null default 'RECEBIMENTO' check(tipo in ('RECEBIMENTO','ESTORNO')),
  estorno_de uuid unique references public.recebimentos_plataforma(id),
  idempotencia uuid not null unique default gen_random_uuid(),
  registrado_por uuid not null references auth.users(id),
  observacoes text,
  criado_em timestamptz not null default now(),
  check((tipo='RECEBIMENTO' and estorno_de is null) or (tipo='ESTORNO' and estorno_de is not null))
);
create index if not exists recebimentos_plataforma_data on public.recebimentos_plataforma(data_pagamento desc);
create index if not exists recebimentos_plataforma_cobranca on public.recebimentos_plataforma(cobranca_id);

create table if not exists public.chamados_suporte(
  id uuid primary key default gen_random_uuid(),
  restaurante_id uuid not null references public.restaurantes(id),
  assunto text not null check(length(trim(assunto)) between 3 and 160),
  descricao text not null check(length(trim(descricao)) between 3 and 5000),
  prioridade text not null default 'NORMAL' check(prioridade in ('BAIXA','NORMAL','ALTA','URGENTE')),
  status text not null default 'ABERTO' check(status in ('ABERTO','EM_ANALISE','EM_ANDAMENTO','RESOLVIDO','ENCERRADO')),
  responsavel uuid references auth.users(id),
  criado_por uuid not null references auth.users(id),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  resolvido_em timestamptz
);
create index if not exists chamados_suporte_status on public.chamados_suporte(status,prioridade,atualizado_em desc);
create index if not exists chamados_suporte_restaurante on public.chamados_suporte(restaurante_id,criado_em desc);

create table if not exists public.historico_suporte(
  id bigint generated always as identity primary key,
  chamado_id uuid not null references public.chamados_suporte(id),
  autor uuid not null references auth.users(id),
  mensagem text not null check(length(trim(mensagem)) between 1 and 5000),
  interno boolean not null default true,
  criado_em timestamptz not null default now()
);
create index if not exists historico_suporte_ticket on public.historico_suporte(chamado_id,criado_em);

create table if not exists public.configuracoes_foodlive(
  chave text primary key check(chave in ('email_suporte','telefone_suporte','notas_operacionais')),
  valor text not null default '',
  atualizado_por uuid not null references auth.users(id),
  atualizado_em timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['contratos_plataforma','cobrancas_plataforma','recebimentos_plataforma','chamados_suporte','historico_suporte','configuracoes_foodlive'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from anon,authenticated',t);
  end loop;
end $$;
drop policy if exists plataforma_financeiro_privado on public.contratos_plataforma;
create policy plataforma_financeiro_privado on public.contratos_plataforma for all to authenticated
  using(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'))
  with check(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'));
drop policy if exists plataforma_cobrancas_privado on public.cobrancas_plataforma;
create policy plataforma_cobrancas_privado on public.cobrancas_plataforma for all to authenticated
  using(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'))
  with check(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'));
drop policy if exists plataforma_recebimentos_privado on public.recebimentos_plataforma;
create policy plataforma_recebimentos_privado on public.recebimentos_plataforma for all to authenticated
  using(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'))
  with check(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'));
drop policy if exists plataforma_suporte_privado on public.chamados_suporte;
create policy plataforma_suporte_privado on public.chamados_suporte for all to authenticated
  using(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'))
  with check(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'));
drop policy if exists plataforma_suporte_historico_privado on public.historico_suporte;
create policy plataforma_suporte_historico_privado on public.historico_suporte for all to authenticated
  using(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'))
  with check(exists(select 1 from public.identidade() where perfil='SUPER_ADMIN'));

create or replace function public.plataforma_admin_ok() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.identidade() where perfil='SUPER_ADMIN')
$$;

create or replace function public.plataforma_restaurantes(p_busca text default '',p_status text default '',p_limite integer default 50,p_deslocamento integer default 0,p_ordem text default 'nome')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare resultado jsonb;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  select coalesce(jsonb_agg(d.item order by case when p_ordem='equipe' then (d.item->>'funcionarios')::bigint end desc,d.nome,d.item->>'id'),'[]'::jsonb) into resultado from (
  select r.nome,jsonb_build_object(
    'id',r.id,'nome',r.nome,'slug',r.slug,'ativo',r.ativo,'tipo',r.tipo,'whatsapp',r.whatsapp,
    'email_contato',ficha.email_contato,'razao_social',ficha.razao_social,'documento',ficha.documento,'endereco',ficha.endereco,
    'observacao_admin',ficha.observacao_admin,'criado_em',r.criado_em,'iniciado_em',r.criado_em,'onboarding_etapa',r.onboarding_etapa,
    'proprietario',o.nome,'proprietario_id',o.id,'proprietario_login',o.login,
    'funcionarios',coalesce(e.total,0),'mesas',coalesce(m.total,0),'pedidos',coalesce(p.total,0),
    'mensalidade',c.mensalidade,'isento',coalesce(c.isento,false),'dia_vencimento',c.dia_vencimento,
    'proximo_vencimento',v.vencimento,'situacao_financeira',case when v.saldo>0 and v.vencimento<current_date then 'VENCIDA' when v.saldo>0 then 'PENDENTE' else 'EM DIA' end
  ) item
  from public.restaurantes r left join public.ficha_privada_foodlive ficha on ficha.restaurante_id=r.id
  left join lateral(select u.id,u.nome,u.login from public.usuarios u where u.restaurante_id=r.id and u.perfil='PROPRIETARIO' order by u.ativo desc limit 1)o on true
  left join lateral(select count(*) total from public.usuarios u where u.restaurante_id=r.id and u.perfil not in ('PROPRIETARIO','SUPER_ADMIN'))e on true
  left join lateral(select count(*) total from public.mesas x where x.restaurante_id=r.id)m on true
  left join lateral(select count(*) total from public.pedidos x where x.restaurante_id=r.id)p on true
  left join lateral(select x.mensalidade,x.isento,x.dia_vencimento from public.contratos_plataforma x where x.restaurante_id=r.id and x.vigente_desde<=current_date and (x.vigente_ate is null or x.vigente_ate>=current_date) order by x.vigente_desde desc limit 1)c on true
  left join lateral(select f.vencimento, greatest(0,f.valor_final-coalesce(sum(case when pg.tipo='RECEBIMENTO' then pg.valor else -pg.valor end),0)) saldo
    from public.cobrancas_plataforma f left join public.recebimentos_plataforma pg on pg.cobranca_id=f.id
    where f.restaurante_id=r.id and f.status='PENDENTE'
    group by f.id having f.valor_final>coalesce(sum(case when pg.tipo='RECEBIMENTO' then pg.valor else -pg.valor end),0) order by f.vencimento limit 1)v on true
  where (coalesce(p_busca,'')='' or (r.nome||' '||r.slug||' '||coalesce(o.nome,'')||' '||coalesce(o.login,'')) ilike '%'||trim(p_busca)||'%')
    and (coalesce(p_status,'')='' or (p_status='ATIVO' and r.ativo) or (p_status='SUSPENSO' and not r.ativo))
  order by case when p_ordem='equipe' then e.total end desc,r.nome,r.id limit least(greatest(coalesce(p_limite,50),1),250) offset greatest(coalesce(p_deslocamento,0),0)
  ) d;
  return resultado;
end $$;

create or replace function public.plataforma_usuarios(p_busca text default '',p_perfil text default '',p_ativo boolean default null,p_limite integer default 100,p_deslocamento integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare resultado jsonb;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'nome',u.nome,'login',u.login,'perfil',u.perfil,'ativo',u.ativo,
    'restaurante_id',u.restaurante_id,'restaurante',r.nome,'email',a.email,'criado_em',a.created_at,
    'pode_gerenciar_equipe',u.pode_gerenciar_equipe) order by u.nome),'[]'::jsonb)
    into resultado
  from (
    select x.* from public.usuarios x left join auth.users au on au.id=x.id left join public.restaurantes rt on rt.id=x.restaurante_id where (coalesce(p_busca,'')='' or concat_ws(' ',x.nome,x.login,au.email,rt.nome) ilike '%'||trim(p_busca)||'%')
      and (coalesce(p_perfil,'')='' or x.perfil::text=p_perfil) and (p_ativo is null or x.ativo=p_ativo)
    order by x.nome,x.id limit least(greatest(coalesce(p_limite,100),1),250) offset greatest(coalesce(p_deslocamento,0),0)
  )u left join public.restaurantes r on r.id=u.restaurante_id left join auth.users a on a.id=u.id;
  return resultado;
end $$;

create or replace function public.plataforma_contratos(p_restaurante uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare resultado jsonb;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'restaurante_id',c.restaurante_id,'mensalidade',c.mensalidade,'taxa_implantacao',c.taxa_implantacao,
    'desconto',c.desconto,'isento',c.isento,'dia_vencimento',c.dia_vencimento,'forma_preferencial',c.forma_preferencial,'observacoes',c.observacoes,
    'vigente_desde',c.vigente_desde,'vigente_ate',c.vigente_ate,'criado_em',c.criado_em,'restaurante',r.nome) order by c.vigente_desde desc),'[]'::jsonb)
    into resultado from public.contratos_plataforma c join public.restaurantes r on r.id=c.restaurante_id
    where p_restaurante is null or c.restaurante_id=p_restaurante;
  return resultado;
end $$;

create or replace function public.plataforma_recebimentos(p_restaurante uuid default null,p_inicio date default null,p_fim date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare resultado jsonb;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'cobranca_id',p.cobranca_id,'restaurante_id',f.restaurante_id,'restaurante',r.nome,
    'valor',p.valor,'data_pagamento',p.data_pagamento,'forma',p.forma,'referencia',p.referencia,'tipo',p.tipo,'estorno_de',p.estorno_de,
    'registrado_por',p.registrado_por,'observacoes',p.observacoes) order by p.data_pagamento desc),'[]'::jsonb)
    into resultado from public.recebimentos_plataforma p join public.cobrancas_plataforma f on f.id=p.cobranca_id join public.restaurantes r on r.id=f.restaurante_id
    where (p_restaurante is null or f.restaurante_id=p_restaurante) and (p_inicio is null or p.data_pagamento::date>=p_inicio) and (p_fim is null or p.data_pagamento::date<=p_fim);
  return resultado;
end $$;

create or replace function public.plataforma_gerar_mensalidades(p_competencia date)
returns integer language plpgsql security definer set search_path='' as $$
declare r record; total integer:=0; antes integer;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if p_competencia is null or p_competencia<>date_trunc('month',p_competencia)::date then raise exception 'Informe a competência pelo primeiro dia do mês'; end if;
  for r in select x.id from public.restaurantes x where x.ativo order by x.id loop
    if exists(select 1 from public.contratos_plataforma c where c.restaurante_id=r.id and c.vigente_desde<(p_competencia+interval '1 month') and (c.vigente_ate is null or c.vigente_ate>=p_competencia))
      and not exists(select 1 from public.cobrancas_plataforma f where f.restaurante_id=r.id and f.competencia=p_competencia and f.tipo='MENSALIDADE') then
      perform public.plataforma_gerar_cobranca(r.id,p_competencia);
      total:=total+1;
    end if;
  end loop;
  return total;
end $$;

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
      from cobrancas_plataforma f left join recebimentos_plataforma p on p.cobranca_id=f.id where f.status='PENDENTE' group by f.id)x),
    'vencido',(select coalesce(sum(saldo),0) from (select greatest(0,f.valor_final-coalesce(sum(case when p.tipo='RECEBIMENTO' then p.valor else -p.valor end),0)) saldo
      from cobrancas_plataforma f left join recebimentos_plataforma p on p.cobranca_id=f.id where f.status='PENDENTE' and f.vencimento<current_date group by f.id)x),
    'inadimplentes',(select count(distinct x.restaurante_id) from (select f.restaurante_id,f.id,f.valor_final,
      coalesce(sum(case when p.tipo='RECEBIMENTO' then p.valor else -p.valor end),0) pago from cobrancas_plataforma f
      left join recebimentos_plataforma p on p.cobranca_id=f.id where f.status='PENDENTE' and f.vencimento<current_date group by f.id) x where x.valor_final>x.pago),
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

create or replace function public.plataforma_cobrancas(p_restaurante uuid default null,p_situacao text default '',p_inicio date default null,p_fim date default null,p_limite integer default 200,p_deslocamento integer default 0)
returns table(id uuid,restaurante_id uuid,restaurante text,contrato_id uuid,competencia date,tipo text,descricao text,valor_original numeric,desconto numeric,acrescimo numeric,valor_final numeric,vencimento date,recebido numeric,saldo numeric,situacao text,observacoes text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  return query select f.id,f.restaurante_id,r.nome,f.contrato_id,f.competencia,f.tipo,f.descricao,f.valor_original,f.desconto,f.acrescimo,f.valor_final,f.vencimento,
    coalesce(sum(case when p.tipo='RECEBIMENTO' then p.valor else -p.valor end),0)::numeric,
    case when f.status='PENDENTE' then greatest(0,f.valor_final-coalesce(sum(case when p.tipo='RECEBIMENTO' then p.valor else -p.valor end),0)) else 0::numeric end,
    case when f.status='CANCELADA' then 'CANCELADA' when f.status='ISENTA' then 'ISENTA'
      when coalesce(sum(case when p.tipo='RECEBIMENTO' then p.valor else -p.valor end),0)>=f.valor_final then 'PAGA'
      when f.vencimento<current_date then 'VENCIDA' when coalesce(sum(case when p.tipo='RECEBIMENTO' then p.valor else -p.valor end),0)>0 then 'PARCIAL'
      when f.vencimento<current_date then 'VENCIDA' else 'PENDENTE' end,f.observacoes
    from public.cobrancas_plataforma f join public.restaurantes r on r.id=f.restaurante_id
    left join public.recebimentos_plataforma p on p.cobranca_id=f.id
    where (p_restaurante is null or f.restaurante_id=p_restaurante) and (p_inicio is null or f.competencia>=p_inicio) and (p_fim is null or f.competencia<=p_fim)
    group by f.id,r.nome
    having coalesce(p_situacao,'')='' or case when f.status='CANCELADA' then 'CANCELADA' when f.status='ISENTA' then 'ISENTA'
      when coalesce(sum(case when p.tipo='RECEBIMENTO' then p.valor else -p.valor end),0)>=f.valor_final then 'PAGA'
      when f.vencimento<current_date then 'VENCIDA' when coalesce(sum(case when p.tipo='RECEBIMENTO' then p.valor else -p.valor end),0)>0 then 'PARCIAL'
      when f.vencimento<current_date then 'VENCIDA' else 'PENDENTE' end=p_situacao
    order by f.vencimento desc,f.criado_em desc,f.id limit least(greatest(coalesce(p_limite,200),1),500) offset greatest(coalesce(p_deslocamento,0),0);
end $$;

create or replace function public.plataforma_salvar_contrato(p_restaurante uuid,p_mensalidade numeric,p_taxa numeric,p_desconto numeric,p_isento boolean,p_dia integer,p_forma text,p_vigente_desde date,p_observacoes text)
returns uuid language plpgsql security definer set search_path='' as $$
declare atual public.contratos_plataforma%rowtype; novo uuid;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if p_restaurante is null or p_mensalidade<0 or p_taxa<0 or p_desconto<0 or p_desconto>p_mensalidade or p_isento is null
    or p_dia not between 1 and 28 or p_forma not in ('PIX','DINHEIRO','TRANSFERENCIA','CARTAO','OUTRO') or p_vigente_desde is null then
    raise exception 'Revise os valores e os dados da condição comercial'; end if;
  perform 1 from public.restaurantes where id=p_restaurante for update;
  if not found then raise exception 'Restaurante não encontrado'; end if;
  select * into atual from public.contratos_plataforma where restaurante_id=p_restaurante and vigente_ate is null for update;
  if found then
    if p_vigente_desde<=atual.vigente_desde then raise exception 'A nova condição deve começar após o início da condição atual'; end if;
    update public.contratos_plataforma set vigente_ate=p_vigente_desde-1 where id=atual.id;
  end if;
  insert into public.contratos_plataforma(restaurante_id,mensalidade,taxa_implantacao,desconto,isento,dia_vencimento,forma_preferencial,observacoes,vigente_desde,criado_por)
    values(p_restaurante,p_mensalidade,p_taxa,p_desconto,p_isento,p_dia,p_forma,nullif(trim(coalesce(p_observacoes,'')),''),p_vigente_desde,auth.uid()) returning id into novo;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
    values(p_restaurante,auth.uid(),'contratos_plataforma','ALTERAR_CONDICAO',jsonb_build_object('anterior',to_jsonb(atual)-'criado_por','novo',jsonb_build_object('id',novo,'mensalidade',p_mensalidade,'taxa_implantacao',p_taxa,'desconto',p_desconto,'isento',p_isento,'dia_vencimento',p_dia,'vigente_desde',p_vigente_desde)));
  return novo;
end $$;

create or replace function public.plataforma_gerar_cobranca(p_restaurante uuid,p_competencia date)
returns uuid language plpgsql security definer set search_path='' as $$
declare c public.contratos_plataforma%rowtype; novo uuid; venc date; cobranca public.cobrancas_plataforma%rowtype;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if p_restaurante is null or p_competencia is null or p_competencia<>date_trunc('month',p_competencia)::date then raise exception 'Informe a competência pelo primeiro dia do mês'; end if;
  select * into cobranca from public.cobrancas_plataforma where restaurante_id=p_restaurante and competencia=p_competencia and tipo='MENSALIDADE';
  if found then return cobranca.id; end if;
  select * into c from public.contratos_plataforma where restaurante_id=p_restaurante and vigente_desde<(p_competencia+interval '1 month')
    and (vigente_ate is null or vigente_ate>=p_competencia) order by vigente_desde desc limit 1;
  if not found then raise exception 'Não há condição comercial vigente para essa competência'; end if;
  venc:=greatest(c.vigente_desde,make_date(extract(year from p_competencia)::integer,extract(month from p_competencia)::integer,c.dia_vencimento));
  insert into public.cobrancas_plataforma(restaurante_id,contrato_id,competencia,tipo,descricao,valor_original,desconto,acrescimo,valor_final,vencimento,status,observacoes,criado_por)
    values(p_restaurante,c.id,p_competencia,'MENSALIDADE','Mensalidade FoodLive · '||to_char(p_competencia,'MM/YYYY'),
      c.mensalidade,case when c.isento then c.mensalidade else c.desconto end,0,
      case when c.isento then 0 else c.mensalidade-c.desconto end,venc,case when c.isento then 'ISENTA' else 'PENDENTE' end,c.observacoes,auth.uid())
    on conflict(restaurante_id,competencia,tipo) do nothing returning id into novo;
  if novo is null then select id into novo from public.cobrancas_plataforma where restaurante_id=p_restaurante and competencia=p_competencia and tipo='MENSALIDADE'; end if;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro) values(p_restaurante,auth.uid(),'cobrancas_plataforma','GERAR_MENSALIDADE',jsonb_build_object('id',novo,'competencia',p_competencia));
  return novo;
end $$;

create or replace function public.plataforma_cobranca_extra(p_restaurante uuid,p_competencia date,p_tipo text,p_descricao text,p_valor numeric,p_vencimento date,p_observacoes text,p_idempotencia uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare novo uuid;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if p_tipo not in ('IMPLANTACAO','OUTRA') or p_competencia is null or p_competencia<>date_trunc('month',p_competencia)::date
    or coalesce(length(trim(p_descricao)),0) not between 3 and 160 or p_valor is null or p_valor<=0 or p_vencimento is null or p_idempotencia is null then
    raise exception 'Revise os dados da cobrança adicional'; end if;
  insert into public.cobrancas_plataforma(restaurante_id,competencia,tipo,descricao,valor_original,desconto,acrescimo,valor_final,vencimento,observacoes,idempotencia,criado_por)
    values(p_restaurante,p_competencia,p_tipo,trim(p_descricao),p_valor,0,0,p_valor,p_vencimento,nullif(trim(coalesce(p_observacoes,'')),''),p_idempotencia,auth.uid())
    on conflict(idempotencia) do nothing returning id into novo;
  if novo is null then select id into novo from public.cobrancas_plataforma where idempotencia=p_idempotencia; end if;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro) values(p_restaurante,auth.uid(),'cobrancas_plataforma','CRIAR_COBRANCA',jsonb_build_object('id',novo,'tipo',p_tipo,'valor',p_valor));
  return novo;
end $$;

create or replace function public.plataforma_cobranca_ajustar(p_id uuid,p_desconto numeric,p_acrescimo numeric,p_vencimento date,p_observacoes text,p_justificativa text)
returns void language plpgsql security definer set search_path='' as $$
declare f public.cobrancas_plataforma%rowtype; pago numeric;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  select * into f from public.cobrancas_plataforma where id=p_id for update;
  if not found or f.status<>'PENDENTE' then raise exception 'Cobrança indisponível para ajuste'; end if;
  select coalesce(sum(case when tipo='RECEBIMENTO' then valor else -valor end),0) into pago from public.recebimentos_plataforma where cobranca_id=p_id;
  if pago<>0 then raise exception 'Não ajuste uma cobrança com histórico de pagamentos; registre uma cobrança de crédito ou estorno'; end if;
  if p_desconto<0 or p_acrescimo<0 or p_desconto>f.valor_original or p_vencimento is null or coalesce(length(trim(p_justificativa)),0)<5 then raise exception 'Informe valores válidos e a justificativa do ajuste'; end if;
  update public.cobrancas_plataforma set desconto=p_desconto,acrescimo=p_acrescimo,valor_final=f.valor_original-p_desconto+p_acrescimo,vencimento=p_vencimento,
    observacoes=concat_ws(E'\n',nullif(f.observacoes,''),nullif(trim(coalesce(p_observacoes,'')),'')) where id=p_id;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
    values(f.restaurante_id,auth.uid(),'cobrancas_plataforma','AJUSTAR_COBRANCA',jsonb_build_object('id',p_id,'anterior',jsonb_build_object('desconto',f.desconto,'acrescimo',f.acrescimo,'valor_final',f.valor_final,'vencimento',f.vencimento),'novo',jsonb_build_object('desconto',p_desconto,'acrescimo',p_acrescimo,'valor_final',f.valor_original-p_desconto+p_acrescimo,'vencimento',p_vencimento),'justificativa',trim(p_justificativa)));
end $$;

create or replace function public.plataforma_receber(p_cobranca uuid,p_valor numeric,p_data timestamptz,p_forma text,p_referencia text,p_observacoes text,p_idempotencia uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare f public.cobrancas_plataforma%rowtype; atual numeric; repetido public.recebimentos_plataforma%rowtype; novo uuid;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if p_idempotencia is null then raise exception 'Chave de idempotência necessária'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_idempotencia::text,0));
  select * into repetido from public.recebimentos_plataforma where idempotencia=p_idempotencia;
  if found then if repetido.cobranca_id<>p_cobranca or repetido.tipo<>'RECEBIMENTO' or repetido.valor<>p_valor or repetido.forma<>p_forma or repetido.data_pagamento<>p_data then raise exception 'Chave já usada em outro recebimento'; end if; return repetido.id; end if;
  select * into f from public.cobrancas_plataforma where id=p_cobranca for update;
  if not found or f.status<>'PENDENTE' or f.valor_final<=0 then raise exception 'Cobrança indisponível para recebimento'; end if;
  select coalesce(sum(case when tipo='RECEBIMENTO' then valor else -valor end),0) into atual from public.recebimentos_plataforma where cobranca_id=p_cobranca;
  if p_valor is null or p_valor<>round(p_valor,2) or p_valor<=0 or p_valor>f.valor_final-atual or p_data is null or p_forma not in ('PIX','DINHEIRO','TRANSFERENCIA','CARTAO','OUTRO') then raise exception 'Valor, data ou forma de recebimento inválidos'; end if;
  insert into public.recebimentos_plataforma(cobranca_id,valor,data_pagamento,forma,referencia,tipo,idempotencia,registrado_por,observacoes)
    values(p_cobranca,p_valor,p_data,p_forma,nullif(trim(coalesce(p_referencia,'')),''),'RECEBIMENTO',p_idempotencia,auth.uid(),nullif(trim(coalesce(p_observacoes,'')),'')) returning id into novo;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro) values(f.restaurante_id,auth.uid(),'recebimentos_plataforma','REGISTRAR_RECEBIMENTO',jsonb_build_object('id',novo,'cobranca_id',f.id,'valor',p_valor,'forma',p_forma));
  return novo;
end $$;

create or replace function public.plataforma_estornar(p_recebimento uuid,p_motivo text,p_idempotencia uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare r public.recebimentos_plataforma%rowtype; novo uuid; repetido public.recebimentos_plataforma%rowtype;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if p_idempotencia is null or coalesce(length(trim(p_motivo)),0)<5 then raise exception 'Informe uma justificativa para o estorno'; end if;
  select * into repetido from public.recebimentos_plataforma where idempotencia=p_idempotencia;
  if found then if repetido.estorno_de is distinct from p_recebimento then raise exception 'Chave já utilizada'; end if; return repetido.id; end if;
  select * into r from public.recebimentos_plataforma where id=p_recebimento and tipo='RECEBIMENTO' for update;
  if not found then raise exception 'Recebimento não encontrado'; end if;
  perform 1 from public.cobrancas_plataforma where id=r.cobranca_id for update;
  if exists(select 1 from public.recebimentos_plataforma where estorno_de=p_recebimento) then raise exception 'Este recebimento já foi estornado'; end if;
  insert into public.recebimentos_plataforma(cobranca_id,valor,data_pagamento,forma,referencia,tipo,estorno_de,idempotencia,registrado_por,observacoes)
    values(r.cobranca_id,r.valor,now(),r.forma,r.referencia,'ESTORNO',r.id,p_idempotencia,auth.uid(),trim(p_motivo)) returning id into novo;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
    select f.restaurante_id,auth.uid(),'recebimentos_plataforma','ESTORNAR_RECEBIMENTO',jsonb_build_object('id',novo,'recebimento',r.id,'valor',r.valor,'justificativa',trim(p_motivo)) from public.cobrancas_plataforma f where f.id=r.cobranca_id;
  return novo;
end $$;

create or replace function public.plataforma_suporte_listar(p_busca text default '',p_status text default '',p_limite integer default 100,p_deslocamento integer default 0,p_restaurante uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare resultado jsonb;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'restaurante_id',s.restaurante_id,'restaurante',r.nome,'assunto',s.assunto,'descricao',s.descricao,
    'prioridade',s.prioridade,'status',s.status,'responsavel',s.responsavel,'criado_por',s.criado_por,'criado_em',s.criado_em,'atualizado_em',s.atualizado_em,'resolvido_em',s.resolvido_em,
    'historico',coalesce(h.itens,'[]'::jsonb)) order by s.atualizado_em desc),'[]'::jsonb) into resultado
  from (select * from public.chamados_suporte x where (p_restaurante is null or x.restaurante_id=p_restaurante) and (coalesce(p_busca,'')='' or (x.assunto||' '||x.descricao) ilike '%'||trim(p_busca)||'%')
    and (coalesce(p_status,'')='' or x.status=p_status) order by x.atualizado_em desc limit least(greatest(coalesce(p_limite,100),1),250) offset greatest(coalesce(p_deslocamento,0),0))s
  join public.restaurantes r on r.id=s.restaurante_id left join lateral(select jsonb_agg(jsonb_build_object('id',x.id,'autor',x.autor,'mensagem',x.mensagem,'interno',x.interno,'criado_em',x.criado_em) order by x.criado_em) itens from public.historico_suporte x where x.chamado_id=s.id)h on true;
  return resultado;
end $$;

create or replace function public.plataforma_suporte_salvar(p_id uuid,p_restaurante uuid,p_assunto text,p_descricao text,p_prioridade text,p_status text,p_responsavel uuid,p_nota text)
returns uuid language plpgsql security definer set search_path='' as $$
declare novo uuid; anterior jsonb;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if p_responsavel is not null and not exists(select 1 from public.usuarios where id=p_responsavel and ativo and perfil='SUPER_ADMIN') then raise exception 'Responsável inválido'; end if;
  if p_id is null then
    if p_restaurante is null or coalesce(length(trim(p_assunto)),0) not between 3 and 160 or coalesce(length(trim(p_descricao)),0) not between 3 and 5000
      or p_prioridade not in ('BAIXA','NORMAL','ALTA','URGENTE') then raise exception 'Revise os dados do chamado'; end if;
    insert into public.chamados_suporte(restaurante_id,assunto,descricao,prioridade,criado_por,responsavel)
      values(p_restaurante,trim(p_assunto),trim(p_descricao),p_prioridade,auth.uid(),coalesce(p_responsavel,auth.uid())) returning id into novo;
  else
    select jsonb_build_object('status',status,'prioridade',prioridade,'responsavel',responsavel) into anterior from public.chamados_suporte where id=p_id for update;
    if anterior is null or p_status not in ('ABERTO','EM_ANALISE','EM_ANDAMENTO','RESOLVIDO','ENCERRADO') or p_prioridade not in ('BAIXA','NORMAL','ALTA','URGENTE') then raise exception 'Chamado indisponível'; end if;
    update public.chamados_suporte set status=p_status,prioridade=p_prioridade,responsavel=coalesce(p_responsavel,responsavel),atualizado_em=now(),
      resolvido_em=case when p_status in ('RESOLVIDO','ENCERRADO') then coalesce(resolvido_em,now()) else null end where id=p_id returning id into novo;
    insert into public.historico_suporte(chamado_id,autor,mensagem) values(novo,auth.uid(),concat('Situação: ',p_status,' · Prioridade: ',p_prioridade));
    insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
      select s.restaurante_id,auth.uid(),'chamados_suporte','ATUALIZAR_CHAMADO',jsonb_build_object('id',novo,'anterior',anterior,'status',p_status,'prioridade',p_prioridade) from public.chamados_suporte s where s.id=novo;
  end if;
  if nullif(trim(coalesce(p_nota,'')),'') is not null then
    insert into public.historico_suporte(chamado_id,autor,mensagem,interno) values(novo,auth.uid(),trim(p_nota),true);
    update public.chamados_suporte set atualizado_em=now() where id=novo;
  end if;
  return novo;
end $$;

create or replace function public.plataforma_restaurante_atualizar(p_id uuid,p_nome text,p_razao_social text,p_documento text,p_email text,p_telefone text,p_endereco text,p_observacao text)
returns void language plpgsql security definer set search_path='' as $$
declare anterior jsonb;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if coalesce(length(trim(p_nome)),0) not between 2 and 100 or length(coalesce(p_razao_social,''))>160 or length(coalesce(p_documento,''))>30
    or length(coalesce(p_email,''))>254 or length(coalesce(p_telefone,''))>30 or length(coalesce(p_endereco,''))>300 or length(coalesce(p_observacao,''))>2000 then
    raise exception 'Revise os dados do restaurante'; end if;
  perform 1 from public.restaurantes where id=p_id for update;
  if not found then raise exception 'Restaurante não encontrado'; end if;
  select to_jsonb(f) into anterior from public.ficha_privada_foodlive f where restaurante_id=p_id;
  update public.restaurantes set nome=trim(p_nome),whatsapp=nullif(trim(p_telefone),'') where id=p_id;
  insert into public.ficha_privada_foodlive values(p_id,nullif(trim(p_razao_social),''),nullif(trim(p_documento),''),
    nullif(trim(p_email),''),nullif(trim(p_endereco),''),nullif(trim(p_observacao),''))
  on conflict(restaurante_id) do update set razao_social=excluded.razao_social, documento=excluded.documento,
    email_contato=excluded.email_contato,endereco=excluded.endereco,observacao_admin=excluded.observacao_admin;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
    values(p_id,auth.uid(),'restaurantes','EDITAR_DADOS',jsonb_build_object('anterior',anterior,'novo',jsonb_build_object('nome',trim(p_nome),'razao_social',nullif(trim(coalesce(p_razao_social,'')),''),'documento',nullif(trim(coalesce(p_documento,'')),''),'email_contato',nullif(trim(coalesce(p_email,'')),''),'telefone',nullif(trim(coalesce(p_telefone,'')),''),'endereco',nullif(trim(coalesce(p_endereco,'')),''))));
end $$;

create or replace function public.plataforma_alterar_acesso(p_id uuid,p_ativo boolean,p_justificativa text)
returns void language plpgsql security definer set search_path='' as $$
declare antes boolean;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if p_ativo is null or coalesce(length(trim(p_justificativa)),0)<5 then raise exception 'Informe a justificativa da alteração'; end if;
  select ativo into antes from public.restaurantes where id=p_id for update;
  if not found then raise exception 'Restaurante não encontrado'; end if;
  update public.restaurantes set ativo=p_ativo where id=p_id;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
    values(p_id,auth.uid(),'restaurantes',case when p_ativo then 'REATIVAR' else 'SUSPENDER' end,jsonb_build_object('antes',antes,'depois',p_ativo,'justificativa',trim(p_justificativa)));
end $$;

create or replace function public.plataforma_usuario_status(p_id uuid,p_ativo boolean,p_justificativa text)
returns void language plpgsql security definer set search_path='' as $$
declare alvo public.usuarios%rowtype;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if p_ativo is null or coalesce(length(trim(p_justificativa)),0)<5 then raise exception 'Informe a justificativa'; end if;
  perform pg_catalog.pg_advisory_xact_lock(94088001);
  select * into alvo from public.usuarios where id=p_id for update;
  if not found then raise exception 'Usuário não encontrado'; end if;
  if alvo.perfil='SUPER_ADMIN' and not p_ativo and (select count(*) from public.usuarios where perfil='SUPER_ADMIN' and ativo)<=1 then
    raise exception 'Não é permitido desativar o último Super-admin ativo'; end if;
  update public.usuarios set ativo=p_ativo where id=p_id;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
    values(alvo.restaurante_id,auth.uid(),'usuarios',case when p_ativo then 'REATIVAR_USUARIO' else 'DESATIVAR_USUARIO' end,jsonb_build_object('id',p_id,'perfil',alvo.perfil,'justificativa',trim(p_justificativa)));
end $$;

create or replace function public.plataforma_autorizar_senha(p_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare alvo public.usuarios%rowtype;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  select * into alvo from public.usuarios where id=p_id for update;
  if not found then raise exception 'Usuário não encontrado'; end if;
  if alvo.perfil='SUPER_ADMIN' and not alvo.ativo then raise exception 'Não é permitido redefinir o acesso de um Super-admin inativo'; end if;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro) values(alvo.restaurante_id,auth.uid(),'usuarios','REDEFINIR_SENHA',jsonb_build_object('id',p_id,'perfil',alvo.perfil));
  return p_id;
end $$;

create or replace function public.plataforma_saude() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  return jsonb_build_object('falhas_push',(select count(*) from public.notificacoes where push_falhou),'banco_conectado',true,'verificado_em',now(),'versao_postgres',current_setting('server_version'),
    'pg_cron',exists(select 1 from pg_catalog.pg_extension where extname='pg_cron'),
    'pg_net',exists(select 1 from pg_catalog.pg_extension where extname='pg_net'),
    'vault',exists(select 1 from pg_catalog.pg_namespace where nspname='vault'));
end $$;

create or replace function public.plataforma_configuracoes() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare resultado jsonb;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  select jsonb_build_object('email_suporte',coalesce(max(valor) filter(where chave='email_suporte'),''),
    'telefone_suporte',coalesce(max(valor) filter(where chave='telefone_suporte'),''),
    'notas_operacionais',coalesce(max(valor) filter(where chave='notas_operacionais'),'')) into resultado
    from public.configuracoes_foodlive;
  return resultado;
end $$;

create or replace function public.plataforma_configuracoes_salvar(p_email text,p_telefone text,p_notas text) returns void
language plpgsql security definer set search_path='' as $$
declare anterior jsonb; novo jsonb;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if length(coalesce(p_email,''))>254 or length(coalesce(p_telefone,''))>30 or length(coalesce(p_notas,''))>2000 then raise exception 'Revise o tamanho dos campos'; end if;
  select public.plataforma_configuracoes() into anterior;
  insert into public.configuracoes_foodlive(chave,valor,atualizado_por) values
    ('email_suporte',trim(coalesce(p_email,'')),auth.uid()),('telefone_suporte',trim(coalesce(p_telefone,'')),auth.uid()),
    ('notas_operacionais',trim(coalesce(p_notas,'')),auth.uid()) on conflict(chave) do update set valor=excluded.valor,atualizado_por=excluded.atualizado_por,atualizado_em=now();
  novo:=public.plataforma_configuracoes();
  insert into public.auditoria(usuario_id,tabela,acao,registro) values(auth.uid(),'configuracoes_foodlive','ATUALIZAR_CONFIGURACOES',jsonb_build_object('anterior',anterior,'novo',novo));
end $$;

create or replace function public.plataforma_cancelar_cobranca(p_id uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
declare f public.cobrancas_plataforma%rowtype;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if coalesce(length(trim(p_motivo)),0)<5 then raise exception 'Informe o motivo do cancelamento'; end if;
  select * into f from public.cobrancas_plataforma where id=p_id for update;
  if not found or f.status<>'PENDENTE' or exists(select 1 from public.recebimentos_plataforma where cobranca_id=p_id) then raise exception 'Somente cobranças sem recebimentos podem ser canceladas'; end if;
  update public.cobrancas_plataforma set status='CANCELADA',observacoes=concat_ws(E'\n',nullif(observacoes,''),'Cancelada: '||trim(p_motivo)) where id=p_id;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro) values(f.restaurante_id,auth.uid(),'cobrancas_plataforma','CANCELAR_COBRANCA',jsonb_build_object('id',p_id,'motivo',trim(p_motivo)));
end $$;

revoke all on function public.plataforma_admin_ok(),public.plataforma_restaurantes(text,text,integer,integer,text),public.plataforma_usuarios(text,text,boolean,integer,integer),
  public.plataforma_contratos(uuid),public.plataforma_recebimentos(uuid,date,date),public.plataforma_gerar_mensalidades(date),
  public.plataforma_resumo(date,boolean),public.plataforma_cobrancas(uuid,text,date,date,integer,integer),public.plataforma_salvar_contrato(uuid,numeric,numeric,numeric,boolean,integer,text,date,text),
  public.plataforma_gerar_cobranca(uuid,date),public.plataforma_cobranca_extra(uuid,date,text,text,numeric,date,text,uuid),
  public.plataforma_cobranca_ajustar(uuid,numeric,numeric,date,text,text),public.plataforma_receber(uuid,numeric,timestamptz,text,text,text,uuid),
  public.plataforma_estornar(uuid,text,uuid),public.plataforma_suporte_listar(text,text,integer,integer,uuid),public.plataforma_suporte_salvar(uuid,uuid,text,text,text,text,uuid,text),
  public.plataforma_restaurante_atualizar(uuid,text,text,text,text,text,text,text),public.plataforma_alterar_acesso(uuid,boolean,text),
  public.plataforma_usuario_status(uuid,boolean,text),public.plataforma_autorizar_senha(uuid),public.plataforma_saude(),public.plataforma_configuracoes(),public.plataforma_configuracoes_salvar(text,text,text),public.plataforma_cancelar_cobranca(uuid,text)
  from public,anon;
grant execute on function public.plataforma_restaurantes(text,text,integer,integer,text),public.plataforma_usuarios(text,text,boolean,integer,integer),public.plataforma_resumo(date,boolean),
  public.plataforma_contratos(uuid),public.plataforma_recebimentos(uuid,date,date),public.plataforma_gerar_mensalidades(date),
  public.plataforma_cobrancas(uuid,text,date,date,integer,integer),public.plataforma_salvar_contrato(uuid,numeric,numeric,numeric,boolean,integer,text,date,text),
  public.plataforma_gerar_cobranca(uuid,date),public.plataforma_cobranca_extra(uuid,date,text,text,numeric,date,text,uuid),
  public.plataforma_cobranca_ajustar(uuid,numeric,numeric,date,text,text),public.plataforma_receber(uuid,numeric,timestamptz,text,text,text,uuid),
  public.plataforma_estornar(uuid,text,uuid),public.plataforma_suporte_listar(text,text,integer,integer,uuid),public.plataforma_suporte_salvar(uuid,uuid,text,text,text,text,uuid,text),
  public.plataforma_restaurante_atualizar(uuid,text,text,text,text,text,text,text),public.plataforma_alterar_acesso(uuid,boolean,text),
  public.plataforma_usuario_status(uuid,boolean,text),public.plataforma_autorizar_senha(uuid),public.plataforma_saude(),public.plataforma_configuracoes(),public.plataforma_configuracoes_salvar(text,text,text),public.plataforma_cancelar_cobranca(uuid,text)
  to authenticated;
revoke all on function public.confirmar_senha_alterada(),public.marcar_senha_inicial(),public.senha_inicial_pendente() from public,anon,authenticated;
grant execute on function public.senha_inicial_pendente() to authenticated;

revoke execute on function public.alterar_restaurante(uuid,boolean) from authenticated;

commit;
