begin;
set local search_path = public, extensions, test_support;
\ir ../support/fixtures.sql
-- Ganze Saison am Stück: Fristen vor dem Draft rücken nach, Draft → Waiver-Runde → freie Phase → Tausch → Aufstellung →
-- Stichtag → nächster Spieltag. Nach jedem Schritt dieselben Prüfungen (pg_temp.problems): kein Sportler doppelt vergeben,
-- kein Kader zu groß, Aufstellungen nur aus dem Kader am Spieltagstart, keine hängenden Anträge oder Tauschangebote.
delete from roster_entries where league_id = league();
update leagues set status = 'setup', draft_mode = 'snake', roster_size = 5, transfer_mode = 'waiver_free',
                   waiver_mode = 'priority', draft_at = null where id = league();
insert into athletes (id, name, gender, team, pool_rank)
select rider(n), 'Testathlet ' || n, 'men', 'Team C', n from generate_series(13, 15) n;
create temp table md (n int, id uuid);
create temp table tr (n int, id uuid);
create function pg_temp.problems() returns text[] language plpgsql as $$
declare v_sub text := current_setting('request.jwt.claim.sub', true); r text[];
begin
  perform set_config('request.jwt.claim.sub', '', true);       -- alle Aufstellungen sehen (wie der Zeitplaner)
  r := array_remove(array[
    (select 'doppelt vergeben: ' || string_agg(distinct a.athlete_id, ', ') from roster_entries a join roster_entries b
        on a.league_id = b.league_id and a.athlete_id = b.athlete_id and a.id < b.id
       and daterange(a.acquired_on, a.released_on) && daterange(b.acquired_on, b.released_on)
      where a.league_id = test_support.league()),
    (select 'Kader zu groß: ' || string_agg(m.team_name, ', ') from managers m join leagues l on l.id = m.league_id
      where m.league_id = test_support.league()
        and (select count(*) from roster_entries x where x.manager_id = m.id and x.released_on is null) > l.roster_size),
    (select 'aufgestellt, aber nicht im Kader: ' || string_agg(d.name || ' ' || e, ', ')
       from matchdays d join managers m on m.league_id = d.league_id cross join lateral effective_lineup(d.id, m.id) e
      where d.league_id = test_support.league()
        and not exists (select 1 from roster_entries x where x.manager_id = m.id and x.athlete_id = e
                          and x.acquired_on <= d.starts_on and (x.released_on is null or x.released_on > d.starts_on))),
    (select 'doppelt aufgestellt: ' || string_agg(d.name, ', ')
       from matchdays d join managers m on m.league_id = d.league_id
      cross join lateral (select count(*) c, count(distinct e) dc from effective_lineup(d.id, m.id) e) x
      where d.league_id = test_support.league() and x.c <> x.dc),
    (select 'hängender Antrag: ' || string_agg(c.add_athlete, ', ') from waiver_claims c join leagues l on l.id = c.league_id
      where c.league_id = test_support.league() and c.status = 'pending' and _claim_valid(c, l, 'infinity') is not null),
    (select 'hängender Tausch: ' || string_agg(_trade_problem(t), ', ') from trades t
      where t.league_id = test_support.league() and t.status = 'proposed' and _trade_problem(t) is not null)
  ], null);
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  return r;
end $$;
create function pg_temp.has(m uuid, a text) returns boolean language sql as $$
  select exists (select 1 from roster_entries where manager_id = m and athlete_id = a and released_on is null) $$;
create function pg_temp.owner(a text) returns uuid language sql as $$
  select manager_id from roster_entries where league_id = test_support.league() and athlete_id = a and released_on is null $$;

-- Ein schon gespielter Spieltag davor: die folgenden haben eine Wechsel-Runde (vor dem ersten gibt es keine, 26_erster_spieltag.sql)
insert into matchdays (league_id, name, starts_on, ends_on, deadline, status, waivers_done, locked)
values (league(), 'Spieltag 0', current_date - 20, current_date - 10, now() - interval '21 days', 'closed', true, true);
-- Vor dem Draft: Fristen, die vor dem Draft liegen würden, rücken nach
select login(1);
insert into md select 1, upsert_matchday(league(), null, 'Spieltag 1', current_date + 1, current_date + 7,
  now() + interval '2 hours', now() + interval '1 hour');
insert into md select 2, upsert_matchday(league(), null, 'Spieltag 2', current_date + 8, current_date + 14);
select ok((select waiver_deadline >= now() + interval '1 day' and deadline >= waiver_deadline + interval '1 day'
             from matchdays where id = (select id from md where n = 1)),
  'Fristen vor dem Draft: Waiver-Runde frühestens einen Tag nach jetzt, Stichtag einen Tag danach');
select lives_ok($$select schedule_draft(league(), now() + interval '3 days')$$, 'Draft drei Tage später geplant');
select is((select waiver_deadline from matchdays where id = (select id from md where n = 1)), _clean_deadline(now() + interval '4 days'),
  'Waiver-Runde einen Tag nach dem geplanten Draft (nächste Mitternacht)');
