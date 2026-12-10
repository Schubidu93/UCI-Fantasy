begin;
set local search_path = public, extensions, test_support;
\ir ../support/fixtures.sql
-- Angebote und Anträge, die durch andere Kaderänderungen unmöglich werden, enden sofort mit Push;
-- unbeantwortete Tauschangebote verfallen nach 14 Tagen
insert into matchdays (id, league_id, name, starts_on, ends_on, deadline)
values (matchday(), league(), 'Nächster', current_date + 3, current_date + 10, now() + interval '2 days');
insert into push_subscriptions (endpoint, user_id, p256dh, auth) values ('e1', user_id(1), 'k', 'a'), ('e2', user_id(2), 'k', 'a');
create temp table tr (n int, id uuid);
create function pg_temp.pushes(t text) returns int language sql as $$ select count(*)::int from notifications where title = t $$;
create function pg_temp.trade(k int) returns trades language sql as $$ select * from trades where id = (select id from tr where n = k) $$;

-- Zwei Angebote mit demselben Sportler: das zweite platzt, sobald das erste zustande kommt
select login(1);
insert into tr select 1, propose_trade(league(), manager(2), array[rider(1)], array[rider(3)]);
insert into tr select 2, propose_trade(league(), manager(2), array[rider(1)], array[rider(4)]);
select login(2);
select respond_trade((select id from tr where n = 1), true);
select is((pg_temp.trade(2)).status, 'failed', 'Angebot mit weggetauschtem Sportler endet sofort');
select is(pg_temp.pushes('⚠️ Tauschangebot geplatzt'), 2, 'Beide Seiten bekommen Push „Tauschangebot geplatzt“');

-- Antrag, dessen abzugebender Sportler weggetauscht wird, endet sofort (A: Fahrer 2 und 3)
select login(1);
select submit_waiver(league(), rider(5), rider(2), 0);
select login(2);
insert into tr select 3, propose_trade(league(), manager(1), array[rider(4)], array[rider(2)]);
select login(1);
select respond_trade((select id from tr where n = 3), true);
select ok((select status = 'lost' and note like 'Abzugebender%' from waiver_claims where manager_id = manager(1) and add_athlete = rider(5)),
  'Antrag mit weggetauschtem Abgabe-Sportler endet sofort');
select is(pg_temp.pushes('⚠️ ' || _word('waiver') || '-Antrag hinfällig'), 1, 'Antragsteller bekommt Push');

-- Freie Phase: B holt den Wunsch-Sportler von A und gibt einen Sportler aus seinem eigenen Angebot ab
update leagues set transfer_mode = 'waiver_free' where id = league();
update matchdays set waivers_done = true where id = matchday();
select login(1);
select submit_waiver(league(), rider(6), null, 0);
select login(2);
insert into tr select 4, propose_trade(league(), manager(1), array[rider(1)], array[rider(3)]);
select free_move(league(), rider(6), rider(1));
select ok((select status = 'lost' and note like '%schon vergeben' from waiver_claims where manager_id = manager(1) and add_athlete = rider(6)),
  'Antrag auf einen inzwischen geholten Sportler endet sofort');
select ok((pg_temp.trade(4)).status = 'failed' and (pg_temp.trade(4)).note like '%nicht mehr im Kader',
  'Angebot mit abgegebenem Sportler endet sofort');

-- Nach 14 Tagen ohne Antwort verfällt ein Angebot (Zeitplaner)
select login(1);
insert into tr select 5, propose_trade(league(), manager(2), array[rider(3)], array[rider(2)]);
insert into tr select 6, propose_trade(league(), manager(2), array[rider(4)], array[rider(6)]);
update trades set created_at = now() - interval '15 days' where id = (select id from tr where n = 5);
update trades set created_at = now() - interval '13 days' where id = (select id from tr where n = 6);
select _check_offers(null);
select ok((pg_temp.trade(5)).status = 'failed' and (pg_temp.trade(5)).note like '%14 Tagen%', 'Angebot nach 14 Tagen verfallen');
select is((pg_temp.trade(6)).status, 'proposed', 'Jüngeres Angebot bleibt offen');
select is(pg_temp.pushes('⌛ Tauschangebot verfallen'), 2, 'Beide Seiten bekommen Push „verfallen“');

-- Karriereende des Wunsch-Sportlers beendet den Antrag; gesperrte, aber freie Sportler bleiben gültig
select submit_waiver(league(), rider(7), null, 0);
insert into roster_entries (league_id, manager_id, athlete_id, price, source, acquired_on, released_on, released_at)
values (league(), manager(2), rider(8), 0, 'admin', current_date - 30, current_date, now());
update leagues set last_waiver_run = now() - interval '1 day' where id = league();
select submit_waiver(league(), rider(8), null, 0);
update athletes set inactive = true where id = rider(7);
select _check_offers(league());
select ok((select status = 'lost' and note like '%nicht mehr aktiv' from waiver_claims where manager_id = manager(1) and add_athlete = rider(7)),
  'Antrag auf inaktiven Sportler endet');
select is((select status from waiver_claims where manager_id = manager(1) and add_athlete = rider(8)), 'pending', 'Antrag auf gesperrten, freien Sportler bleibt');
select * from finish();
rollback;
