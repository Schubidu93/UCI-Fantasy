begin;
set local search_path = public, extensions, test_support;
\ir ../support/fixtures.sql
select plan(14);

-- nächster Spieltag: ab seinem Start zählt der Tausch
insert into matchdays (id,league_id,name,starts_on,ends_on,deadline)
values (matchday(),league(),'Tausch-Test',current_date + 3,current_date + 10,now() + interval '2 days');
select login(1);
select throws_ok($$select propose_trade(league(),manager(2),array[rider(4)],array[rider(3)])$$,
  'P0001', 'Die ' || _word('many') || ' müssen in den jeweiligen Kadern stehen.', 'Fremder Sportler kann nicht angeboten werden');
create temp table trade_fixture (n int, id uuid);
select lives_ok($$insert into trade_fixture select 1, propose_trade(league(),manager(2),array[rider(1)],array[rider(3)])$$,
  'Gültiges Angebot wird angelegt');
-- zweites Angebot mit demselben Sportler (überschneidet sich)
insert into trade_fixture select 2, propose_trade(league(),manager(2),array[rider(1)],array[rider(4)]);
select throws_ok($$select respond_trade((select id from trade_fixture where n = 1),true)$$,
  'P0001', 'Dieses Angebot ist nicht an dich.', 'Anbieter kann das Angebot nicht selbst annehmen');
select is((select status from trades where id = (select id from trade_fixture where n = 1)), 'proposed', 'Abgelehnte Annahme verändert das Angebot nicht');
select login(2);
select lives_ok($$select respond_trade((select id from trade_fixture where n = 1),true)$$, 'Empfänger kann das Angebot annehmen');
select is((select status from trades where id = (select id from trade_fixture where n = 1)), 'done', 'Angenommener Tausch wird sofort ausgeführt');
select ok(exists (select 1 from roster_entries where manager_id = manager(2) and athlete_id = rider(1) and released_on is null)
      and exists (select 1 from roster_entries where manager_id = manager(1) and athlete_id = rider(3) and released_on is null), 'Beide Sportler wechseln sofort den Besitzer');
select is((select released_on from roster_entries where manager_id = manager(1) and athlete_id = rider(1)), current_date + 3, 'Alte Zugehörigkeit endet am Start des nächsten Spieltags');
select is((select acquired_on from roster_entries where manager_id = manager(2) and athlete_id = rider(1) and released_on is null), current_date + 3, 'Neuer Besitzer zählt ab dem nächsten Spieltag');
select is((select status from trades where id = (select id from trade_fixture where n = 2)), 'failed', 'Überschneidendes Angebot mit demselben Sportler platzt');
select login(1);
select throws_ok($$select respond_trade((select id from trade_fixture where n = 2),true)$$, 'P0001', 'Kein offenes Angebot.', 'Geplatztes Angebot kann nicht mehr angenommen werden');
select is((select count(*)::int from roster_entries where league_id = league() and released_on is null), 4, 'Keine doppelten Kaderzeilen');
select login(2);
select throws_ok($$select veto_trade((select id from trade_fixture where n = 1))$$,
  'P0001', 'Nur der Liga-Admin darf das.', 'Ein normales Mitglied besitzt kein Admin-Veto');
-- Veto des Admins macht den Tausch vollständig rückgängig
select login(1);
select veto_trade((select id from trade_fixture where n = 1));
select ok(exists (select 1 from roster_entries where manager_id = manager(1) and athlete_id = rider(1) and released_on is null)
      and not exists (select 1 from roster_entries where manager_id = manager(2) and athlete_id = rider(1)), 'Veto stellt die alten Kader wieder her');

select * from finish();
rollback;
