-- =====================================================================
-- Hilfsfunktionen
-- =====================================================================

-- Passt das Geschlecht des Sportlers zur Wertung der Liga (men, women, mixed)?
create or replace function _gender_ok(p_league_gender text, p_rider_gender text) returns boolean
language sql immutable as $$
  select p_league_gender = 'mixed' or p_league_gender = p_rider_gender;
$$;

create or replace function is_member(p_league uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from managers where league_id = p_league and user_id = auth.uid());
$$;

create or replace function is_admin(p_league uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from leagues where id = p_league and admin_user = auth.uid());
$$;

create or replace function my_manager(p_league uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from managers where league_id = p_league and user_id = auth.uid();
$$;

create or replace function server_now() returns timestamptz
language sql stable as $$ select now(); $$;

create or replace function _is_service() returns boolean
language sql stable as $$
  select coalesce(auth.role(), '') = 'service_role' or session_user in ('postgres', 'supabase_admin');
$$;

create or replace function _require_member(p_league uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v uuid;
begin
  v := my_manager(p_league);
  if v is null then raise exception 'Du bist kein Mitglied dieser Liga.'; end if;
  return v;
end $$;

create or replace function _require_admin(p_league uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin(p_league) then raise exception 'Nur der Liga-Admin darf das.'; end if;
end $$;

-- Benachrichtigung an den Nutzer hinter einem Manager (Platzhalter ohne Konto werden übersprungen)
create or replace function _notify(p_manager uuid, p_title text, p_body text, p_url text) returns void
language sql security definer set search_path = public as $$
  insert into notifications (user_id, title, body, url, league_id)
  select user_id, p_title, p_body, p_url, league_id from managers where id = p_manager and user_id is not null;
$$;

-- Jede Nachricht steht auch in der App (Glocke, je Liga: aus dem Ziel „#/league/<id>/…“);
-- ohne eingeschaltete Push-Nachrichten gilt sie gleich als verschickt
create or replace function _notification_league(p_url text) returns uuid
language sql immutable as $$ select (substring(p_url from '^#/league/([0-9a-f-]{36})'))::uuid $$;
update notifications n set league_id = _notification_league(n.url)
 where n.league_id is null and exists (select 1 from leagues l where l.id = _notification_league(n.url));

create or replace function _notification_presend() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.league_id is null then
    new.league_id := (select id from leagues where id = _notification_league(new.url));
  end if;
  if new.sent_at is null and not exists (select 1 from push_subscriptions s where s.user_id = new.user_id) then
    new.sent_at := now();
  end if;
  return new;
end $$;
drop trigger if exists notification_presend on notifications;
create trigger notification_presend before insert on notifications for each row execute function _notification_presend();

-- Glocke: eigene Mitteilungen einer Liga als gelesen markieren
drop function if exists mark_notifications_read();
create or replace function mark_notifications_read(p_league uuid) returns void
language sql security definer set search_path = public as $$
  update notifications set read_at = now() where user_id = auth.uid() and league_id = p_league and read_at is null;
$$;

-- Nachrichten sofort verschicken (statt beim nächsten Zeitplaner-Lauf in bis zu 15 Minuten)
create or replace function _push_soon() returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from notifications where sent_at is null) then
    begin
      perform dispatch_workflow('push.yml');
    exception when others then null;    -- ohne Token: Versand beim nächsten Zeitplaner-Lauf
    end;
  end if;
end $$;

-- Neuer Mitspieler: Mitteilung an den Liga-Admin (nicht, wenn der Admin selbst beitritt)
create or replace function _notify_admin_join(p_manager uuid, p_claimed boolean) returns void
language plpgsql security definer set search_path = public as $$
declare m managers; l leagues; v_admin uuid; v_nl boolean; v_n int;
begin
  select * into m from managers where id = p_manager;
  select * into l from leagues where id = m.league_id;
  if m.user_id is not distinct from l.admin_user then return; end if;
  select id into v_admin from managers where league_id = l.id and user_id = l.admin_user;
  if v_admin is null then return; end if;
  v_nl := _league_lang(l.id) = 'nl';
  select count(*) into v_n from managers where league_id = l.id and user_id is not null;
  perform _notify(v_admin, case when v_nl then '👋 Nieuwe deelnemer' else '👋 Neuer Mitspieler' end,
    case when p_claimed and v_nl then m.team_name || ' heeft een vrije plek in ' || l.name || ' overgenomen.'
         when p_claimed then m.team_name || ' hat einen freien Platz in ' || l.name || ' übernommen.'
         when v_nl then m.team_name || ' doet mee in ' || l.name || ' (' || v_n || ' van ' || l.max_managers || ' plaatsen).'
         else m.team_name || ' ist ' || l.name || ' beigetreten (' || v_n || ' von ' || l.max_managers || ' Plätzen).' end,
    '#/league/' || l.id || '/admin');
end $$;

-- Mitspieler verlässt die Liga selbst: Mitteilung an den Liga-Admin
create or replace function _notify_admin_leave(p_league uuid, p_team text) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; v_admin uuid; v_nl boolean;
begin
  select * into l from leagues where id = p_league;
  select id into v_admin from managers where league_id = l.id and user_id = l.admin_user;
  if v_admin is null then return; end if;
  v_nl := _league_lang(l.id) = 'nl';
  perform _notify(v_admin, case when v_nl then '🚪 Deelnemer vertrokken' else '🚪 Mitspieler weg' end,
    case when v_nl then p_team || ' heeft ' || l.name || ' verlaten.' else p_team || ' hat ' || l.name || ' verlassen.' end
    || case when l.status = 'setup' then ''
            when v_nl then ' De selectie blijft; een opvolger kan de plek via de uitnodigingslink overnemen.'
            else ' Der Kader bleibt; ein Nachfolger kann den Platz per Einladungslink übernehmen.' end,
    '#/league/' || l.id || '/admin');
end $$;

-- „Du bist dran“ im Draft: sofort senden (Ablauf direkt anstoßen), verfällt mit der Pick-Uhr
create or replace function _notify_turn(p_league uuid, p_manager uuid, p_prev uuid, p_text text, p_expires timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_manager is null or p_manager is not distinct from p_prev then return; end if;   -- gleicher Manager wie eben
  insert into notifications (user_id, title, body, url, expires_at)
  select m.user_id, '⏰ Du bist dran!', l.name || ': ' || p_text, '#/league/' || p_league || '/draft', p_expires
    from managers m join leagues l on l.id = m.league_id
   where m.id = p_manager and m.user_id is not null
     and exists (select 1 from push_subscriptions s where s.user_id = m.user_id);
  if found then
    begin
      perform dispatch_workflow('push.yml');
    exception when others then null;    -- ohne Token: Versand beim nächsten Zeitplaner-Lauf
    end;
  end if;
end $$;

create or replace function _rname(p_slug text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select name from athletes where id = p_slug), p_slug);
$$;

create or replace function vapid_public_key() returns text
language sql stable security definer set search_path = public as $$
  select value from app_config where key = 'vapid_public';
$$;

create or replace function save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Bitte zuerst anmelden.'; end if;
  insert into push_subscriptions (endpoint, user_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;

create or replace function delete_push_subscription(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

create or replace function _log(p_league uuid, p_action text, p_details jsonb) returns void
language sql security definer set search_path = public as $$
  insert into admin_log (league_id, user_id, action, details) values (p_league, auth.uid(), p_action, p_details);
$$;

-- Freie Kaderplätze eines Managers
create or replace function _open_slots(p_manager uuid) returns int
language sql stable security definer set search_path = public as $$
  select l.roster_size - (select count(*) from roster_entries r where r.manager_id = m.id and r.released_on is null)::int
  from managers m join leagues l on l.id = m.league_id where m.id = p_manager;
$$;

-- Höchstgebot im Draft: Restbudget minus (offene Plätze − 1) × Mindestgebot
create or replace function _max_bid(p_manager uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when _open_slots(m.id) <= 0 then 0 else m.budget_left - (_open_slots(m.id) - 1) end
  from managers m where m.id = p_manager;
$$;

-- Bleibt der Manager mit diesen Zugängen (und ohne diese Abgänge) innerhalb der Grenze pro Profiteam?
create or replace function _team_limit_ok_set(p_manager uuid, p_add text[], p_remove text[] default '{}') returns boolean
language sql stable security definer set search_path = public as $$
  select l.max_per_team is null or not exists (
    select 1 from athletes a
     where a.id = any (p_add) and a.team is not null
       and (select count(*) from athletes x
             where x.team = a.team
               and (x.id = any (p_add)
                    or (x.id in (select re.athlete_id from roster_entries re where re.manager_id = m.id and re.released_on is null)
                        and not x.id = any (coalesce(p_remove, '{}'))))) > l.max_per_team)
  from managers m join leagues l on l.id = m.league_id where m.id = p_manager;
$$;

-- Würde der Manager mit diesem Fahrer (für p_without) die Grenze pro Profiteam überschreiten?
create or replace function _team_limit_ok(p_manager uuid, p_rider text, p_without text default null) returns boolean
language sql stable security definer set search_path = public as $$
  select _team_limit_ok_set(p_manager, array[p_rider], array_remove(array[p_without], null));
$$;

-- Ist ein Fahrer in der Liga frei (passt zur Liga, ohne Karriereende/Sperre, in keinem Kader)? Abgegebene Fahrer
-- sind gesperrt, wenn sie seit p_locked_since abgegeben wurden (= bis zum nächsten Stichtag).
create or replace function _athlete_free(p_league uuid, p_rider text, p_locked_since timestamptz) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from athletes r join leagues l on l.id = p_league
                 where r.id = p_rider and _gender_ok(l.gender, r.gender) and _eligible(l, r) and not r.inactive)
     and not exists (select 1 from roster_entries
                     where league_id = p_league and athlete_id = p_rider
                       and (released_on is null or released_at >= p_locked_since));
$$;

-- Saison begonnen: erster Stichtag vorbei (oder Saison beendet). Bis dahin hat nichts gezählt – Draft zurücksetzen
-- und Kader-Einstellungen (Größe, Positionen) bleiben möglich.
create or replace function _season_started(p_league uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from leagues where id = p_league and status = 'finished')
      or exists (select 1 from matchdays where league_id = p_league and (deadline <= now() or locked));
$$;

create or replace function _release(p_league uuid, p_manager uuid, p_rider text, p_on date) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update roster_entries set released_on = p_on, released_at = now()
   where league_id = p_league and manager_id = p_manager and athlete_id = p_rider and released_on is null;
  return found;
end $$;
