-- =====================================================================
-- Zeitplaner (pg_cron): startet die GitHub-Abläufe zu deutschen Uhrzeiten
-- Der GitHub-Schlüssel liegt verschlüsselt im Supabase Vault ("github_dispatch_token").
-- =====================================================================

do $$ begin
  create extension if not exists pg_net with schema extensions;
  create extension if not exists pg_cron;
exception when others then raise notice 'pg_net/pg_cron nicht verfügbar: %', sqlerrm;   -- z. B. lokale Testdatenbank
end $$;

create or replace function dispatch_workflow(p_file text, p_inputs jsonb default '{}') returns bigint
language plpgsql security definer set search_path = public, extensions as $$
declare v_token text; v_id bigint;
begin
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'github_dispatch_token';
  if v_token is null then
    raise warning 'Kein github_dispatch_token im Vault – Ablauf % nicht gestartet', p_file;
    return null;
  end if;
  select net.http_post(
    url := 'https://api.github.com/repos/' || _app('repo') || '/actions/workflows/' || p_file || '/dispatches',
    body := jsonb_build_object('ref', 'main', 'inputs', coalesce(p_inputs, '{}'::jsonb)),
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Accept', 'application/vnd.github+json',
                                  'X-GitHub-Api-Version', '2022-11-28', 'User-Agent', _app('slug') || '-scheduler',
                                  'Content-Type', 'application/json')) into v_id;
  return v_id;
end $$;

