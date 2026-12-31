# UCI Fantasy – Hinweise für Claude

Überblick über Aufbau, Hosting, Abläufe und Secrets: siehe `README.md`.

## Arbeitsregeln

- Sprache der App und der Antworten: Deutsch. Die Nutzer sind keine Entwickler – kurz, verständlich, ohne Fachjargon antworten.
- **Architektur:** stabil, nachhaltig, gut gegliedert, nach aktuellem Stand – nicht nur „läuft“. Jede Regel an genau einer Stelle,
  keine doppelte Logik, Änderungen mit Tests absichern, beide Apps gleich aufgebaut (ausdrücklicher Wunsch des Nutzers).
- **Immer beide Apps prüfen:** Bei jeder Änderung prüfen, ob sie auch in Athletics Fantasy (github.com/Schubidu93/FantasyAthletics) gehört, und wo sinnvoll ohne Rückfrage
  im selben Durchgang dort mit umsetzen (ausdrücklicher Wunsch des Nutzers). Design, Bedienung, Spielregeln, Code-Regeln und Tests
  immer in beiden Apps; nur Sportart-Eigenes (z. B. Disziplinen, Datenquelle, Begriffe in `web/sport/`; UCI Fantasy bleibt deutsch) bleibt einseitig.
  In der Antwort kurz sagen, was nur in einer App geändert wurde und warum.
- **Regeln mitziehen:** Bei jeder Änderung an Spielregeln, Wertung, Draft, Waiver, Tausch, Spieltagen,
  Datenabruf (Zeiten, Quellen, Umfang) oder Liga-Einstellungen immer auch `web/sport/rules.js`
  (Reiter „Regeln“) aktualisieren. Die Regeln sind dynamisch: Texte hängen von den Liga-Einstellungen ab
  (`scoring_mode`, `transfer_mode`, `waiver_mode`, `draft_mode`).
- Der Draft-Report (Noten, „beste Aufstellung“) ist bewusst **nicht** in den Regeln beschrieben – Überraschung für die Mitspieler.
- Datenbankänderungen nur über `supabase/schema/NN_*.sql` (nach Themen, Einspielen in Dateireihenfolge), und zwar **idempotent** (`create or replace`, `add column if not exists`,
  `drop function if exists` bei geänderter Signatur). Nach dem Merge spielt „Datenbank einrichten“ sie automatisch ein.
- **Kaderwechsel stimmig halten** (ausdrücklicher Wunsch des Nutzers): Bei jeder Änderung an Tausch, Waiver/Wechsel, freier Phase,
  Sofort-Ersatz, Veto oder Aufstellung prüfen, dass alles zusammenpasst – keine Logikfehler, keine doppelt vergebenen Sportler,
  keine unmöglichen Kader oder hängenden Angebote (Ablauf: Skill `aenderung`, Abschnitt „Absichern“).
- Spielregeln werden in der Datenbank erzwungen (security-definer-Funktionen), nicht in der App. Fremde Aufstellungen erst ab dem Stichtag
  (Zeilenschutz `lineups`, Prüfung in `effective_lineup`), fremde offene Anträge nie (`waiver_claims`).
- `web/config.js` ist nur für lokale Tests und darf nicht eingecheckt werden. Keine Secrets in Code oder Chat.
- Mobile first: Die App wird fast nur auf dem iPhone (installiert als Web-App) genutzt. Nichts darf rechts
  abgeschnitten sein; lieber umbrechen oder kürzen. Fristen mit 0:00 Uhr als Vortag ohne Uhrzeit anzeigen (`fmtUntil` in `web/lib.js`).

## Aufbau der App (in beiden Apps gleich)

- `web/app.js`, `web/views/*.js`, `web/views/admin/*.js`: **in Athletics Fantasy und UCI Fantasy wortgleich**. Änderungen dort immer in
  beiden Apps vornehmen (Datei kopieren). Alles, worin sich die Sportarten unterscheiden, steht in `web/sport/`:
  - `sport/index.js`: `SPORT` (Begriffe Athlet/Fahrer in allen Fällen, Texte; Datenbank-Namen sind in beiden Apps gleich), `pid()`, `rank()`,
    `selectable()`, `usePeopleFilter()`, `PersonLine`, `labelText()`
  - `sport/views.js` (Navigation, eigene Seiten, Laden der Personen), `sport/settings.js` (Liga-Einstellungen), `sport/lineup.js`
    (Aufstellung), `sport/matchdays.js` (Spieltag-Vorschläge), `sport/admin.js` (Zusatzbereiche im Admin) und die Sportart-Seiten
    (Personenliste, Wettkämpfe/Rennen, Profil, ggf. Kalender/Toplisten).
