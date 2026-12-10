begin;
set local search_path = public, extensions, test_support;
\ir ../support/fixtures.sql
-- Profil: wem eine Person gehört und welches Geschäft möglich ist (athlete_market)
insert into matchdays (id, league_id, name, starts_on, ends_on, deadline)
values (matchday(), league(), 'Nächster', current_date + 3, current_date + 10, now() + interval '2 days');

select login(1);
select is(athlete_market(league(), rider(3)) ->> 'owner', manager(2)::text, 'Besitzer wird genannt');
select is((athlete_market(league(), rider(3)) ->> 'free')::boolean, false, 'Vergebene Person ist nicht frei');
select is((athlete_market(league(), rider(9)) ->> 'free')::boolean, true, 'Freie Person ist holbar');
select is(athlete_market(league(), rider(9)) ->> 'phase', 'waiver', 'Phase vor der Runde: Antrag');
update leagues set transfer_mode = 'waiver_free' where id = league();
update matchdays set waivers_done = true where id = matchday();
select is(athlete_market(league(), rider(9)) ->> 'phase', 'free', 'Nach der Runde: sofort holen');
update athletes set inactive = true where id = rider(9);
select is((athlete_market(league(), rider(9)) ->> 'free')::boolean, false, 'Inaktive Person ist nicht holbar');
select login(3);
select ok(athlete_market(league(), rider(3)) is null, 'Nur für Mitglieder der Liga');
select * from finish();
rollback;
