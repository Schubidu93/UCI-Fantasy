// Spieltag-Vorschlag „Aus Rennkalender“ (Radsport) als reine Rechnung ohne Datenbank: Rennblöcke aus dem Kalender,
// die drei großen Rundfahrten je ein eigener Spieltag. Erwartet die Rennen der Wertung der Liga (Name, Klasse, Termine).
import { addDays } from '../views/admin/proposal.js';

// Die drei großen Rundfahrten sind je ein eigener Spieltag, dazwischen Blöcke. Grenzen werden so verschoben, dass kein WorldTour-Rennen geteilt wird.
const GT = [['Giro', /giro d.italia/i, 'Giro-Vorbereitung'], ['Tour', /tour de france/i, 'Tour-Vorbereitung'],
  ['Vuelta', /vuelta.*espa[ñn]a/i, 'Vuelta-Vorbereitung']];
// Ein Block vor einer Rundfahrt, in dem die WM beginnt, heißt z. B. „Vuelta-Vorbereitung + WM“ (in Männerligen liegt
// die WM 2027 vor der Vuelta; gewertet wird jedes Rennen an seinem Tag).
export function planMatchdays(league, races) {
  const wt = races.filter((r) => /^[12]\.(UWT|WWT)$/.test(r.category || '')).map((r) => ({ ...r, end_date: r.end_date || r.start_date }));
  const tours = GT.map(([short, re, gap]) => {
    const r = wt.find((x) => x.category.startsWith('2.') && re.test(x.name));
    return r && { short, gap, name: r.name, starts_on: r.start_date, ends_on: r.end_date };
  }).filter(Boolean).sort((x, y) => (x.starts_on > y.starts_on ? 1 : -1))
    .filter((t, i, arr) => !arr.slice(0, i).some((x) => x.ends_on >= t.starts_on));
  if (!tours.length) return null;
  const worlds = races.filter((r) => r.category === 'CM').map((r) => r.start_date);
  // Grenze (erster Tag eines Blocks) nicht mitten in ein WorldTour-Rennen legen: auf Start oder Tag nach Ende schieben
  const cut = (d, lo, hi) => {
    const r = wt.find((x) => x.start_date < d && x.end_date >= d);
    if (!r) return d;
    const a = r.start_date, b = addDays(r.end_date, 1);
    const ok = (x) => x > lo && x <= hi;
    const da = Math.abs(new Date(d) - new Date(a)), db = Math.abs(new Date(b) - new Date(d));
    return (da <= db ? [a, b] : [b, a]).find(ok) || d;
  };
  const out = [];
  const block = (from, to, name) => { if (from <= to) out.push({ name, starts_on: from, ends_on: to }); };
  let cursor = league.season_start;
  tours.forEach((t, i) => {
    const before = addDays(t.starts_on, -1);
    if (i === 0) {
      const march = cut(`${t.starts_on.slice(0, 4)}-03-01`, cursor, before);
      if (march > addDays(cursor, 13) && addDays(march, 13) <= before) {
        block(cursor, addDays(march, -1), 'Saisonstart'); block(march, before, 'Frühjahrsklassiker');
      } else block(cursor, before, 'Saisonstart');
    } else block(cursor, before, worlds.some((d) => d >= cursor && d <= before) ? `${t.gap} + WM` : t.gap);
    block(t.starts_on < league.season_start ? league.season_start : t.starts_on,
      t.ends_on > league.season_end ? league.season_end : t.ends_on, t.name);
    cursor = addDays(t.ends_on, 1);
  });
  block(cursor, league.season_end, 'Herbst');
  return out;
}
