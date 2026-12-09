# GastroFlow — Etapa 2 (administração)

Pré-requisito: Etapa 1 e migração de autocadastro executadas. Use uma base de teste e faça backup antes de migrar. Não execute novamente a migração de fundação.

1. No SQL Editor, execute integralmente `supabase/migrations/202612070003_administracao.sql`.
2. No painel Supabase, Edge Functions, crie/deploy a função `funcionarios` usando integralmente `supabase/functions/funcionarios/index.ts`. A função usa as variáveis padrão SUPABASE_URL, SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY no servidor. Nunca as copie para o frontend (a chave service role é secreta). Se o gateway rejeitar o JWT por incompatibilidade de assinatura, configure a verificação de JWT do gateway conforme a documentação Supabase; a função sempre valida o token com auth.getUser e identidade antes de usar a chave privilegiada. Alternativa CLI: `npx supabase login`, `npx supabase link --project-ref aelwwiywymltsbycydmb`, `npx supabase functions deploy funcionarios`.
3. Extraia este ZIP em pasta nova. Feche o servidor anterior. No CMD dentro da pasta que contém package.json: `npm install`, `npm run build`, `npm run dev`. O .env contém apenas URL e chave pública já fornecidas.
4. Abra a URL informada pelo Vite. Entre como proprietário de teste e conclua o cadastro inicial, se necessário.
5. Cadastre mesas, setores, categorias, produtos com fotos, grupos e opções de adicionais. Edite e inative registros. Em Funcionários, crie um garçom com senha de teste e um funcionário de produção com setor. Abra o endereço da equipe em janela anônima e confirme o perfil. A operação de pedidos será implementada na Etapa 3.
6. Teste com dois restaurantes, usuário gerente e funcionário inativo. Confirme que um proprietário não consegue ler nem alterar os cadastros da outra empresa; teste também pela API com a sessão autenticada, não apenas pela interface. Há um roteiro SQL manual em `supabase/tests/admin_isolation.sql`.

Decisões: apenas proprietário gerencia funcionários e configurações; gerente administra cardápio, mesas e setores. Login do funcionário permanece fixo; troca de senha pelo proprietário ainda pendente. Exclusão física não é oferecida. Fotos são privadas e acessadas por URLs assinadas; limpeza de arquivos órfãos e substituídos pendente. Ainda não há validação de mesa ocupada na inativação (Etapa 3), nem operação de produção. Não use em produção sem os testes completos de segurança e funcionalidade. A compilação integral não foi executada neste ambiente, pois as dependências não estão disponíveis em cache.

> Registro histórico. Para a versão atual, consulte o [README principal](README.md).
