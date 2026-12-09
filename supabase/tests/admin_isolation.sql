-- Execute em ambiente de teste. Substitua os UUIDs pelos de dois proprietários reais de empresas distintas.
-- Teste transacional: nenhuma alteração permanece.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','SUBSTITUIR_UUID_PROPRIETARIO_A',true);
-- Deve retornar apenas registros da empresa A.
select restaurante_id,count(*) from public.mesas group by restaurante_id;
-- Deve retornar zero linhas se o UUID abaixo pertencer à empresa B.
select * from public.produtos where restaurante_id='SUBSTITUIR_UUID_RESTAURANTE_B'::uuid;
-- Deve ser bloqueado por RLS (execute separadamente se desejar verificar a mensagem).
insert into public.mesas(restaurante_id,nome) values('SUBSTITUIR_UUID_RESTAURANTE_B'::uuid,'Teste de isolamento');
rollback;
