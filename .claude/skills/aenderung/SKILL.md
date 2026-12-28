---
name: aenderung
description: Ablauf für jede Änderung an Athletics Fantasy oder UCI Fantasy (Code, Datenbank, Regeln, Tests, Workflows) – von der Prüfung des Wunsches bis zum Merge und der Rückmeldung an den Nutzer. Immer verwenden, bevor etwas geändert wird.
---

# Änderung an Athletics Fantasy / UCI Fantasy

Diese Anleitung ist in beiden Apps wortgleich. Die Regeln selbst stehen in `CLAUDE.md`; hier steht die Reihenfolge.
Antworten an den Nutzer: Deutsch, kurz, ohne Fachjargon.

## 1. Wunsch prüfen
- Ist der Wunsch sinnvoll, widerspruchsfrei und gut für die App? Wenn nicht: offen sagen, begründen, bessere Lösung vorschlagen – nicht umsetzen.
- Immer prüfen, ob die Änderung auch in die andere App gehört (Regel in `CLAUDE.md`), und wo sinnvoll dort mit umsetzen – Design immer; nur Sportart-Eigenes bleibt einseitig, das in der Antwort nennen.

## 2. Vorbereiten
- Beide Apps liegen nebeneinander (`fantasyathletics/`, `uci-fantasy/`); fehlt eine, über `add_repo` holen.
- In beiden auf dem Arbeitszweig der Sitzung, vorher `git fetch origin main`. Ist der letzte Pull Request gemergt,
  den Zweig neu von `origin/main` anlegen – vorher prüfen, dass kein ungemergter Commit verloren geht.

## 3. Umsetzen – wo gehört was hin?
- Gemeinsam (in beiden Apps wortgleich, Liste in `scripts/shared.mjs`): `web/app.js`, `web/lib.js`, `web/style.css`, `web/views/**`,
  `web/vendor/`, gemeinsame Python-Skripte, Testwerkzeuge. Nach jeder Änderung in die andere App kopieren und in beiden
  `node scripts/shared.mjs update`.
- Sportart-spezifisch: `web/sport/**` (Begriffe über `SPORT`, nie „Athlet“/„Fahrer“ fest in gemeinsame Dateien schreiben),
  Datenabruf (`importer/` bzw. `datasync/`).
- Datenbank: nur `supabase/schema/NN_*.sql`, idempotent, gleiche Dateinummern in beiden Apps. Spielregeln in der Datenbank erzwingen.
  Sportart-Unterschiede nur in `02_sportart.sql` (z. B. `_word()` für Begriffe in Meldungen); gemeinsame Dateien in beide Apps kopieren.
- Spielregeln, Wertung, Draft, Waiver, Tausch, Spieltage, Datenabruf oder Liga-Einstellungen geändert → Regeln-Seite (`web/sport/rules.js`) mitziehen.
- Jede Regel an genau einer Stelle; keine doppelte Logik; nichts rechts abgeschnitten (iPhone).

## 4. Absichern
- Neues Verhalten bekommt einen Test: Spiellogik in `tests/sql/NN_*.sql` (in beiden Apps gleich), sonst `tests/*.test.ts`
  bzw. `tests/datasync/test_*.py`. Gefundene Fehler zuerst mit einem scheiternden Test belegen.
- In beiden Apps: `npm run lint` und `npm test` (Spiellogik, Skripte, Oberflächentest). Alles muss grün sein.
- Reine Umbauten: Seitentexte vorher/nachher vergleichen (Oberfläche darf sich nicht ändern).
- **Kaderwechsel-System** (Tausch, Waiver/Wechsel, freie Phase, Sofort-Ersatz, Admin-Korrektur, Veto, Aufstellung, Fristen): nach jeder
  Änderung das Zusammenspiel prüfen – kann ein Sportler doppelt vergeben, ein Kader zu groß/zu klein, die Teamgrenze überschritten werden,
  bleibt ein Angebot/Antrag hängen, passt die Aufstellung noch? Szenarien durchdenken (jede Aktion vor/nach jeder anderen, in Waiver-Runde
  und freier Phase, vor/nach dem Stichtag), Lücken mit SQL-Tests belegen und beheben; Live-Daten per „Datenbank abfragen“ auf doppelte
  Besitzer, zu große Kader und Teamgrenzen prüfen. Ergebnis dem Nutzer kurz melden.
- Eigenen Diff kritisch lesen: Was würde die CI ablehnen? Was bricht in der anderen App?

## 5. Abschließen
- Commit-Regeln (Squash-Merge: der Titel des Pull Requests wird zum Eintrag in `main`, also dort genauso):
  - Erste Zeile `Bereich: was sich ändert` auf Deutsch, höchstens 72 Zeichen, ohne Punkt am Ende –
    Bereiche: `App`, `Datenbank`, `Datenabruf`, `Regeln`, `Tests`, `Abläufe` (Workflows), `Doku`, `Angleichen` (beide Apps).
    Beispiel: `Waiver: Push bei abgelehntem Antrag`.
  - Darunter nach einer Leerzeile kurz das Warum und was Spieler merken; Hinweise wie „App neu laden“ oder „Datenbank wird umgebaut“.
  - Ein Thema je Commit bzw. Pull Request; Änderungen, die beide Apps betreffen, in beiden mit demselben Titel.
  - Keine Geheimnisse, keine persönlichen Daten, keine Modellnamen in Commits.
- Push, Pull Request auf `main` (je App einer), CI abwarten, bei Rot Ursache beheben (nie Tests abschalten).
- Grün → Squash-Merge, Zweig auf `origin/main` zurücksetzen. Bei SQL-Änderungen prüfen, dass „Datenbank einrichten“ grün ist;
  Danach in beiden Apps den Ablauf „Gesundheitscheck“ starten (muss grün sein); gezielt mit „Datenbank abfragen (nur lesen)“ nachsehen.
  Neue Prüfungen, die sich bewähren, in `_health_check()` aufnehmen.
- `CLAUDE.md`/`README.md` aktualisieren, wenn sich Aufbau oder Abläufe ändern.
- Plan-Dokument des Nutzers (siehe `CLAUDE.md` von Athletics Fantasy) aktualisieren: Erledigtes abhaken bzw. verschieben, Neues eintragen, kurz halten.
- Nutzer kurz informieren: was sich ändert, ob er die App neu laden muss (installierte App ganz schließen und neu öffnen),
  was er selbst tun muss. Keine Dankes- oder Höflichkeitskommentare auf GitHub.
