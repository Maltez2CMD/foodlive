# FoodLive · auditoria funcional

## Integração de sincronização e apresentação

O FoodLive usa Supabase Auth com identidade vinculada ao perfil do PostgreSQL. Os cadastros e registros operacionais são persistidos no banco. O navegador mantém a sessão, preferências locais de aparência e a fila offline de pedidos elegíveis do garçom. As operações de caixa continuam dependendo da confirmação do servidor.

A migração `20261208213229_sincronizacao_operacional` inclui as tabelas necessárias na publicação Realtime do PDV. O catálogo, a equipe, as configurações, o dashboard, as vendas e o caixa recarregam os dados autorizados após receber eventos. A operação reaproveita as assinaturas de mesas, pedidos, cozinha e notificações, agora incluindo as entidades do cardápio e vínculos de setor. O cliente agrupa eventos próximos, refaz a consulta após a reconexão e verifica o acesso periodicamente enquanto a página estiver ativa. As políticas de leitura do banco continuam controlando quais linhas cada perfil pode consultar.

O menu da conta oferece saída deste dispositivo e saída global via Supabase Auth. A saída global revoga a renovação das sessões existentes. Um token de acesso já emitido pode permanecer válido até expirar. A consulta e a revogação de um dispositivo específico por administrador seguem pendentes.

A rota `/apresentacao` apresenta o fluxo do restaurante e leva à entrada real em `/`. A abertura é tipográfica porque o proprietário confirmou que não há imagem a anexar. A interface compartilhada usa anil, azul-noite e mostarda para navegação, foco e ações. As rotas de equipe e de administração global conservam seus pontos de entrada.

O PDV confirmou as 12 tabelas da migração na publicação com RLS ativo. As suítes SQL de isolamento, operação, acessos privados e financeiro da plataforma rodaram em transações revertidas. O teste de Realtime do frontend usa um canal simulado para exercitar agrupamento, reconexão e descarte. A entrega de eventos reais em duas sessões independentes, a recuperação de senha por e-mail e a saída global em dois aparelhos ainda precisam de validação.

Continuam em aberto estoque, compras, fornecedores, reservas, gestão granular de dispositivos, preferências compartilhadas, restauração de backup e monitoramento técnico completo. As mudanças de banco foram aplicadas no PDV de homologação. As instruções de produção e de recuperação continuam no README.

## Estado da entrega

O código local compilou em TypeScript e Vite. A última execução de `npm test` passou em 10 de 10 testes. A validação com PostgreSQL, Auth e dois operadores simultâneos continua pendente. Nenhuma migração ou função foi publicada em produção nesta etapa.

## Alterações e evidência

| Área | Problema e correção local | Verificação |
|---|---|---|
| Funcionários | A lista oferecia edição de gerentes a outros gerentes. A tela agora considera perfil e delegação, filtra por setor, nome, situação e perfil e permite copiar o login. O fluxo de primeiro acesso verifica a mudança de senha pelo Auth. | Dois testes da matriz de perfis e três do handler de funcionários com Auth e PostgREST substituídos em memória. Primeiro login real pendente. |
| Caixa e comandas | A migração 014 tinha delimitadores SQL incompletos. A fila do caixa agora reúne pratos prontos e mesas que solicitaram fechamento, com acesso à comanda. | Teste de delimitadores aprovado. Fluxo de pagamento e fechamento preparado em SQL para homologação. |
| Plataforma | O Super-admin tinha um único destino. Há módulos de restaurantes, contas, contratos, cobranças, recebimentos, pendências, relatórios, chamados, auditoria, saúde e configurações. | Compilação aprovada. Navegação autenticada ainda precisa de homologação. |
| Financeiro | Tabelas próprias armazenam condições por vigência, cobranças por competência e recebimentos ou estornos. O banco usa numeric, unicidade e bloqueio de linha. A emissão é manual. | Suíte transacional preparada para geração repetida, parcial, excesso e estorno. Necessita execução real. |
| Privacidade | A ficha comercial fica em tabela privada. Uma política restritiva filtra eventos comerciais no histórico consultado pelos restaurantes. A suspensão exige justificativa. | Revisão de código. Falta executar a matriz RLS em uma base isolada. |
| Cadastros | A página de categorias consultava oito tabelas de cadastros e o restaurante. Agora consulta uma tabela, em páginas de dez registros. Produtos consultam também categoria e setor. O painel global é carregado sob demanda. | Inspeção das consultas e geração de um arquivo JS separado pelo Vite. Latência e EXPLAIN não medidos. |
| PWA | Cache, navegação offline, push e ícones foram verificados pela suíte existente. | Quatro testes locais aprovados. |

