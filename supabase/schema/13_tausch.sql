-- =====================================================================
-- Tausch zwischen Managern
-- =====================================================================

-- Freie Kaderplätze: _open_slots (03_hilfsfunktionen.sql); der frühere Doppelgänger entfällt
drop function if exists _open_roster_slots(uuid);

-- Wer mehr bekommt, als er abgibt, nennt die Sportler, die er dafür entlässt: der Anbieter schon beim Angebot als
-- Kandidaten in Reihenfolge (from_drop_options), der Empfänger bei der Annahme (to_drop). Beim Zustandekommen entlässt der
-- Anbieter nur so viele, wie sein Kader dann über die Größe käme (from_drop = tatsächlich entlassen); Kandidaten, die
-- inzwischen nicht mehr im Kader sind, werden übersprungen. Reicht es nicht, platzt der Tausch – nichts bleibt hängen.
alter table trades add column if not exists from_drop_options text[];
update trades set from_drop_options = from_drop, from_drop = '{}' where status = 'proposed' and from_drop_options is null;

-- Prüft Fahrer, die ein Manager im Tausch zusätzlich entlässt: im Kader, nicht Teil des Tauschs,
-- nicht schon in einem offenen Waiver-Antrag zur Abgabe vorgesehen
create or replace function _check_trade_drops(p_manager uuid, p_drop text[], p_trade_riders text[], p_needed int) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(array_length(p_drop, 1), 0) <> p_needed then
    raise exception 'Bitte genau % % zum Entlassen auswählen, damit der Kader nicht zu groß wird.', p_needed, _word('many');
  end if;
  if p_needed = 0 then return; end if;
  if (select count(distinct x) from unnest(p_drop) x) <> p_needed or p_drop && p_trade_riders then
    raise exception 'Zu entlassende % dürfen nicht Teil des Tauschs sein.', _word('many');
  end if;
  if (select count(*) from roster_entries where manager_id = p_manager and released_on is null and athlete_id = any (p_drop)) <> p_needed then
    raise exception 'Zu entlassende % müssen im eigenen Kader stehen.', _word('many');
  end if;
  if exists (select 1 from waiver_claims where manager_id = p_manager and status = 'pending' and drop_athlete = any (p_drop)) then
    raise exception 'Ein % ist schon in einem offenen %-Antrag zur Abgabe vorgesehen.', _word('one'), _word('waiver');
  end if;
end $$;

-- Tausche werden mit der Annahme sofort ausgeführt; die Sportler zählen ab dem nächsten Spieltag für das neue Team
-- (wie in der freien Phase). Der Admin kann 24 Stunden lang rückgängig machen.
alter table trades add column if not exists effective_on date;   -- ab diesem Tag zählt der neue Kader

-- Ab wann ein sofort ausgeführter Tausch zählt: Start des nächsten Spieltags, dessen Stichtag noch kommt; gibt es
-- keinen (Saisonende, noch nicht angelegt), der Tag nach dem letzten Spieltag – nie mitten in einem laufenden Spieltag
create or replace function _trade_effective(p_league uuid) returns date
language sql stable security definer set search_path = public as $$
  select coalesce((select starts_on from matchdays where league_id = p_league and deadline > now()
                    order by deadline limit 1),
                  greatest(current_date, (select max(ends_on) + 1 from matchdays where league_id = p_league)));
$$;

-- Zugehörigkeit zum Tag p_on beenden; erst ab p_on geholt → Eintrag ganz entfernen. Aus künftigen Aufstellungen streichen.
create or replace function _trade_release(p_league uuid, p_manager uuid, p_athlete text, p_on date) returns void
language plpgsql security definer set search_path = public as $$
declare e roster_entries;
begin
  select * into e from roster_entries where manager_id = p_manager and athlete_id = p_athlete and released_on is null;
  if e.acquired_on >= p_on then
    delete from roster_entries where id = e.id;
  else
    update roster_entries set released_on = p_on, released_at = now() where id = e.id;
  end if;
  perform _lineup_swap(p_league, p_manager, p_athlete, null, p_on);
end $$;

-- Sportler ab p_on in den Kader: eigene, zum selben Tag beendete Zugehörigkeit fortsetzen, sonst neu eintragen
create or replace function _trade_acquire(p_league uuid, p_manager uuid, p_athlete text, p_on date) returns void
language plpgsql security definer set search_path = public as $$
begin
  update roster_entries set released_on = null, released_at = null
   where id = (select id from roster_entries where manager_id = p_manager and athlete_id = p_athlete and released_on = p_on
                order by id desc limit 1);
  if not found then
    insert into roster_entries (league_id, manager_id, athlete_id, source, acquired_on) values (p_league, p_manager, p_athlete, 'trade', p_on);
  end if;
