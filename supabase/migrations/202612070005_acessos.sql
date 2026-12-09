begin;
alter table public.restaurantes add column criado_em timestamptz;
alter table public.restaurantes alter column criado_em set default now();
alter table public.restaurantes add column onboarding_etapa integer check(onboarding_etapa between 0 and 8);
alter table public.restaurantes alter column onboarding_etapa set default 0;
alter table public.restaurantes add column logo text;
alter table public.restaurantes add column termos_aceitos_em timestamptz;

create function public.provisionar_proprietario() returns trigger
language plpgsql security definer set search_path='' as $$
declare dados jsonb := new.raw_user_meta_data->'cadastro_gastroflow';
  nome text := trim(dados->>'nome'); estabelecimento text := trim(dados->>'estabelecimento');
  tipo text := dados->>'tipo'; whatsapp text := trim(dados->>'whatsapp');
  identificador text := dados->>'slug'; rid uuid;
begin
  if new.email_confirmed_at is null or dados is null or lower(new.email) like '%.interno'
    or exists(select 1 from public.usuarios where id=new.id) then return new;
  end if;
  if coalesce(length(nome),0) not between 2 and 100 or coalesce(length(estabelecimento),0) not between 2 and 100
    or coalesce(length(whatsapp),0) not between 8 and 30
    or coalesce(tipo,'') not in ('Restaurante','Bar','Lanchonete','Pizzaria','Outro')
    or dados->>'termos' is distinct from 'true' then return new;
  end if;
  if coalesce(identificador,'') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(identificador) not between 3 and 48 or identificador='plataforma' then
    identificador := 'restaurante';
  end if;
  insert into public.restaurantes(nome,slug,tipo,whatsapp,termos_aceitos_em)
    values(estabelecimento,identificador,tipo,whatsapp,now()) on conflict(slug) do nothing returning id into rid;
  if rid is null then
    insert into public.restaurantes(nome,slug,tipo,whatsapp,termos_aceitos_em)
      values(estabelecimento,left(identificador,25)||'-'||replace(new.id::text,'-',''),tipo,whatsapp,now()) returning id into rid;
  end if;
  insert into public.usuarios(id,restaurante_id,nome,login,perfil) values(new.id,rid,nome,lower(new.email),'PROPRIETARIO');
  insert into public.setores(restaurante_id,nome) values(rid,'Cozinha'),(rid,'Bar');
  return new;
end $$;
revoke all on function public.provisionar_proprietario() from public,anon,authenticated;
create trigger gastroflow_confirmar_cadastro after insert or update of email_confirmed_at on auth.users
for each row execute function public.provisionar_proprietario();

create function public.estado_acesso() returns text
language sql stable security definer set search_path='' as $$
  select coalesce((select case when not u.ativo then 'INATIVO' when not r.ativo then 'SUSPENSO' else 'ATIVO' end
    from public.usuarios u left join public.restaurantes r on r.id=u.restaurante_id where u.id=auth.uid()),'SEM_PERFIL')
$$;

create function public.salvar_onboarding(p_etapa integer,p_logo text default null) returns void
language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
  select restaurante_id into rid from public.identidade() where perfil='PROPRIETARIO';
  if rid is null or p_etapa is null or p_etapa not between 0 and 8 or
    (p_logo is not null and (split_part(p_logo,'/',1)<>rid::text or length(p_logo)>200)) then raise exception 'Configuração inválida'; end if;
  update public.restaurantes set onboarding_etapa=p_etapa,logo=coalesce(p_logo,logo) where id=rid;
end $$;

create function public.cadastrar_mesas(p_inicio integer,p_quantidade integer) returns integer
language plpgsql security definer set search_path='' as $$
declare rid uuid; total integer;
begin
  select restaurante_id into rid from public.identidade() where perfil in ('PROPRIETARIO','GERENTE');
  if rid is null or p_inicio is null or p_inicio not between 1 and 10000 or p_quantidade is null or p_quantidade not between 1 and 200 then
    raise exception 'Intervalo de mesas inválido';
  end if;
  insert into public.mesas(restaurante_id,nome) select rid,'Mesa '||n from generate_series(p_inicio,p_inicio+p_quantidade-1) n
    on conflict(restaurante_id,nome) do nothing;
  get diagnostics total=row_count;
  return total;
end $$;

create function public.equipe_operacional() returns table(id uuid,nome text,ativo boolean)
language sql stable security definer set search_path='' as $$
  select u.id,u.nome,u.ativo from public.identidade() i join public.usuarios u on u.restaurante_id=i.restaurante_id
    where i.perfil in ('PROPRIETARIO','GERENTE','GARCOM','COZINHA','BAR','BALCAO')
      and u.perfil in ('PROPRIETARIO','GERENTE','GARCOM')
$$;

create function public.visao_plataforma() returns table(restaurante_id uuid, proprietarios jsonb, pedidos bigint, equipe bigint)
language sql stable security definer set search_path='' as $$
  select r.id,
    coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'nome',u.nome,'login',u.login,'ativo',u.ativo))
      from public.usuarios u where u.restaurante_id=r.id and u.perfil='PROPRIETARIO'),'[]'::jsonb),
    (select count(*) from public.pedidos p where p.restaurante_id=r.id),
    (select count(*) from public.usuarios u where u.restaurante_id=r.id and u.ativo and u.perfil<>'PROPRIETARIO')
  from public.restaurantes r where exists(select 1 from public.identidade() where perfil='SUPER_ADMIN')
$$;
create function public.gerir_proprietario(p_id uuid,p_nome text,p_ativo boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.identidade() where perfil='SUPER_ADMIN')
    or coalesce(length(trim(p_nome)),0) not between 2 and 100 or p_ativo is null then raise exception 'Dados inválidos ou acesso negado'; end if;
  update public.usuarios set nome=trim(p_nome),ativo=p_ativo where id=p_id and perfil='PROPRIETARIO';
  if not found then raise exception 'Proprietário não encontrado'; end if;
end $$;

revoke all on function public.estado_acesso(),public.salvar_onboarding(integer,text),public.cadastrar_mesas(integer,integer),public.equipe_operacional(),public.visao_plataforma(),public.gerir_proprietario(uuid,text,boolean) from public,anon;
grant execute on function public.estado_acesso(),public.salvar_onboarding(integer,text),public.cadastrar_mesas(integer,integer),public.equipe_operacional(),public.visao_plataforma(),public.gerir_proprietario(uuid,text,boolean) to authenticated;
create index if not exists pedidos_restaurante_atendimento on public.pedidos(restaurante_id,atendimento_id);
create index if not exists pedido_itens_setor_fila on public.pedido_itens(restaurante_id,setor_id,criado_em) where status in ('NOVO','PREPARANDO','PRONTO');
create index if not exists pedido_itens_pedido on public.pedido_itens(restaurante_id,pedido_id);
create index if not exists notificacoes_usuario_data on public.notificacoes(restaurante_id,usuario_id,criado_em desc);
commit;
