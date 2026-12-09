# GastroFlow — atualização da Etapa 1
1. No Supabase SQL Editor, execute somente `supabase/migrations/202612070002_autocadastro.sql`. Não execute novamente a fundação.
2. Em Authentication > URL Configuration, configure Site URL como http://localhost:5173 e inclua essa URL nos Redirect URLs. Em Authentication, permita cadastro por e-mail e confirmação. O envio de e-mails para clientes reais exige configurar SMTP adequado; o serviço padrão pode restringir destinatários.
3. Extraia este ZIP em uma nova pasta. Abra CMD na pasta que contém package.json. Execute `npm install` e `npm run dev`. A configuração pública do projeto está no .env.
4. Abra a URL informada no CMD. Crie uma conta com e-mail real, confirme e entre; preencha o restaurante e configure mesas. Para o super-admin existente, escolha Equipe / Super-admin, restaurante plataforma, usuário admin e a senha anterior.
5. Teste duas contas confirmadas com restaurantes distintos; cada proprietário deve ver apenas seu restaurante, mesas e setores. Suspenda um pelo super-admin; a identidade e consultas protegidas devem deixar de retornar dados. Não use dados de clientes reais antes da validação.
6. Para publicar, configure Vercel com VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY, ajuste URLs de autenticação e SMTP. Não publique a chave service_role. Não está publicado ainda.
## Limitações
Autocadastro e criação inicial de mesas/setores implementados no código, sem execução contra Supabase real. Cadastro de funcionários, cardápio, edição de cadastros, termos legais, pagamentos, proteção adicional contra abuso e operação de pedidos ainda pendentes. A antiga função administrativa permanece no repositório, mas não é usada pelo novo frontend. A interface do super-admin nesta versão lista, ativa e suspende; criação manual de restaurantes/proprietários não está exposta nesta interface. O login de usuários suspensos pode autenticar no Auth, mas não concede identidade operacional; bloqueio no Auth ainda pendente. O acesso público depende da configuração de confirmação de e-mail. Não compartilhe senhas.

> Registro histórico. Para a versão atual, consulte o [README principal](README.md).
