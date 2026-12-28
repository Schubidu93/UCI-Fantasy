begin;
set local search_path = public, extensions, test_support;
\ir ../support/fixtures.sql
-- Tabelle: Gleichstand nach Spieltagssiegen und bestem Spieltag; Waiver-Reihenfolge
insert into matchdays (id, league_id, name, starts_on, ends_on, deadline, status, waivers_done, locked)
values (matchday(1), league(), 'S1', current_date - 20, current_date - 15, now() - interval '21 days', 'closed', true, true),
       (matchday(2), league(), 'S2', current_date - 10, current_date - 5, now() - interval '11 days', 'closed', true, true);
-- vor dem ersten Ergebnis: alle auf Platz 1, auch wenn das Budget verschieden ist
update roster_entries set source = 'draft', price = case when manager_id = manager(1) then 30 else 10 end where league_id = league();
select is((select array_agg("position" order by manager_id) from _league_table(league())), array[1, 1], 'Ohne Punkte alle auf Platz 1');
insert into results (athlete_id, competition_id, label, result_date, points)
values (rider(1), 'r1', 'a', current_date - 18, 30),   -- S1: A 30, B 10 → Sieg A
       (rider(3), 'r1', 'b', current_date - 18, 10),
       (rider(3), 'r2', 'c', current_date - 8, 12),    -- S2: B 20, A 0 → Sieg B
       (rider(4), 'r2', 'd', current_date - 8, 8);
select is((select array_agg(total order by manager_id) from _league_table(league())), array[30, 30]::numeric[], 'Gleichstand bei den Punkten');
select is((select "position" from _league_table(league()) where manager_id = manager(1)), 1, 'Bei Gleichstand gewinnt der bessere Einzelspieltag (30 vor 20)');
select is((select array_agg(matchday_wins order by manager_id) from _league_table(league())), array[1, 1], 'Jeder hat einen Spieltagssieg');
select is((select manager_id from _waiver_order(league()) where waiver_pos = 1), manager(2), 'Waiver: Tabellenletzter ist zuerst dran');
insert into results (athlete_id, competition_id, label, result_date, points) values (rider(2), 'r2', 'e', current_date - 8, 1);
select is((select "position" from _league_table(league()) where manager_id = manager(1)), 1, 'Ein Punkt mehr: A führt allein');
select is((select array_agg(matchday_wins order by manager_id) from _league_table(league())), array[1, 1], 'Spieltagssiege unverändert');
-- Duelle je Spieltag: A gegen B; Tabelle nach Siegen (1 Punkt je Sieg), dann Gesamtpunkte
update leagues set table_mode = 'duel' where id = league();
select is((select count(*)::int from _duel_pairs(league())), 4, 'Zwei Spieltage × zwei Manager: je ein Duell');
select is((select opponent_id from _duel_pairs(league()) where matchday_id = matchday(1) and manager_id = manager(1)), manager(2), 'A spielt gegen B');
select is((select array_agg(result order by matchday_id) from _duel_results(league()) where manager_id = manager(1)), array['W', 'L'], 'A gewinnt S1 (30:10) und verliert S2 (1:20)');
select is((select array[duel_wins, duel_draws, duel_losses, duel_points] from _league_table(league()) where manager_id = manager(1)), array[1, 0, 1, 1], 'Bilanz A: 1-1, 1 Duell-Punkt');
insert into results (athlete_id, competition_id, label, result_date, points) values (rider(2), 'r2', 'f', current_date - 8, 19);
select is((select array_agg(result order by matchday_id) from _duel_results(league()) where manager_id = manager(1)), array['W', 'W'],
  'S2 jetzt 20:20 – Stechen: A hat den besten Einzelnen (20 gegen 12)');
select is((select array[duel_wins, duel_losses, duel_points] from _league_table(league()) where manager_id = manager(2)), array[0, 2, 0], 'B: 0-2, keine Duell-Punkte');
-- Stechen Athlet für Athlet: A 20 + 8, B 20 + 8 (gleiche Reihe) → kein Sieger
insert into results (athlete_id, competition_id, label, result_date, points) values (rider(3), 'r2', 'g', current_date - 8, 8), (rider(1), 'r2', 'h', current_date - 8, 8);
select is((select array[points, opp_points] from _duel_results(league()) where matchday_id = matchday(2) and manager_id = manager(1)), array[28, 28]::numeric[], 'S2 jetzt 28:28');
select is((select result from _duel_results(league()) where matchday_id = matchday(2) and manager_id = manager(1)), 'D', 'Beste 20 = 20, Zweitbeste 8 = 8 → kein Sieger');
delete from results where label in ('g', 'h');
-- ganz gleich (0:0): kein Sieger, keiner bekommt einen Punkt
insert into matchdays (id, league_id, name, starts_on, ends_on, deadline, status, waivers_done, locked)
values (matchday(4), league(), 'S0', current_date - 40, current_date - 35, now() - interval '41 days', 'closed', true, true);
select is((select array_agg(result order by manager_id) from _duel_results(league()) where matchday_id = matchday(4)), array['D', 'D'], '0:0 – Gleichstand ohne Sieger');
select is((select array[duel_wins, duel_draws, duel_points] from _league_table(league()) where manager_id = manager(1)), array[2, 1, 2], '0:0 bringt keinem einen Punkt');
delete from matchdays where id = matchday(4);
select is((select "position" from _league_table(league()) where manager_id = manager(1)), 1, 'A vorn: 2 Siege gegen 0');
-- laufender Spieltag zählt noch nicht
insert into matchdays (id, league_id, name, starts_on, ends_on, deadline, status, waivers_done, locked)
values (matchday(3), league(), 'S3', current_date - 2, current_date + 3, now() - interval '3 days', 'running', true, true);
select ok((select result from _duel_results(league()) where matchday_id = matchday(3) and manager_id = manager(1)) is null, 'Laufender Spieltag: noch kein Ergebnis');
-- Push nach dem Spieltag mit Duell-Ergebnis; die Wochen-Zusammenfassung nennt den nächsten Gegner
insert into push_subscriptions (endpoint, user_id, p256dh, auth) values ('e1', user_id(1), 'k', 'a');
update matchdays set status = 'running' where id = matchday(2);
select run_maintenance();
select ok(exists (select 1 from notifications where user_id = user_id(1) and title = '🏁 S2 abgeschlossen'
  and body = 'Sieg im Stechen ' || _fmt_pts(20) || ':' || _fmt_pts(20) || ' gegen Manager B · ' || _fmt_pts(20) || ' Punkte · Gesamt Platz 1'),
  'Push „Spieltag abgeschlossen“ mit Duell-Ergebnis');
