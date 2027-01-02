// Sportart Radsport: alles, worin sich UCI Fantasy von Athletics Fantasy unterscheidet (Begriffe,
// Texte). Die Datenbank-Namen sind in beiden Apps gleich (athletes, athlete_id, competitions …).
// Der übrige App-Code ist in beiden Apps gleich und liest diese Werte hier.
// Den App-Namen nur im Feld "name" in web/manifest.webmanifest ändern.
const manifest = document.querySelector('link[rel="manifest"]');
const app = await fetch(manifest.href).then(r => r.json()).then(m => m.name).catch(() => document.title);
document.title = app;
document.querySelector('meta[name="apple-mobile-web-app-title"]').content = app;

export const SPORT = {
  app, emoji: '🚴', source: 'UCI DataRide',
  welcomeTitle: 'Dein Team.',
  welcomeAccent: 'Deine Liga.',
  welcomeText: 'Stell dein Team aus Radprofis zusammen und tritt gegen Freunde an. Die UCI-Punkte aus echten Rennen zählen für deine Liga.',
  // Begriffe in den gebrauchten Fällen: ein Fahrer, einen Fahrer, die Fahrer, den Fahrern (Dativ Plural), des Fahrers
  waiver: 'Waiver',                          // Anträge auf freie Fahrer (Athletics Fantasy: „Wechsel“); der Waiver, die Waiver
  one: 'Fahrer', oneAcc: 'Fahrer', many: 'Fahrer', manyDat: 'Fahrern', oneGen: 'Fahrers',
  pointsWord: 'UCI-Punkten',                       // „Sortiert nach …“
  ptsFormat: { maximumFractionDigits: 1 },   // Anzeige der Punkte
  // Texte
  dataLine: 'Daten: UCI (DataRide, Wettkampfverzeichnis). Keine offizielle App der UCI.',
  matchdayExamples: 'Klassiker, Giro, Tour, Vuelta',   // Beispiele für Spieltage
  fallbackBasis: 'UCI-Ranglistenpunkte', fallbackShort: 'Rangl.',   // Draft-Report ohne Vorjahrespunkte
  rankingOption: 'nach UCI-Rangliste', rankingPhrase: 'nach UCI-Rangliste',   // Draft-Reihenfolge
  bestBy: 'nach UCI-Rang', orderLabel: 'UCI-Rangliste',   // Draft: automatische Wahl, Reihenfolge
  autoPick: 'der beste freie Fahrer nach UCI-Rang',   // Snake-Draft bei Zeitablauf ohne Vormerkliste
  csvNameHint: 'Fahrername wie in der UCI-Rangliste, z. B. „POGAČAR Tadej“', inPoolWord: 'im Ranking',   // Offline-Draft (CSV)
  resultsSchedule: 'Rennergebnisse kommen täglich um 20 Uhr, WorldTour-Rennen schon kurz nach dem Ziel.',
};
/** Schlüssel einer Person (Athlet bzw. Fahrer) */
export const pid = (r) => r?.id;

/** Platz der Person in der Auswahl (UCI-Rang) – für Sortierungen */
export const rank = (r) => r?.pool_rank;
/** Darf geholt werden (Waiver, Draft): alle Fahrer der Liga */
export const selectable = (_r, _league) => true;
