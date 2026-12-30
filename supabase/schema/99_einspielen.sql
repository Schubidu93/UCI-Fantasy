-- Einmalig: künftige Spieltage in Ligen mit zweiteiligen Transfers ohne Waiver-Frist bekommen die Standardfristen
do $$ declare lg uuid; begin
  for lg in select distinct m.league_id from matchdays m join leagues l on l.id = m.league_id
             where l.transfer_mode = 'waiver_free' and m.status = 'planned'
               and (m.waiver_deadline is null
                    or (m.waiver_deadline at time zone 'Europe/Berlin')::time = time '20:00'
                    or m.deadline = ((m.starts_on - 1) + time '20:00')::timestamp at time zone 'Europe/Berlin')
               and not m.waivers_done and m.deadline > now() loop
    perform _reset_default_deadlines(lg, 'waiver');
  end loop;
end $$;

-- Einmalig/bei jedem Einspielen: fehlende Punkte nachtragen
select results_from_events();

-- Ergebnisse vor 2025 werden nicht gespeichert (auch keine Rennen der Saison 2025, die schon im Herbst 2024 lagen)
delete from results where result_date < date '2025-01-01';
delete from competitions where coalesce(end_date, start_date) < date '2025-01-01';

-- Saison bisher nicht bekannter Rennen vorläufig schätzen (ab 20. Oktober zählt die nächste UCI-Saison);
-- der nächste Ergebnisabruf setzt den genauen Wert aus DataRide
update competitions set season = extract(year from start_date)::int
       + case when start_date >= make_date(extract(year from start_date)::int, 10, 20) then 1 else 0 end
 where season is null and start_date is not null;

-- Saisonwertungen beim Einspielen aufbauen (bzw. aktualisieren)
select refresh_season_stats(y) from generate_series(2025, extract(year from current_date)::int) y;

-- Einmalig: Spieltage nach der alten festen Vorlage (Richtwerte 2026) an die echten Termine 2027 anpassen,
-- damit kein WorldTour-Rennen auf zwei Spieltage fällt (Romandie, Tour ab 2.7., Vuelta bis 26.9.).
-- Nur Ligen, deren 7 Spieltage noch exakt der Vorlage entsprechen und alle noch geplant sind.
do $$
declare l record; m record;
  v_old text[][] := array[['Saisonauftakt','2027-01-01','2027-02-28'], ['Frühjahrsklassiker','2027-03-01','2027-04-30'],
    ['Giro','2027-05-01','2027-06-01'], ['Juni-Rundfahrten','2027-06-02','2027-07-03'], ['Tour','2027-07-04','2027-07-31'],
    ['Vuelta','2027-08-01','2027-09-14'], ['Herbst','2027-09-15','2027-10-31']];
  -- Reihenfolge so, dass sich nie zwei Spieltage überschneiden
  v_new text[][] := array[['Giro','2027-05-08','2027-05-30'], ['Frühjahrsklassiker','2027-03-01','2027-05-07'],
    ['Juni-Rundfahrten','2027-05-31','2027-07-01'], ['Tour','2027-07-02','2027-07-25'], ['Herbst','2027-09-27','2027-10-31'],
    ['Vuelta','2027-07-26','2027-09-26']];
  i int; n int;
begin
  for l in select id from leagues loop
    select count(*) into n from matchdays where league_id = l.id;
    if n <> 7 or exists (select 1 from matchdays where league_id = l.id and (status <> 'planned' or waivers_done)) then continue; end if;
    n := 0;
    for i in 1..7 loop
      if exists (select 1 from matchdays where league_id = l.id and name = v_old[i][1]
                  and starts_on = v_old[i][2]::date and ends_on = v_old[i][3]::date) then n := n + 1; end if;
    end loop;
    if n <> 7 then continue; end if;
    for i in 1..6 loop
      update matchdays set starts_on = v_new[i][2]::date, ends_on = v_new[i][3]::date
       where league_id = l.id and name = v_new[i][1];
    end loop;
    for m in select id, starts_on from matchdays where league_id = l.id order by starts_on loop
      update matchdays set deadline = _default_deadline(l.id, m.starts_on),
                           waiver_deadline = _default_waiver_deadline(l.id, m.starts_on, m.id)
       where id = m.id;
    end loop;
    raise notice 'Spieltage an Termine 2027 angepasst: Liga %', l.id;
  end loop;
end $$;

-- „Neue Punkte“-Push startet ab der Einführung: bisherige Punkte einmalig als schon gemeldet eintragen
create table if not exists schema_changes (name text primary key, applied_at timestamptz not null default now());
alter table schema_changes enable row level security;
do $$
begin
  if not exists (select 1 from schema_changes where name = 'point_pushes_seed') then
    insert into point_pushes (manager_id, athlete_id, competition_id, label)
    select distinct x.manager_id, x.athlete_id, x.competition_id, x.label
      from leagues l cross join lateral _score_rows(l.id) x where l.status = 'active' and x.points > 0
    on conflict do nothing;
    insert into schema_changes (name) values ('point_pushes_seed');
  end if;
  -- Push bei jedem neuen Ergebnis (nicht nur zählenden Punkten): bisherige Ergebnisse der Kader als gemeldet eintragen
  if not exists (select 1 from schema_changes where name = 'result_pushes_seed') then
    insert into point_pushes (manager_id, athlete_id, competition_id, label, highlight)
    select distinct on (re.manager_id, re.athlete_id, rs.competition_id, rs.label)
           re.manager_id, re.athlete_id, rs.competition_id, rs.label, _point_highlight(re.athlete_id, rs.competition_id, rs.label)
      from roster_entries re join results rs on rs.athlete_id = re.athlete_id and rs.result_date >= current_date - 15
    on conflict do nothing;
    insert into schema_changes (name) values ('result_pushes_seed');
  end if;
