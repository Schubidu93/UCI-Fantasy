# Vorhersage – Konzept und Stand (Prototyp, Testzweig)

Ziel: erwartete Punkte und erwartete Platzierungen je Fahrer für die kommenden WorldTour-Rennen.

## Bausteine

| Baustein | Heute (Prototyp) | Später |
|---|---|---|
| Etappentyp / Streckenprofil | aus den Zeitabständen der Ergebnisse: Massensprint, kleine Gruppe, schwer, Zeitfahren | Admin trägt Etappentypen neuer Strecken nach der offiziellen Präsentation ein (Fakten von Hand, keine fremde Quelle) |
| Stärke je Fahrer und Typ | Platzierungen in allen WorldTour-Wertungen 2025/26, neuere zählen mehr, gemischt mit der Gesamtstärke | Form (letzte Wochen), Alter, Teamrolle |
| Wer startet? | Wahrscheinlichkeit: Vorjahresstarter 75 %, sonst nach WorldTour-Starts | Startliste: von Hand/Mitspieler („startet sicher/nicht“), offizielle Veranstalter-Startlisten (Nutzungsbedingungen je Seite prüfen) |
| Rennen | Vorjahresausgabe als Vorlage (Etappentypen, UCI-Punktetabellen) | neue Etappentypen der aktuellen Ausgabe |
| Rechnung | 400 simulierte Rennen (Starter auslosen, Reihenfolge = Stärke + Zufall, Punkte laut Tabelle) | wie heute |

Quellen: nur UCI (DataRide, Wettkampfverzeichnis). ProCyclingStats u. Ä. werden nicht ausgelesen (Nutzungsbedingungen, Projektregel).

## Rückblick 2026 (Daten nur bis zum Starttag)

Punkte-Treffer = Anteil der Punkte der 15 echten Besten, den die 15 vorhergesagten Besten geholt haben.

| | ohne Startliste | mit echter Startliste |
|---|---|---|
| Männer – Modell | 31 % | 62 % |
| Männer – Vergleich „wie im Vorjahr“ | 29 % | 41 % |
| Frauen – Modell | 46 % | 78 % |
| Frauen – Vergleich „wie im Vorjahr“ | 41 % | 53 % |

Folgerung: Das Modell kann Fahrer und Rennen gut zusammenbringen; der größte Hebel ist die Startliste.

## Ablauf

`datasync/forecast.py`, Workflow „Vorhersage (Prototyp)“ (liest nur). Optionen: `tune` (Abstimmung), `dump` (Rohdaten).
Tests: `tests/datasync/test_forecast.py`.
