-- =====================================================================
-- Wertung: Ergebnislisten und Punkte aus den UCI-Daten (DataRide)
-- =====================================================================

-- Ergebniszeilen ohne Fahrer-Verknüpfung über den Namen zuordnen (nach Fahrer- oder Rennimport)
-- Punkte aus den Ergebnislisten in die Wertung übernehmen, die dort noch fehlen
-- (z. B. weil der Fahrername erst später einem Fahrer zugeordnet werden konnte).
-- Bezeichnung wie in race_results.py: „Etappe · Wertung“ bzw. nur eins davon.
create or replace function results_from_events() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into results (athlete_id, competition_id, label, result_date, rank, points)
  select er.athlete_id, e.competition_id,
         left(coalesce(nullif(case
           when coalesce(trim(e.stage_name), '') = '' or trim(e.stage_name) = trim(e.event_name) then trim(e.event_name)
           when coalesce(trim(e.event_name), '') = '' then trim(e.stage_name)
           else trim(e.stage_name) || ' · ' || trim(e.event_name) end, ''), 'Ergebnis'), 200),
         e.event_date, er.rank, er.points
    from event_results er join race_events e on e.id = er.event_id
   where er.athlete_id is not null and er.points > 0 and e.event_date >= date '2025-01-01'
     and exists (select 1 from athletes x where x.id = er.athlete_id)
     -- nicht doppelt zählen: gleiches Ergebnis (Fahrer, Tag, Punkte) schon unter anderem Namen gespeichert
     and not exists (select 1 from results r where r.athlete_id = er.athlete_id and r.result_date = e.event_date
                       and r.points = er.points)
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Schnell auch bei vielen unbekannten Namen: der normalisierte Name der noch nicht verknüpften Zeilen steht
-- in einem Teilindex, gesucht wird von den (wenigen) Fahrern aus.
set statement_timeout = 0;
create index if not exists event_results_unlinked_name on event_results (norm_name(athlete_name)) where athlete_id is null;
reset statement_timeout;
create or replace function relink_event_riders() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update event_results er set athlete_id = m.id
    from (select distinct on (u.event_id, u.sort_order) u.event_id, u.sort_order, x.id
            from athletes x
            join event_results u on norm_name(u.athlete_name) = norm_name(x.name) and u.athlete_id is null
            join race_events ev on ev.id = u.event_id
            join competitions ra on ra.id = ev.competition_id and ra.gender = x.gender
           order by u.event_id, u.sort_order, x.pool_rank nulls last) m
   where er.event_id = m.event_id and er.sort_order = m.sort_order;
  get diagnostics n = row_count;
  return n;
end $$;

-- UCI-Punkte pro Fahrer in einem Jahr (für die Fahrerliste der App)
create or replace function athlete_points(p_gender text, p_year int)
returns table (athlete_id text, points numeric, results int)
language sql stable security definer set search_path = public as $$
  -- Punkte aus Rennen des Kalenderjahres (1.1. bis 31.12.)
  select r.athlete_id, sum(r.points), count(*)::int
    from results r join athletes x on x.id = r.athlete_id
   where x.gender = p_gender
     and r.result_date >= make_date(p_year, 1, 1) and r.result_date <= make_date(p_year, 12, 31)
   group by r.athlete_id
   order by r.athlete_id;
$$;

-- Punkte der letzten Tage (Standard 30) – für „heiße freie Fahrer“
create or replace function athlete_points_recent(p_gender text, p_days int default 30)
returns table (athlete_id text, points numeric, results int)
language sql stable security definer set search_path = public as $$
  select r.athlete_id, sum(r.points), count(*)::int
    from results r join athletes x on x.id = r.athlete_id
   where x.gender = p_gender and r.result_date > current_date - p_days and r.points > 0
   group by r.athlete_id
   order by r.athlete_id;
$$;

-- Rennen → Top-Ergebnisse: einzelne Ergebnisse mit den meisten Punkten in einem Zeitraum;
-- mit p_manager nur Ergebnisse, die diesem Team in der Liga Punkte gebracht haben (Spieltag, ggf. aufgestellt – _score_rows)
create or replace function top_results(p_gender text, p_from date, p_to date, p_limit int default 100,
                                       p_league uuid default null, p_manager uuid default null)
