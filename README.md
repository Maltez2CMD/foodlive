# FoodLive

Plataforma multiempresa de pedidos para restaurantes, com React, TypeScript e Supabase. A apresentação e os planos ficam em `/`, o acesso do proprietário em `/entrar`, o da equipe em `/r/<restaurante>` e o da plataforma em `/plataforma`.

## Desenvolvimento

Requisitos locais incluem Node 22 ou superior e npm. A CLI Supabase e `psql` são usados nas verificações de backend.

1. Execute `npm ci`.
2. Copie `.env.example` para `.env`. Preencha `VITE_SUPABASE_URL` e use a chave **publishable** em `VITE_SUPABASE_ANON_KEY`.
3. Execute `npm run dev`. Para testar o Service Worker, execute `npm run build` e sirva `dist` com HTTPS ou localhost, usando `npm exec vite preview -- --configLoader native`.
4. Execute `npm run build` e `npm test`, ou `./scripts/verify.ps1 -Install`. Informe `GASTROFLOW_TEST_DATABASE_URL` apontando para um Supabase de teste se quiser incluir isolamento e fluxo de pedidos. Os testes SQL usam transações com rollback.

## Implantação

1. Use um projeto separado para homologar as migrações. Na produção existente, obtenha backup e confira `supabase migration list`. Os arquivos `001` a `003` representam a estrutura anterior. Se ela foi criada pelo SQL Editor, compare as tabelas, funções, políticas e grants antes de reconciliar o histórico com `supabase migration repair --status applied <versão>`. Marque somente as versões que já estiverem efetivamente aplicadas.
2. Depois de `supabase login`, execute `./scripts/deploy.ps1 -ProjectRef aelwwiywymltsbycydmb -Preview` para conferir a lista proposta. Execute o mesmo comando sem `-Preview` para aplicar as migrações e publicar as Edge Functions. O script preserva a base e o SUPER_ADMIN existente.
3. Em Supabase Auth, desative **Allow new users to sign up** e **Allow anonymous sign-ins**. Mantenha o login por e-mail disponível. Configure SMTP e os redirecionamentos se usar recuperação por e-mail. Use a conta SUPER_ADMIN existente por `/plataforma`, com o usuário correspondente ao e-mail interno da plataforma.
4. Na Vercel, importe o repositório, configure as variáveis `VITE_*` e publique. O `vercel.json` inclui build, diretório de saída e rotas. A chave de serviço e os segredos do Web Push ficam nas Edge Functions.
5. Publique os termos de uso e a política de privacidade fornecidos pelo responsável da plataforma quando disponibilizar o aplicativo para a equipe. As rotas atuais mostram o estado de publicação dos documentos.
6. Confira no ambiente publicado o acesso criado pelo Super-admin, criação dos setores padrão, login de equipe, separação do KDS por setor, suspensão, reconexão, retirada e entrega. Teste também em dois aparelhos e em duas empresas diferentes.

## Web Push e alertas de atraso

Gere um par VAPID com `npx web-push generate-vapid-keys`. Configure `VITE_VAPID_PUBLIC_KEY` na Vercel. Nas Edge Functions, configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (contato controlado pela plataforma) e `PUSH_JOB_SECRET` (segredo aleatório de alta entropia).

Habilite Cron, pg_net e Vault no Supabase. Cadastre no Vault `gastroflow_push_url` com a URL HTTPS da Edge Function `push` e `gastroflow_push_job` com o mesmo segredo de `PUSH_JOB_SECRET`. Execute `scripts/schedule-push.sql` no projeto vinculado. A função autentica o job pelo cabeçalho dedicado e usa as notificações como fila, com reserva temporária e até três tentativas. Confira o resultado das execuções do Cron e a coluna `push_falhou` durante a homologação.

Na central de notificações, cada aparelho autoriza o recebimento. No iPhone, abra pelo ícone instalado na tela inicial. Os avisos do sistema usam texto genérico e abrem o FoodLive para ver os detalhes.

