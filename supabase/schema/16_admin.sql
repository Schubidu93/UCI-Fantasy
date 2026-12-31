-- =====================================================================
-- Admin-Werkzeuge
-- =====================================================================

create or replace function admin_set_override(p_league uuid, p_matchday uuid, p_manager uuid, p_rider text,
                                              p_points numeric, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin(p_league);
  if coalesce(trim(p_reason), '') = '' then raise exception 'Bitte einen Grund angeben.'; end if;
  if p_points is null then
    delete from point_overrides where matchday_id = p_matchday and manager_id = p_manager and athlete_id = p_rider;
  else
    insert into point_overrides (league_id, matchday_id, manager_id, athlete_id, points, reason, created_by)
    values (p_league, p_matchday, p_manager, p_rider, p_points, p_reason, auth.uid())
    on conflict (matchday_id, manager_id, athlete_id)
    do update set points = excluded.points, reason = excluded.reason, created_by = excluded.created_by, created_at = now();
  end if;
  perform _log(p_league, 'override', jsonb_build_object('matchday', p_matchday, 'manager', p_manager,
               'rider', p_rider, 'points', p_points, 'reason', p_reason));
end $$;

-- Kader korrigieren (sofort wirksam, wird protokolliert)
create or replace function admin_roster_fix(p_league uuid, p_manager uuid, p_add text, p_drop text,
                                            p_price int default 0, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin(p_league);
  if p_drop is not null and not _release(p_league, p_manager, p_drop, current_date) then
    raise exception '% % ist nicht im Kader.', _word('one'), p_drop;
  end if;
  if p_add is not null then
    if not _athlete_free(p_league, p_add, 'infinity') then raise exception '% % ist nicht frei.', _word('one'), p_add; end if;
    if _open_slots(p_manager) <= 0 then raise exception 'Der Kader ist voll.'; end if;
    insert into roster_entries (league_id, manager_id, athlete_id, price, source, acquired_on)
    values (p_league, p_manager, p_add, coalesce(p_price, 0), 'admin', current_date);
  end if;
  perform _lineup_swap(p_league, p_manager, p_drop, p_add, current_date);
  perform _log(p_league, 'roster_fix', jsonb_build_object('manager', p_manager, 'add', p_add, 'drop', p_drop, 'reason', p_reason));
  perform _check_offers(p_league);
end $$;

-- Karriereende/Sperre: Grund, Ende der Sperre und Quelle (Link) stehen im Profil; der Manager kann den Sportler sofort ersetzen
alter table athletes add column if not exists inactive_reason text;   -- 'suspended' | 'provisional' | 'retired'
alter table athletes add column if not exists inactive_until date;    -- Sperre bis (nur Anzeige)
alter table athletes add column if not exists inactive_url text;      -- Quelle, z. B. Meldung der Athletics Integrity Unit

drop function if exists admin_mark_inactive(uuid, text, boolean);
create or replace function admin_mark_inactive(p_league uuid, p_rider text, p_inactive boolean, p_reason text default null,
                                               p_until date default null, p_url text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin(p_league);
  if p_inactive and coalesce(p_reason, '') not in ('suspended', 'provisional', 'retired') then
    raise exception 'Bitte angeben: Sperre, vorläufige Sperre oder Karriereende.';
  end if;
  if p_url is not null and (p_url !~ '^https://[^\s]+$' or length(p_url) > 300) then
    raise exception 'Die Quelle muss ein Link sein, der mit https:// beginnt.';
  end if;
  update athletes set inactive = p_inactive,
         inactive_reason = case when p_inactive then p_reason end,
         inactive_until = case when p_inactive and p_reason <> 'retired' then p_until end,
         inactive_url = case when p_inactive then nullif(p_url, '') end
   where id = p_rider;
  if not found then raise exception '% nicht gefunden.', _word('one'); end if;
  perform _log(p_league, 'mark_inactive', jsonb_build_object('rider', p_rider, 'inactive', p_inactive, 'reason', p_reason));
end $$;
