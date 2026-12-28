-- =====================================================================
-- Stichtage und Spieltags-Status
-- =====================================================================

-- Arbeitet alle fälligen Stichtage ab (Tausch, Waiver, Wertungsmodus übernehmen).
-- Darf jeder angemeldete Nutzer aufrufen; die App tut das beim Öffnen.
create or replace function process_due(p_league uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare md matchdays; n int := 0;
begin
  for md in select m.* from matchdays m join leagues l on l.id = m.league_id
             where ((not m.waivers_done and coalesce(m.waiver_deadline, m.deadline) <= now())
                    or (not m.locked and m.deadline <= now()))
               and l.status = 'active' and (p_league is null or m.league_id = p_league)
             order by m.deadline
             for update of m skip locked loop
    -- Stichtag: Wertungsmodus festhalten, Kader und Aufstellung sind ab jetzt fest
    if not md.locked and md.deadline <= now() then
      update matchdays m set scoring_mode = l.scoring_mode, lineup_size = l.lineup_size
        from leagues l where l.id = m.league_id and m.id = md.id;
    end if;
    -- Waiver-Runde (im zweiteiligen Modus vor dem Stichtag, danach beginnt die freie Phase)
    if not md.waivers_done and coalesce(md.waiver_deadline, md.deadline) <= now() then
      perform _process_waivers(md.id);
      perform _notify(w.manager_id, '📋 ' || _word('waiver') || '-Ergebnis',
          coalesce('Zuschlag: ' || string_agg(_rname(w.add_athlete), ', ') filter (where w.status = 'won'), 'Kein Zuschlag')
          || coalesce(' · ohne Zuschlag: ' || string_agg(_rname(w.add_athlete), ', ') filter (where w.status = 'lost'), ''),
          '#/league/' || md.league_id || '/waiver')
         from waiver_claims w where w.matchday_id = md.id and w.processed_at >= now() - interval '1 minute'
         group by w.manager_id;
      update matchdays set waivers_done = true where id = md.id;
      update leagues set last_waiver_run = now() where id = md.league_id;
    end if;
    if md.deadline <= now() then update matchdays set locked = true where id = md.id; end if;
    n := n + 1;
  end loop;
  update matchdays set status = 'running'
   where status = 'planned' and starts_on <= current_date and (p_league is null or league_id = p_league);
  if n > 0 then
    perform _check_offers(p_league);              -- durch Runde/Tausche hinfällige Angebote und Anträge beenden
    perform _push_soon();                         -- Waiver-Ergebnisse und ausgeführte Tausche sofort melden
  end if;
  return n;
end $$;

-- Täglich nach dem Ergebnisabruf (nur Service-Key): Spieltage abschließen und
-- 7 Tage nach Abschluss einfrieren.
-- Push bei jedem neuen Ergebnis eines Sportlers im eigenen Kader (höchstens 14 Tage alt), eine Nachricht je Sportler und
-- Wettkampf (Vorlauf + Finale zusammen): Ergebnis (_result_text), Punkte und ob sie zählen (Spieltag, ggf. Aufstellung).
-- Rekord oder Bestleistung (_point_highlight) steht in der Überschrift; kommt er erst später dazu, gibt es eine eigene Nachricht.
-- Gemeldet wird je Manager/Sportler/Wettkampf/Lauf einmal (point_pushes).
create or replace function notify_new_points() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; nl boolean;
begin
  create temp table if not exists _np (league_id uuid, league_name text, manager_id uuid, athlete_id text,
                                       competition_id text, label text, points numeric, counted numeric, highlight text) on commit drop;
  delete from _np;
  -- neue Ergebnisse und schon gemeldete, die inzwischen einen Höhepunkt haben (Rekord kommt oft erst am nächsten Morgen)
  insert into _np
  with sc as (   -- was für einen Spieltag zählt (einmal je Liga berechnet)
    select s.manager_id, s.athlete_id, s.competition_id, s.label, sum(s.points) pts
      from leagues l cross join lateral _score_rows(l.id) s
     where l.status = 'active' and s.result_date >= current_date - 14
     group by 1, 2, 3, 4)
  select x.league_id, x.league_name, x.manager_id, x.athlete_id, x.competition_id, x.label, x.points, x.counted, x.highlight from (
    select l.id league_id, l.name league_name, re.manager_id, re.athlete_id, rs.competition_id, rs.label, rs.points,
           coalesce(sc.pts, 0) counted,
           _point_highlight(re.athlete_id, rs.competition_id, rs.label) highlight, p.manager_id is null is_new, p.highlight old
      from leagues l
      join roster_entries re on re.league_id = l.id
      join results rs on rs.athlete_id = re.athlete_id and rs.result_date >= current_date - 14
                     and rs.result_date >= re.acquired_on and (re.released_on is null or rs.result_date < re.released_on)
      left join sc on sc.manager_id = re.manager_id and sc.athlete_id = re.athlete_id
                  and sc.competition_id = rs.competition_id and sc.label = rs.label
      left join point_pushes p on p.manager_id = re.manager_id and p.athlete_id = re.athlete_id
                              and p.competition_id = rs.competition_id and p.label = rs.label
     where l.status = 'active'
     offset 0) x
   where x.is_new or (x.highlight is not null and x.highlight is distinct from x.old);
  for r in
    select g.league_id, g.league_name, g.manager_id, g.athlete_id, g.competition_id, sum(g.points) pts, sum(g.counted) cnt,
           (array_agg(g.highlight order by array_position(array['WR', 'ER', 'DR', 'PB'], g.highlight)))[1] kind
      from _np g group by 1, 2, 3, 4, 5
  loop
    nl := _league_lang(r.league_id) = 'nl';
    perform _notify(r.manager_id,
      case when r.kind is not null then '🚀 ' else '📈 ' end || _rname(r.athlete_id) || ': '
        || coalesce(_highlight_title(r.kind, r.league_id), case when nl then 'nieuw resultaat' else 'neues Ergebnis' end),
      concat_ws(' · ', r.league_name || coalesce(': ' || (select name from competitions where id = r.competition_id), ''),
        _result_text(r.athlete_id, r.competition_id, r.league_id),
        case when r.cnt <> 0 then '+' || _fmt_pts(r.cnt) || case when nl then ' punten' else ' Punkte' end
             else _fmt_pts(r.pts) || case when nl then ' punten, tellen niet mee' else ' Punkte, zählen nicht' end end),
      '#/league/' || r.league_id || '/points');
    n := n + 1;
  end loop;
  insert into point_pushes (manager_id, athlete_id, competition_id, label, highlight)
  select manager_id, athlete_id, competition_id, label, max(highlight) from _np group by 1, 2, 3, 4
  on conflict (manager_id, athlete_id, competition_id, label) do update set highlight = coalesce(excluded.highlight, point_pushes.highlight);
  if n > 0 and exists (select 1 from notifications where sent_at is null) then
    begin
      perform dispatch_workflow('push.yml');
    exception when others then null;    -- ohne Token: Versand beim nächsten Zeitplaner-Lauf
    end;
  end if;
  return n;
end $$;

-- Erinnerung 24 Stunden vor den Fristen eines Spieltags (Ende der Waiver-Runde, Stichtag) an alle Manager mit Push;
-- je Spieltag und Frist einmal (deadline_reminders). Aus dem Zeitplaner (alle 15 Minuten).
create or replace function remind_deadlines() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; v_nl boolean; v_lineup boolean;
begin
  for r in
    select m.id, m.name, m.league_id, l.name lname, l.scoring_mode, k.kind
      from matchdays m join leagues l on l.id = m.league_id
      cross join lateral (values ('waiver', m.waiver_deadline), ('deadline', m.deadline)) k(kind, at)
     where l.status = 'active' and k.at > now() and k.at <= now() + interval '24 hours'
       and (k.kind = 'deadline' or (l.transfer_mode = 'waiver_free' and not m.waivers_done and k.at < m.deadline))
       and not exists (select 1 from deadline_reminders d where d.matchday_id = m.id and d.kind = k.kind)
  loop
    insert into deadline_reminders (matchday_id, kind) values (r.id, r.kind);
    v_nl := _league_lang(r.league_id) = 'nl';
    v_lineup := r.scoring_mode = 'lineup';
    insert into notifications (user_id, title, body, url)
    select mg.user_id, '⏰ ' || r.lname,
           case when r.kind = 'waiver' and v_nl then 'De wisselronde voor ' || r.name || ' eindigt binnen 24 uur – dien nu je aanvragen in.'
                when r.kind = 'waiver' then 'Die ' || _word('waiver') || '-Runde für ' || r.name || ' endet in weniger als 24 Stunden – jetzt Anträge stellen.'
                when v_nl then 'Deadline voor ' || r.name || ' binnen 24 uur – controleer je selectie' || case when v_lineup then ' en opstelling' else '' end || '.'
                else 'Stichtag für ' || r.name || ' in weniger als 24 Stunden – Kader' || case when v_lineup then ' und Aufstellung' else '' end || ' prüfen.' end,
           '#/league/' || r.league_id || '/team'
      from managers mg where mg.league_id = r.league_id and mg.user_id is not null;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function run_maintenance() returns void
language plpgsql security definer set search_path = public as $$
declare md matchdays; v_nl boolean; v_duel boolean;
begin
  perform process_due(null);
  -- Spieltag abgeschlossen: Punkte und Tabellenplatz, im Duell-Modus zuerst das Duell-Ergebnis
  for md in update matchdays set status = 'closed', closed_at = now() where status = 'running' and ends_on < current_date
             returning * loop
    v_nl := _league_lang(md.league_id) = 'nl';
    v_duel := (select table_mode = 'duel' from leagues where id = md.league_id);
    perform _notify(t.manager_id, '🏁 ' || md.name || case when v_nl then ' afgesloten' else ' abgeschlossen' end,
        case when not v_duel then ''
             else coalesce((select case d.result when 'W' then case when v_nl then 'Winst' else 'Sieg' end
                                                 when 'L' then case when v_nl then 'Verlies' else 'Niederlage' end
                                                 else case when v_nl then 'Gelijkspel zonder winnaar' else 'Gleichstand ohne Sieger' end end
                                   -- gleich viele Punkte, entschieden über das beste Einzelergebnis
                                   || case when d.result in ('W', 'L') and d.points = d.opp_points
                                           then case when v_nl then ' na tiebreak' else ' im Stechen' end else '' end
                                   || ' ' || _fmt_pts(d.points) || ':' || _fmt_pts(d.opp_points)
                                   || case when v_nl then ' tegen ' else ' gegen ' end || o.team_name
                              from _duel_results(md.league_id) d join managers o on o.id = d.opponent_id
                             where d.matchday_id = md.id and d.manager_id = t.manager_id),
                           case when v_nl then 'Vrij' else 'Spielfrei' end) || ' · ' end
        || coalesce((select _fmt_pts(sum(p.points)) from _league_points(md.league_id) p
                   where p.matchday_id = md.id and p.manager_id = t.manager_id), _fmt_pts(0))
        || case when v_nl then ' punten · totaal plaats ' else ' Punkte · Gesamt Platz ' end || t."position",
        '#/league/' || md.league_id || '/table')
       from _league_table(md.league_id) t;
  end loop;
  for md in select * from matchdays where status = 'closed' and not frozen and closed_at <= now() - interval '7 days' loop
    insert into score_snapshot (league_id, matchday_id, manager_id, athlete_id, competition_id, label, result_date, points)
      select md.league_id, s.matchday_id, s.manager_id, s.athlete_id, s.competition_id, s.label, s.result_date, s.points
        from _score_rows(md.league_id) s where s.matchday_id = md.id;
    update matchdays set frozen = true where id = md.id;
  end loop;
  update leagues set status = 'finished' where status = 'active' and season_end < current_date;
  begin
    perform notify_new_points();
  exception when others then raise warning 'notify_new_points: %', sqlerrm;
  end;
  update sync_status set last_run = now(), ok = true, message = null where id = 1;
end $$;
