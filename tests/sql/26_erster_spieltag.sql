begin;
set local search_path = public, extensions, test_support;
\ir ../support/fixtures.sql
-- Vor dem ersten Spieltag gibt es keine Wechsel-Runde: gleich nach dem Draft sind freie Sportler sofort zu holen –
-- in Ligen mit und ohne freie Phase. Ab dem zweiten Spieltag gilt wieder die Wechsel-Runde (Tabellenletzter zuerst).
delete from roster_entries where league_id = league();
update leagues set status = 'setup', draft_mode = 'snake', roster_size = 5, transfer_mode = 'waiver', draft_at = null where id = league();
create temp table md (n int, id uuid);
select login(1);
insert into md select 1, upsert_matchday(league(), null, 'Spieltag 1', current_date + 5, current_date + 10);
insert into md select 2, upsert_matchday(league(), null, 'Spieltag 2', current_date + 11, current_date + 20);
select is(_first_matchday((select id from md where n = 1)), true, 'Spieltag 1 ist der erste');
select is(_first_matchday((select id from md where n = 2)), false, 'Spieltag 2 nicht');

select lives_ok($$select start_draft(league())$$, 'Draft startet');
do $$ begin
  for i in 1..20 loop
    exit when (select status from draft_state where league_id = test_support.league()) <> 'running';
    update draft_state set deadline = now() - interval '1 second' where league_id = test_support.league();
    perform draft_tick(test_support.league());
  end loop;
end $$;
select is((select status from leagues where id = league()), 'active', 'Draft beendet');
select ok((select waivers_done and not locked from matchdays where id = (select id from md where n = 1)),
  'Wechsel-Runde des ersten Spieltags entfällt');
select is(transfer_phase(league()) ->> 'phase', 'free', 'Gleich nach dem Draft: freie Phase (auch ohne freie Phase in der Liga)');
select is(process_due(league()), 0, 'Keine Wechsel-Runde abzuarbeiten');

-- freier Sportler sofort im Kader, der abgegebene ist sofort wieder frei
create temp table d as select (select athlete_id from roster_entries where manager_id = manager(1) and released_on is null
  order by athlete_id limit 1) a1,
  (select min(id) from athletes a where not exists (select 1 from roster_entries r where r.league_id = league() and r.athlete_id = a.id)) f;
select lives_ok(format($$select free_move(league(), %L, %L)$$, (select f from d), (select a1 from d)), 'A holt einen freien Sportler');
select ok((select exists (select 1 from roster_entries where manager_id = manager(1) and athlete_id = f and released_on is null)
           and not exists (select 1 from roster_entries where manager_id = manager(1) and athlete_id = a1 and released_on is null) from d),
  'Wechsel ist sofort im Kader');
select login(2);
select lives_ok(format($$select free_move(league(), %L, %L)$$, (select a1 from d),
  (select athlete_id from roster_entries where manager_id = manager(2) and released_on is null order by athlete_id limit 1)),
  'B holt den gerade abgegebenen Sportler');
select is((select count(*)::int from roster_entries where league_id = league() and athlete_id = (select a1 from d) and released_on is null), 1,
  'Abgegebener genau einmal vergeben');

-- Stichtag Spieltag 1 → für Spieltag 2 wieder Wechsel-Runde
update matchdays set deadline = now() where id = (select id from md where n = 1);
select is(process_due(league()), 1, 'Stichtag Spieltag 1');
select is(transfer_phase(league()) ->> 'phase', 'waiver', 'Ab dem zweiten Spieltag: Wechsel-Runde');
select throws_ok(format($$select free_move(league(), %L, null)$$, (select min(id) from athletes a
  where not exists (select 1 from roster_entries r where r.league_id = league() and r.athlete_id = a.id))),
  'P0001', 'In dieser Liga gibt es keine freie Phase.', 'Ohne freie Phase im Modus „nur Wechsel“ ab Spieltag 2 kein freier Wechsel');

-- Liga mit freier Phase: vor dem zweiten Spieltag erst die Wechsel-Runde
update leagues set transfer_mode = 'waiver_free' where id = league();
select is(transfer_phase(league()) ->> 'phase', 'waiver', 'Mit freier Phase: vor Spieltag 2 zuerst Wechsel-Runde');
select * from finish();
rollback;
