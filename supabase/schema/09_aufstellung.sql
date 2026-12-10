-- =====================================================================
-- Aufstellung
-- =====================================================================

-- Gültige Aufstellung: letzte gesetzte Aufstellung bis zu diesem Spieltag, sonst die teuersten Fahrer des Kaders.
-- Wer aus der gesetzten Aufstellung nicht mehr im Kader steht (Tausch, Waiver, Karriereende), wird durch den
-- teuersten übrigen Fahrer ersetzt – so entstehen keine Lücken. Maßgeblich ist der Kader am Spieltagstart.
-- Fremde Aufstellungen gibt es erst nach dem Stichtag.
create or replace function effective_lineup(p_matchday uuid, p_manager uuid) returns setof text
language plpgsql stable security definer set search_path = public as $$
declare md matchdays; l leagues; v_src uuid; v_set text[] := '{}'; v_kept text[] := '{}';
begin
  select * into md from matchdays where id = p_matchday;
  -- Fremde Aufstellung erst nach dem Stichtag (bzw. ab Spieltagsbeginn) – vorher bleibt sie geheim
  if auth.uid() is not null and now() < md.deadline and md.starts_on > current_date
     and p_manager is distinct from my_manager(md.league_id) then return; end if;
  select * into l from leagues where id = md.league_id;
  select lm.id into v_src from matchdays lm
   where lm.league_id = md.league_id and lm.starts_on <= md.starts_on
     and exists (select 1 from lineups x where x.matchday_id = lm.id and x.manager_id = p_manager)
   order by lm.starts_on desc limit 1;
  if v_src is not null then
    select coalesce(array_agg(x.athlete_id), '{}') into v_set from lineups x where x.matchday_id = v_src and x.manager_id = p_manager;
    select coalesce(array_agg(re.athlete_id), '{}') into v_kept from roster_entries re
     where re.manager_id = p_manager and re.athlete_id = any (v_set)
       and re.acquired_on <= md.starts_on and (re.released_on is null or re.released_on > md.starts_on);
  end if;
  return query select unnest(v_kept);
  return query select re.athlete_id from roster_entries re
    where re.manager_id = p_manager and re.acquired_on <= md.starts_on
      and (re.released_on is null or re.released_on > md.starts_on)
      and not (re.athlete_id = any (v_kept))
    order by re.price desc, re.id
    limit case when v_src is null then coalesce(md.lineup_size, l.lineup_size, l.roster_size)
               else cardinality(v_set) - cardinality(v_kept) end;
end $$;

create or replace function set_lineup(p_matchday uuid, p_riders text[]) returns void
language plpgsql security definer set search_path = public as $$
declare md matchdays; l leagues; v_me uuid;
begin
  select * into md from matchdays where id = p_matchday;
  if not found then raise exception 'Spieltag nicht gefunden.'; end if;
  v_me := _require_member(md.league_id);
  select * into l from leagues where id = md.league_id;
  if now() >= md.deadline then raise exception 'Der Stichtag für diesen Spieltag ist vorbei.'; end if;
  if l.scoring_mode <> 'lineup' then raise exception 'Die Liga wertet den Gesamtkader.'; end if;
  if coalesce(array_length(p_riders, 1), 0) <> l.lineup_size then
    raise exception 'Bitte genau % Fahrer aufstellen.', l.lineup_size;
  end if;
  if exists (select 1 from unnest(p_riders) r where not exists (
      select 1 from roster_entries re where re.manager_id = v_me and re.athlete_id = r and re.released_on is null)) then
    raise exception 'Du kannst nur Fahrer aus deinem Kader aufstellen.';
  end if;
  delete from lineups where matchday_id = p_matchday and manager_id = v_me;
  insert into lineups (matchday_id, manager_id, athlete_id) select p_matchday, v_me, unnest(p_riders);
end $$;

-- Kaderwechsel ab p_from: der Neue übernimmt den Platz des Abgegebenen in den Aufstellungen ab p_from. Gilt für den
-- nächsten Spieltag nur eine früher gesetzte Aufstellung weiter, wird sie dafür übernommen. Ohne Nachfolger (Tausch)
-- bleibt der Abgegebene stehen; effective_lineup ersetzt ihn automatisch.
create or replace function _lineup_swap(p_league uuid, p_manager uuid, p_drop text, p_add text, p_from date) returns void
language sql security definer set search_path = public as $$
  insert into lineups (matchday_id, manager_id, athlete_id)
  select n.id, p_manager, x.athlete_id
    from (select id, starts_on from matchdays where league_id = p_league and starts_on >= p_from order by starts_on limit 1) n
    cross join lateral (select lm.id from matchdays lm
                         where lm.league_id = p_league and lm.starts_on < n.starts_on
                           and exists (select 1 from lineups y where y.matchday_id = lm.id and y.manager_id = p_manager)
                         order by lm.starts_on desc limit 1) src
    join lineups x on x.matchday_id = src.id and x.manager_id = p_manager
   where p_add is not null
     and not exists (select 1 from lineups z where z.matchday_id = n.id and z.manager_id = p_manager)
     and exists (select 1 from lineups w where w.matchday_id = src.id and w.manager_id = p_manager and w.athlete_id = p_drop);
  update lineups x set athlete_id = p_add
    from matchdays m
   where m.id = x.matchday_id and m.league_id = p_league and m.starts_on >= p_from
     and x.manager_id = p_manager and x.athlete_id = p_drop and p_add is not null
     and not exists (select 1 from lineups y where y.matchday_id = x.matchday_id and y.manager_id = x.manager_id and y.athlete_id = p_add);
$$;
