begin;
set local search_path = public, extensions, test_support;
\ir ../support/fixtures.sql
-- Aufstellungen anderer Teams sind bis zum Stichtag geheim (Funktion und Tabelle), die eigene immer sichtbar
insert into matchdays (id, league_id, name, starts_on, ends_on, deadline) values
  (matchday(1), league(), 'Läuft', current_date - 3, current_date + 3, now() - interval '4 days'),
  (matchday(2), league(), 'Kommt', current_date + 5, current_date + 9, now() + interval '4 days');
select lineup(matchday(1), manager(1), rider(1));
select lineup(matchday(2), manager(1), rider(2));
select login(2);
select is((select count(*)::int from effective_lineup(matchday(2), manager(1))), 0, 'Fremde Aufstellung vor dem Stichtag: nichts');
select is((select array_agg(x) from effective_lineup(matchday(1), manager(1)) x), array[rider(1)], 'Fremde Aufstellung nach dem Stichtag sichtbar');
select login(1);
select is((select array_agg(x) from effective_lineup(matchday(2), manager(1)) x), array[rider(2)], 'Eigene Aufstellung immer sichtbar');
-- Tabelle mit Zeilenschutz: als angemeldeter Nutzer lesen
set local role authenticated;
select login(2);
select is((select array_agg(athlete_id) from lineups where manager_id = manager(1)), array[rider(1)], 'Tabelle: fremde Aufstellung nur nach dem Stichtag');
select login(1);
select is((select count(*)::int from lineups where manager_id = manager(1)), 2, 'Tabelle: eigene Aufstellungen alle');
reset role;
select * from finish();
rollback;