end $$;

-- Wen der Anbieter beim Zustandekommen entlässt: nur so viele Kandidaten (in seiner Reihenfolge, noch im Kader), wie sein
-- Kader jetzt über die Größe käme
create or replace function _trade_from_drops(t trades) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(x order by i), '{}') from (
    select c.x, c.i from unnest(coalesce(t.from_drop_options, t.from_drop)) with ordinality c(x, i)
     where not (c.x = any (t.give_athletes))
       and exists (select 1 from roster_entries re where re.manager_id = t.from_manager and re.athlete_id = c.x and re.released_on is null)
     order by c.i
     limit greatest(cardinality(t.take_athletes) - cardinality(t.give_athletes) - _open_slots(t.from_manager), 0)) k;
$$;

-- Warum ein Tausch (jetzt) nicht möglich ist, sonst null. Eine Regel für die Ausführung und für offene Angebote
-- (_check_offers); die Entlassungen des Empfängers wählt dieser erst bei der Annahme.
create or replace function _trade_problem(t trades) returns text
language plpgsql stable security definer set search_path = public as $$
declare v_drop text[];
begin
  if (select count(*) from roster_entries where manager_id = t.from_manager and released_on is null
        and athlete_id = any (t.give_athletes)) <> cardinality(t.give_athletes)
     or (select count(*) from roster_entries where manager_id = t.to_manager and released_on is null
        and athlete_id = any (t.take_athletes || t.to_drop)) <> cardinality(t.take_athletes || t.to_drop) then
    return _word('one') || ' aus diesem Tausch nicht mehr im Kader';
  end if;
  v_drop := _trade_from_drops(t);
  if cardinality(v_drop) < greatest(cardinality(t.take_athletes) - cardinality(t.give_athletes) - _open_slots(t.from_manager), 0) then
    return 'zu wenige ' || _word('many') || ' zum Entlassen bei ' || (select team_name from managers where id = t.from_manager);
  end if;
  if not _team_limit_ok_set(t.from_manager, t.take_athletes, t.give_athletes || v_drop) then
    return 'Grenze pro ' || _word('team') || ' bei ' || (select team_name from managers where id = t.from_manager);
  end if;
  return null;
end $$;

