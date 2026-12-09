-- FoodLive: auditoria da estrutura instalada, sem alterar o banco.
begin read only;

with esperadas(nome) as (values
  ('restaurantes'), ('usuarios'), ('setores'), ('usuarios_setores'), ('mesas'),
  ('categorias'), ('produtos'), ('grupos_adicionais'), ('opcoes_adicionais'),
  ('atendimentos'), ('atendimentos_garcons'), ('pedidos'), ('pedido_itens'),
  ('pedido_item_adicionais'), ('movimentacoes_itens'), ('entregas'),
  ('notificacoes'), ('push_subscriptions'), ('auditoria')
)
select string_agg(e.nome, ', ' order by e.nome) filter(where c.oid is null) as tabelas_ausentes,
       string_agg(e.nome, ', ' order by e.nome) filter(where c.oid is not null and not c.relrowsecurity) as tabelas_sem_rls,
       count(c.oid) as tabelas_presentes
from esperadas e
left join pg_class c on c.relnamespace='public'::regnamespace and c.relname=e.nome and c.relkind='r';

with funcoes(assinatura) as (values
  ('identidade()'), ('estado_acesso()'), ('autorizar_senha_privada(uuid)'),
  ('criar_restaurante(text,text)'), ('registrar_proprietario(uuid,uuid,text,text)'),
  ('visao_plataforma()'), ('salvar_perfil_privado(uuid,uuid,text,public.perfil,boolean,uuid[],text)'),
  ('abrir_atendimento(uuid)'), ('enviar_pedido(uuid,uuid,jsonb)'),
  ('movimentar_item(uuid,text,text)'), ('encerrar_atendimento(uuid)'),
  ('reservar_push()')
)
select assinatura, to_regprocedure('public.'||assinatura) is not null as disponivel
from funcoes order by assinatura;

select exists(select 1 from storage.buckets where id='cardapio' and not public) as bucket_cardapio_privado,
       not exists(select 1 from pg_trigger where tgrelid='auth.users'::regclass
         and tgname='gastroflow_confirmar_cadastro' and tgenabled in ('O','A')) as autocadastro_restaurante_desativado;

with esperadas(nome) as (values ('atendimentos'),('pedido_itens'),('entregas'),('notificacoes'),('mesas'),('produtos'))
select e.nome, p.tablename is not null as realtime_ativo
from esperadas e
left join pg_publication_tables p
  on p.pubname='supabase_realtime' and p.schemaname='public' and p.tablename=e.nome
order by e.nome;

select to_regclass('supabase_migrations.schema_migrations') is not null as historico_migracoes_disponivel;

rollback;
