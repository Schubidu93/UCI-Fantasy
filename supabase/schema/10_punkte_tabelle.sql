-- =====================================================================
-- Punkte und Tabelle
-- =====================================================================

-- Alle Einzelergebnisse, die in der Liga zählen (eingefroren oder live)
create or replace function _score_rows(p_league uuid)
returns table (matchday_id uuid, manager_id uuid, athlete_id text, competition_id text, label text,
               result_date date, points numeric)
language sql stable security definer set search_path = public as $$
  select s.matchday_id, s.manager_id, s.athlete_id, s.competition_id, s.label, s.result_date, s.points
    from score_snapshot s join matchdays m on m.id = s.matchday_id
   where m.league_id = p_league and m.frozen
  union all
  select m.id, re.manager_id, re.athlete_id, r.competition_id, r.label, r.result_date, r.points
    from matchdays m
    join leagues l on l.id = m.league_id
    join roster_entries re on re.league_id = m.league_id
    join results r on r.athlete_id = re.athlete_id
                  and r.result_date between m.starts_on and m.ends_on
                  and r.result_date >= re.acquired_on
                  and (re.released_on is null or r.result_date < re.released_on)
   where m.league_id = p_league and not m.frozen and m.starts_on <= current_date
     and (coalesce(m.scoring_mode, l.scoring_mode) = 'full'
          or re.athlete_id in (select effective_lineup(m.id, re.manager_id)));
$$;

-- Punkte pro Spieltag, Manager und Sportler (inkl. Admin-Korrekturen)
create or replace function _league_points(p_league uuid)
returns table (matchday_id uuid, manager_id uuid, athlete_id text, points numeric, overridden boolean)
language sql stable security definer set search_path = public as $$
  with agg as (
    select s.matchday_id, s.manager_id, s.athlete_id, sum(s.points) pts
      from _score_rows(p_league) s group by 1, 2, 3),
  ov as (select * from point_overrides o where o.league_id = p_league)
  select coalesce(a.matchday_id, ov.matchday_id), coalesce(a.manager_id, ov.manager_id),
         coalesce(a.athlete_id, ov.athlete_id), coalesce(ov.points, a.pts), ov.id is not null
    from agg a full join ov on ov.matchday_id = a.matchday_id and ov.manager_id = a.manager_id
                           and ov.athlete_id = a.athlete_id;
$$;