- Datenbank: `supabase/schema/NN_*.sql` mit gleichen Nummern und Namen in beiden Apps. Sportart-Schicht `02_sportart.sql`:
  `_word()` (Begriffe in Meldungen wie `SPORT`), `_fmt_pts()`, `_pts_digits()`, `_eligible(liga, athlet)` (darf geholt werden), `_app()` (Repository, Kurzname),
  `_sport_tick()` (Datenabruf-Zeiten), `_draft_open_slots()`/`_draft_fits()` (Snake-Draft: automatischer Pick füllt offene Positionen;
  vorher gilt die Vormerkliste `draft_queue`, `set_draft_queue`), `_league_lang()` (Sprache der Push-Texte je Liga), ggf. Positionen/Gruppen.
  Fristen nie vor dem Draft: `_fit_deadlines` (`08_spieltage.sql`) schiebt Waiver-Runde/Stichtag offener Spieltage hinter den Draft (+1/+2 Tage) –
  bei Spieltag anlegen, Draft-Termin, Draft-Ende und im Zeitplaner, solange die Liga im Aufbau ist.
  Vor dem ersten Spieltag keine Wechsel-/Waiver-Runde (ausdrücklicher Wunsch des Nutzers): beim Draft-Ende setzt `_open_first_matchday` (`12_waiver.sql`)
  die freie Phase, `_first_matchday`/`_free_phase` prüfen sie, in der App `isFirstMatchday` (`views/deadline.js`); Test `tests/sql/26_erster_spieltag.sql`. Ganzer Saisonablauf mit Prüfungen: `tests/sql/24_saisonablauf.sql`. Draft-Uhr ohne offene App: `_draft_clock()` (`17_zeitplaner.sql`, pg_cron alle 10 Sekunden).
  Erinnerung 24 Stunden vor Waiver-Runde und Stichtag: `remind_deadlines()` (`14_stichtage.sql`, aus `scheduler_tick`).
  Hinfällige Tauschangebote/Anträge beendet `_check_offers()` (`13_tausch.sql`, gleiche Prüfung wie bei der Ausführung: `_trade_problem`/`_claim_valid`)
  sofort mit Push – nach jeder Kaderänderung und im Zeitplaner; unbeantwortete Tauschangebote verfallen dort nach 14 Tagen.
  Geschäfte im Profil (`OwnerLine` in `views/owner.js`): `athlete_market()` (`12_waiver.sql`) sagt Besitzer, holbar und Phase; die Knöpfe
  öffnen die üblichen Formulare über `#/league/<id>/waiver/<Person>` bzw. `#/league/<id>/trade/<Person>` (Reiter Team → Tausch). Wortgleich in beiden Apps: 03, 05–08, 12–14, 16, 17 und alle `tests/sql/*` außer `06_deadlines`/`fixtures` (Liste in `scripts/shared.mjs`) – Meldungen dort nur
  mit `_word('one'|'oneAcc'|'many'|'manyDat'|'team'|'teamGen'|'waiver'|…)`, nie „Athlet“/„Fahrer“ fest. Ebenso heißt der
  Antrag auf freie Personen je App anders: `SPORT.waiver` / `_word('waiver')` = „Wechsel“ (Athletics Fantasy) bzw. „Waiver“ (UCI Fantasy).
- Gemeinsame Dateien sind in `scripts/shared.mjs` aufgezählt, ihre Prüfsummen stehen in `shared-files.json` (in beiden Apps gleich).
  `tests/shared.test.ts` scheitert, wenn eine davon nur in einer App geändert wurde: Änderung in die andere App kopieren und in beiden
  `node scripts/shared.mjs update` ausführen. `web/lib.js` und `web/style.css` sind gemeinsam; Leichtathletik-Helfer stehen in `web/sport/lib.js`, Farben und
  sportartspezifische Gestaltung in `web/sport/style.css`.
  Gemeinsam sind auch `datasync/db.py`, `send_push.py`, `send_feedback.py` (App-Name aus `datasync/app_info.py`), `web/vendor/`,
  `tsconfig.json` und der Testablauf `ci.yml`; ihre Tests stehen in `tests/datasync/test_common.py`.