select is((select deadline from matchdays where id = (select id from md where n = 1)), _clean_deadline(now() + interval '4 days') + interval '1 day',
  'Stichtag einen Tag nach der Waiver-Runde');
select is((select (deadline at time zone 'Europe/Berlin')::time from matchdays where id = (select id from md where n = 1)), time '00:00',
  'Nachgerückte Fristen ohne krumme Uhrzeit');
select ok((select b.waiver_deadline > a.deadline and b.deadline >= b.waiver_deadline from matchdays a, matchdays b
            where a.id = (select id from md where n = 1) and b.id = (select id from md where n = 2)),
  'Folgender Spieltag bleibt in der Reihenfolge (Waiver-Runde nach dem vorigen Stichtag)');
select is(pg_temp.problems(), '{}', 'Vor dem Draft alles stimmig');

-- Draft läuft später als geplant: die schon vergangenen Fristen rücken beim Draft-Ende nach
-- (Wechsel-Runde ist schon gelaufen, z. B. in einem zurückgesetzten Draft)
update matchdays set waiver_deadline = now() - interval '2 hours', deadline = now() - interval '1 hour', waivers_done = true where id = (select id from md where n = 1);
select lives_ok($$select start_draft(league())$$, 'Draft startet');
select is(process_due(league()), 0, 'Während des Drafts wird keine Frist abgearbeitet');
do $$ begin
  for i in 1..20 loop
    exit when (select status from draft_state where league_id = test_support.league()) <> 'running';
    update draft_state set deadline = now() - interval '1 second' where league_id = test_support.league();
    perform draft_tick(test_support.league());
  end loop;
end $$;
select is((select status from leagues where id = league()), 'active', 'Draft beendet, Liga läuft');
select ok((select waiver_deadline = _clean_deadline(now() + interval '1 day') and deadline = _clean_deadline(now() + interval '1 day') + interval '1 day' and not waivers_done and not locked
             from matchdays where id = (select id from md where n = 1)),
  'Fristen aus der Zeit vor dem Draft-Ende rücken nach (Waiver-Runde +1 Tag, Stichtag +2 Tage)');
select is(process_due(league()), 0, 'Nach dem Draft keine sofortige Waiver-Runde');
select is((select count(*)::int from roster_entries where league_id = league() and released_on is null), 10, 'Beide Kader voll (je 5)');
select is(pg_temp.problems(), '{}', 'Nach dem Draft alles stimmig');

-- Waiver-Runde: beide wollen denselben freien Sportler; ein Tauschangebot hängt am Abgegebenen
create temp table d as select manager(1) m1, manager(2) m2,
  (select athlete_id from roster_entries where manager_id = manager(1) order by athlete_id limit 1) a1,
  (select athlete_id from roster_entries where manager_id = manager(1) order by athlete_id offset 1 limit 1) a2,
  (select athlete_id from roster_entries where manager_id = manager(2) order by athlete_id limit 1) b1,
  (select athlete_id from roster_entries where manager_id = manager(2) order by athlete_id offset 1 limit 1) b2;
select login(1);
select lives_ok(format($$select submit_waiver(league(), rider(11), %L, 0)$$, (select a1 from d)), 'A beantragt Sportler 11 für a1');
insert into tr select 1, propose_trade(league(), manager(2), array[(select a1 from d)], array[(select b2 from d)]);
select login(2);
select lives_ok(format($$select submit_waiver(league(), rider(11), %L, 0)$$, (select b1 from d)), 'B beantragt denselben Sportler');
select lives_ok(format($$select submit_waiver(league(), rider(12), %L, 0)$$, (select b1 from d)), 'B hat einen zweiten Wunsch');
select is(pg_temp.problems(), '{}', 'Offene Anträge und Angebot sind gültig');
update matchdays set waiver_deadline = now() where id = (select id from md where n = 1);
select is(process_due(league()), 1, 'Waiver-Runde läuft');
select is((select count(*)::int from roster_entries where league_id = league() and athlete_id = rider(11) and released_on is null), 1,
  'Sportler 11 ist genau einmal vergeben');
select ok((select (pg_temp.has(m1, rider(11)) and not pg_temp.has(m1, a1) and pg_temp.has(m2, rider(12)) and not pg_temp.has(m2, b1))
                  or (pg_temp.has(m2, rider(11)) and not pg_temp.has(m2, b1) and pg_temp.has(m1, a1)) from d),
  'Je Manager höchstens ein Zuschlag mit passendem Abgang; der zweite Wunsch greift, wenn der erste verloren ist');
select ok((select status <> 'proposed' from trades where id = (select id from tr where n = 1))
          or (select pg_temp.has(m1, a1) from d), 'Tausch mit abgegebenem Sportler ist beendet');
select is(pg_temp.problems(), '{}', 'Nach der Waiver-Runde alles stimmig');