-- ---- Feedback ---------------------------------------------------------------------------
-- Nutzer schicken Text und Bilder; der Ablauf "Feedback senden" (feedback.yml) mailt sie an den Betreiber.
-- Bilder liegen nur bis zum Versand in der Datenbank.
create table if not exists feedback (
  id         bigint generated always as identity primary key,
  user_id    uuid references auth.users (id) on delete set null,
  user_email text,
  league_id  uuid references leagues (id) on delete set null,
  league_name text,
  team_name  text,
  page       text,
  device     text,
  message    text not null,
  attempts   int  not null default 0,
  sent_at    timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists feedback_images (
  id          bigint generated always as identity primary key,
  feedback_id bigint not null references feedback (id) on delete cascade,
  mime        text not null,
  data        bytea not null
);
alter table feedback enable row level security;
alter table feedback_images enable row level security;   -- nur der Service-Key liest (Versand)

-- p_images: [{"mime": "image/jpeg", "data": "<base64>"}, …] (höchstens 5, je höchstens 2 MB)
drop function if exists submit_feedback(text, uuid, text, text, jsonb);
create or replace function submit_feedback(p_message text, p_league uuid, p_page text, p_device text, p_images jsonb default '[]')
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare v_id bigint; v_img jsonb; v_data bytea;
begin
  if auth.uid() is null then raise exception 'Bitte zuerst anmelden.'; end if;
  if coalesce(btrim(p_message), '') = '' and jsonb_array_length(coalesce(p_images, '[]')) = 0 then
    raise exception 'Bitte schreib etwas oder hänge ein Bild an.';
  end if;
  if length(p_message) > 5000 then raise exception 'Der Text ist zu lang (max. 5000 Zeichen).'; end if;
  if jsonb_array_length(coalesce(p_images, '[]')) > 5 then raise exception 'Höchstens 5 Bilder.'; end if;
  if (select count(*) from feedback where user_id = auth.uid() and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Heute wurde schon sehr viel Feedback geschickt – bitte morgen wieder.';
  end if;
  insert into feedback (user_id, user_email, league_id, league_name, team_name, page, device, message)
  values (auth.uid(), (select email from auth.users where id = auth.uid()), p_league,
          (select name from leagues where id = p_league and is_member(id)),
          (select team_name from managers where league_id = p_league and user_id = auth.uid()),
          left(p_page, 200), left(p_device, 300), coalesce(btrim(p_message), ''))
  returning id into v_id;
  for v_img in select * from jsonb_array_elements(coalesce(p_images, '[]')) loop
    if coalesce(v_img->>'mime', '') not in ('image/jpeg', 'image/png', 'image/webp') then raise exception 'Nur Bilder (JPG, PNG).'; end if;
    v_data := decode(v_img->>'data', 'base64');
    if length(v_data) > 2 * 1024 * 1024 then raise exception 'Ein Bild ist zu groß (max. 2 MB).'; end if;
    insert into feedback_images (feedback_id, mime, data) values (v_id, v_img->>'mime', v_data);
  end loop;
  begin
    perform dispatch_workflow('feedback.yml');
  exception when others then null;    -- ohne Token: Versand beim nächsten Zeitplaner-Lauf
  end;
  return v_id;
end $$;

-- läuft alle 15 Minuten
-- Wochen-Zusammenfassung (montags): Punkte der letzten 7 Tage, Tabellenplatz, bester Fahrer – je Manager mit Push
-- Draft-Report: bestmögliche Punkte jedes Kaders im Vorjahr (ohne Einmal-Boni, siehe _projection_points) – je Spieltag (Zeitraum ein Jahr früher) die besten
-- x der y gedrafteten Fahrer (x = wertende Fahrer laut Einstellung, y = Kadergröße). Ergebnis wird zwischengespeichert.
create table if not exists draft_projection (
  league_id  uuid not null references leagues (id) on delete cascade,
  manager_id uuid not null references managers (id) on delete cascade,
  points     numeric not null,
  per_md     jsonb not null default '{}',
  signature  text not null,          -- Spieltage + Wertungsmodus; ändert sich etwas, wird neu gerechnet
  computed_at timestamptz not null default now(),
  primary key (league_id, manager_id)
);
alter table draft_projection enable row level security;
drop policy if exists draft_projection_read on draft_projection;
create policy draft_projection_read on draft_projection for select using (is_member(league_id));

create or replace function draft_projection(p_league uuid)
returns table (manager_id uuid, points numeric, per_md jsonb)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare l leagues; v_x int; v_sig text;
begin
  if not is_member(p_league) then raise exception 'Keine Berechtigung.'; end if;
  select * into l from leagues where id = p_league;
  v_x := case when l.scoring_mode = 'lineup' then coalesce(l.lineup_size, l.roster_size) else l.roster_size end;
  v_sig := 'v2|' || v_x || '|' || coalesce((select string_agg(starts_on || '-' || ends_on, ',' order by starts_on)
                                   from matchdays where league_id = p_league), 'jahr')
           || '|' || (select count(*) from draft_lots dl where dl.league_id = p_league and dl.manager_id is not null);
  if not exists (select 1 from draft_projection d where d.league_id = p_league and d.signature = v_sig) then
    delete from draft_projection d where d.league_id = p_league;
    insert into draft_projection (league_id, manager_id, points, per_md, signature)
    with team as (
      select distinct d.manager_id, d.athlete_id from draft_lots d where d.league_id = p_league and d.manager_id is not null),
    mds as (   -- Spieltage ein Jahr früher; ohne Spieltage: die ganze Vorsaison als ein Block
      select m.name, (m.starts_on - interval '1 year')::date s, (m.ends_on - interval '1 year')::date e
        from matchdays m where m.league_id = p_league
      union all
      select 'Vorjahr', make_date(extract(year from l.season_start)::int - 1, 1, 1), make_date(extract(year from l.season_start)::int - 1, 12, 31)
       where not exists (select 1 from matchdays where league_id = p_league)),
    rp as (
      select t.manager_id, md.name, t.athlete_id, sum(_projection_points(r)) p
        from team t cross join mds md
        join results r on r.athlete_id = t.athlete_id and r.result_date between md.s and md.e
       group by 1, 2, 3),
    best as (
      select rp.manager_id, rp.name, sum(rp.p) p from (
        select rp.*, row_number() over (partition by rp.manager_id, rp.name order by rp.p desc) rn from rp) rp
       where rn <= v_x group by 1, 2)
    select p_league, mg.id, coalesce(sum(b.p), 0), coalesce(jsonb_object_agg(b.name, round(b.p, _pts_digits())) filter (where b.name is not null), '{}'), v_sig
      from managers mg left join best b on b.manager_id = mg.id
     where mg.league_id = p_league group by mg.id;
  end if;
  return query select d.manager_id, d.points, d.per_md from draft_projection d where d.league_id = p_league;
end $$;

-- Draft-Report: Punkte je Athlet im Vorjahr wie in der Prognose (_projection_points, Sportart-Schicht)
create or replace function athlete_projection_points(p_gender text, p_year int)
returns table (athlete_id text, points numeric)
language sql stable security definer set search_path = public as $$
  select r.athlete_id, sum(_projection_points(r))
    from results r join athletes x on x.id = r.athlete_id
   where _gender_ok(p_gender, x.gender)
     and r.result_date >= make_date(p_year, 1, 1) and r.result_date <= make_date(p_year, 12, 31)
   group by r.athlete_id
   order by r.athlete_id;
$$;

create or replace function weekly_summary() returns int
language plpgsql security definer set search_path = public as $$
declare lg leagues; n int := 0; k int; v_nl boolean; v_next uuid;
begin
  for lg in select * from leagues where status = 'active' loop
    v_nl := _league_lang(lg.id) = 'nl';
    -- Duell-Modus: Gegner im laufenden bzw. nächsten Spieltag
    v_next := case when lg.table_mode = 'duel' then
      (select id from matchdays where league_id = lg.id and ends_on >= current_date order by starts_on, id limit 1) end;
    with week as (
      select s.manager_id, s.athlete_id, sum(s.points) pts
        from _score_rows(lg.id) s where s.result_date > current_date - 7 group by 1, 2),
    per_mgr as (
      select manager_id, sum(pts) total,
             (array_agg(athlete_id order by pts desc))[1] best_rider, max(pts) best_pts
        from week group by 1)
    insert into notifications (user_id, title, body, url)
    select m.user_id,
           case when v_nl then '📊 Jouw week: +' || _fmt_pts(p.total) || ' punten'
                else '📊 Deine Woche: +' || _fmt_pts(p.total) || ' Punkte' end,
           lg.name || case when v_nl then ': plaats ' else ': Platz ' end || t."position"
             || case when v_nl then ' van ' else ' von ' end || (select count(*) from managers where league_id = lg.id)
             || case when v_nl then coalesce(' · beste atleet ' || _rname(p.best_rider) || ' (+' || _fmt_pts(p.best_pts) || ')', ' · deze week geen punten')
                     else coalesce(' · bester ' || _word('one') || ' ' || _rname(p.best_rider) || ' (+' || _fmt_pts(p.best_pts) || ')', ' · diese Woche keine Punkte') end
             || coalesce((select case when v_nl then ' · volgende tegenstander: ' else ' · nächster Gegner: ' end || o.team_name
                            from _duel_pairs(lg.id) dp join managers o on o.id = dp.opponent_id
                           where dp.matchday_id = v_next and dp.manager_id = m.id), ''),
           '#/league/' || lg.id || '/home'
      from managers m
      join _league_table(lg.id) t on t.manager_id = m.id
      left join per_mgr p on p.manager_id = m.id
     where m.league_id = lg.id and m.user_id is not null
       -- nur während der Saison mit laufendem oder gerade beendetem Spieltag
       and exists (select 1 from matchdays md where md.league_id = lg.id
                     and md.starts_on <= current_date and md.ends_on >= current_date - 7);
    get diagnostics k = row_count;
    n := n + k;
  end loop;
  return n;
end $$;

-- ---- Übersicht: Liga-Ticker und Meister ------------------------------------------------------
-- Liga-Ticker (Übersicht): was in den letzten 30 Tagen passiert ist, als Daten – die Texte baut die App (übersetzbar).
-- trade: Tausch ausgeführt (manager gibt athletes, other gibt others) · pickup: freie Person geholt (Wechsel/Waiver, freie Phase)
-- matchday: Spieltagssieger mit Punkten · top: beste gezählte Einzelergebnisse der letzten 14 Tage
create or replace function league_ticker(p_league uuid)
returns table (at timestamptz, kind text, manager_id uuid, other_id uuid, athletes text[], others text[], points numeric, matchday_id uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_member(p_league) or _is_service()) then raise exception 'Keine Berechtigung.'; end if;
  return query
  with md as (select lp.matchday_id, lp.manager_id, sum(lp.points) p from _league_points(p_league) lp group by 1, 2),
  win as (select distinct on (md.matchday_id) md.matchday_id, md.manager_id, md.p from md order by md.matchday_id, md.p desc, md.manager_id)
  select t.done_at, 'trade', t.from_manager, t.to_manager, t.give_athletes, t.take_athletes, null::numeric, null::uuid
    from trades t where t.league_id = p_league and t.status = 'done' and t.done_at > now() - interval '30 days'
  union all
  select r.acquired_at, 'pickup', r.manager_id, null, array[r.athlete_id], null, null, null
    from roster_entries r where r.league_id = p_league and r.source in ('waiver', 'free') and r.acquired_at > now() - interval '30 days'
  union all
  select (m.ends_on + 1)::timestamptz, 'matchday', w.manager_id, null, null, null, w.p, m.id
    from win w join matchdays m on m.id = w.matchday_id
   where m.ends_on < current_date and m.ends_on >= current_date - 30 and w.p > 0
  union all
  select * from (
    select s.result_date::timestamptz, 'top', s.manager_id, null::uuid, array[s.athlete_id], null::text[], s.points, s.matchday_id
      from _score_rows(p_league) s where s.result_date > current_date - 14 and s.points > 0
     order by s.points desc limit 3) x;
end $$;

-- Meister: Platz 1 einer beendeten Liga; Titelverteidiger: der Manager der Folgesaison, der damals Meister war
-- (managers.prev_manager). Für alle Ligen des angemeldeten Nutzers (Ligenliste und Tabelle).
create or replace function league_champions()
returns table (league_id uuid, champion uuid, champion_team text, defender uuid)
language sql stable security definer set search_path = public as $$
  with mine as (select l.* from leagues l where exists (select 1 from managers m where m.league_id = l.id and m.user_id = auth.uid())),
  champ as (select l.id, (select t.manager_id from _league_table(l.id) t order by t."position" limit 1) mid
              from leagues l where l.status = 'finished'
                and (l.id in (select id from mine) or l.id in (select prev_league from mine)))
  select l.id, c.mid, (select team_name from managers where id = c.mid),
         (select m.id from managers m join champ p on p.id = l.prev_league where m.league_id = l.id and m.prev_manager = p.mid)
    from mine l left join champ c on c.id = l.id;
$$;

-- Für wen hat ein Ergebnis gezählt? Je Sportler und Wettkampf das Team, dem es in der Liga Punkte gebracht hat
-- (im Kader und ggf. aufgestellt, für einen Spieltag) – Markierung in Ergebnislisten (nicht der heutige Besitzer)
create or replace function result_owners(p_league uuid, p_competitions text[] default null)
returns table (athlete_id text, competition_id text, manager_id uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(p_league) then raise exception 'Du bist kein Mitglied dieser Liga.'; end if;
  return query
  select distinct on (s.athlete_id, s.competition_id) s.athlete_id, s.competition_id, s.manager_id
    from _score_rows(p_league) s
   where p_competitions is null or s.competition_id = any (p_competitions)
   order by s.athlete_id, s.competition_id, s.points desc;
end $$;

-- Manager-Profil (Team-Reiter): Saisons dieses Teams über die Vorsaisons (managers.prev_manager) mit Platz und Titel,
-- dazu die punktbesten Zugänge der laufenden Saison je Weg (Draft, Tausch, Wechsel/Waiver bzw. freie Phase)
create or replace function manager_profile(p_manager uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_league uuid; v_seasons jsonb; v_best jsonb;
begin
  select league_id into v_league from managers where id = p_manager;
  if v_league is null or not is_member(v_league) then raise exception 'Du bist kein Mitglied dieser Liga.'; end if;
  with recursive chain as (
    select m.id, m.league_id, 0 depth from managers m where m.id = p_manager
    union all
    select p.id, p.league_id, c.depth + 1 from chain c join managers m on m.id = c.id join managers p on p.id = m.prev_manager
     where c.depth < 30)
  select coalesce(jsonb_agg(jsonb_build_object('league', l.name, 'year', extract(year from l.season_end)::int, 'status', l.status,
           'position', t."position", 'teams', (select count(*) from managers x where x.league_id = l.id), 'total', t.total,
           'champion', l.status = 'finished' and t."position" = 1) order by c.depth), '[]')
    into v_seasons
    from chain c join leagues l on l.id = c.league_id
    left join lateral (select * from _league_table(l.id) t where t.manager_id = c.id) t on true;
  with pts as (select athlete_id, sum(points) p from _league_points(v_league) where manager_id = p_manager group by 1),
  best as (
    select distinct on (w.way) w.way, re.athlete_id, coalesce(pts.p, 0) p
      from roster_entries re
      cross join lateral (select case when re.source in ('draft', 'offline') then 'draft' when re.source = 'trade' then 'trade'
                                      when re.source in ('waiver', 'free') then 'waiver' end way) w
      left join pts on pts.athlete_id = re.athlete_id
     where re.manager_id = p_manager and w.way is not null and coalesce(pts.p, 0) > 0
     order by w.way, coalesce(pts.p, 0) desc)
  select coalesce(jsonb_object_agg(way, jsonb_build_object('athlete_id', athlete_id, 'points', p)), '{}') into v_best from best;
  return jsonb_build_object('seasons', v_seasons, 'best', v_best);
end $$;

-- ---- Gesundheitscheck ---------------------------------------------------------------------
-- Läuft täglich im Ablauf „Gesundheitscheck“ (health.yml, nur lesend) gegen die echte Datenbank und liefert je Problem
-- eine Zeile; keine Zeile = alles in Ordnung. Sportart-Werte (Abrufrhythmus) kommen aus 02_sportart.sql (_app).
create or replace function _health_check() returns setof text
language plpgsql stable security definer set search_path = public as $$
declare l record; n int; h int := coalesce(_app('sync_hours')::int, 26);
begin
  begin
    execute 'select count(*) from cron.job where jobname = $1' into n using _app('slug') || '-tick';
    if n <> 1 then return next format('Zeitplaner: %s statt 1 Eintrag „%s-tick“', n, _app('slug')); end if;
  exception when others then return next 'Zeitplaner nicht erreichbar: ' || sqlerrm;
  end;
  begin
    execute 'select count(*) from vault.decrypted_secrets where name = $1' into n using 'github_dispatch_token';
    if n = 0 then return next 'GitHub-Schlüssel fehlt im Vault – der Zeitplaner kann keine Abläufe starten'; end if;
  exception when others then return next 'Vault nicht erreichbar: ' || sqlerrm;
  end;
  if not exists (select 1 from sync_status where ok and last_run > now() - make_interval(hours => h)) then
    return next format('Datenabruf: kein erfolgreicher Lauf in den letzten %s Stunden (zuletzt %s)', h,
      (select coalesce(to_char(last_run at time zone 'Europe/Berlin', 'DD.MM. HH24:MI'), 'nie') || coalesce(' – ' || message, '')
         from sync_status where id = 1));
  end if;
  if not exists (select 1 from athletes where updated_at > now() - interval '26 hours') then
    return next 'Personenliste: seit über 26 Stunden nicht aktualisiert';
  end if;
  if exists (select 1 from notifications where sent_at is null and created_at < now() - interval '2 hours'
              and (expires_at is null or expires_at > now())) then
    return next 'Push: Nachrichten seit über 2 Stunden nicht verschickt';
  end if;
  if exists (select 1 from feedback where sent_at is null and attempts >= 3) then
    return next 'Feedback: Nachrichten konnten nicht per Mail verschickt werden';
  end if;
  for l in select id, name from leagues where status in ('drafting', 'active') loop
    begin
      perform count(*) from _league_table(l.id);
      perform count(*) from _score_rows(l.id);
      perform count(*) from _waiver_order(l.id);
    exception when others then return next format('Liga „%s“: %s', l.name, sqlerrm);
    end;
  end loop;
end $$;

-- Draft-Uhr: abgelaufene Picks bzw. Gebote auch auswerten, wenn niemand den Draft-Raum geöffnet hat
-- (sonst lösen das die Geräte im Draft-Raum aus, siehe draft_tick); läuft alle 10 Sekunden (pg_cron)
create or replace function _draft_clock() returns void
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  for v in select league_id from draft_state where status = 'running' and deadline < now() loop
    begin
      perform draft_tick(v);
    exception when others then raise warning 'draft_tick %: %', v, sqlerrm;
    end;
  end loop;
end $$;

create or replace function scheduler_tick() returns void
language plpgsql security definer set search_path = public as $$
declare t timestamp := now() at time zone 'Europe/Berlin';
        h int := extract(hour from t); m int := extract(minute from t);
begin
  begin
    perform process_due(null);                     -- Stichtage (Waiver, Tausch) pünktlich abarbeiten
  exception when others then raise warning 'process_due: %', sqlerrm;
  end;
  begin
    perform _fit_deadlines(id) from leagues where status in ('setup', 'drafting');   -- Fristen bis zum Draft nachziehen
  exception when others then raise warning '_fit_deadlines: %', sqlerrm;
  end;
  begin
    perform _check_offers(null);                   -- hinfällige Angebote/Anträge beenden, Tauschangebote nach 14 Tagen verfallen
  exception when others then raise warning '_check_offers: %', sqlerrm;
  end;
  begin
    perform remind_deadlines();                    -- Erinnerung 24 Stunden vor Waiver-Runde und Stichtag
  exception when others then raise warning 'remind_deadlines: %', sqlerrm;
  end;
  begin
    perform _sport_tick(h, m);                     -- Datenabruf der Sportart (02_sportart.sql), alle 15 Minuten
  exception when others then raise warning '_sport_tick: %', sqlerrm;
  end;
  if m < 15 then
    if h = 9 and extract(isodow from t) = 1 then perform weekly_summary(); end if;   -- Wochen-Zusammenfassung (Mo)
    if h = 4 then delete from notifications where created_at < now() - interval '60 days'; end if;   -- Glocke: alte Mitteilungen
  end if;
  if exists (select 1 from notifications where sent_at is null) then
    perform dispatch_workflow('push.yml');
  end if;
  -- Feedback, das noch nicht verschickt ist (höchstens 3 Versuche, z. B. solange der Mailzugang fehlt)
  if exists (select 1 from feedback where sent_at is null and attempts < 3 and created_at < now() - interval '5 minutes') then
    perform dispatch_workflow('feedback.yml');
  end if;
end $$;

do $$ begin
  perform cron.schedule(_app('slug') || '-tick', '*/15 * * * *', 'select public.scheduler_tick()');
exception when others then raise notice 'Zeitplan nicht angelegt: %', sqlerrm;
end $$;
do $$ begin
  perform cron.schedule(_app('slug') || '-draft', '10 seconds', 'select public._draft_clock()');
exception when others then raise notice 'Draft-Uhr nicht angelegt: %', sqlerrm;
end $$;

-- Datenabruf über die Supabase-Schnittstelle (Rolle service_role): bis zu 5 Minuten je Abfrage statt der üblichen 8 Sekunden,
-- damit die Neuberechnung aller Punkte auch bei vielen Ergebnissen durchläuft. App-Nutzer (authenticated) bleiben bei 8 Sekunden.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    alter role service_role set statement_timeout = '5min';
    notify pgrst, 'reload config';
  end if;
exception when others then raise notice 'Zeitgrenze für service_role nicht gesetzt: %', sqlerrm;
end $$;