-- Duelle je Spieltag (Liga-Einstellung table_mode = 'duel'): Spielplan als Rundenturnier (Kreismethode), Manager in
-- Beitrittsreihenfolge; bei ungerader Zahl hat je Spieltag einer spielfrei. Spieltag k (nach Beginn) = Runde k mod (n-1).
create or replace function _duel_pairs(p_league uuid)
returns table (matchday_id uuid, manager_id uuid, opponent_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare v_ids uuid[]; v_n int; v_md record; v_k int := 0; v_rot uuid[]; i int;
begin
  select array_agg(m.id order by m.joined_at, m.id) into v_ids from managers m where m.league_id = p_league;
  v_n := coalesce(cardinality(v_ids), 0);
  if v_n < 2 then return; end if;
  if v_n % 2 = 1 then v_ids := v_ids || null::uuid; v_n := v_n + 1; end if;   -- spielfrei
  for v_md in select md.id from matchdays md where md.league_id = p_league order by md.starts_on, md.id loop
    -- erster Platz fest, die übrigen rotieren um eine Position je Spieltag
    v_rot := array[v_ids[1]] || array(select v_ids[2 + ((j - 2 + v_k) % (v_n - 1))] from generate_series(2, v_n) j order by j);
    for i in 1 .. v_n / 2 loop
      if v_rot[i] is not null and v_rot[v_n + 1 - i] is not null then
        matchday_id := v_md.id; manager_id := v_rot[i]; opponent_id := v_rot[v_n + 1 - i]; return next;
        manager_id := v_rot[v_n + 1 - i]; opponent_id := v_rot[i]; return next;
      end if;
    end loop;
    v_k := v_k + 1;
  end loop;
end $$;

-- Ergebnis je Duell: Punkte beider Seiten; W/L erst, wenn der Spieltag vorbei ist (vorher null = läuft bzw. kommt noch).
-- Gleichstand (Stechen): bester Athlet des Spieltags, dann zweitbester usw. (Punkte je Athlet absteigend, Vergleich der Reihen).
-- Ist auch das gleich (z. B. 0:0), heißt es 'D': kein Sieger, keiner bekommt einen Punkt.
create or replace function _duel_results(p_league uuid)
returns table (matchday_id uuid, manager_id uuid, opponent_id uuid, points numeric, opp_points numeric, result text)
language sql stable security definer set search_path = public as $$
  with md as (select lp.matchday_id, lp.manager_id, sum(lp.points) p,
                     coalesce(array_agg(lp.points order by lp.points desc) filter (where lp.points > 0), '{}') tops
                from _league_points(p_league) lp group by 1, 2)
  select dp.matchday_id, dp.manager_id, dp.opponent_id, coalesce(a.p, 0), coalesce(b.p, 0),
         case when m.ends_on >= current_date then null
              when coalesce(a.p, 0) > coalesce(b.p, 0) then 'W' when coalesce(a.p, 0) < coalesce(b.p, 0) then 'L'
              when coalesce(a.tops, '{}') > coalesce(b.tops, '{}') then 'W' when coalesce(a.tops, '{}') < coalesce(b.tops, '{}') then 'L'
              else 'D' end
    from _duel_pairs(p_league) dp join matchdays m on m.id = dp.matchday_id
    left join md a on a.matchday_id = dp.matchday_id and a.manager_id = dp.manager_id
    left join md b on b.matchday_id = dp.matchday_id and b.manager_id = dp.opponent_id;
$$;

create or replace function league_duels(p_league uuid)
returns table (matchday_id uuid, manager_id uuid, opponent_id uuid, points numeric, opp_points numeric, result text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_member(p_league) or _is_service()) then raise exception 'Keine Berechtigung.'; end if;
  return query select * from _duel_results(p_league);
end $$;

-- Liga-Tabelle mit Tiebreakern: Punkte, Spieltagssiege, bester Spieltag, weniger Budget ausgegeben.
-- Duell-Modus: zuerst Duell-Punkte (Sieg 1, Niederlage und Gleichstand 0), dann wie oben.
drop function if exists league_table(uuid);
drop function if exists _league_table(uuid);
create or replace function _league_table(p_league uuid)
returns table (manager_id uuid, team_name text, total numeric, matchday_wins int, best_matchday numeric,
               spent int, "position" int, duel_wins int, duel_draws int, duel_losses int, duel_points int)
language sql stable security definer set search_path = public as $$
  with lp as (select * from _league_points(p_league)),
  md as (select lp.matchday_id, lp.manager_id, sum(lp.points) p from lp group by 1, 2),
  mx as (select md.matchday_id, max(md.p) m from md group by 1),
  w  as (select md.manager_id, count(*)::int n from md join mx on mx.matchday_id = md.matchday_id
          where md.p = mx.m and mx.m > 0 group by 1),
  sp as (select re.manager_id, sum(re.price)::int s from roster_entries re
          where re.league_id = p_league and re.source in ('draft', 'offline') group by 1),
  du as (select d.manager_id, count(*) filter (where d.result = 'W')::int dw, count(*) filter (where d.result = 'D')::int dd,
                count(*) filter (where d.result = 'L')::int dl
           from _duel_results(p_league) d
          where (select table_mode from leagues where id = p_league) = 'duel' group by 1),
  t as (
    select m.id, m.team_name, coalesce((select sum(md.p) from md where md.manager_id = m.id), 0) tot,
           coalesce(w.n, 0) wins, coalesce((select max(md.p) from md where md.manager_id = m.id), 0) best,
           coalesce(sp.s, 0) spent, coalesce(du.dw, 0) dw, coalesce(du.dd, 0) dd, coalesce(du.dl, 0) dl,
           coalesce(du.dw, 0) dpts
      from managers m left join w on w.manager_id = m.id left join sp on sp.manager_id = m.id left join du on du.manager_id = m.id
     where m.league_id = p_league)
  select t.id, t.team_name, t.tot, t.wins, t.best, t.spent,
         -- Budget entscheidet nur zwischen Teams mit Punkten: vor dem ersten Ergebnis stehen alle auf Platz 1
         (rank() over (order by t.dpts desc, t.tot desc, t.wins desc, t.best desc, case when t.tot > 0 then t.spent end asc nulls last))::int,
         t.dw, t.dd, t.dl, t.dpts
    from t order by 7, 2;
$$;

-- Waiver-Reihenfolge: Tabellenletzter zuerst; solange alle 0 Punkte haben, umgekehrte Draft-Reihenfolge
create or replace function _waiver_order(p_league uuid)
returns table (manager_id uuid, team_name text, waiver_pos int)
language sql stable security definer set search_path = public as $$
  with t as (select * from _league_table(p_league)),
  allzero as (select coalesce(bool_and(t.total = 0), true) z from t)
  select t.manager_id, t.team_name,
         (row_number() over (order by case when (select z from allzero) then 0 else t."position" end desc,
                                      m.draft_position desc nulls last))::int
    from t join managers m on m.id = t.manager_id
   order by 3;
$$;

create or replace function league_points(p_league uuid)
returns table (matchday_id uuid, manager_id uuid, athlete_id text, points numeric, overridden boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_member(p_league) or _is_service()) then raise exception 'Keine Berechtigung.'; end if;
  return query select * from _league_points(p_league);
end $$;

create or replace function league_table(p_league uuid)
returns table (manager_id uuid, team_name text, total numeric, matchday_wins int, best_matchday numeric,
               spent int, "position" int, duel_wins int, duel_draws int, duel_losses int, duel_points int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_member(p_league) or _is_service()) then raise exception 'Keine Berechtigung.'; end if;
  return query select * from _league_table(p_league);
end $$;

create or replace function waiver_order(p_league uuid)
returns table (manager_id uuid, team_name text, waiver_pos int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_member(p_league) or _is_service()) then raise exception 'Keine Berechtigung.'; end if;
  return query select * from _waiver_order(p_league);
end $$;

-- Namen vergleichbar machen: 'POGAČAR Tadej' = 'Tadej Pogacar' (Akzente weg, Wörter sortiert)
create extension if not exists unaccent with schema extensions;
create or replace function norm_name(p text) returns text
language sql immutable parallel safe set search_path = public, extensions as $$
  select array_to_string(array(select w from unnest(regexp_split_to_array(
           lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(p, ''))), '[^a-z0-9]+')) w
         where w <> '' order by w), ' ');
$$;
create index if not exists athletes_norm_name on athletes (gender, norm_name(name));