-- Tausch ausführen. Liefert den Grund, falls er nicht (mehr) möglich ist (dann ändert sich nichts), sonst null.
-- Danach werden hinfällige Angebote und Anträge beendet (_check_offers).
drop function if exists _execute_trade(uuid);
create or replace function _execute_trade(p_trade uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t trades; v_on date; r text; v_drop text[]; v_why text;
begin
  select * into t from trades where id = p_trade;
  v_why := _trade_problem(t);
  if v_why is not null then return v_why; end if;
  v_drop := _trade_from_drops(t);
  v_on := _trade_effective(t.league_id);
  foreach r in array v_drop loop perform _trade_release(t.league_id, t.from_manager, r, v_on); end loop;
  foreach r in array t.to_drop loop perform _trade_release(t.league_id, t.to_manager, r, v_on); end loop;
  foreach r in array t.give_athletes loop
    perform _trade_release(t.league_id, t.from_manager, r, v_on);
    perform _trade_acquire(t.league_id, t.to_manager, r, v_on);
  end loop;
  foreach r in array t.take_athletes loop
    perform _trade_release(t.league_id, t.to_manager, r, v_on);
    perform _trade_acquire(t.league_id, t.from_manager, r, v_on);
  end loop;
  update trades set status = 'done', accepted_at = now(), done_at = now(), effective_on = v_on, from_drop = v_drop where id = p_trade;
  perform _check_offers(t.league_id);
  return null;
end $$;

-- Offene Tauschangebote und Anträge, die durch eine andere Kaderänderung unmöglich geworden sind, sofort beenden – mit
-- Push an die Betroffenen. Unbeantwortete Tauschangebote verfallen nach 14 Tagen. Aufgerufen nach jeder Kaderänderung
-- und vom Zeitplaner (p_league null = alle Ligen; z. B. Karriereende eines gewünschten Sportlers).
create or replace function _check_offers(p_league uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare t trades; c waiver_claims; l leagues; v_why text; n int := 0;
begin
  for t in select * from trades where status = 'proposed' and (p_league is null or league_id = p_league)
             order by created_at for update skip locked loop
    if t.created_at < now() - interval '14 days' then
      update trades set status = 'failed', note = 'nach 14 Tagen ohne Antwort verfallen', done_at = now() where id = t.id;
      perform _notify(m.id, '⌛ Tauschangebot verfallen', 'Das Angebot von '
          || (select team_name from managers where id = t.from_manager) || ' an '
          || (select team_name from managers where id = t.to_manager) || ' wurde 14 Tage nicht beantwortet und ist verfallen.',
          '#/league/' || t.league_id || '/team')
        from managers m where m.id in (t.from_manager, t.to_manager);
      n := n + 1;
      continue;
    end if;
    v_why := _trade_problem(t);
    if v_why is null then continue; end if;
    update trades set status = 'failed', note = v_why, done_at = now() where id = t.id;
    perform _notify(m.id, '⚠️ Tauschangebot geplatzt', 'Das Angebot zwischen '
        || (select team_name from managers where id = t.from_manager) || ' und '
        || (select team_name from managers where id = t.to_manager) || ' ist hinfällig: ' || v_why || '.',
        '#/league/' || t.league_id || '/team')
      from managers m where m.id in (t.from_manager, t.to_manager);
    n := n + 1;
  end loop;
  for c in select w.* from waiver_claims w join leagues lg on lg.id = w.league_id
            where w.status = 'pending' and lg.status = 'active' and (p_league is null or w.league_id = p_league)
            order by w.created_at for update of w skip locked loop
    select * into l from leagues where id = c.league_id;
    v_why := _claim_valid(c, l, 'infinity');      -- 'infinity': gesperrte, aber freie Sportler sind bis zur Runde in Ordnung
    if v_why is null then continue; end if;
    update waiver_claims set status = 'lost', note = v_why, processed_at = now() where id = c.id;
    perform _notify(c.manager_id, '⚠️ ' || _word('waiver') || '-Antrag hinfällig', '+ ' || _rname(c.add_athlete)
        || coalesce(' für − ' || _rname(c.drop_athlete), '') || ': ' || v_why || '.', '#/league/' || c.league_id || '/waiver');
    n := n + 1;
  end loop;
  if n > 0 then perform _push_soon(); end if;
end $$;

drop function if exists propose_trade(uuid, uuid, text[], text[]);
create or replace function propose_trade(p_league uuid, p_to uuid, p_give text[], p_take text[], p_drop text[] default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_me uuid; v uuid; n_give int := coalesce(array_length(p_give, 1), 0); n_take int := coalesce(array_length(p_take, 1), 0);
begin
  v_me := _require_member(p_league);
  if (select status from leagues where id = p_league) <> 'active' then raise exception 'Tausch erst nach dem Draft.'; end if;
  if p_to = v_me or not exists (select 1 from managers where id = p_to and league_id = p_league) then
    raise exception 'Ungültiger Tauschpartner.';
  end if;
  if n_give = 0 or n_take = 0 then raise exception 'Beide Seiten müssen mindestens einen % abgeben.', _word('oneAcc'); end if;
  if (select count(*) from roster_entries where manager_id = v_me and released_on is null and athlete_id = any (p_give)) <> n_give
     or (select count(*) from roster_entries where manager_id = p_to and released_on is null and athlete_id = any (p_take)) <> n_take then
    raise exception 'Die % müssen in den jeweiligen Kadern stehen.', _word('many');
  end if;
  -- bekomme ich mehr Fahrer als ich abgebe, nenne ich so viele zum Entlassen – entlassen wird nur, wenn der Kader
  -- beim Zustandekommen sonst zu groß wäre
  perform _check_trade_drops(v_me, coalesce(p_drop, '{}'), p_give, greatest(n_take - n_give, 0));
  if not _team_limit_ok_set(v_me, p_take, p_give || coalesce(p_drop, '{}')) then
    raise exception 'Grenze pro % erreicht.', _word('team');
  end if;
  insert into trades (league_id, from_manager, to_manager, give_athletes, take_athletes, from_drop, from_drop_options)
  values (p_league, v_me, p_to, p_give, p_take, '{}', coalesce(p_drop, '{}')) returning id into v;
  perform _notify(p_to, '🔁 Neues Tauschangebot',
    (select team_name from managers where id = v_me) || ' bietet ' ||
    (select string_agg(_rname(x), ', ') from unnest(p_give) x) || ' für ' || (select string_agg(_rname(x), ', ') from unnest(p_take) x),
    '#/league/' || p_league || '/team');
  perform _push_soon();
  return v;
end $$;

drop function if exists respond_trade(uuid, boolean);
create or replace function respond_trade(p_trade uuid, p_accept boolean, p_drop text[] default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare t trades; v_why text;
begin
  select * into t from trades where id = p_trade for update;
  if not found or t.status <> 'proposed' then raise exception 'Kein offenes Angebot.'; end if;
  if t.to_manager <> my_manager(t.league_id) then raise exception 'Dieses Angebot ist nicht an dich.'; end if;
  if p_accept then
    -- bekomme ich mehr Fahrer als ich abgebe, entlasse ich die Differenz
    perform _check_trade_drops(t.to_manager, coalesce(p_drop, '{}'), t.take_athletes,
      greatest(cardinality(t.give_athletes) - cardinality(t.take_athletes) - _open_slots(t.to_manager), 0));
    if not _team_limit_ok_set(t.to_manager, t.give_athletes, t.take_athletes || coalesce(p_drop, '{}')) then
      raise exception 'Grenze pro % erreicht.', _word('team');
    end if;
  end if;
  if not p_accept then
    update trades set status = 'declined' where id = p_trade;
    perform _notify(t.from_manager, '❌ Tausch abgelehnt',
      (select team_name from managers where id = t.to_manager) || ' hat abgelehnt.', '#/league/' || t.league_id || '/team');
    perform _push_soon();
    return;
  end if;
  update trades set to_drop = coalesce(p_drop, '{}') where id = p_trade;
  v_why := _execute_trade(p_trade);
  if v_why is not null then
    update trades set status = 'failed', note = v_why, done_at = now() where id = p_trade;
    perform _notify(m.id, '⚠️ Tausch geplatzt', 'Der Tausch zwischen '
        || (select team_name from managers where id = t.from_manager) || ' und '
        || (select team_name from managers where id = t.to_manager) || ' wurde nicht ausgeführt: ' || v_why || '.',
        '#/league/' || t.league_id || '/team')
      from managers m where m.id in (t.from_manager, t.to_manager);
    perform _push_soon();
    return;
  end if;
  perform _notify(t.from_manager, '✅ Tausch angenommen',
    (select team_name from managers where id = t.to_manager) || ' hat zugestimmt – sofort ausgeführt. Neu im Kader: '
      || (select string_agg(_rname(x), ', ') from unnest(t.take_athletes) x) || ' (zählt ab '
      || to_char((select effective_on from trades where id = p_trade), 'DD.MM.') || ')',
    '#/league/' || t.league_id || '/team');
  perform _push_soon();
end $$;

create or replace function cancel_trade(p_trade uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t trades;
begin
  select * into t from trades where id = p_trade for update;
  if t.from_manager <> my_manager(t.league_id) then raise exception 'Nicht dein Angebot.'; end if;
  update trades set status = 'cancelled' where id = p_trade and status in ('proposed', 'accepted');
  if found then
    perform _notify(t.to_manager, '↩️ Tauschangebot zurückgezogen',
      (select team_name from managers where id = t.from_manager) || ' hat das Angebot zurückgezogen.', '#/league/' || t.league_id || '/team');
    perform _push_soon();
  end if;
end $$;

-- Veto des Admins (24 Stunden nach Zustimmung, längstens bis zum Stichtag des Spieltags, ab dem der Tausch zählt – danach
-- sind die Kader fest): ausgeführten Tausch rückgängig machen, solange alle Sportler noch dort sind
create or replace function veto_trade(p_trade uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t trades; r text;
begin
  select * into t from trades where id = p_trade for update;
  perform _require_admin(t.league_id);
  if t.status not in ('accepted', 'done') or now() > t.accepted_at + interval '24 hours' then
    raise exception 'Veto nur innerhalb von 24 Stunden nach Zustimmung.';
  end if;
  if exists (select 1 from matchdays where league_id = t.league_id and starts_on = t.effective_on and deadline <= now()) then
    raise exception 'Veto nur bis zum Stichtag des Spieltags, ab dem der Tausch zählt.';
  end if;
  if t.status = 'done' then
    if (select count(*) from roster_entries where manager_id = t.to_manager and released_on is null and athlete_id = any (t.give_athletes))
         <> array_length(t.give_athletes, 1)
       or (select count(*) from roster_entries where manager_id = t.from_manager and released_on is null and athlete_id = any (t.take_athletes))
         <> array_length(t.take_athletes, 1) then
      raise exception 'Rückgängig nicht mehr möglich: ein % wurde inzwischen weitergegeben.', _word('one');
    end if;
    foreach r in array t.give_athletes loop
      perform _trade_release(t.league_id, t.to_manager, r, t.effective_on);
      perform _trade_acquire(t.league_id, t.from_manager, r, t.effective_on);
    end loop;
    foreach r in array t.take_athletes loop
      perform _trade_release(t.league_id, t.from_manager, r, t.effective_on);
      perform _trade_acquire(t.league_id, t.to_manager, r, t.effective_on);
    end loop;
    -- Entlassene kommen zurück, sofern sie noch frei sind
    foreach r in array t.from_drop loop
      if not exists (select 1 from roster_entries where league_id = t.league_id and athlete_id = r and released_on is null) then
        perform _trade_acquire(t.league_id, t.from_manager, r, t.effective_on);
      end if;
    end loop;
    foreach r in array t.to_drop loop
      if not exists (select 1 from roster_entries where league_id = t.league_id and athlete_id = r and released_on is null) then
        perform _trade_acquire(t.league_id, t.to_manager, r, t.effective_on);
      end if;
    end loop;
  end if;
  update trades set status = 'vetoed' where id = p_trade;
  perform _log(t.league_id, 'veto_trade', jsonb_build_object('trade', p_trade));
  perform _notify(m.id, '🚫 Tausch rückgängig', 'Der Liga-Admin hat den Tausch zwischen '
      || (select team_name from managers where id = t.from_manager) || ' und '
      || (select team_name from managers where id = t.to_manager) || ' per Veto rückgängig gemacht.', '#/league/' || t.league_id || '/team')
    from managers m where m.id in (t.from_manager, t.to_manager);
  perform _check_offers(t.league_id);
  perform _push_soon();
end $$;

-- Früher angenommene, noch nicht ausgeführte Tausche (vor der Umstellung auf sofortige Ausführung) zum Stichtag ausführen
create or replace function _process_trades(p_md uuid) returns void
language plpgsql security definer set search_path = public as $$
declare md matchdays; t trades; r text;
begin
  select * into md from matchdays where id = p_md;
  for t in select * from trades where league_id = md.league_id and status = 'accepted'
                                  and accepted_at + interval '24 hours' <= md.deadline order by accepted_at loop
    if (select count(*) from roster_entries where manager_id = t.from_manager and released_on is null
          and athlete_id = any (t.give_athletes || t.from_drop)) <> coalesce(array_length(t.give_athletes || t.from_drop, 1), 0)
       or (select count(*) from roster_entries where manager_id = t.to_manager and released_on is null
          and athlete_id = any (t.take_athletes || t.to_drop)) <> coalesce(array_length(t.take_athletes || t.to_drop, 1), 0) then
      update trades set status = 'failed', note = _word('one') || ' nicht mehr im Kader', done_at = now() where id = t.id;
      perform _notify(m.id, '⚠️ Tausch geplatzt', 'Der Tausch zwischen '
          || (select team_name from managers where id = t.from_manager) || ' und '
          || (select team_name from managers where id = t.to_manager) || ' wurde nicht ausgeführt: ' || _word('one') || ' nicht mehr im Kader.',
          '#/league/' || md.league_id || '/team')
        from managers m where m.id in (t.from_manager, t.to_manager);
      continue;
    end if;
    -- zusätzlich entlassene Fahrer werden frei
    foreach r in array t.from_drop loop perform _release(md.league_id, t.from_manager, r, md.starts_on); end loop;
    foreach r in array t.to_drop loop perform _release(md.league_id, t.to_manager, r, md.starts_on); end loop;
    foreach r in array t.give_athletes loop
      perform _release(md.league_id, t.from_manager, r, md.starts_on);
      insert into roster_entries (league_id, manager_id, athlete_id, source, acquired_on) values (md.league_id, t.to_manager, r, 'trade', md.starts_on);
    end loop;
    foreach r in array t.take_athletes loop
      perform _release(md.league_id, t.to_manager, r, md.starts_on);
      insert into roster_entries (league_id, manager_id, athlete_id, source, acquired_on) values (md.league_id, t.from_manager, r, 'trade', md.starts_on);
    end loop;
    update trades set status = 'done', done_at = now() where id = t.id;
    perform _notify(t.from_manager, '✅ Tausch ausgeführt', 'Neu im Kader: ' || (select string_agg(_rname(x), ', ') from unnest(t.take_athletes) x) || ' · abgegeben: ' || (select string_agg(_rname(x), ', ') from unnest(t.give_athletes) x),
      '#/league/' || md.league_id || '/team');
    perform _notify(t.to_manager, '✅ Tausch ausgeführt', 'Neu im Kader: ' || (select string_agg(_rname(x), ', ') from unnest(t.give_athletes) x) || ' · abgegeben: ' || (select string_agg(_rname(x), ', ') from unnest(t.take_athletes) x),
      '#/league/' || md.league_id || '/team');
  end loop;
end $$;
