// Kader-Zugehörigkeit im Profil einer Person: „Im Kader von <Team>“ – antippen öffnet den Kader dieses Teams
import { html } from '../vendor/preact-htm.js';
import { q, sb, useLoad } from '../lib.js';

export const teamHref = (league, managerId) => `#/league/${league}/team/${managerId}`;

export function OwnerLine({ league, athleteId, onGo }) {
  const o = useLoad(async () => {
    if (!league || !athleteId) return null;
    const [e] = await q(sb.from('roster_entries').select('manager_id').eq('league_id', league).eq('athlete_id', athleteId).is('released_on', null));
    if (!e) return null;
    const [m] = await q(sb.from('managers').select('id,team_name').eq('id', e.manager_id));
    return m || null;
  }, [league, athleteId]);
  if (!o.data) return null;
  return html`<div class="small owner-line">Im Kader von <a href=${teamHref(league, o.data.id)} onClick=${onGo}><strong>${o.data.team_name}</strong></a></div>`;
}