end $$;

-- Dezember 2026: Tausche, die noch nach der alten Regel „angenommen, Ausführung zum Stichtag“ warteten, bereinigen.
-- Wunsch des Ligabesitzers: In „Pizza Hawaii“ gilt nur Giraffe ↔ Schubidu; Wattmonsterz ↔ Giraffe (Pogačar war in
-- beiden Tauschen) wird aufgehoben. Alle übrigen werden wie heute üblich sofort ausgeführt – mit Push an beide Seiten.
do $$
declare t trades; v_why text; v_txt text;
begin
  if exists (select 1 from schema_changes where name = 'legacy_trades_2026_12') then return; end if;
  for t in select * from trades where id = '6489064e-92a8-431b-8c39-e2564f8ef409' and status = 'accepted' loop
    update trades set status = 'cancelled', note = 'vom Admin aufgehoben', done_at = now() where id = t.id;
    perform _notify(m.id, '↩️ Tausch aufgehoben', 'Der Tausch zwischen ' || (select team_name from managers where id = t.from_manager)
        || ' und ' || (select team_name from managers where id = t.to_manager) || ' wurde vom Admin aufgehoben. Die Kader bleiben, wie sie waren.',
        '#/league/' || t.league_id || '/team')
      from managers m where m.id in (t.from_manager, t.to_manager);
  end loop;
  for t in select * from trades where status = 'accepted' order by accepted_at, created_at loop
    v_why := _execute_trade(t.id);
    if v_why is null then
      v_txt := ' · ab ' || to_char((select effective_on from trades where id = t.id), 'DD.MM.');
      perform _notify(t.from_manager, '✅ Tausch ausgeführt', 'Neu im Kader: ' || (select string_agg(_rname(x), ', ') from unnest(t.take_athletes) x)
        || ' · abgegeben: ' || (select string_agg(_rname(x), ', ') from unnest(t.give_athletes) x) || v_txt, '#/league/' || t.league_id || '/team');
      perform _notify(t.to_manager, '✅ Tausch ausgeführt', 'Neu im Kader: ' || (select string_agg(_rname(x), ', ') from unnest(t.give_athletes) x)
        || ' · abgegeben: ' || (select string_agg(_rname(x), ', ') from unnest(t.take_athletes) x) || v_txt, '#/league/' || t.league_id || '/team');
    else
      update trades set status = 'failed', note = v_why, done_at = now() where id = t.id;
      perform _notify(m.id, '⚠️ Tausch geplatzt', 'Der Tausch zwischen ' || (select team_name from managers where id = t.from_manager)
          || ' und ' || (select team_name from managers where id = t.to_manager) || ' wurde nicht ausgeführt: ' || v_why || '.',
          '#/league/' || t.league_id || '/team')
        from managers m where m.id in (t.from_manager, t.to_manager);
    end if;
  end loop;
  insert into schema_changes (name) values ('legacy_trades_2026_12');
  perform _push_soon();
end $$;

-- Dezember 2026: In Männerligen liegt die WM 2027 (Straßenrennen 29.8., Zeitfahren 1.9., Mixed-Staffel 2.9.) vor der
-- Vuelta (ab 4.9.). Wunsch des Nutzers: Spieltag „Vuelta-Vorbereitung + WM“ bis 3.9., danach die Vuelta als eigener
-- Spieltag – wie im neuen Vorschlag (web/sport/matchday-plan.js). Nur Spieltage, die noch nicht begonnen haben und
-- ohne Aufstellungen/Anträge; Fristen wie bei den übrigen Spieltagen (Waiver-Runde 6 Tage, Stichtag 1 Tag vorher, 0 Uhr).
do $$
declare m matchdays; v_new uuid;
begin
  if exists (select 1 from schema_changes where name = 'wm_vuelta_2027') then return; end if;
  for m in select x.* from matchdays x join leagues l on l.id = x.league_id
            where l.gender = 'men' and x.starts_on = date '2027-07-26' and x.ends_on in (date '2027-09-03', date '2027-09-26')
              and not x.locked and x.status = 'planned' and x.deadline > now()
              and not exists (select 1 from lineups u where u.matchday_id = x.id)
              and not exists (select 1 from waiver_claims w where w.matchday_id = x.id) loop
    update matchdays set name = 'Vuelta-Vorbereitung + WM', ends_on = date '2027-09-03' where id = m.id;
    if m.ends_on = date '2027-09-26' then
      insert into matchdays (league_id, name, starts_on, ends_on, waiver_deadline, deadline)
      values (m.league_id, 'La Vuelta Ciclista a España', date '2027-09-04', date '2027-09-26',
              timestamptz '2027-08-29 00:00 Europe/Berlin', timestamptz '2027-09-04 00:00 Europe/Berlin')
      returning id into v_new;
      perform _log(m.league_id, 'matchday_split', jsonb_build_object('matchday', m.id, 'new', v_new));
      perform _notify(g.id, '📅 Spieltage angepasst', (select name from leagues where id = m.league_id)
          || ': Die WM liegt jetzt im Spieltag „Vuelta-Vorbereitung + WM“ (26.7.–3.9.), die Vuelta ist ein eigener Spieltag (4.–26.9.).',
          '#/league/' || m.league_id)
        from managers g where g.league_id = m.league_id;
    end if;
  end loop;
  insert into schema_changes (name) values ('wm_vuelta_2027');
end $$;
