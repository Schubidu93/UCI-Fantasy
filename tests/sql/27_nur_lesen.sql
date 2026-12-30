begin;
set local search_path = public, extensions, test_support;
\ir ../support/fixtures.sql
-- Nur-Lese-Zugang: liest Spiel- und Renndaten, ändert nichts, sieht keine persönlichen Daten
select ok((select rolcanlogin and rolbypassrls from pg_roles where rolname = 'nur_lesen'), 'Rolle darf sich anmelden und liest trotz Zeilenschutz');
select ok((select rolpassword is null from pg_authid where rolname = 'nur_lesen'), 'Kein Passwort im Code – setzt der Projektbesitzer');
select ok((select bool_and(has_table_privilege('nur_lesen', format('public.%I', t), 'select')) from unnest(array['leagues', 'managers',
  'roster_entries', 'results', 'athletes', 'competitions', 'trades', 'lineups']) t), 'Liest Spiel- und Renndaten');
select ok(not (select bool_or(has_table_privilege('nur_lesen', format('public.%I', t), 'select')) from unnest(array['app_config',
  'push_subscriptions', 'notifications', 'feedback', 'feedback_images']) t), 'Keine Schlüssel, Push-Geräte, Mitteilungen, Feedback');
select ok(not has_schema_privilege('nur_lesen', 'auth', 'usage'), 'Keine Konten/E-Mails');
select ok(not exists (select 1 from information_schema.role_table_grants where grantee = 'nur_lesen' and privilege_type <> 'SELECT'),
  'Darf nichts ändern');
select ok(exists (select 1 from pg_db_role_setting s join pg_roles r on r.oid = s.setrole
  where r.rolname = 'nur_lesen' and 'default_transaction_read_only=on' = any(s.setconfig)), 'Verbindung immer nur lesend');
select * from finish();
rollback;
