-- Einspielen: Daten nachtragen und aufräumen (läuft bei jedem „Datenbank einrichten“). Einmalige Umbauten stehen hier nur,
-- bis sie live eingespielt sind (Merker in schema_changes); danach werden sie entfernt – sie bleiben in der Git-Historie.

-- Einmalig/bei jedem Einspielen: fehlende Punkte nachtragen
select results_from_events();

-- Ergebnisse vor 2023 werden nicht gespeichert (auch keine Rennen der Saison 2023, die schon im Herbst 2022 lagen)
delete from results where result_date < date '2023-01-01';
delete from competitions where coalesce(end_date, start_date) < date '2023-01-01';

-- Saison bisher nicht bekannter Rennen vorläufig schätzen (ab 20. Oktober zählt die nächste UCI-Saison);
-- der nächste Ergebnisabruf setzt den genauen Wert aus DataRide
update competitions set season = extract(year from start_date)::int
       + case when start_date >= make_date(extract(year from start_date)::int, 10, 20) then 1 else 0 end
 where season is null and start_date is not null;

-- Saisonwertungen beim Einspielen aufbauen (bzw. aktualisieren)
select refresh_season_stats(y) from generate_series(2023, extract(year from current_date)::int) y;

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
