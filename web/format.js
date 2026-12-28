// Reine Helfer für Datum und Namen – ohne Seite und Datenbank, daher direkt testbar (tests/format.test.ts).
// Kalendertage gelten in deutscher Zeit (Spieltage, Fristen), nicht in UTC: sonst wäre bis 1 bzw. 2 Uhr nachts noch „gestern“.
const TZ = 'Europe/Berlin';

/** Kalendertag eines Zeitpunkts als JJJJ-MM-TT (deutsche Zeit) */
export const isoDate = (d) => new Date(d).toLocaleDateString('sv-SE', { timeZone: TZ });
export const today = () => isoDate(Date.now());
export const daysAgo = (n) => isoDate(Date.now() - n * 864e5);

// Einheitlich TT.MM.JJ (z. B. 04.07.26)
export const fmtDate = (d) => (d ? new Date(d.length === 10 ? `${d}T00:00:00` : d)
  .toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '–');
export const fmtDateTime = (d) =>
  (d ? new Date(d).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');

// Fristende anzeigen: 0:00 Uhr heißt „bis Ende des Vortags“ → nur das Datum des Vortags; sonst Datum mit Uhrzeit
export function fmtUntil(ts, { weekday = false } = {}) {
  if (!ts) return '–';
  const tz = { timeZone: TZ };                  // Fristen gelten in deutscher Zeit
  const d = new Date(ts);
  const time = d.toLocaleTimeString('de-DE', { ...tz, hour: '2-digit', minute: '2-digit' });
  const midnight = time === '00:00';
  const day = midnight ? new Date(d.getTime() - 60000) : d;
  const date = day.toLocaleDateString('de-DE', { ...tz, day: '2-digit', month: '2-digit', year: '2-digit', ...(weekday ? { weekday: 'short' } : {}) });
  return midnight ? date : `${date}, ${time} Uhr`;
}

export const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
// 'JJJJ-MM' → „Dezember 2026“
export const monthTitle = (key) => `${MONTHS[+key.slice(5, 7) - 1]} ${key.slice(0, 4)}`;

// Liste (schon sortiert) nach dem Monat des Startdatums gruppieren: [{ key: 'JJJJ-MM', items }]
export function byMonth(list) {
  const out = [];
  for (const r of list) {
    const key = (r.start_date || '').slice(0, 7);
    if (out.at(-1)?.key !== key) out.push({ key, items: [] });
    out.at(-1).items.push(r);
  }
  return out;
}

// Namen vergleichbar machen: "POGAČAR Tadej" == "tadej pogacar"
export function normName(s) {
  return (s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/).filter(Boolean).sort().join(' ');
}