returns table (athlete_id text, result_date date, competition_id text, competition text, category text, label text,
               rank int, points numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if p_manager is not null and not (is_member(p_league) or _is_service()) then raise exception 'Keine Berechtigung.'; end if;
  return query
  with team as materialized (
    select distinct s.athlete_id, s.competition_id, s.label from _score_rows(p_league) s
     where p_manager is not null and s.manager_id = p_manager)
  select r.athlete_id, r.result_date, r.competition_id, c.name, c.category, r.label, r.rank, r.points
    from results r join athletes x on x.id = r.athlete_id
         left join competitions c on c.id = r.competition_id
   where _gender_ok(p_gender, x.gender) and r.result_date between p_from and p_to and r.points > 0
     and (p_manager is null or exists (select 1 from team t where t.athlete_id = r.athlete_id
                                         and t.competition_id = r.competition_id and t.label = r.label))
   order by r.points desc, r.result_date desc, r.id
   limit least(coalesce(p_limit, 100), 300);
end $$;

-- ---- Vorläufige Kalendereinträge -----------------------------------------------------------
-- Künftige Rennen, die DataRide noch nicht kennt, kommen aus dem UCI-Wettkampfverzeichnis
-- (datasync/uci_calendar.py, täglich) und werden ersetzt, sobald DataRide das Rennen liefert.
alter table competitions add column if not exists provisional boolean not null default false;
-- Ländercodes einheitlich wie bei der UCI (IOC): frühere ISO-Codes der vorläufigen Einträge korrigieren
update competitions set country = case country when 'DEU' then 'GER' when 'NLD' then 'NED' when 'CHE' then 'SUI'
                                        when 'DNK' then 'DEN' when 'ARE' then 'UAE' end
 where country in ('DEU', 'NLD', 'CHE', 'DNK', 'ARE');

-- Einmalig: künftige Spieltage mit dem alten Standard-Stichtag (Start 00:00) auf den neuen (Vortag 20:00) umstellen
update matchdays set deadline = ((starts_on - 1) + time '20:00')::timestamp at time zone 'Europe/Berlin'
 where status = 'planned' and not waivers_done
   and deadline = starts_on::timestamp at time zone 'Europe/Berlin'
   and ((starts_on - 1) + time '20:00')::timestamp at time zone 'Europe/Berlin' > now();

-- Platz eines Fahrers in der Saisonwertung eines Jahres (Summe der UCI-Punkte aus den Rennergebnissen)
create index if not exists race_events_date on race_events (event_date);
-- Saisonwertung je Jahr fest gespeichert (Rang und Punkte je Fahrer), damit das Fahrerfenster sie sofort zeigt.
-- Wird nach jedem Ergebnisabruf für das laufende und das vorige Jahr neu berechnet.
create table if not exists athlete_season_stats (
  athlete_id  text not null references athletes (id) on delete cascade,
  year        int  not null,
  season_rank int  not null,
  points      numeric not null,
  athletes      int  not null,       -- Fahrer mit Punkten in dieser Wertung und Saison
  primary key (athlete_id, year)
);

create or replace function refresh_season_stats(p_year int) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from athlete_season_stats where year = p_year;
  insert into athlete_season_stats (athlete_id, year, season_rank, points, athletes)
  with s as (
    select er.athlete_id, x.gender, sum(er.points) pts
      from event_results er
      join race_events e on e.id = er.event_id
      join athletes x on x.id = er.athlete_id
     where e.event_date >= make_date(p_year, 1, 1) and e.event_date <= make_date(p_year, 12, 31)
       and er.points > 0
     group by 1, 2)
  select athlete_id, p_year, (rank() over (partition by gender order by pts desc))::int, pts,
         (count(*) over (partition by gender))::int
    from s;
  get diagnostics n = row_count;
  return n;
end $$;

-- Jahre, für die Ergebnisse gespeichert sind (Auswahl „Sortiert nach Punkten …“)
create or replace function result_years() returns setof int
language sql stable security definer set search_path = public as $$
  select distinct extract(year from result_date)::int from results order by 1 desc;
$$;

create or replace function athlete_season_rank(p_slug text, p_year int)
returns table (season_rank int, points numeric, athletes int)
language sql stable security definer set search_path = public as $$
  select season_rank, points, athletes from athlete_season_stats where athlete_id = p_slug and year = p_year;
$$;

-- Herkunft der Punkte (einzelne Rennergebnisse)
create or replace function league_point_details(p_league uuid, p_matchday uuid default null)
returns table (matchday_id uuid, manager_id uuid, athlete_id text, competition_id text, race_name text,
               label text, result_date date, points numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(p_league) then raise exception 'Keine Berechtigung.'; end if;
  return query
  select s.matchday_id, s.manager_id, s.athlete_id, s.competition_id, rc.name, s.label, s.result_date, s.points
    from _score_rows(p_league) s left join competitions rc on rc.id = s.competition_id
   where p_matchday is null or s.matchday_id = p_matchday
   order by s.result_date desc, s.points desc;
end $$;

-- Fahrer, deren Punkte in der Weltrangliste nicht zu unseren Rennpunkten der letzten 52 Wochen passen
-- (z. B. Punkte aus Mannschaftswertungen wie der Mixed-Staffel, die in keiner Einzel-Ergebnisliste stehen)
create or replace function ranking_mismatch(p_limit int default 300)
returns table (athlete_id text, gender text, ranking_points numeric, ours numeric)
language sql stable security definer set search_path = public as $$
  select x.id, x.gender, x.ranking_points, coalesce(sum(r.points), 0)
    from athletes x
    left join results r on r.athlete_id = x.id and r.result_date > current_date - 366
   where x.ranking_points > 0
   group by x.id, x.gender, x.ranking_points
  having abs(x.ranking_points - coalesce(sum(r.points), 0)) > 0.5
   order by x.ranking_points desc
   limit p_limit;
$$;