## Operação offline

Depois de um acesso online bem-sucedido, o aparelho do garçom guarda o cardápio e atendimentos ativos no IndexedDB, separados por empresa e usuário. É possível preparar pedidos para atendimentos já carregados. A sessão precisa estar válida e a abertura de mesas novas requer conexão.

O pedido local recebe um UUID e fica na fila até a confirmação do servidor. Ao reconectar, o mesmo UUID é reapresentado. Se houver mudança de preço, indisponibilidade ou encerramento da mesa, revise o pedido com o cardápio e o atendimento atuais. A central de pendências permite reenviar ou descartar a tentativa. O painel de produção depende de conexão.

## Planos e QR das mesas

O Super-admin altera o plano em **Restaurantes → Configurações**. O proprietário abre **QR das mesas** para visualizar, baixar ou imprimir os códigos. Gere os QRs no endereço que os clientes vão usar, pois o código inclui o domínio exibido no navegador.

O plano **Cardápio QR** dá acesso ao cadastro e à consulta pública do menu. O **FoodLive PDV** também permite chamadas e solicitações pelo QR, que aparecem para a equipe no painel de operação. A cozinha só recebe o pedido após a aprovação. O PDV admite dez funcionários ativos por restaurante. Contas já ativas acima desse limite são preservadas na migração.

Para homologar, aponte o frontend e a variável GASTROFLOW_TEST_DATABASE_URL para um ambiente separado. Aplique as migrações nesse ambiente e rode scripts/verify.ps1. Teste também uma foto publicada no Storage e a leitura do PNG com um celular, usando o domínio de homologação.

## Backup e recuperação

- Antes da atualização, confira a política de backup do projeto e faça um backup verificável de banco, incluindo schemas de negócio e Auth conforme os recursos do ambiente Supabase. Registre a última migração aplicada.
- Faça cópia separada dos objetos do bucket privado `cardapio`, preservando caminhos. Backups de banco guardam metadados dos objetos e as referências no cardápio.
- Preserve a configuração de Auth, SMTP, VAPID e provisionamento no gerenciador de segredos. Confirme a restauração em um projeto isolado e registre o tempo de recuperação.
- Após restaurar, valide RLS, identidade, leitura das imagens privadas, processamento de pedidos, estado dos atendimentos e recepção de notificações através do domínio restaurado. Reconfigure as URLs de Auth e do agendador conforme esse domínio.

## Acesso do garçom pelo celular

No painel **Super-admin**, abra o restaurante e use **Equipe → Novo usuário** para criar o perfil **GARCOM**. Compartilhe o endereço HTTPS publicado, no formato `https://<domínio>/r/<restaurante>`. O endereço de prévia `127.0.0.1` funciona no computador onde o servidor local está rodando.

No telefone, o garçom abre o link, entra com o usuário e a senha da equipe e, se quiser, instala o FoodLive pelo menu do navegador. Na aba **Mesas**, ele abre o atendimento, escolhe os produtos, revisa o carrinho e envia. Após a confirmação do servidor, os itens aparecem nas filas de produção dos setores responsáveis. Se a internet cair, pedidos de atendimentos já carregados ficam na fila do aparelho até sincronizar.

### Automatizar a configuração de Web Push

Com as funções implantadas e Vault, Cron e pg_net habilitados, configure no terminal autorizado `GASTROFLOW_DATABASE_URL`, `GASTROFLOW_VAPID_PUBLIC_KEY`, `GASTROFLOW_VAPID_PRIVATE_KEY` e `GASTROFLOW_PUSH_JOB_SECRET`. Use as mesmas chaves VAPID nas próximas implantações. Execute `./scripts/configure-push.ps1 -ProjectRef aelwwiywymltsbycydmb -Subject mailto:contato@seu-dominio` para sincronizar os segredos da função, o Vault e o job periódico. Depois configure a chave pública em `VITE_VAPID_PUBLIC_KEY` na hospedagem e gere um novo build.