- Rückfragen nur über `ask()` (`web/lib.js`; übersetzt in Athletics Fantasy für NL-Ligen), nie `confirm()`.
- Tests: `tests/sql/NN_*.sql` (Spiellogik, in beiden Apps gleich), `tests/*.test.ts` (u. a. `workflows.test.ts`: jeder von der
  Datenbank gestartete Ablauf existiert), Oberflächentest `tests/ui/smoke.test.ts`
  (öffnet alle Seiten in der iPhone-Ansicht und scheitert bei jedem Fehler; dazu Abläufe per Klick mit Prüfung in der Datenbank:
  Wechsel-/Waiver-Antrag, Tausch anbieten, Snake-Pick mit Ja/Nein – neue Abläufe dort ergänzen; beide Apps gleich).

- Draft (Snake): Filter wie bei freien Personen (`usePeopleFilter`); Hinweis vor dem Pick, wenn die Person auf keine offene Position mehr passt und am Ende eine leer bliebe (`draftGap` in `sport/index.js`), die Uhr wählt trotzdem (aus der Vormerkliste nur, wer die Aufstellung besetzbar lässt: `_draft_pick_ok` in `02_sportart.sql`). Aufstellung: Abgegebene fallen sofort heraus (`sport/lineup.js`).

## Ablauf einer Änderung

Schritt für Schritt: Skill `aenderung` (`.claude/skills/aenderung/SKILL.md`, in beiden Apps gleich). Beim Start einer Cloud-Sitzung
richtet `.claude/hooks/session-start.sh` Pakete und das Test-PostgreSQL ein.

1. Auf einem Arbeitszweig ändern, lokal prüfen (siehe unten).
2. Pull Request auf `main` erstellen und mergen (Squash). Danach laufen automatisch:
   „App veröffentlichen“ (GitHub Pages, wenige Minuten) und bei Änderungen in `supabase/schema/` „Datenbank einrichten“.
3. Live-Daten prüfen: täglich automatisch „Gesundheitscheck“ (`health.yml`, `_health_check()` in `17_zeitplaner.sql`; schlägt bei
   Problemen fehl, GitHub mailt) – nach einer Änderung von Hand starten. Gezielt: „Datenbank abfragen (nur lesen)“ (`db-query.yml`) mit einer SQL-Abfrage starten,
   Ergebnis steht im Job-Log. Für einen Überblick: „Datenstand prüfen“ (`db-status.yml`).
4. Dem Nutzer sagen, dass er die App neu laden soll (installierte App: ganz schließen und neu öffnen).

- Updates: `.github/dependabot.yml` öffnet monatlich Pull Requests für neue Versionen (Actions, npm, pip; Sicherheitsupdates sofort).
  Prüfen wie jede Änderung (Tests grün, ggf. Hinweise in den Release Notes) und mergen; `web/vendor/` wird von Hand erneuert.

## Code-Regeln (App)

- Bausteine wiederverwenden statt neu bauen (`web/views/ui.js`): `RankList` (Ranglisten mit Medaille und `TeamBadge`), `FilterBar`
  (Suchfeld, Schnellfilter, „Filter“ mit Zähler), `StatTiles`, `MenuItem`, `Choice`/`NumberChips`, `TeamSelect`, `Ico`. Teams immer mit Logo (`TeamBadge`).
- Datum und Namen nur über `web/format.js` (`today()`, `isoDate()`, `daysAgo()`, `fmtDate`, `fmtUntil`, `normName`): Kalendertage in deutscher
  Zeit, nie `toISOString().slice(0, 10)` (UTC – ESLint verbietet es). Reine Helfer gehören in `format.js` (ohne Seite/Datenbank, Test `tests/format.test.ts`).
- `npm run lint` prüft streng (`eslint.config.mjs`: u. a. `eqeqeq`, `no-shadow`, `no-param-reassign`, `prefer-const`, `prefer-template`, keine Konsole,
  `confirm()` nur in `ask()`); `tests/code-rules.test.ts`: jede Datei beginnt mit einem Kommentar (Zweck, was sie erwartet), Helfer gibt es nur einmal.