## Permissões operacionais

| Perfil | Acesso |
|---|---|
| Super-admin | Administração global, titularidade, acessos, contratos, recebimentos e suporte. |
| Proprietário | Operação e equipe do próprio restaurante. Pode delegar gestão da equipe. |
| Gerente | Operação do restaurante. A delegação libera cadastro de funcionários operacionais e não permite administrar outros gerentes. |
| Garçom | Mesas, seus pedidos e entrega. |
| Cozinha e Bar | Visualização da produção vinculada aos setores da conta. |
| Balcão | Retirada de itens prontos. |
| Caixa | Contas, recebimentos, turnos e fila de fechamento do restaurante. |

## Arquivos principais

`src/main.tsx`, `src/Management.tsx`, `src/PlatformAdmin.tsx`, `src/platform/`, `src/AccessManagement.tsx`, `src/permissions.ts`, `src/Admin.tsx`, `src/CashDesk.tsx`, `src/premium.css`, `src/build.d.ts` e `vite.config.mjs`. Backend em `supabase/functions/admin`, `supabase/functions/funcionarios` e `supabase/migrations`. Testes em `tests/` e `supabase/tests/`, verificador em `scripts/verify.ps1`.

## Homologação e atualização

1. Use uma base de homologação separada. Confira o histórico remoto antes do push. A versão 202612070014 recebeu uma correção sintática local. Em bases onde ela já consta como aplicada, compare a definição das funções existentes. A CLI não reaplica arquivos históricos.
2. As novas migrações são `202612080002_financeiro_plataforma_suporte.sql` e `202612080003_titularidade_e_auditoria.sql`. Não criam cobranças para clientes automaticamente.
3. Na raiz do projeto, defina `$refTeste` com a referência de homologação e execute:

   ~~~powershell
   npx.cmd supabase db push --remote=$refTeste --dry-run
   npx.cmd supabase db push --remote=$refTeste --yes
   npx.cmd supabase functions deploy admin --remote=$refTeste --yes
   npx.cmd supabase functions deploy funcionarios --remote=$refTeste --yes
   ~~~

4. Com `psql` e `GASTROFLOW_TEST_DATABASE_URL` apontando para homologação, execute `.\scripts\verify.ps1`. As quatro suítes SQL terminam com rollback. Configure as variáveis públicas do frontend para o mesmo projeto e execute `npm.cmd run dev`.
5. Antes da publicação, validar login por perfil, primeiro acesso, troca de proprietário, reajuste por competência, recebimento simultâneo por dois operadores, estorno e fechamento. Validar com sessões distintas o isolamento de auditoria, documentos e dados financeiros. Publicar o frontend e as funções somente após essa verificação e backup.

## Limites desta verificação

O ambiente não expôs um banco de homologação, psql, Docker ou ferramentas remotas de execução SQL. A tentativa de obter PostgreSQL embarcado via npm retornou EACCES. Falhas de rede durante o provisionamento entre Auth e PostgREST ainda podem exigir reconciliação administrativa. Os testes locais não comprovam autenticação hospedada, concorrência real, latência, entrega de push em aparelhos nem implantação na Vercel. A auditoria integral e a homologação de produção permanecem abertas.