## Revisar uma base existente

Execute `scripts/auditar-supabase.sql` no SQL Editor para conferir as tabelas protegidas por RLS, as funções esperadas pelo FoodLive, o bucket privado, o gatilho de cadastro, o Realtime e a presença do histórico de migrações. A consulta é somente leitura e retorna a estrutura da base, sem consultar dados de clientes.

Se faltar estrutura, compare o resultado com `supabase migration list` antes de executar alterações. Para reconstruir em um projeto novo, aplique as migrações em ordem em uma base separada, implante as funções e valide a operação antes de apontar o frontend para esse projeto. A reutilização do projeto existente mantém os dados e as sessões nesse projeto.

### Instalação limpa em um projeto Supabase novo

1. Crie um projeto vazio no Supabase e copie a referência do projeto (20 caracteres) e a chave **publishable**. Use uma sessão autenticada da CLI Supabase para rodar a implantação.
2. Execute `./scripts/deploy.ps1 -ProjectRef <projeto-novo> -Preview` e confira o destino e as migrações iniciais. Execute sem `-Preview` para aplicar as migrações e publicar as funções nesse projeto.
3. No projeto novo, crie uma conta confirmada dedicada ao Super-admin em **Authentication → Users**. Execute `scripts/bootstrap-super-admin.sql` no SQL Editor para vincular essa conta. O script pode ser reaplicado e valida se a conta já tem um perfil.
4. Execute `./scripts/preview-homologacao.ps1 -ProjectRef <projeto-novo> -PublishableKey <chave-pública>`. A prévia do projeto novo abre em `http://127.0.0.1:4174`, e o build e o arquivo de ambiente ficam separados dos usados na prévia principal. Cadastre `http://127.0.0.1:4174/` na lista de redirecionamentos do Auth para o teste de recuperação de senha.
5. Rode `scripts/auditar-supabase.sql` no projeto novo. Para executar os testes transacionais de isolamento e operação, configure `GASTROFLOW_TEST_DATABASE_URL` no terminal de homologação e execute `./scripts/verify.ps1`. Na prévia, entre em `/plataforma` e valide a criação do restaurante e das contas operacionais antes de trocar o projeto usado pela aplicação principal.


### Controle privado de contas

O Super-admin cria restaurantes e vincula proprietários. Proprietários e gerentes autorizados administram a equipe do restaurante; os demais funcionários só acessam seus módulos operacionais. Os vínculos de contas existentes são preservados ao aplicar as migrações de controle privado.

No Supabase hospedado, desative os cadastros públicos e os acessos anônimos em **Authentication**. A configuração local em `supabase/config.toml` documenta os valores esperados. O Super-admin cria os restaurantes e vincula o proprietário. Depois disso, o proprietário administra a equipe na aba **Funcionários** do próprio restaurante e pode liberar a mesma permissão para gerentes específicos. Gerentes autorizados podem administrar os demais perfis, mas não podem criar nem alterar outros gerentes. A migração `202612080001_permissao_gerenciar_equipe.sql` aplica esse controle no banco; publique a Edge Function `funcionarios` junto com o frontend atualizado.

## Pacote portátil para Windows

Extraia `entrega/FoodLive-Instalacao-homologacao.zip` e abra `FoodLive.exe` no PC do caixa. Ele abre o navegador em `http://127.0.0.1:4180/`. Para disponibilizar a interface aos celulares do restaurante, use a publicação HTTPS ou o modo de rede local `Iniciar-RedeLocal.ps1` incluído no pacote. Esse modo requer DNS local, certificado HTTPS PFX confiável nos celulares e uma regra de firewall limitada à sub-rede do restaurante. O login e a sincronização de pedidos usam o Supabase configurado no build.