## Lokal testen

- `npm run lint`: TypeScript (`tsc`) und ESLint für den App-Code in `web/` (`eslint.config.mjs`, gemeinsam): unbekannte Namen
  (Tippfehler, fehlender Import – sonst Absturz erst beim Klick) und unbenutzte Variablen sind Fehler. Syntax einzeln: `node --check web/views/<datei>.js`.
- Datenabruf: `tests/datasync/test_*.py` (unittest, ohne Netz: DataRide und Wettkampfverzeichnis nachgebildet, `FakeDb` statt `db.py`; auch Push und Feedback),
  laufen in `npm test` mit (`tests/datasync.test.ts`) oder einzeln: `python3 -m unittest discover -s tests/datasync -t tests/datasync`.
  Echte DataRide-Antworten (Saison 2025, Rangliste, Tour de France Etappe 1) in `tests/datasync/fixtures/` (`test_real_data.py`),
  neu holen mit dem Workflow „DataRide-Beispieldaten laden“ (`datasync/probe.py`; DataRide ist aus der Claude-Umgebung gesperrt).
- `npm test`: Spiellogik gegen echtes PostgreSQL 16 und Oberflächentest (Playwright, Chromium) (`tests/`, Schema wird zweimal eingespielt = Wiederholbarkeit): Waiver
  (Rangfolge, FAAB), freie Phase, Tausch mit Push-Nachrichten. Lokal z. B. `initdb` + `pg_ctl` mit Socket in `/tmp/fa-pg`, Port 54329
  (`TEST_DATABASE_URL` überschreibt). Läuft in GitHub Actions („Tests“) bei jedem Push und Pull Request.
  SQL-Tests in `tests/sql/NN_*.sql` (pgTAP-Schreibweise `is`/`ok`/`throws_ok`, kleiner Ersatz in `tests/sql/_tap.sql`, Beispieldaten
  `tests/sql/fixtures.sql`): Kader, Draft, Waiver, Tausch, Wertung/Einfrieren, Fristen, Berechtigungen – in beiden Apps gleich gehalten.
- Datenbank: Schema in eine lokale Postgres-Instanz einspielen (`cat supabase/schema/*.sql | psql -v ON_ERROR_STOP=1`);
  für Supabase-Spezifika (`auth.uid()`, Schema `auth`) braucht es kleine Platzhalter.
- Oberfläche: `npx tsx tests/ui/seed.ts` (Beispieldaten: Fahrer, Rennen mit Ergebnislisten, laufende Liga; gibt die Nutzer-ID von
  „alice“ aus) + `DATABASE_URL=… npx tsx tests/ui/mock-api.ts` (Supabase-Schnittstelle auf lokalem Postgres, RLS aktiv),
  `web/config.js` mit `http://localhost:54321`, `python3 -m http.server -d web`, Playwright in iPhone-Ansicht
  (Sitzung als `sb-localhost-auth-token` in localStorage). Wie in Athletics Fantasy.
- Achtung: Die echte API liefert max. **1000 Zeilen** pro Abfrage – große Abfragen seitenweise (`all()` / `rpcAll()` in `web/lib.js`).
- Achtung: Bei Einbettungen (`leagues(...)`) den Fremdschlüssel nennen, sobald es mehrere Wege gibt
  (z. B. `leagues!managers_league_id_fkey(...)`).

## Daten

- Quelle nur **UCI**: DataRide (`datasync/dataride.py`) und für künftige Termine das UCI-Wettkampfverzeichnis
  (`datasync/uci_calendar.py`, uci-competition.tech.uci.ch). Ehrliche Kennung, Pausen zwischen Abfragen. Keine anderen
  Quellen (kein ProCyclingStats), keine Umgehung von Bot-Schutz.
- `datasync/race_results.py`: Kalender, Ergebnislisten und Punkte (täglich 20 Uhr; WorldTour/ProSeries/WM vollständig).
  Renntag-Abruf (`LIVE=1`, Eingabe `renntag`): WorldTour/WM am Renntag 15–22 Uhr alle 30 Minuten nur der heutige Renntag,
  bis das Ergebnis da ist (`_live_races_pending()`/`_live_classes()` in `02_sportart.sql`, `_sport_tick(h, m)`).
  Punkte der Wertung stehen in `results`, die Ergebnislisten in `race_events`/`event_results`.
