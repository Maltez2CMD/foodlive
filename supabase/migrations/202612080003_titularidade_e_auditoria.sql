begin;
create function public.substituir_proprietario(p_restaurante uuid,p_anterior uuid,p_novo uuid,p_nome text,p_email text,p_motivo text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if coalesce(length(trim(p_motivo)),0) not between 5 and 500 then raise exception 'Informe a justificativa'; end if;
  perform 1 from public.restaurantes where id=p_restaurante and ativo for update;
  if not found then raise exception 'Restaurante indisponível'; end if;
  update public.usuarios set perfil='GERENTE',ativo=false,pode_gerenciar_equipe=false
  where id=p_anterior and restaurante_id=p_restaurante and perfil='PROPRIETARIO';
  if not found then raise exception 'O proprietário mudou. Atualize a ficha'; end if;
  perform public.registrar_proprietario(p_novo,p_restaurante,p_nome,p_email);
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
    values(p_restaurante,auth.uid(),'ficha_privada_foodlive','SUBSTITUIR_PROPRIETARIO',
      jsonb_build_object('anterior',p_anterior,'novo',p_novo,'justificativa',trim(p_motivo)));
end $$;
revoke all on function public.substituir_proprietario(uuid,uuid,uuid,text,text,text) from public,anon;
grant execute on function public.substituir_proprietario(uuid,uuid,uuid,text,text,text) to authenticated;

create function public.auditar_permissoes_usuario() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if (old.ativo,old.perfil,old.pode_gerenciar_equipe) is distinct from (new.ativo,new.perfil,new.pode_gerenciar_equipe) then
    insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
      values(new.restaurante_id,auth.uid(),'usuarios','ALTERAR_PERMISSOES',jsonb_build_object('id',new.id,
      'antes',jsonb_build_array(old.perfil,old.ativo,old.pode_gerenciar_equipe),
      'depois',jsonb_build_array(new.perfil,new.ativo,new.pode_gerenciar_equipe)));
  end if;
  return new;
end $$;
revoke all on function public.auditar_permissoes_usuario() from public,anon,authenticated;
create trigger foodlive_permissoes after update of perfil,ativo,pode_gerenciar_equipe on public.usuarios
for each row execute function public.auditar_permissoes_usuario();
create function public.limitar_cadastro_equipe() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if public.plataforma_admin_ok() then
    if tg_op='INSERT' and new.perfil not in ('PROPRIETARIO','SUPER_ADMIN') then
      raise exception 'O cadastro de funcionários pertence ao proprietário ou gerente autorizado';
    elsif tg_op='UPDATE' and new.pode_gerenciar_equipe and not old.pode_gerenciar_equipe then
      raise exception 'Somente o proprietário pode delegar a gestão da equipe';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.limitar_cadastro_equipe() from public,anon,authenticated;
create trigger foodlive_cadastro_equipe before insert or update of pode_gerenciar_equipe on public.usuarios
for each row execute function public.limitar_cadastro_equipe();
create function public.fila_do_caixa() returns table(mesa_id uuid,mesa text,motivo text,detalhe text,desde timestamptz)
language sql stable security definer set search_path='' as $$
  with abertas as (
    select a.*,m.nome from public.identidade() u join public.atendimentos a on a.restaurante_id=u.restaurante_id
    join public.mesas m on (m.restaurante_id,m.id)=(a.restaurante_id,a.mesa_id)
    where u.perfil in ('PROPRIETARIO','GERENTE','CAIXA') and a.encerrado_em is null
  )
  select a.mesa_id,a.nome,'Conta solicitada','Fechar comanda',a.pagamento_solicitado_em from abertas a where a.pagamento_solicitado_em is not null
  union all
  select a.mesa_id,a.nome,'Pronto',i.quantidade||' × '||i.nome,i.criado_em from abertas a
  join public.pedidos p on (p.restaurante_id,p.atendimento_id)=(a.restaurante_id,a.id)
  join public.pedido_itens i on (i.restaurante_id,i.pedido_id)=(p.restaurante_id,p.id)
  where i.status='PRONTO' order by 5,2
$$;
revoke all on function public.fila_do_caixa() from public,anon;
grant execute on function public.fila_do_caixa() to authenticated;
commit;
