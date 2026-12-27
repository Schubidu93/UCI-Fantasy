-- =====================================================================
-- Sportart Radsport: alles, worin sich die Datenbank von Athletics Fantasy unterscheidet
-- (Begriffe in Meldungen, Punkteformat, Pool). Die übrigen Dateien sind in beiden Apps
-- gleich und nutzen nur diese Funktionen.
-- =====================================================================

-- Begriffe in Meldungen – wie SPORT in web/sport/config.js
create or replace function _word(p_key text) returns text
language sql immutable as $$
  select case p_key when 'one' then 'Fahrer' when 'oneAcc' then 'Fahrer' when 'many' then 'Fahrer'
                    when 'manyDat' then 'Fahrern' when 'team' then 'Profiteam' when 'teamGen' then 'Profiteams'
                    when 'pool' then 'im UCI-Ranking' when 'importHint' then 'Workflow "Fahrerliste importieren"'
                    when 'emoji' then '🚴' when 'waiver' then 'Waiver' end;
$$;

-- Punkte in Nachrichten wie in der App: ganze Punkte (UCI-Punkte)
create or replace function _fmt_pts(p numeric) returns text
language sql immutable as $$ select round(coalesce(p, 0))::text $$;

-- Darf der Fahrer in dieser Liga geholt werden (Draft, Waiver, freie Phase)? Alle Fahrer der Wertung,
-- auch ohne aktuellen Ranglistenplatz
drop function if exists _selectable(int);
create or replace function _eligible(l leagues, a athletes) returns boolean
language sql stable as $$ select true $$;

-- App: GitHub-Repository (Zeitplaner startet dort die Abläufe), Kurzname (Zeitplan, Kennung), längste Pause des Datenabrufs in Stunden
create or replace function _app(p_key text) returns text
language sql immutable as $$
  select case p_key when 'repo' then 'Schubidu93/UCI-Fantasy' when 'slug' then 'uci-fantasy'
                    when 'sync_hours' then '26' end;   -- Datenabruf täglich 20 Uhr
$$;

-- Nachkommastellen der Punkte (Anzeige, Draft-Prognose)
create or replace function _pts_digits() returns int language sql immutable as $$ select 1 $$;

-- Prognose im Draft-Report: alle Punkte eines Ergebnisses
create or replace function _projection_points(r results) returns numeric
language sql immutable as $$ select r.points $$;

-- Datenabruf zur vollen Stunde (deutsche Zeit), aufgerufen vom Zeitplaner
drop function if exists _sport_tick(int);
create or replace function _sport_tick(h int, m int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if m < 15 then                                                             -- zur vollen Stunde
    if h = 6 then perform dispatch_workflow('import-riders.yml'); end if;    -- Fahrer: Rang, Team, Geburtsdatum
    if h = 20 then perform dispatch_workflow('race-results.yml'); end if;    -- Rennergebnisse, Kalender, Punkte
  end if;
  -- Renntag-Abruf: 15–22 Uhr alle 30 Minuten, solange das heutige Ergebnis eines WorldTour-Rennens/der WM fehlt
  -- (nicht um 20 Uhr – da läuft der volle Abruf)
  if h between 15 and 21 and h <> 20 and (m < 15 or m between 30 and 44)
     and _live_races_pending((now() at time zone 'Europe/Berlin')::date) then
    perform dispatch_workflow('race-results.yml', '{"renntag": "true"}');
  end if;
end $$;

-- Rennklassen mit Renntag-Abruf (gleiche Liste wie LIVE_CLASSES in datasync/race_results.py)
create or replace function _live_classes() returns text[]
language sql immutable as $$ select array['1.UWT', '2.UWT', '1.WWT', '2.WWT', 'CM'] $$;

-- Fehlt für ein heute laufendes Rennen dieser Klassen noch das heutige Ergebnis? Ruhetage (spätere Etappen schon
-- bekannt, heute keine) zählen nicht.
create or replace function _live_races_pending(p_day date) returns boolean
language plpgsql stable security definer set search_path = public as $$   -- plpgsql: Spalte provisional kommt erst in 10_…
begin
  return exists (select 1 from competitions c
    where c.category = any (_live_classes()) and not coalesce(c.provisional, false)
      and c.start_date <= p_day and coalesce(c.end_date, c.start_date) >= p_day
      and not exists (select 1 from race_events e join event_results r on r.event_id = e.id
                       where e.competition_id = c.id and e.event_date = p_day)
      and not (exists (select 1 from race_events e where e.competition_id = c.id and e.event_date > p_day)
               and not exists (select 1 from race_events e where e.competition_id = c.id and e.event_date = p_day)));
end $$;

-- Snake-Draft, automatischer Pick: offene Positionen, die der Pick füllen muss – Radsport hat keine Positionen (null = jeder passt)
create or replace function _draft_open_slots(l leagues, p_manager uuid) returns text[]
language sql stable as $$ select null::text[] $$;
create or replace function _draft_fits(p_open text[], p_athlete text) returns boolean
language sql stable as $$ select true $$;
create or replace function _draft_pick_ok(l leagues, p_manager uuid, p_athlete text) returns boolean
language sql stable as $$ select true $$;

-- Höhepunkt eines Ergebnisses für eine eigene Sofort-Nachricht (Athletics Fantasy: Rekorde, Bestleistungen) – im Radsport keiner
create or replace function _point_highlight(p_athlete text, p_competition text, p_label text) returns text
language sql stable as $$ select null::text $$;
-- Kurzfassung eines Ergebnisses für die Push-Nachricht: beste Platzierung im Rennen, z. B. „Platz 3“
create or replace function _result_text(p_athlete text, p_competition text, p_league uuid) returns text
language sql stable security definer set search_path = public as $$
  select 'Platz ' || min(rank) from results where athlete_id = p_athlete and competition_id = p_competition and rank > 0 having min(rank) is not null;
$$;
create or replace function _highlight_title(p_kind text, p_league uuid) returns text
language sql stable as $$ select null::text $$;

-- Sprache der Liga für Nachrichten der Datenbank (UCI Fantasy: immer Deutsch)
create or replace function _league_lang(p_league uuid) returns text
language sql stable as $$ select 'de' $$;