- `datasync/import_riders.py`: Fahrerliste (täglich 6 Uhr).
- Namen wie in Athletics Fantasy: Fahrer in `athletes` (`id` = `uci-<DataRide-ID>`, Fremdschlüssel überall `athlete_id`, Weltranglistenplatz
  `pool_rank`), Rennen in `competitions` (`id` z. B. `tour-de-france/2026`, Klasse `category`), UCI-Punkte `results.points` bzw.
  `event_results.points`. Bis November 2026 hießen sie `riders`/`pcs_slug`/`rider_slug`/`races`/`race_slug`/`uci_*` – die
  Umbenennung steht oben in `supabase/schema/01_tabellen.sql` (in beiden Apps gleich).
- Daten ab Saison 2023 (2023/2024 einmalig nachgeladen mit „Rennergebnisse laden“, Eingabe `saison`). Ländercodes in der App einheitlich IOC (`nationCode` in `web/lib.js`).

## Push „Neue Punkte“ und heiße freie Fahrer

- `notify_new_points()` (aus `run_maintenance` nach dem Ergebnisabruf): neue Zeilen aus `_score_rows` (zählen für einen Spieltag,
  bei Aufstellung nur Aufgestellte, höchstens 14 Tage alt) → eine Nachricht je Manager; je Manager/Fahrer/Rennen/Wertung einmal
  (`point_pushes`). Beim Einführen wurden alle bisherigen Punkte als gemeldet eingetragen (`schema_changes`).
- Fahrer → „🔥 Heiße freie Fahrer“: `athlete_points_recent(p_gender, p_days)`; 🔥 = die 10 freien mit den meisten Punkten der letzten 30 Tage.

## Mitteilungen (Glocke)

- Jede Nachricht (`notifications`) steht auch in der App: Glocke rechts im Liga-Kopf und mit Zahl der ungelesenen auf jeder Karte der Ligenliste (`web/views/inbox.js`, gemeinsam), nur die der geöffneten
  Liga (`league_id`: aus dem Manager bzw. dem Ziel „#/league/<id>/…“, `_notification_league`), die letzten 50, gelöscht nach 60 Tagen (`scheduler_tick`); Öffnen setzt `read_at` (`mark_notifications_read(liga)`). Nachrichten gehen an alle
  Manager mit Konto; ohne Push-Gerät gelten sie beim Anlegen schon als verschickt (Trigger `_notification_presend` in `03_hilfsfunktionen.sql`).
  Ausnahme „Du bist dran“ (`_notify_turn`): nur mit Push.
- Neuer Mitspieler (Beitritt oder freier Platz übernommen) und Mitspieler verlässt die Liga (Team → „Liga verlassen“, `remove_manager` für sich selbst): Mitteilung an den Liga-Admin (`_notify_admin_join`/`_notify_admin_leave` in `03_hilfsfunktionen.sql`).

## Feedback

- App: Mehr → Feedback (`web/views/feedback.js`), Bilder werden im Browser verkleinert (JPEG, max. 1600 px).
- Datenbank: `submit_feedback` → Tabellen `feedback`/`feedback_images`; startet sofort „Feedback senden“ (`feedback.yml`,
  `datasync/send_feedback.py`, SMTP-Secrets). Bilder werden nach dem Versand gelöscht.

## Offene Punkte (Stand Dezember 2026)

- GitHub-Secret `GH_DISPATCH_TOKEN` (Zeitplaner startet Abläufe): eingetragen; läuft um den 6.11.2027 ab (Erinnerung ist geplant).
- Künftige Rennen aus dem Wettkampfverzeichnis stehen intern als `competitions.provisional` (in der App ohne Etikett; Geschlecht
  ohne Angabe per Name/Klasse geschätzt), werden bei jedem Abruf neu gesetzt und durch DataRide ersetzt (gleiche Klasse, ±3 Tage).
  WM/EM: Termine je Wertung aus den Einzelrennen (`gender_dates`), sobald die UCI sie datiert.
- Ideen für später: Startlisten (UCI liefert keine), Verletzungen/Pausen markieren, mehrere Admins pro Liga,
  Prognose erwarteter Punkte (Elo je Renntyp, Simulation – Konzept im Chat vom 31.12.2026, zurückgestellt).
