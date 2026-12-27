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
-- nach dem Draft schon getauscht und gewechselt, aber noch kein Stichtag vorbei: Zurücksetzen geht und räumt alles weg
update draft_state set status = 'done' where league_id = league();
update leagues set status = 'active' where id = league();
insert into roster_entries (league_id, manager_id, athlete_id, price, source, acquired_on)
values (league(), manager(1), rider(1), 0, 'draft', current_date), (league(), manager(1), rider(2), 0, 'free', current_date + 5);
insert into trades (league_id, from_manager, to_manager, give_athletes, take_athletes, status)
values (league(), manager(1), manager(2), array[rider(1)], array[rider(3)], 'done');
insert into waiver_claims (league_id, manager_id, add_athlete, status) values (league(), manager(1), rider(2), 'won');
-- Kadergröße nach dem Draft: bis zum ersten Stichtag änderbar, aber kein Kader darf zu groß werden
select lives_ok($$select update_league_settings(league(), '{"roster_size": 8}')$$, 'Kader nach dem Draft vergrößern');
select is((select roster_size from leagues where id = league()), 8, 'Neue Kadergröße gilt');
select throws_ok($$select update_league_settings(league(), '{"roster_size": 5, "max_managers": 3}')$$, 'P0001',
  'Diese Einstellung ist nach dem Draft nicht mehr änderbar.', 'Andere Draft-Einstellungen bleiben fest');
insert into roster_entries (league_id, manager_id, athlete_id, price, source, acquired_on)
select league(), manager(2), rider(n), 0, 'draft', current_date from generate_series(5, 10) n;
select throws_ok($$select update_league_settings(league(), '{"roster_size": 5}')$$, 'P0001',
  'Manager B hat schon mehr als 5 ' || _word('many') || '. Erst abgeben, dann den Kader verkleinern.', 'Verkleinern nur, wenn alle Kader passen');
select lives_ok($$select reset_draft(league())$$, 'Vor dem ersten Stichtag geht das Zurücksetzen auch nach Tausch und Wechsel');
select ok(not exists (select 1 from trades where league_id = league()) and not exists (select 1 from waiver_claims where league_id = league())
          and not exists (select 1 from roster_entries where league_id = league()), 'Tausche, Wechsel und Kader sind gelöscht');
select lives_ok($$select start_draft(league())$$, 'Und wieder neu starten');
-- nach dem ersten Stichtag nicht mehr
insert into matchdays (id, league_id, name, starts_on, ends_on, deadline) values
  (matchday(1), league(), 'Vorbei', current_date - 3, current_date + 3, now() - interval '1 day');
update leagues set status = 'active' where id = league();
select throws_ok($$select update_league_settings(league(), '{"roster_size": 9}')$$, 'P0001',
  'Diese Einstellung ist nach dem Draft nicht mehr änderbar.', 'Kadergröße nach dem ersten Stichtag fest');
select throws_ok($$select reset_draft(league())$$, 'P0001', 'Der erste Stichtag ist vorbei – der Draft lässt sich nicht mehr zurücksetzen.', 'Nach dem ersten Stichtag gesperrt');
select * from finish();
rollback;
