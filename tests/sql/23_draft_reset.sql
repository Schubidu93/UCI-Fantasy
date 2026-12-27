begin;
set local search_path = public, extensions, test_support;
\ir ../support/fixtures.sql
-- Draft-Termin: Mitteilung an alle Mitspieler; Draft zurücksetzen (Admin) nur, solange noch nichts gezählt hat
delete from roster_entries where league_id = league();
update leagues set status = 'setup', draft_mode = 'snake', roster_size = 5 where id = league();
delete from notifications;
select login(1);
select lives_ok($$select schedule_draft(league(), now() + interval '2 days')$$, 'Admin legt den Draft-Termin fest');
select ok(exists (select 1 from notifications where user_id = user_id(2) and title = '📅 Draft-Termin'), 'Mitspieler bekommt eine Mitteilung zum Termin');
select ok(not exists (select 1 from notifications where user_id = user_id(1)), 'Der Admin selbst nicht');
select throws_ok($$select reset_draft(league())$$, 'P0001', 'Der Draft wurde noch nicht gestartet.', 'Vor dem Draft gibt es nichts zurückzusetzen');
select lives_ok($$select start_draft(league())$$, 'Draft startet');
select ok(exists (select 1 from draft_state where league_id = league() and status = 'running'), 'Draft läuft');
select login(2);
select throws_ok($$select reset_draft(league())$$, 'P0001', null, 'Nur der Admin darf zurücksetzen');
select login(1);
select set_config('request.jwt.claim.sub', (select user_id::text from managers where id = (select nominator from draft_state where league_id = league())), true);
select lives_ok($$select draft_snake_pick(league(), rider(5))$$, 'Ein Pick');
select login(1);
delete from notifications;
select lives_ok($$select reset_draft(league())$$, 'Admin setzt den Draft zurück');
select is((select status from leagues where id = league()), 'setup', 'Liga steht wieder vor dem Draft');
select is((select draft_at from leagues where id = league()), null, 'Termin ist gelöscht');
select is((select count(*)::int from roster_entries where league_id = league()), 0, 'Keine Kader mehr');
select is((select count(*)::int from draft_lots where league_id = league()), 0, 'Keine Picks mehr');
select ok(not exists (select 1 from draft_state where league_id = league()), 'Kein Draft-Stand mehr');
select ok(exists (select 1 from notifications where user_id = user_id(2) and title = '↩️ Draft zurückgesetzt'), 'Mitspieler bekommt eine Mitteilung');
select lives_ok($$select start_draft(league())$$, 'Draft lässt sich danach neu starten');
-- nach dem ersten Stichtag nicht mehr
insert into matchdays (id, league_id, name, starts_on, ends_on, deadline) values
  (matchday(1), league(), 'Vorbei', current_date - 3, current_date + 3, now() - interval '1 day');
select throws_ok($$select reset_draft(league())$$, 'P0001', 'Die Saison läuft schon – der Draft lässt sich nicht mehr zurücksetzen.', 'Nach dem ersten Stichtag gesperrt');
select * from finish();
rollback;