select is(weekly_summary(), 2, 'Wochen-Zusammenfassung (für beide; ohne Push nur in der App)');
select ok(exists (select 1 from notifications where title like '📊%' and body like '% · nächster Gegner: Manager B'), 'Nächster Gegner (S3) steht drin');
-- drei Manager: je Spieltag einer spielfrei, nach drei Spieltagen hat jeder gegen jeden gespielt
insert into managers (id, league_id, user_id, team_name, budget_left) values ('00000000-0000-0000-0000-0000000000c9', league(), user_id(3), 'Manager C2', 100);
select is((select count(*)::int from _duel_pairs(league()) where matchday_id = matchday(1)), 2, 'Drei Manager: ein Duell, einer spielfrei');
select is((select count(distinct least(manager_id::text, opponent_id::text) || greatest(manager_id::text, opponent_id::text))::int from _duel_pairs(league())), 3,
  'Nach drei Spieltagen: jeder gegen jeden');
select login(1);
-- Liga-Ticker: Spieltagssieger und beste Einzelergebnisse
select ok(exists (select 1 from league_ticker(league()) where kind = 'matchday' and matchday_id = matchday(1) and manager_id = manager(1) and points = 30),
  'Ticker: A gewinnt S1 mit 30 Punkten');
select ok((select count(*) from league_ticker(league()) where kind = 'top') between 1 and 3, 'Ticker: höchstens drei Top-Ergebnisse');
-- Meister (beendete Liga) und Titelverteidiger in der Folgesaison
update leagues set status = 'finished' where id = league();
select is((select champion from league_champions() where league_id = league()), manager(1), 'Meister ist Platz 1');
insert into leagues (id, name, admin_user, season_start, season_end, prev_league)
values ('00000000-0000-0000-0000-0000000000f1', 'Neue Saison', user_id(1), current_date, current_date + 300, league());
insert into managers (id, league_id, user_id, team_name, budget_left, prev_manager)
values ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f1', user_id(1), 'Manager A', 100, manager(1));
select is((select defender from league_champions() where league_id = '00000000-0000-0000-0000-0000000000f1'), '00000000-0000-0000-0000-0000000000f2'::uuid,
  'Titelverteidiger in der neuen Saison');
-- Manager-Profil: Saisons über die Vorsaison mit Titel, bester Draft-Pick; nur für Mitglieder
select login(1);
select is(jsonb_array_length(manager_profile('00000000-0000-0000-0000-0000000000f2') -> 'seasons'), 2, 'Profil zeigt laufende Saison und Vorsaison');
select is((manager_profile('00000000-0000-0000-0000-0000000000f2') -> 'seasons' -> 1 ->> 'champion')::boolean, true, 'Titel der Vorsaison');
select ok(manager_profile(manager(1)) -> 'best' ? 'draft', 'Bester Draft-Pick mit Punkten');
-- Für wen ein Ergebnis gezählt hat (Markierung in Ergebnislisten)
select ok(exists (select 1 from result_owners(league()) where manager_id = manager(1)), 'Ergebnisse, die für Manager A gezählt haben');
select is((select count(*)::int from result_owners(league())), (select count(distinct (athlete_id, competition_id))::int from _score_rows(league())),
  'Je Sportler und Wettkampf ein Team');
select is((select count(*)::int from result_owners(league(), array['gibt-es-nicht'])), 0, 'Filter auf Wettkämpfe');
select set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
select throws_ok($$select manager_profile(manager(1))$$, 'P0001', 'Du bist kein Mitglied dieser Liga.', 'Profil nur für Mitglieder der Liga');
select throws_ok($$select * from result_owners(league())$$, 'P0001', 'Du bist kein Mitglied dieser Liga.', 'Zuordnung nur für Mitglieder');
update leagues set status = 'active' where id = league();
-- Tabellenmodus nur bis zum ersten Spieltag änderbar
select login(1);
select throws_ok($$select update_league_settings(league(), '{"table_mode": "total"}')$$, 'P0001',
  'Der Tabellenmodus ist nach Beginn des ersten Spieltags nicht mehr änderbar.', 'Nach dem ersten Spieltag fest');
select * from finish();
rollback;
