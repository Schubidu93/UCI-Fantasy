-- =====================================================================
-- Spieltage
-- =====================================================================

-- Standard-Stichtag (Kader und Aufstellung fest):
--   nur Waiver:          Vortag des Spieltags, 20:00 Uhr
--   Waiver + frei:       Spieltagstart, 00:00 Uhr
create or replace function _default_deadline(p_league uuid, p_start date) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when (select transfer_mode from leagues where id = p_league) = 'waiver_free'
              then p_start::timestamp at time zone 'Europe/Berlin'
              else (p_start - 1 + time '20:00')::timestamp at time zone 'Europe/Berlin' end;
$$;

-- Standard-Waiver-Auswertung im zweiteiligen Modus: Ende des 7. Tags vor Start (0:00 Uhr des 6. Tags vor Start).
-- Ist der vorige Spieltag kürzer als 14 Tage: nach der Hälfte seiner Dauer. Nie vor dem vorigen Stichtag.
create or replace function _default_waiver_deadline(p_league uuid, p_start date, p_except uuid default null) returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare prev matchdays; v timestamptz; v_lock timestamptz := _default_deadline(p_league, p_start);
begin
  if (select transfer_mode from leagues where id = p_league) <> 'waiver_free' then return null; end if;
  select * into prev from matchdays where league_id = p_league and starts_on < p_start
     and id is distinct from p_except order by starts_on desc limit 1;
  if found and prev.ends_on - prev.starts_on + 1 < 14 then
    v := (prev.starts_on + (prev.ends_on - prev.starts_on + 1) / 2 + 1)::timestamp at time zone 'Europe/Berlin';
  else
    v := (p_start - 6)::timestamp at time zone 'Europe/Berlin';
  end if;
  if prev.id is not null and v <= prev.deadline then
    v := (((prev.deadline + (v_lock - prev.deadline) / 2) at time zone 'Europe/Berlin')::date + 1)
         ::timestamp at time zone 'Europe/Berlin';
    if v <= prev.deadline or v >= v_lock then v := prev.deadline + (v_lock - prev.deadline) / 2; end if;
  end if;
  return least(v, v_lock);
end $$;

-- Fristen nie vor dem Draft (Kader gibt es erst danach): liegt die Waiver-Runde oder der Stichtag eines offenen Spieltags
-- vor p_after (ohne Angabe: geplanter Draft bzw. jetzt, solange die Liga noch nicht läuft), rücken sie nach –
-- Waiver-Runde einen Tag nach dem Draft, Stichtag einen Tag danach (ohne freie Phase: Stichtag einen Tag nach dem Draft).
-- Folgende Spieltage rücken in derselben Reihenfolge nach, solange sie davon betroffen sind. Liefert die Zahl der Spieltage.
-- Nachgerückte Frist auf eine glatte Zeit: nächste Mitternacht (deutsche Zeit) – die App zeigt sie als „bis <Vortag>“ ohne
-- Uhrzeit; sonst stünde dort die Minute des Draft-Endes (z. B. 13:58 Uhr)
create or replace function _clean_deadline(t timestamptz) returns timestamptz
language sql immutable set search_path = public as $$
  select case when t is null or (t at time zone 'Europe/Berlin')::time = time '00:00' then t
              else ((t at time zone 'Europe/Berlin')::date + 1)::timestamp at time zone 'Europe/Berlin' end $$;

create or replace function _fit_deadlines(p_league uuid, p_after timestamptz default null) returns int
language plpgsql security definer set search_path = public as $$
declare l leagues; md matchdays; f timestamptz; v_wd timestamptz; v_dl timestamptz; n int := 0;
begin
  select * into l from leagues where id = p_league;
  f := coalesce(p_after, case when l.status in ('setup', 'drafting') then greatest(now(), coalesce(l.draft_at, now())) end);
  if f is null then return 0; end if;
  -- vor dem Draft-Ende auch schon gelaufene Wechsel-Runden (ohne Kader gab es nichts zu entscheiden; Zurücksetzen löscht Anträge)
  for md in select * from matchdays where league_id = p_league and not locked
               and (not waivers_done or l.status in ('setup', 'drafting')) order by starts_on for update loop
    if l.transfer_mode = 'waiver_free' and coalesce(md.waiver_deadline, md.deadline) < f + interval '1 day' then
      v_wd := _clean_deadline(f + interval '1 day');
      v_dl := greatest(md.deadline, v_wd + interval '1 day');
    elsif l.transfer_mode <> 'waiver_free' and md.deadline < f + interval '1 day' then
      v_wd := null;
      v_dl := _clean_deadline(f + interval '1 day');
    else
      exit;                                     -- dieser und alle späteren Spieltage liegen weit genug hinten
    end if;
    update matchdays set waiver_deadline = v_wd, deadline = v_dl, waivers_done = false where id = md.id;
    n := n + 1;
    f := v_dl;
  end loop;
  return n;
