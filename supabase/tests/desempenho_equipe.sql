begin;

insert into public.restaurantes(id,nome,slug,fuso) values
  ('c2000000-0000-0000-0000-000000000001','Desempenho A','desempenho-teste-a','America/Sao_Paulo'),
  ('c2000000-0000-0000-0000-000000000002','Desempenho B','desempenho-teste-b','America/Sao_Paulo');
insert into auth.users(id,email) values
  ('c1000000-0000-0000-0000-000000000001','dono-a@desempenho-teste.interno'),
  ('c1000000-0000-0000-0000-000000000002','dono-b@desempenho-teste.interno'),
  ('c1000000-0000-0000-0000-000000000003','garcom@desempenho-teste.interno');
insert into public.usuarios(id,restaurante_id,nome,login,perfil) values
  ('c1000000-0000-0000-0000-000000000001','c2000000-0000-0000-0000-000000000001','Dono A','dono','PROPRIETARIO'),
  ('c1000000-0000-0000-0000-000000000002','c2000000-0000-0000-0000-000000000002','Dono B','dono','PROPRIETARIO'),
  ('c1000000-0000-0000-0000-000000000003','c2000000-0000-0000-0000-000000000001','Garçom A','garcom','GARCOM');
update public.usuarios set exigir_troca_senha=false
  where restaurante_id in ('c2000000-0000-0000-0000-000000000001','c2000000-0000-0000-0000-000000000002');
insert into public.mesas(id,restaurante_id,nome) values
  ('c4000000-0000-0000-0000-000000000001','c2000000-0000-0000-0000-000000000001','Mesa A');

do $$
declare
  restaurante constant uuid:='c2000000-0000-0000-0000-000000000001';
  dono constant uuid:='c1000000-0000-0000-0000-000000000001';
  garcom constant uuid:='c1000000-0000-0000-0000-000000000003';
  mesa constant uuid:='c4000000-0000-0000-0000-000000000001';
  dia constant date:='2030-01-01';
  caixa uuid:=gen_random_uuid();
  fechada uuid:=gen_random_uuid();
  aberta uuid:=gen_random_uuid();
  sem_responsavel uuid:=gen_random_uuid();
  fechamento constant timestamptz:='2030-01-02 02:59:00+00';
  registro record;
begin
  insert into public.caixas(id,restaurante_id,abertura,aberto_por) values(caixa,restaurante,0,dono);
  insert into public.atendimentos(id,restaurante_id,mesa_id,aberto_em,encerrado_em,garcom_responsavel_id) values
    (fechada,restaurante,mesa,'2030-01-01 12:00+00',fechamento,garcom),
    (sem_responsavel,restaurante,mesa,'2030-01-01 11:00+00','2030-01-01 12:00+00',null),
    (aberta,restaurante,mesa,fechamento,null,garcom);
  insert into public.pagamentos_comanda(id,restaurante_id,atendimento_id,caixa_id,operador,valor,forma,criado_em,estornado_em) values
    (gen_random_uuid(),restaurante,fechada,caixa,dono,8,'PIX',fechamento,null),
    (gen_random_uuid(),restaurante,fechada,caixa,dono,12,'PIX',fechamento,null),
    (gen_random_uuid(),restaurante,fechada,caixa,dono,15,'DINHEIRO',fechamento,null),
    (gen_random_uuid(),restaurante,fechada,caixa,dono,18,'CREDITO',fechamento,fechamento),
    (gen_random_uuid(),restaurante,fechada,caixa,dono,5,'DEBITO','2030-01-02 03:00+00',null),
    (gen_random_uuid(),restaurante,aberta,caixa,dono,200,'PIX',fechamento,null),
    (gen_random_uuid(),restaurante,sem_responsavel,caixa,dono,7,'OUTRO',fechamento,null);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',dono::text,true);
  select * into strict registro from public.desempenho_equipe(restaurante,dia,dia) where garcom_id=garcom;
  if registro.comandas<>1 or registro.total<>35 or registro.formas<>
    '{"PIX":{"comandas":1,"total":20},"DINHEIRO":{"comandas":1,"total":15}}'::jsonb then
    raise exception 'Total ou divisão por forma incorretos: %',registro;
  end if;
  if (select total from public.desempenho_equipe(restaurante,dia,dia) where garcom_id is null) is distinct from 7::numeric then
    raise exception 'Recebimento sem responsável deve ficar em grupo separado';
  end if;
  if exists(select 1 from public.desempenho_equipe(restaurante,dia,dia+366)) then
    raise exception 'Relatório ignorou o limite do período';
  end if;

  perform set_config('request.jwt.claim.sub',garcom::text,true);
  if exists(select 1 from public.desempenho_equipe(restaurante,dia,dia)) then
    raise exception 'Garçom consultou o ranking do proprietário';
  end if;
  perform set_config('request.jwt.claim.sub','c1000000-0000-0000-0000-000000000002',true);
  if exists(select 1 from public.desempenho_equipe(restaurante,dia,dia)) then
    raise exception 'Usuário consultou o ranking de outro restaurante';
  end if;
end $$;

rollback;
