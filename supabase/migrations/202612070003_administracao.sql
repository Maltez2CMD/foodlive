begin;
-- Cadastros administrativos: gerente e proprietário do próprio estabelecimento.
create or replace function public.admin_do(p_restaurante uuid) returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.identidade() i where i.restaurante_id=p_restaurante and i.perfil in ('PROPRIETARIO','GERENTE')) $$;
revoke all on function public.admin_do(uuid) from public,anon; grant execute on function public.admin_do(uuid) to authenticated;
alter table public.categorias add column if not exists ativo boolean not null default true;
alter table public.grupos_adicionais add column if not exists ativo boolean not null default true;
do $$ declare t text; begin foreach t in array array['mesas','setores','categorias','produtos','grupos_adicionais','opcoes_adicionais'] loop
 execute format('grant select,insert,update on public.%I to authenticated',t);
 execute format('drop policy if exists admin_leitura on public.%I',t);
 execute format('drop policy if exists admin_insercao on public.%I',t);
 execute format('drop policy if exists admin_edicao on public.%I',t);
 execute format('create policy admin_leitura on public.%I for select to authenticated using (public.admin_do(restaurante_id))',t);
 execute format('create policy admin_insercao on public.%I for insert to authenticated with check (public.admin_do(restaurante_id))',t);
 execute format('create policy admin_edicao on public.%I for update to authenticated using (public.admin_do(restaurante_id)) with check (public.admin_do(restaurante_id))',t);
 execute format('drop trigger if exists audit_admin on public.%I',t);
 execute format('create trigger audit_admin after insert or update on public.%I for each row execute function public.auditar()',t);
end loop; end $$;
-- Não permitir editar identificadores ou transferir registros entre empresas.
do $$ declare t text; begin foreach t in array array['mesas','setores','categorias','produtos','grupos_adicionais','opcoes_adicionais'] loop execute format('revoke update on public.%I from authenticated',t); end loop; end $$;
grant update(nome,ativo) on public.mesas,public.setores to authenticated;
grant update(nome,ordem,ativo) on public.categorias to authenticated;
grant update(nome,descricao,foto,preco,disponivel,categoria_id,setor_id) on public.produtos to authenticated;
grant update(nome,minimo,maximo,obrigatorio,ativo) on public.grupos_adicionais to authenticated;
grant update(nome,preco,disponivel) on public.opcoes_adicionais to authenticated;
drop policy if exists admin_funcionarios on public.usuarios;
create policy admin_funcionarios on public.usuarios for select to authenticated using(public.admin_do(restaurante_id));
grant select on public.usuarios_setores to authenticated;
drop policy if exists admin_vinculos on public.usuarios_setores;
create policy admin_vinculos on public.usuarios_setores for select to authenticated using(public.admin_do(restaurante_id));
create or replace function public.configurar_restaurante(p_nome text,p_tipo text,p_whatsapp text,p_atraso integer) returns void language plpgsql security definer set search_path='' as $$ declare rid uuid; begin
 select restaurante_id into rid from public.identidade() where perfil='PROPRIETARIO';
 if rid is null or p_nome is null or length(trim(p_nome)) not between 2 and 100 or p_tipo is null or p_tipo not in ('Restaurante','Bar','Lanchonete','Pizzaria','Outro') or length(coalesce(p_whatsapp,''))>30 or p_atraso is null or p_atraso not between 1 and 1440 then raise exception 'Dados inválidos ou sem permissão'; end if;
 update public.restaurantes set nome=trim(p_nome),tipo=p_tipo,whatsapp=nullif(trim(p_whatsapp),''),limite_atraso=p_atraso where id=rid and ativo;
