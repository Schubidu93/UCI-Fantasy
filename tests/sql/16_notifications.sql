begin;
set local search_path = public, extensions, test_support;
\ir ../support/fixtures.sql
-- Push: Anmeldung des Geräts, „Neue Punkte“, Wochen-Zusammenfassung
select login(1);
select lives_ok($$select save_push_subscription('geraet-1', 'k', 'a')$$, 'Gerät für Push anmelden');
select is((select user_id from push_subscriptions where endpoint = 'geraet-1'), user_id(1), 'Gerät gehört dem angemeldeten Nutzer');
select login(2);
select save_push_subscription('geraet-1', 'k2', 'a2');
select is((select user_id from push_subscriptions where endpoint = 'geraet-1'), user_id(2), 'Gleiches Gerät mit neuem Konto wechselt den Besitzer');
select delete_push_subscription('geraet-1');
select is((select count(*)::int from push_subscriptions), 0, 'Gerät abmelden');
select set_config('request.jwt.claim.sub', '', true);
select throws_ok($$select save_push_subscription('x', 'k', 'a')$$, 'P0001', 'Bitte zuerst anmelden.', 'Ohne Anmeldung keine Push-Anmeldung');
-- Neues Ergebnis: laufender Spieltag, Sportler 1 (Manager A) punktet
insert into push_subscriptions (endpoint, user_id, p256dh, auth) values ('e1', user_id(1), 'k', 'a'), ('e2', user_id(2), 'k', 'a');
insert into matchdays (id, league_id, name, starts_on, ends_on, deadline, status, waivers_done, locked)
values (matchday(), league(), 'Läuft', current_date - 2, current_date + 5, now() - interval '3 days', 'running', true, true);
insert into results (athlete_id, competition_id, label, result_date, points) values (rider(1), 'r', 'Etappe 1', current_date - 1, 25);
select is(notify_new_points(), 1, 'Eine Nachricht für das neue Ergebnis');
select ok(exists (select 1 from notifications where user_id = user_id(1) and title = '📈 ' || _rname(rider(1)) || ': neues Ergebnis'
  and body like '%+' || _fmt_pts(25) || ' Punkte'), 'Nachricht nennt Sportler und Punkte');
select is(notify_new_points(), 0, 'Dieselben Punkte werden nicht erneut gemeldet');
insert into results (athlete_id, competition_id, label, result_date, points) values (rider(1), 'r', 'Etappe 2', current_date, 5), (rider(3), 'r', 'Etappe 2', current_date, 7);
select is(notify_new_points(), 2, 'Neue Ergebnisse: je Sportler und Wettkampf eine Nachricht');
insert into results (athlete_id, competition_id, label, result_date, points) values (rider(1), 'alt', 'x', current_date - 30, 50);
select is(notify_new_points(), 0, 'Ergebnisse älter als 14 Tage lösen nichts aus');
delete from notifications;
insert into results (athlete_id, competition_id, label, result_date, points) values (rider(1), 'vorher', 'x', current_date - 5, 12);
select is(notify_new_points(), 1, 'Ergebnis außerhalb des Spieltags wird auch gemeldet');
select ok(exists (select 1 from notifications where body like '%' || _fmt_pts(12) || ' Punkte, zählen nicht'), '… mit dem Hinweis, dass es nicht zählt');
delete from results where competition_id in ('alt', 'vorher');
-- Höhepunkt (Rekord/Bestleistung; je Sportart in _point_highlight) steht in der Überschrift; kommt er später, eigene Nachricht
create or replace function _point_highlight(p_athlete text, p_competition text, p_label text) returns text
language sql stable as $$ select case when p_label like 'Rekord%' then 'DR' when p_label = 'Später' and exists
  (select 1 from results where label = 'Später' and points = 99) then 'WR' end $$;
create or replace function _highlight_title(p_kind text, p_league uuid) returns text
language sql stable as $$ select p_kind || '!' $$;
delete from notifications;
insert into results (athlete_id, competition_id, label, result_date, points) values (rider(1), 'r', 'Rekord', current_date, 40), (rider(1), 'r', 'Später', current_date, 3);
select is(notify_new_points(), 1, 'Rekord und weitere Punkte im selben Wettkampf: eine Nachricht');
select ok(exists (select 1 from notifications where title = '🚀 ' || _rname(rider(1)) || ': DR!' and body like '%+' || _fmt_pts(43) || '%'), 'Nachricht nennt Rekord und Punkte des Wettkampfs');
update results set points = 99 where label = 'Später';
select is(notify_new_points(), 1, 'Rekord kommt nachträglich: neue Nachricht');
select ok(exists (select 1 from notifications where title like '%WR!'), 'mit dem höheren Rekord');
select is(notify_new_points(), 0, 'Gemeldeter Höhepunkt nicht doppelt');
delete from results where label in ('Rekord', 'Später');
-- Erinnerung 24 Stunden vor dem Stichtag: einmal je Spieltag und Frist, nur an Manager mit Push
delete from notifications;
update leagues set status = 'active', transfer_mode = 'waiver_free' where id = league();
insert into matchdays (league_id, name, starts_on, ends_on, waiver_deadline, deadline, status, waivers_done)
values (league(), 'Bald', current_date + 10, current_date + 17, now() + interval '20 hours', now() + interval '30 hours', 'planned', false);
select is(remind_deadlines(), 1, 'Waiver-Runde endet in 20 Stunden: eine Erinnerung');
select is((select count(*)::int from notifications where title like '⏰%'), 2, 'An beide Manager mit Push');
select is(remind_deadlines(), 0, 'Nicht doppelt');
update matchdays set deadline = now() + interval '10 hours' where name = 'Bald';
select is(remind_deadlines(), 1, 'Stichtag in 10 Stunden: eigene Erinnerung');
-- Wochen-Zusammenfassung
delete from notifications;
select is(weekly_summary(), 2, 'Wochen-Zusammenfassung an beide Manager');
select ok(exists (select 1 from notifications where user_id = user_id(1) and title = '📊 Deine Woche: +' || _fmt_pts(30) || ' Punkte'), 'Wochenpunkte stimmen (25 + 5)');
select ok(exists (select 1 from notifications where user_id = user_id(2) and body like '%Platz 2 von 2%'), 'Tabellenplatz steht in der Nachricht');
-- Glocke: Nachrichten auch ohne Push (gelten dann gleich als verschickt); öffnen markiert die eigenen als gelesen
delete from notifications;
delete from push_subscriptions where user_id = user_id(2);
select is(weekly_summary(), 2, 'Auch ohne Push eine Mitteilung (für die Glocke)');
select is((select sent_at is null from notifications where user_id = user_id(1)), true, 'Mit Push: wird verschickt');
select is((select sent_at is not null from notifications where user_id = user_id(2)), true, 'Ohne Push: gilt gleich als verschickt');
select is((select count(*)::int from notifications where league_id = league()), 2, 'Liga der Mitteilung aus ihrem Ziel');
insert into notifications (user_id, title, url) values (user_id(1), 'ohne Liga', '');
select login(1);
select mark_notifications_read(league());
select is((select count(*)::int from notifications where read_at is not null), 1, 'Nur die eigenen dieser Liga als gelesen markiert');
select is((select read_at is not null from notifications where user_id = user_id(1) and league_id = league()), true, '… die des angemeldeten Nutzers');
select * from finish();
rollback;
