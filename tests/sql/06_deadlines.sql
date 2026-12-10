begin;
set local search_path = public, extensions, test_support;
\ir ../support/fixtures.sql
select plan(12);

update leagues set transfer_mode = 'waiver' where id = league();
select is(_default_deadline(league(),date '2028-01-15'), timestamptz '2028-01-14 19:00:00+00', 'Winter-Stichtag entspricht 20 Uhr Berlin');
select is(_default_deadline(league(),date '2028-07-15'), timestamptz '2028-07-14 18:00:00+00', 'Sommer-Stichtag berücksichtigt Sommerzeit');
update leagues set transfer_mode = 'waiver_free', scoring_mode = 'lineup', lineup_size = 1 where id = league();
select is(_default_deadline(league(),date '2028-01-15'), timestamptz '2028-01-14 23:00:00+00', 'Zweiteiliger Modus sperrt zum Spieltagstart um Mitternacht Berlin');
select login(1);
insert into matchdays (id,league_id,name,starts_on,ends_on,deadline,waiver_deadline)
values (matchday(),league(),'Fristen-Test',current_date + 10,current_date + 20,
        now() + interval '1 hour',now() + interval '30 minutes');
select lives_ok($$select set_lineup(matchday(),array[rider(1)])$$, 'Eigene Aufstellung kann vor dem Stichtag gesetzt werden');
select throws_ok($$select set_lineup(matchday(),array[rider(3)])$$, 'P0001',
  'Du kannst nur Fahrer aus deinem Kader aufstellen.', 'Fremder Fahrer ist in der Aufstellung nicht erlaubt');
select throws_ok($$select upsert_matchday(league(),null,'Überlappung',current_date + 20,current_date + 25)$$,
  'P0001', 'Spieltage dürfen sich nicht überlappen.', 'Auch gemeinsamer Randtag gilt als Überschneidung');
update matchdays set waiver_deadline = now() where id = matchday();
select throws_ok($$select delete_matchday(matchday())$$, 'P0001',
  'Laufende und abgeschlossene Spieltage sind gesperrt.', 'Spieltag wird bereits an der Waiver-Frist gegen Löschen gesperrt');
update matchdays set deadline = now() where id = matchday();
select throws_ok($$select set_lineup(matchday(),array[rider(2)])$$, 'P0001',
  'Der Stichtag für diesen Spieltag ist vorbei.', 'Genau am Stichtag ist die Aufstellung gesperrt');
select is(process_due(league()), 1, 'Fällige Waiver-Frist und Stichtag werden abgearbeitet');
select ok((select locked and waivers_done from matchdays where id = matchday()), 'Kader ist gesperrt und Waiver-Runde abgeschlossen');
select is((select scoring_mode from matchdays where id = matchday()), 'lineup', 'Wertungsmodus wird am Stichtag festgehalten');
select is(process_due(league()), 0, 'Erneute Fristverarbeitung bleibt folgenlos');

-- Renntag-Abruf (UCI): nur solange für ein heute laufendes WorldTour-Rennen das heutige Ergebnis fehlt
insert into competitions (id, name, gender, start_date, end_date, category) values
  ('tour/x', 'Tour', 'men', current_date - 5, current_date + 10, '2.UWT'),
  ('klein/x', 'Klein', 'men', current_date, current_date, '1.2');
select ok(_live_races_pending(current_date), 'WorldTour-Rennen läuft, heute noch nichts geladen → Abruf');
insert into race_events (id, competition_id, stage_name, event_name, event_date) values
  (9001, 'tour/x', 'Stage 6', 'Stage Classification', current_date),
  (9002, 'tour/x', 'Stage 7', 'Stage Classification', current_date + 1);
select ok(_live_races_pending(current_date), 'Etappe heute ohne Ergebnis → weiter abrufen');
insert into event_results (event_id, sort_order, rank, athlete_name) values (9001, 1, 1, 'Sieger');
select ok(not _live_races_pending(current_date), 'Ergebnis von heute da → kein Abruf mehr');
delete from race_events where id = 9001;
select ok(not _live_races_pending(current_date), 'Ruhetag (spätere Etappe bekannt, heute keine) → kein Abruf');
select ok(not _live_races_pending(current_date + 30), 'Kein WorldTour-Rennen an dem Tag → kein Abruf');

select * from finish();
rollback;
