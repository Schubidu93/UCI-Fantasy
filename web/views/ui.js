// Gestaltungs-Bausteine für alle Seiten: Team-Kürzel mit Farbe, Medaillen, Auf-/Abstieg, Linien-Symbole, Ranglisten-Zeilen
// Erwartet den Liga-Kontext c (managers, me). Ohne gewähltes Logo (managers.logo) entstehen Farbe und Kürzel aus dem Team.
import { html, useState } from '../vendor/preact-htm.js';
import { fmtDate, fmtPts } from '../lib.js';
import { SPORT_LOGOS } from '../sport/logos.js';

// gleiche Farbe je Team überall (Kürzel, Verlauf): Reihenfolge der Manager in der Liga
export const TEAM_COLORS = ['#e5532f', '#2f80ed', '#14a37f', '#8b5cf6', '#f59e0b', '#d6336c', '#0c8599', '#5c940d',
  '#c2255c', '#364fc7', '#e67700', '#087f5b', '#9c36b5', '#c92a2a', '#1971c2', '#66a80f', '#a61e4d', '#0b7285', '#5f3dc4', '#862e9c'];
export function teamColor(c, id) {
  const own = parseLogo(c.managerMap?.[id]?.logo).color;
  return TEAM_COLORS[own != null ? own : defaultColor(c, id)];
}
/** Farbe ohne eigenes Logo: Reihenfolge des Teams in der Liga */
export function defaultColor(c, id) {
  const i = (c.managers || []).findIndex((m) => m.id === id);
  return (i < 0 ? 0 : i) % TEAM_COLORS.length;
}
/** Kürzel aus dem Teamnamen: Anfangsbuchstaben der ersten zwei Wörter, sonst die ersten zwei Buchstaben */
export function teamInitials(name) {
  const w = String(name || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  const s = w.length >= 2 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2);
  return s.toUpperCase();
}
export function TeamBadge({ c, id, name, logo }) {
  const l = parseLogo(logo !== undefined ? logo : c.managerMap?.[id]?.logo);
  if (l.kind === 'img') return html`<img class="team-badge" src=${l.src} alt="" />`;
  return html`<span class="team-badge" style=${`background:${teamColor(c, id)}`} aria-hidden="true">${l.kind === 'sym'
    ? html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"
        dangerouslySetInnerHTML=${{ __html: LOGO_SYMBOLS[l.sym] }}></svg>`
    : teamInitials(name || c.managerMap?.[id]?.team_name)}</span>`;
}

/** Team wählen (Kader, Punkte): Logo und Auswahlliste, das eigene Team mit „(du)“ */
export const TeamSelect = ({ c, value, onChange }) => html`<label class="inline team-select"><${TeamBadge} c=${c} id=${value} />
  <select aria-label="Team" value=${value} onChange=${(e) => onChange(e.target.value)}>
    ${c.managers.map((x) => html`<option value=${x.id}>${x.team_name}${x.id === c.me?.id ? ' (du)' : ''}</option>`)}
  </select></label>`;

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
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14a6 6 0 0 1 3 6"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4L12 5.6M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  shirt: '<path d="M8 3h8l5 4-3 3-2-1v12H8V9l-2 1-3-3z"/>',
  draft: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  wrench: '<path d="M14.5 6.5a4 4 0 0 0 5 5L21 13l-8 8-3-3 8-8M14.5 6.5 13 3a4 4 0 0 0-5 5L3 13"/>',
  log: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5"/>',
  season: '<path d="M4 21V4M4 4h12l-2 4 2 4H4"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  home: '<path d="M3 11 12 4l9 7M5 10v10h14V10"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/>',
};
export const Ico = ({ name, cls = '' }) => html`<svg class=${`ico ${cls}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: ICONS[name] || '' }}></svg>`;

/** Zeile im Menü (z. B. Admin): Symbol, Titel, Kurzbeschreibung, Pfeil */
export const MenuItem = ({ href, icon, title, desc, danger }) => html`<a class=${`menu-item ${danger ? 'danger-item' : ''}`} href=${href}>
  <span class="menu-ico"><${Ico} name=${icon} /></span><span class="menu-text"><strong>${title}</strong>${desc && html`<small>${desc}</small>`}</span>
  <span class="menu-chev" aria-hidden="true">›</span></a>`;

/** Auswahl als Karten mit kurzer Erklärung statt Auswahlliste: options = [[Wert, Titel, Erklärung], …] */
export const Choice = ({ label, value, options, onChange, disabled }) => html`<div class="span2 choice" role="radiogroup" aria-label=${label}>
  <span class="label-text">${label}</span>
  ${options.map(([k, t, d]) => html`<button type="button" key=${k} role="radio" aria-checked=${k === value} class=${`choice-card ${k === value ? 'on' : ''}`}
    disabled=${disabled} onClick=${() => k !== value && onChange(k)}><strong>${t}</strong>${d && html`<small>${d}</small>`}</button>`)}
</div>`;

/** Zahl mit Schnellwahl-Knöpfen (z. B. Mitspieler: 4 · 6 · 8 · 10 · 12), daneben frei eingeben */
export const NumberChips = ({ label, value, chips, min, max, onChange, disabled }) => html`<div class="span2 num-chips">
  <label>${label}<input type="number" min=${min} max=${max} value=${value} disabled=${disabled} onInput=${(e) => onChange(e.target.value)} /></label>
  <div class="num-chip-row" role="group" aria-label=${label}>${chips.map((n) => html`<button type="button" key=${n} class=${`num-chip ${+value === n ? 'on' : ''}`}
    disabled=${disabled} onClick=${() => onChange(String(n))}>${n}</button>`)}</div>
</div>`;

/** Filterleiste: wischbare Knöpfe für die häufigsten Filter, dahinter „Filter · n“ für den Rest (aufklappbar, mit Zurücksetzen).
 *  search = Suchfeld (daneben der Knopf), chips = [{ key, label, on, onClick }], count = Zahl der aktiven Filter im aufklappbaren Teil */
export function FilterBar({ search, chips, count, onReset, children }) {
  const [open, setOpen] = useState(false);
  const button = html`<button type="button" class=${`filter-more ${count ? 'on' : ''}`} aria-expanded=${open} onClick=${() => setOpen(!open)}>
    <${Ico} name="filter" /> ${count ? `Filter · ${count}` : 'Filter'}</button>`;
  const tabs = chips.length > 0 && html`<div class="md-tabs" role="group" aria-label="Schnellfilter">${chips.map((x) => html`<button type="button" key=${x.key}
    class=${x.on ? 'on' : ''} aria-pressed=${!!x.on} onClick=${x.onClick}>${x.label}</button>`)}</div>`;
  // ohne Suchfeld: „Filter“ vorn in derselben Zeile wie die Knöpfe
  return html`<div class="filter-bar">
    ${search ? html`<div class="filter-top">${search}${button}</div>${tabs}` : html`<div class="filter-top filter-row">${button}${tabs}</div>`}
    ${open && html`<div class="filter-panel">${children}
      ${count > 0 && html`<button type="button" class="ghost small" onClick=${onReset}>Filter zurücksetzen</button>`}</div>`}
  </div>`;
}

/** Kennzahlen nebeneinander: [[Wert, Bezeichnung], …] */
// Karriereende/Sperre im Profil (Admin → Korrekturen, admin_mark_inactive): Grund, Ende der Sperre, Quelle
export const INACTIVE_REASONS = { suspended: 'Gesperrt', provisional: 'Vorläufig gesperrt', retired: 'Karriereende' };
export const InactiveNote = ({ r }) => (r?.inactive ? html`<p class="note warn small">
  <strong>${r.inactive_reason === 'retired' ? '🏁' : '🚫'} ${INACTIVE_REASONS[r.inactive_reason] || 'Nicht aktiv (Karriereende oder Sperre)'}${r.inactive_until ? ` bis ${fmtDate(r.inactive_until)}` : ''}</strong>
  ${r.inactive_url && html` · <a href=${r.inactive_url} target="_blank" rel="noopener">Quelle ↗</a>`}
  <br />Holt keine neuen Punkte; im Kader sofort ersetzbar.</p>` : '');

export const StatTiles = ({ items }) => html`<div class="stat-tiles">${items.filter(Boolean).map(([v, l]) => html`<div key=${l}>
  <strong>${v}</strong><span>${l}</span></div>`)}</div>`;

// Team-Logo (managers.logo): leer = Kürzel in der Teamfarbe, „ini:<Farbe>“ = Kürzel in gewählter Farbe,
// „sym:<Symbol>:<Farbe>“ = Symbol, sonst ein kleines eigenes Bild (data:image/…, im Browser auf 128 px verkleinert)
// zuerst die der Sportart (web/sport/logos.js), dann allgemeine
export const LOGO_SYMBOLS = {
  ...SPORT_LOGOS,
  blitz: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  flamme: '<path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-7 0 2 1 3 2 3 0-3-1-5 1-8z"/>',
  krone: '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5z"/>',
  stern: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
  rakete: '<path d="M12 2c4 3 5 8 4 13H8C7 10 8 5 12 2z"/><path d="m8 15-3 4h4m7-4 3 4h-4M12 9h.01"/>',
  schild: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  ziel: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  berg: '<path d="M2 20 9 8l4 6 3-4 6 10z"/>',
  welle: '<path d="M2 10c2-3 4-3 6 0s4 3 6 0 4-3 6 0M2 16c2-3 4-3 6 0s4 3 6 0 4-3 6 0"/>',
  diamant: '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20"/>',
  herz: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z"/>',
  sonne: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  pokal: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
  adler: '<path d="M2 8c4 0 7 2 10 6 3-4 6-6 10-6-2 3-5 5-7 5l-3 7-3-7c-2 0-5-2-7-5z"/>',
  anker: '<circle cx="12" cy="5" r="2"/><path d="M12 7v14M5 13a7 7 0 0 0 14 0M8 11h8"/>',
};
/** Logo-Text → { kind: 'ini'|'sym'|'img', color, sym, src } */
export function parseLogo(logo) {
  const s = String(logo || '');
  if (s.startsWith('data:image/')) return { kind: 'img', src: s };
  const [k, a, b] = s.split(':');
  if (k === 'sym' && LOGO_SYMBOLS[a]) return { kind: 'sym', sym: a, color: TEAM_COLORS[Number(b)] ? Number(b) : null };
  if (k === 'ini' && TEAM_COLORS[Number(a)]) return { kind: 'ini', color: Number(a) };
  return { kind: 'ini', color: null };
}

/** eigenes Bild: mittig quadratisch zuschneiden und auf 128 px verkleinern (JPEG, wenige KB) */
export function squareImage(file, size = 128) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = cv.height = size;
      const ctx = cv.getContext('2d');
      const side = Math.min(img.width, img.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(img.src);
      resolve(cv.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('Das Bild konnte nicht gelesen werden.'));
    img.src = URL.createObjectURL(file);
  });
}
