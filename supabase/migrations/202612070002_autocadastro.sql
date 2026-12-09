begin;
alter table public.restaurantes add column if not exists tipo text, add column if not exists whatsapp text;
create or replace function public.autocadastrar(p_nome text,p_restaurante text,p_slug text,p_tipo text,p_whatsapp text) returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); rid uuid; em text;
begin
 if uid is null then raise exception 'Autenticação necessária'; end if;
 perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
 select email into em from auth.users where id=uid and email_confirmed_at is not null;
 if em is null or lower(em) like '%.interno' then raise exception 'Confirme um e-mail válido'; end if;
 if exists(select 1 from public.usuarios where id=uid) then raise exception 'Conta já vinculada'; end if;
 if p_nome is null or length(trim(p_nome)) not between 2 and 100 or p_restaurante is null or length(trim(p_restaurante)) not between 2 and 100 or p_slug is null or length(p_slug) not between 3 and 60 or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or p_slug='plataforma' or p_tipo is null or p_tipo not in ('Restaurante','Bar','Lanchonete','Pizzaria','Outro') or length(coalesce(p_whatsapp,''))>30 then raise exception 'Dados inválidos'; end if;
 insert into public.restaurantes(nome,slug,tipo,whatsapp) values(trim(p_restaurante),p_slug,p_tipo,nullif(trim(p_whatsapp),'')) returning id into rid;
 insert into public.usuarios(id,restaurante_id,nome,login,perfil) values(uid,rid,trim(p_nome),em,'PROPRIETARIO');
 return rid;
end $$;
revoke all on function public.autocadastrar(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.autocadastrar(text,text,text,text,text) to authenticated;
create or replace function public.configurar_inicial(p_mesas integer) returns void language plpgsql security definer set search_path='' as $$
declare rid uuid; n integer;
begin
 select restaurante_id into rid from public.identidade() where perfil='PROPRIETARIO';
 if rid is null or p_mesas is null or p_mesas not between 1 and 200 then raise exception 'Dados inválidos ou sem permissão'; end if;
 perform 1 from public.restaurantes where id=rid for update;
 if exists(select 1 from public.mesas where restaurante_id=rid) or exists(select 1 from public.setores where restaurante_id=rid) then raise exception 'Configuração já iniciada'; end if;
 insert into public.setores(restaurante_id,nome) values(rid,'Cozinha'),(rid,'Bar');
 insert into public.mesas(restaurante_id,nome) select rid,'Mesa '||g from generate_series(1,p_mesas) g;
 insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro) values(rid,auth.uid(),'restaurantes','CONFIGURACAO_INICIAL',jsonb_build_object('mesas',p_mesas));
end $$;
revoke all on function public.configurar_inicial(integer) from public,anon,authenticated;
grant execute on function public.configurar_inicial(integer) to authenticated;
grant select on public.mesas,public.setores to authenticated;
drop policy if exists onboarding_mesas on public.mesas;
create policy onboarding_mesas on public.mesas for select to authenticated using(exists(select 1 from public.identidade() i where i.restaurante_id=mesas.restaurante_id and i.perfil='PROPRIETARIO'));
drop policy if exists onboarding_setores on public.setores;
create policy onboarding_setores on public.setores for select to authenticated using(exists(select 1 from public.identidade() i where i.restaurante_id=setores.restaurante_id and i.perfil='PROPRIETARIO'));
commit;