end $$;

-- einmalig: schon nachgerückte Fristen mit krummer Uhrzeit (Minute des Draft-Endes) glätten – Stichtag auf die Mitternacht davor,
-- solange sie noch mindestens 12 Stunden entfernt ist (so endet die Phase vor dem Spieltagstart), sonst auf die danach
update matchdays m set deadline = case when _clean_deadline(m.deadline) = m.deadline then m.deadline
                                       when _clean_deadline(m.deadline) - interval '1 day' > greatest(now() + interval '12 hours', coalesce(m.waiver_deadline, now()))
                                       then _clean_deadline(m.deadline) - interval '1 day' else _clean_deadline(m.deadline) end,
       waiver_deadline = case when m.waivers_done then m.waiver_deadline else _clean_deadline(m.waiver_deadline) end
 where not m.locked and m.deadline > now()
   and (extract(minute from m.deadline) <> 0 or extract(second from m.deadline) <> 0
        or (not m.waivers_done and (extract(minute from m.waiver_deadline) <> 0 or extract(second from m.waiver_deadline) <> 0)));

-- alte Signatur ohne Waiver-Frist entfernen (sonst ist der Aufruf mehrdeutig)
drop function if exists upsert_matchday(uuid, uuid, text, date, date, timestamptz);
create or replace function upsert_matchday(p_league uuid, p_id uuid, p_name text, p_start date, p_end date,
                                           p_deadline timestamptz default null, p_waiver_deadline timestamptz default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid; m matchdays; v_deadline timestamptz; v_wd timestamptz;
begin
  perform _require_admin(p_league);
  v_deadline := coalesce(p_deadline, _default_deadline(p_league, p_start));
  v_wd := coalesce(p_waiver_deadline, _default_waiver_deadline(p_league, p_start, p_id));
  if v_wd > v_deadline then raise exception 'Die %-Auswertung muss vor dem Stichtag liegen.', _word('waiver'); end if;
  if p_end < p_start then raise exception 'Das Enddatum liegt vor dem Startdatum.'; end if;
  if p_id is null then
    insert into matchdays (league_id, name, starts_on, ends_on, deadline, waiver_deadline)
    values (p_league, p_name, p_start, p_end, v_deadline, v_wd) returning id into v;
  else
    select * into m from matchdays where id = p_id and league_id = p_league;
    if not found then raise exception 'Spieltag nicht gefunden.'; end if;
    if m.waivers_done or coalesce(m.waiver_deadline, m.deadline) <= now() then
      raise exception 'Laufende und abgeschlossene Spieltage sind gesperrt.';
    end if;
    update matchdays set name = p_name, starts_on = p_start, ends_on = p_end, deadline = v_deadline, waiver_deadline = v_wd
     where id = p_id;
    v := p_id;
  end if;
  perform _fit_deadlines(p_league);              -- vor dem Draft: Fristen nicht vor den Draft legen
  return v;
exception when exclusion_violation then
  raise exception 'Spieltage dürfen sich nicht überlappen.';
end $$;

create or replace function delete_matchday(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m matchdays;
begin
  select * into m from matchdays where id = p_id;
  if not found then raise exception 'Spieltag nicht gefunden.'; end if;
  perform _require_admin(m.league_id);
  if m.waivers_done or coalesce(m.waiver_deadline, m.deadline) <= now() then
    raise exception 'Laufende und abgeschlossene Spieltage sind gesperrt.';
  end if;
  delete from matchdays where id = p_id;
end $$;