No Super-admin, abra **Instalação de clientes** para montar o link de equipe e testar a impressão. O proprietário cadastra os funcionários de cada restaurante em **Funcionários**. No caixa, a comanda permite imprimir o comprovante não fiscal pela térmica configurada no Windows, em 58 ou 80 mm.

Gere o pacote de testes com `./scripts/package-windows.ps1`. Para distribuir, configure URL e chave pública do Supabase de produção no `.env.production.local` e execute `./scripts/package-windows.ps1 -Mode production`. A geração exige Node, dependências do projeto e o compilador do .NET Framework. O ZIP inclui um guia de instalação e a identificação do ambiente.

### Fluxo por perfil

- **Proprietário:** administra o restaurante e a equipe. Pode delegar a gestão da equipe a gerentes específicos.
- **Gerente autorizado:** administra a equipe operacional, sem poder criar ou alterar outros gerentes.
- **Garçom:** escolhe a mesa, envia pedidos, acompanha seus próprios itens e confirma a entrega quando estiverem prontos.
- **Administração do restaurante:** vê a fila geral, pode marcar itens ou pedidos como prontos e encerra mesas sem pendências.
- **Cozinha e bar:** exibem os pedidos dos setores vinculados à conta em modo somente visualização. Use uma conta desse perfil no telão.
- **Balcão:** acompanha os pedidos prontos. O responsável pela comanda confirma a entrega, inclusive quando assume uma mesa transferida durante o turno.

Aplique a migração `202612070010_operacao_por_perfil.sql` para habilitar essas regras no Supabase antes de distribuir o frontend atualizado.

## Interface privada

A tela inicial é de acesso autorizado. O painel da administração inclui navegação por módulos, busca pelo atalho Ctrl/⌘ K e tema persistido no navegador. A operação usa o painel da equipe em telas menores e o painel da cozinha em visualização por etapas.

Os valores do dashboard representam preços registrados nos itens entregues. Eles incluem os adicionais gravados no pedido e servem para acompanhar a operação. A aplicação ainda não registra pagamentos nem apuração financeira.

### Registro de vendas por dia

A migração `202612070011_registro_diario_vendas.sql` grava o valor de cada item entregue uma vez, pelo fuso do restaurante, com os preços registrados no pedido. Ela importa entregas anteriores que já têm registro de data. O menu **Vendas diárias** apresenta o histórico e distingue o dia atual. **Pedidos** concentra os status e **Mesas** concentra os atendimentos.

Produtos marcados como **Lançar direto na conta da mesa** entram na conta ao enviar o pedido e já são registrados em **Vendas diárias**. Esses itens não exigem preparo nem confirmação de entrega. A administração pode removê-los enquanto a mesa estiver aberta. A migração `202612070012_bebidas_direto_na_conta.sql` marca itens do setor Bar, de categorias de bebidas/refrigerantes e produtos com Pepsi no nome como valores iniciais. Confira exceções em **Cadastros → Produtos**.

### Gestão de mesas e financeiro

As migrações `202612070013_perfil_caixa.sql` e `202612070014_comandas_e_caixa.sql` adicionam o perfil **CAIXA**, o detalhamento de comandas e os recebimentos. Publique novamente a Edge Function `funcionarios` para habilitar a criação desse perfil no Super-admin.

No perfil de proprietário, caixa ou balcão, abra um turno em **Recebimentos** e conclua os itens do atendimento. Na comanda, escolha a forma de pagamento e selecione **Confirmar recebimento e fechar**. A confirmação registra o saldo e libera a mesa na mesma operação. Se o cliente pagar em partes ou com formas diferentes, use **Dividir pagamento** para registrar cada parte. Em dinheiro, informe o valor entregue se precisar calcular o troco.

Em **Gestão de mesas**, abra o painel lateral para consultar **Consumo**, **Pedidos**, **Histórico** e **Pagamento**. O garçom pode solicitar o fechamento da conta e o caixa ou a administração registra o recebimento. Contas de cozinha e bar mantêm visualização de produção. O administrador pode comandar os status no módulo Cozinha.
