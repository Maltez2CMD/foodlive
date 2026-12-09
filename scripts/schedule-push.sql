-- Execute no projeto com pg_cron, pg_net e Vault habilitados.
-- Cadastre os segredos gastroflow_push_url e gastroflow_push_job antes de agendar.
select cron.schedule('gastroflow-push','* * * * *',$job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='gastroflow_push_url'),
    headers := jsonb_build_object(
      'Content-Type','application/json',
      'x-gastroflow-job',(select decrypted_secret from vault.decrypted_secrets where name='gastroflow_push_job')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
$job$);