-- Freie Phase: Abgegebene sind sofort frei; wer abgibt, sieht ihn nicht mehr im Kader
create temp table gone as select athlete_id from roster_entries
 where league_id = league() and released_on is not null and not exists (select 1 from roster_entries y
       where y.league_id = league() and y.athlete_id = roster_entries.athlete_id and y.released_on is null);
select ok((select count(*) >= 1 from gone), 'Mindestens ein Sportler wurde abgegeben');
select login(2);
select lives_ok(format($$select free_move(league(), %L, %L)$$, (select min(athlete_id) from gone), (select b2 from d)),
  'B holt einen gerade Abgegebenen in der freien Phase');
select ok((select pg_temp.owner((select min(athlete_id) from gone)) = m2 and not pg_temp.has(m2, b2) from d), 'Wechsel ist sofort im Kader');
select is(pg_temp.problems(), '{}', 'Nach der freien Phase alles stimmig (keine Überschneidung der Zugehörigkeit)');

-- Aufstellung, dann Tausch: der weggetauschte Sportler verschwindet aus der Aufstellung und kann nicht mehr gesetzt werden
update matchdays set scoring_mode = 'lineup', lineup_size = 1 where league_id = league();
create temp table x as select (select min(athlete_id) from gone) moved,
  (select athlete_id from roster_entries where manager_id = manager(1) and released_on is null order by athlete_id limit 1) mine;
select lineup((select id from md where n = 1), manager(2), (select moved from x));
select ok((select moved from x) in (select effective_lineup((select id from md where n = 1), manager(2))), 'B hat den Neuen aufgestellt');
select login(2);
insert into tr select 2, propose_trade(league(), manager(1), array[(select moved from x)], array[(select mine from x)]);
select login(1);
select lives_ok($$select respond_trade((select id from tr where n = 2), true)$$, 'A nimmt den Tausch an');
select ok((select pg_temp.owner(moved) = manager(1) and pg_temp.owner(mine) = manager(2) from x), 'Tausch ist ausgeführt');
select ok((select moved from x) not in (select effective_lineup((select id from md where n = 1), manager(2))),
  'Weggetauschter Sportler fällt aus der Aufstellung');
select ok((select not pg_temp.has(manager(2), moved) from x), 'Weggetauschter Sportler steht nicht mehr in Bs Kader');
select is(pg_temp.problems(), '{}', 'Nach Tausch und Aufstellung alles stimmig');

-- Stichtag: Kader fest; Wechsel und Tausch zählen danach erst für den nächsten Spieltag
update matchdays set deadline = now() where id = (select id from md where n = 1);
select is(process_due(league()), 1, 'Stichtag läuft');
select ok((select locked from matchdays where id = (select id from md where n = 1)), 'Spieltag 1 ist fest');
select is(_trade_effective(league()), current_date + 8, 'Tausch zählt jetzt ab Spieltag 2');
select login(1);
insert into tr select 3, propose_trade(league(), manager(2), array[(select moved from x)], array[(select mine from x)]);
select login(2);
select lives_ok($$select respond_trade((select id from tr where n = 3), true)$$, 'Rücktausch nach dem Stichtag');
select ok((select (select moved from x) in (select effective_lineup((select id from md where n = 1), manager(1)))
              or (select count(*) = 0 from lineups where matchday_id = (select id from md where n = 1) and manager_id = manager(1))),
  'Für den festen Spieltag 1 zählt der Kader am Spieltagstart weiter');
select ok(not exists (select 1 from roster_entries where manager_id = manager(1) and athlete_id = (select moved from x)
                       and (released_on is null or released_on > current_date + 8)), 'Ab Spieltag 2 gehört der Sportler B');
select is(pg_temp.problems(), '{}', 'Nach dem Stichtag alles stimmig');

-- Nächste Waiver-Runde: Antrag mit einem inzwischen weggetauschten Sportler wird beendet, nicht ausgeführt
select login(2);
select lives_ok(format($$select submit_waiver(league(), rider(15), %L, 0)$$, (select moved from x)), 'B beantragt mit dem Rückgetauschten');
select login(1);
insert into tr select 4, propose_trade(league(), manager(2), array[(select athlete_id from roster_entries
  where manager_id = manager(1) and released_on is null order by athlete_id limit 1)], array[(select moved from x)]);
select login(2);
select lives_ok($$select respond_trade((select id from tr where n = 4), true)$$, 'B tauscht ihn wieder weg');
select is((select status from waiver_claims where add_athlete = rider(15) and manager_id = manager(2)), 'lost',
  'Antrag mit weggetauschtem Sportler ist sofort beendet');
update matchdays set waiver_deadline = now() where id = (select id from md where n = 2);
select process_due(league());
select ok(not exists (select 1 from roster_entries where athlete_id = rider(15) and released_on is null), 'Sportler 15 bleibt frei');
select is(pg_temp.problems(), '{}', 'Am Ende alles stimmig');
select * from finish();
rollback;
