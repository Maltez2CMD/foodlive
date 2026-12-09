\getenv push_url GASTROFLOW_PUSH_URL
\getenv push_job GASTROFLOW_PUSH_JOB_SECRET
begin;
select exists(select 1 from vault.secrets where name='gastroflow_push_url') as has_push_url \gset
\if :has_push_url
select vault.update_secret((select id from vault.secrets where name='gastroflow_push_url'), :'push_url') as result \gset
\else
select vault.create_secret(:'push_url','gastroflow_push_url') as result \gset
\endif
select exists(select 1 from vault.secrets where name='gastroflow_push_job') as has_push_job \gset
\if :has_push_job
select vault.update_secret((select id from vault.secrets where name='gastroflow_push_job'), :'push_job') as result \gset
\else
select vault.create_secret(:'push_job','gastroflow_push_job') as result \gset
\endif
\ir schedule-push.sql
commit;
