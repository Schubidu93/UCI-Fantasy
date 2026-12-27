// Gestaltungs-Bausteine für alle Seiten: Team-Kürzel mit Farbe, Medaillen, Auf-/Abstieg, Linien-Symbole, Ranglisten-Zeilen
// Erwartet den Liga-Kontext c (managers, me); Farben und Kürzel entstehen aus den Teams, nichts wird gespeichert.
import { html } from '../vendor/preact-htm.js';
import { fmtPts } from '../lib.js';

// gleiche Farbe je Team überall (Kürzel, Verlauf): Reihenfolge der Manager in der Liga
export const TEAM_COLORS = ['#e5532f', '#2f80ed', '#14a37f', '#8b5cf6', '#f59e0b', '#d6336c', '#0c8599', '#5c940d',
  '#c2255c', '#364fc7', '#e67700', '#087f5b', '#9c36b5', '#c92a2a', '#1971c2', '#66a80f', '#a61e4d', '#0b7285', '#5f3dc4', '#862e9c'];
export function teamColor(c, id) {
  const i = (c.managers || []).findIndex((m) => m.id === id);
  return TEAM_COLORS[(i < 0 ? 0 : i) % TEAM_COLORS.length];
}
/** Kürzel aus dem Teamnamen: Anfangsbuchstaben der ersten zwei Wörter, sonst die ersten zwei Buchstaben */
export function teamInitials(name) {
  const w = String(name || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  const s = w.length >= 2 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2);
  return s.toUpperCase();
}
export const TeamBadge = ({ c, id, name }) => html`<span class="team-badge" style=${`background:${teamColor(c, id)}`} aria-hidden="true">
  ${teamInitials(name || c.managerMap?.[id]?.team_name)}</span>`;

/** Platz als Kreis, 1–3 in Gold, Silber und Bronze */
export const Medal = ({ pos }) => html`<span class=${`rank-medal ${pos >= 1 && pos <= 3 ? `medal m${pos}` : ''}`}>${pos}</span>`;

/** Veränderung in der Tabelle: ▲ 2 (aufgestiegen), ▼ 1 (abgestiegen), – (gleich) */
export const Trend = ({ d }) => (d == null ? ''
  : d > 0 ? html`<span class="trend up" title=${`${d} Plätze besser als vor dem letzten Spieltag`}>▲ ${d}</span>`
    : d < 0 ? html`<span class="trend down" title=${`${-d} Plätze schlechter als vor dem letzten Spieltag`}>▼ ${-d}</span>`
      : '');

/** Plätze vor dem letzten gewerteten Spieltag → Veränderung je Manager (nur Gesamtpunkte, ohne Duell-Modus) */
export function rankTrend(table, points, matchdays) {
  const mds = matchdays.filter((m) => m.status !== 'planned');
  if (mds.length < 2) return {};
  const last = mds[mds.length - 1].id;
  const before = table.map((r) => ({ id: r.manager_id,
    pts: points.filter((p) => p.manager_id === r.manager_id && p.matchday_id !== last).reduce((s, p) => s + Number(p.points), 0) }));
  const pos = (v) => before.filter((x) => x.pts > v).length + 1;
  return Object.fromEntries(table.map((r) => [r.manager_id, pos(before.find((x) => x.id === r.manager_id).pts) - r.position]));
}

/** Rangliste: Medaille, Team-Kürzel, Name mit Zusatzzeile, Wert rechts (eigene Zeile hervorgehoben) */
export function RankList({ c, rows, value, sub, trend = {}, extra }) {
  return html`<ul class="rank-list">${rows.map((r) => html`<li key=${r.manager_id} class=${r.manager_id === c.me?.id ? 'me' : ''}>
    <${Medal} pos=${r.position} /><${TeamBadge} c=${c} id=${r.manager_id} name=${r.team_name} />
    <span class="rank-team"><span class="rank-name">${r.team_name}${extra?.(r) || ''}</span>
      ${sub && html`<span class="rank-sub">${sub(r)}</span>`}</span>
    <span class="rank-val"><strong>${value ? value(r) : fmtPts(r.total)}</strong><${Trend} d=${trend[r.manager_id]} /></span>
  </li>`)}</ul>`;
}

// Linien-Symbole (gleicher Stil wie die Menüleiste) statt Emojis
const ICONS = {
  clock: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/>',
  swap: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  medal: '<circle cx="12" cy="15" r="6"/><path d="M8.5 10 6 3h4l2 4 2-4h4l-2.5 7"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  share: '<path d="M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>',
  vs: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"/>',
};
export const Ico = ({ name, cls = '' }) => html`<svg class=${`ico ${cls}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: ICONS[name] || '' }}></svg>`;

/** Kennzahlen nebeneinander: [[Wert, Bezeichnung], …] */
export const StatTiles = ({ items }) => html`<div class="stat-tiles">${items.filter(Boolean).map(([v, l]) => html`<div key=${l}>
  <strong>${v}</strong><span>${l}</span></div>`)}</div>`;
