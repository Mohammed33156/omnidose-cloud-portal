-- OmniDose console: run the escalation check every minute, even when no browser is open.
-- Run in Supabase → SQL Editor AFTER the edge function is deployed.
-- Replace PASTE_CRON_SECRET_HERE with the same value you saved as the CRON_SECRET secret.
-- (Do not commit the real secret to GitHub.)

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.unschedule(jobid) from cron.job where jobname = 'omnidose-escalations';

select cron.schedule(
  'omnidose-escalations',
  '* * * * *',
  $$
  select net.http_post(
    url     := 'https://mjpmunjqylmopxhhyjji.supabase.co/functions/v1/omnidose-alerts',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'PASTE_CRON_SECRET_HERE'),
    body    := '{"action":"tick"}'::jsonb
  );
  $$
);
