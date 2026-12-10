begin;
set local search_path = public, extensions, test_support;
\ir ../support/fixtures.sql
-- Kaderwechsel greifen ineinander: ungleicher Tausch mit Entlass-Kandidaten, Teamgrenze, Veto bis zum Stichtag,
-- Tausch ohne kommenden Spieltag, Aufstellung nach Sofort-Ersatz und Tausch
insert into matchdays (id, league_id, name, starts_on, ends_on, deadline)
values (matchday(), league(), 'Nächster', current_date + 3, current_date + 10, now() + interval '2 days');
insert into push_subscriptions (endpoint, user_id, p256dh, auth) values ('e1', user_id(1), 'k', 'a'), ('e2', user_id(2), 'k', 'a');
create temp table tr (n int, id uuid);
create function pg_temp.size(m uuid) returns int language sql as $$
  select count(*)::int from roster_entries where manager_id = m and released_on is null $$;

-- Wer mehr bekommt, nennt immer Entlass-Kandidaten – auch mit freien Plätzen
select login(1);
select throws_ok($$select propose_trade(league(), manager(2), array[rider(1)], array[rider(3), rider(4)])$$, 'P0001',
  'Bitte genau 1 ' || _word('many') || ' zum Entlassen auswählen, damit der Kader nicht zu groß wird.', 'Mehr bekommen verlangt Entlass-Kandidaten');
insert into tr select 1, propose_trade(league(), manager(2), array[rider(1)], array[rider(3), rider(4)], array[rider(2)]);
select login(2);
select respond_trade((select id from tr where n = 1), true);
select ok((select from_drop = '{}' from trades where id = (select id from tr where n = 1))
      and exists (select 1 from roster_entries where manager_id = manager(1) and athlete_id = rider(2) and released_on is null),
  'Freier Platz reicht: Kandidat bleibt im Kader');

-- Anbieter füllt nach dem Angebot seinen Kader auf → beim Zustandekommen wird der Kandidat entlassen
insert into roster_entries (league_id, manager_id, athlete_id, price, source, acquired_on)
values (league(), manager(1), rider(5), 0, 'admin', current_date - 30),
       (league(), manager(2), rider(6), 0, 'admin', current_date - 30), (league(), manager(2), rider(7), 0, 'admin', current_date - 30);
select login(1);
insert into tr select 2, propose_trade(league(), manager(2), array[rider(2)], array[rider(6), rider(7)], array[rider(5)]);
insert into roster_entries (league_id, manager_id, athlete_id, price, source, acquired_on) values (league(), manager(1), rider(8), 0, 'waiver', current_date);
select login(2);
select respond_trade((select id from tr where n = 2), true);
select is(pg_temp.size(manager(1)), (select roster_size from leagues where id = league()), 'Kader bleibt nach ungleichem Tausch in der Größe');
select ok((select from_drop = array[rider(5)] from trades where id = (select id from tr where n = 2))
      and not exists (select 1 from roster_entries where league_id = league() and athlete_id = rider(5) and released_on is null),
  'Kandidat wird entlassen und ist frei');

-- Kandidat inzwischen weg und Kader voll → Tausch platzt mit Push, ohne Fehler und ohne Änderung
select login(1);
insert into tr select 3, propose_trade(league(), manager(2), array[rider(3)], array[rider(1), rider(2)], array[rider(4)]);
select _release(league(), manager(1), rider(4), current_date);
insert into roster_entries (league_id, manager_id, athlete_id, price, source, acquired_on) values (league(), manager(1), rider(9), 0, 'waiver', current_date);
select login(2);
select lives_ok($$select respond_trade((select id from tr where n = 3), true)$$, 'Annahme bleibt nicht hängen');
select ok((select status = 'failed' and note like 'zu wenige%' from trades where id = (select id from tr where n = 3))
      and exists (select 1 from roster_entries where manager_id = manager(1) and athlete_id = rider(3) and released_on is null),
  'Tausch platzt, nichts wird bewegt');
select is((select count(*)::int from notifications where title = '⚠️ Tausch geplatzt'), 2, 'Beide Seiten bekommen Push „Tausch geplatzt“');

-- Grenze pro Team gilt auch beim Tausch (A: Fahrer 3, 7, 9 aus Team A)
update leagues set max_per_team = 3 where id = league();
select login(1);
select throws_ok($$select propose_trade(league(), manager(2), array[rider(6)], array[rider(1)])$$, 'P0001',
  'Grenze pro ' || _word('team') || ' erreicht.', 'Angebot über der Teamgrenze wird abgelehnt');
insert into tr select 4, propose_trade(league(), manager(2), array[rider(3)], array[rider(1)]);
select _release(league(), manager(1), rider(6), current_date);
insert into roster_entries (league_id, manager_id, athlete_id, price, source, acquired_on) values (league(), manager(1), rider(11), 0, 'waiver', current_date);
select login(2);
select respond_trade((select id from tr where n = 4), true);
select ok((select status = 'failed' and note like 'Grenze pro%' from trades where id = (select id from tr where n = 4)),
  'Tausch platzt, wenn die Teamgrenze beim Zustandekommen überschritten wäre');
update leagues set max_per_team = null where id = league();

-- Veto nur bis zum Stichtag des Spieltags, ab dem der Tausch zählt
update matchdays set deadline = now() - interval '1 minute' where id = matchday();
select login(1);
select throws_ok(format($$select veto_trade(%L)$$, (select id from tr where n = 2)), 'P0001',
  'Veto nur bis zum Stichtag des Spieltags, ab dem der Tausch zählt.', 'Kein Veto nach dem Stichtag');
-- ohne kommenden Spieltag zählt ein Tausch erst nach dem letzten
select is(_trade_effective(league()), current_date + 11, 'Ohne kommenden Spieltag zählt ein Tausch ab dem Tag nach dem letzten');
update matchdays set deadline = now() + interval '2 days' where id = matchday();

-- Aufstellung: Sofort-Ersatz übernimmt den Platz, Lücke nach Tausch wird automatisch gefüllt
update matchdays set scoring_mode = 'lineup', lineup_size = 1 where id = matchday();
select lineup(matchday(), manager(1), rider(7));
update athletes set inactive = true where id = rider(7);
select login(1);
select submit_waiver(league(), rider(10), rider(7), 0, true);
select is(array(select effective_lineup(matchday(), manager(1))), array[rider(10)], 'Sofort-Ersatz übernimmt den Platz in der Aufstellung');
select lineup(matchday(), manager(2), rider(2));
insert into tr select 5, propose_trade(league(), manager(2), array[rider(3)], array[rider(2)]);
select login(2);
select respond_trade((select id from tr where n = 5), true);
select ok((select count(*) = 1 and not bool_or(e = rider(2)) from effective_lineup(matchday(), manager(2)) e),
  'Weggetauschter Sportler wird in der Aufstellung automatisch ersetzt');
select * from finish();
rollback;
