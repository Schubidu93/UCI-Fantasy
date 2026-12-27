// Admin-Bereich einer Liga (nur Liga-Admin): Menü mit Symbol und Kurzbeschreibung, jede Zeile öffnet eine eigene Seite.
// Zusätzliche Seiten liefert die Sportart (sport/admin.js: [Schlüssel, Titel, Beschreibung, Symbol]).
import { html } from '../../vendor/preact-htm.js';
import { Settings, Season } from './settings.js';
import { Invite, Members } from './members.js';
import { OfflineImport } from './offline.js';
import { Matchdays } from './matchdays.js';
import { Fixes } from './fixes.js';
import { Log } from './log.js';
import { PART_TITLE } from '../home.js';
import { MenuItem } from '../ui.js';
import { SPORT } from '../../sport/index.js';
import { ADMIN_SECTIONS, ADMIN_VIEWS } from '../../sport/admin.js';

const part = (p) => ({ c }) => html`<${Settings} c=${c} part=${p} />`;
const GROUPS = (l) => [
  ['Liga', [
    ['invite', 'Einladen', 'Link an die Mitspieler schicken', 'link'],
    ['members', 'Mitglieder', 'Teams, freie Plätze und Admin-Rechte', 'users'],
    ['matchdays', 'Spieltage', 'Zeiträume und Fristen der Saison', 'calendar'],
  ]],
  ['Einstellungen', [
    ['general', PART_TITLE.general, 'Name, Tabelle, Saisonstart und -ende', 'gear'],
    ['squad', PART_TITLE.squad, 'Kadergröße, Wertung und Aufstellung', 'shirt'],
    ['draft', PART_TITLE.draft, 'Mitspieler, Draft-Modus und Zeit', 'draft'],
    ['transfers', PART_TITLE.transfers, `Wie freie ${SPORT.many} vergeben werden`, 'swap'],
    ...(l.draft_mode === 'offline' ? [['import', 'Offline-Draft', 'Kader samt Preisen eintragen', 'upload']] : []),
  ]],
  ['Pflege', [
    ...ADMIN_SECTIONS,
    ['fix', 'Korrekturen', 'Punkte, Kader, Karriereende', 'wrench'],
    ['log', 'Protokoll', 'Was der Admin geändert hat', 'log'],
    ['season', 'Saison', 'Neue Saison, Draft zurücksetzen, Liga löschen', 'season'],
  ]],
];
const VIEWS = { general: part('general'), squad: part('squad'), draft: part('draft'), transfers: part('transfers'),
  invite: Invite, members: Members, import: OfflineImport, matchdays: Matchdays, fix: Fixes, log: Log, season: Season, ...ADMIN_VIEWS };

export function Admin({ c, sub }) {
  if (!c.isAdmin) return html`<p class="card muted">Nur für den Liga-Admin.</p>`;
  const groups = GROUPS(c.league);
  const View = VIEWS[sub];
  const base = `#/league/${c.league.id}/admin`;
  if (!View) return html`<div class="stack">${groups.map(([g, items]) => html`<div key=${g}>
      <div class="menu-group">${g}</div>
      <nav class="card menu">${items.map(([k, t, d, i]) => html`<${MenuItem} key=${k} href=${`${base}/${k}`} icon=${i} title=${t} desc=${d}
        danger=${k === 'season'} />`)}</nav></div>`)}</div>`;
  const title = groups.flatMap(([, items]) => items).find(([k]) => k === sub)?.[1];
  return html`<div class="stack">
    <a class="back-link" href=${base}>‹ Admin</a>
    ${title && html`<h2 class="admin-title">${title}</h2>`}
    <${View} c=${c} />
  </div>`;
}
