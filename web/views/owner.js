// Kader-Zugehörigkeit im Profil einer Person: „Im Kader von <Team>“ – antippen öffnet den Kader dieses Teams. Dazu die
// Geschäfte: freie Person per Antrag bzw. in der freien Phase sofort holen, Person eines anderen Teams zum Tausch vorschlagen.
// Was möglich ist, sagt die Datenbank (athlete_market); die Formulare sind die üblichen auf den Seiten Waiver und Team.
import { html } from '../vendor/preact-htm.js';
import { rpc, useLoad } from '../lib.js';
import { SPORT } from '../sport/index.js';
import { Ico } from './ui.js';

export const teamHref = (league, managerId) => `#/league/${league}/team/${managerId}`;
export const claimHref = (league, athleteId) => `#/league/${league}/waiver/${athleteId}`;
export const tradeHref = (league, athleteId) => `#/league/${league}/trade/${athleteId}`;

export function OwnerLine({ league, athleteId, onGo }) {
  const o = useLoad(() => (league && athleteId ? rpc('athlete_market', { p_league: league, p_athlete: athleteId }) : null), [league, athleteId]);
  const m = o.data;
  if (!m) return null;
  const other = m.owner && m.owner !== m.me;
  const go = (href) => () => { onGo?.(); location.hash = href; };
  return html`<div class="stack-sm">
    ${m.owner && html`<div class="small owner-line">Im Kader von <a href=${teamHref(league, m.owner)} onClick=${onGo}><strong>${m.owner_team}</strong></a></div>`}
    ${m.active && (other || (m.free && m.phase)) && html`<div class="row">
      ${other && html`<button class="small" onClick=${go(tradeHref(league, athleteId))}><${Ico} name="swap" /> Tausch vorschlagen</button>`}
      ${!other && html`<button class="small primary" onClick=${go(claimHref(league, athleteId))}>${m.phase === 'free' ? 'Holen' : `${SPORT.waiver}-Antrag`}</button>`}
    </div>`}
  </div>`;
}