end $$;
revoke all on function public.configurar_restaurante(text,text,text,integer) from public,anon; grant execute on function public.configurar_restaurante(text,text,text,integer) to authenticated;
-- Somente backend privilegiado pode vincular identidades Auth recém-criadas.
create or replace function public.vincular_funcionario(p_actor uuid,p_id uuid,p_nome text,p_login text,p_perfil public.perfil,p_setor uuid) returns void language plpgsql security definer set search_path='' as $$ declare rid uuid; s text; begin
 select u.restaurante_id,r.slug into rid,s from public.usuarios u join public.restaurantes r on r.id=u.restaurante_id where u.id=p_actor and u.ativo and r.ativo and u.perfil='PROPRIETARIO' for update of u,r;
 if rid is null or p_perfil is null or p_perfil not in ('GERENTE','GARCOM','COZINHA','BAR','BALCAO') or p_nome is null or length(trim(p_nome)) not between 2 and 100 or p_login is null or p_login !~ '^[a-z0-9][a-z0-9._-]{1,39}$' or not exists(select 1 from auth.users where id=p_id and email=p_login||'@'||s||'.interno') then raise exception 'Dados inválidos ou sem permissão'; end if;
 if p_perfil in ('COZINHA','BAR') then if not exists(select 1 from public.setores where id=p_setor and restaurante_id=rid and ativo) then raise exception 'Selecione um setor ativo'; end if; elsif p_setor is not null then raise exception 'Setor não aplicável'; end if;
 insert into public.usuarios(id,restaurante_id,nome,login,perfil) values(p_id,rid,trim(p_nome),p_login,p_perfil);
 if p_setor is not null then insert into public.usuarios_setores values(rid,p_id,p_setor); end if;
 insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro) values(rid,p_actor,'usuarios','CRIAR_FUNCIONARIO',jsonb_build_object('id',p_id));
end $$;
revoke all on function public.vincular_funcionario(uuid,uuid,text,text,public.perfil,uuid) from public,anon,authenticated; grant execute on function public.vincular_funcionario(uuid,uuid,text,text,public.perfil,uuid) to service_role;
create or replace function public.editar_funcionario(p_id uuid,p_nome text,p_perfil public.perfil,p_ativo boolean,p_setor uuid) returns void language plpgsql security definer set search_path='' as $$ declare rid uuid; begin
 select restaurante_id into rid from public.identidade() where perfil='PROPRIETARIO';
 if rid is null or p_nome is null or length(trim(p_nome)) not between 2 and 100 or p_perfil is null or p_perfil not in ('GERENTE','GARCOM','COZINHA','BAR','BALCAO') or p_ativo is null then raise exception 'Dados inválidos ou sem permissão'; end if;
 if p_perfil in ('COZINHA','BAR') then if not exists(select 1 from public.setores where id=p_setor and restaurante_id=rid and (ativo or not p_ativo)) then raise exception 'Setor inválido'; end if; elsif p_setor is not null then raise exception 'Setor não aplicável'; end if;
 update public.usuarios set nome=trim(p_nome),perfil=p_perfil,ativo=p_ativo where id=p_id and restaurante_id=rid and perfil not in ('PROPRIETARIO','SUPER_ADMIN');
 if not found then raise exception 'Funcionário não encontrado'; end if;
 delete from public.usuarios_setores where restaurante_id=rid and usuario_id=p_id;
 if p_setor is not null then insert into public.usuarios_setores values(rid,p_id,p_setor); end if;
end $$;
revoke all on function public.editar_funcionario(uuid,text,public.perfil,boolean,uuid) from public,anon; grant execute on function public.editar_funcionario(uuid,text,public.perfil,boolean,uuid) to authenticated;
-- Fotos privadas, separadas pelo UUID da empresa. URLs assinadas na interface.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('cardapio','cardapio',false,5242880,array['image/jpeg','image/png','image/webp']) on conflict(id) do nothing;
drop policy if exists cardapio_admin_read on storage.objects;
create policy cardapio_admin_read on storage.objects for select to authenticated using(bucket_id='cardapio' and exists(select 1 from public.identidade() i where i.restaurante_id::text=(storage.foldername(name))[1] and i.perfil in ('PROPRIETARIO','GERENTE')));
drop policy if exists cardapio_admin_insert on storage.objects;
create policy cardapio_admin_insert on storage.objects for insert to authenticated with check(bucket_id='cardapio' and exists(select 1 from public.identidade() i where i.restaurante_id::text=(storage.foldername(name))[1] and i.perfil in ('PROPRIETARIO','GERENTE')));
commit;
