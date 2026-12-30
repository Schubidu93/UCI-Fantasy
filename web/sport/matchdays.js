// Spieltag-Vorschläge im Radsport: die drei großen Rundfahrten (aus dem UCI-Kalender) sind je ein eigener Spieltag,
// dazwischen Rennblöcke; kein WorldTour-Rennen wird geteilt.
import { html } from '../vendor/preact-htm.js';
import { proposal } from '../views/admin/proposal.js';
import { planMatchdays } from './matchday-plan.js';
import { all, sb } from '../lib.js';

export const EMPTY_HINT = 'Noch keine Spieltage. Am schnellsten: unten „Spieltage automatisch vorschlagen“ → „Aus Rennkalender“ → „Alle anlegen“.';
export const NAME_PLACEHOLDER = 'z. B. Tour de France';

async function calendarProposal(league) {
  const races = await all(() => sb.from('competitions').select('name,category,start_date,end_date')
    .eq('gender', league.gender).lte('start_date', league.season_end).gte('end_date', league.season_start)
    .not('start_date', 'is', null).order('start_date'));
  return planMatchdays(league, races);
}

/** Spieltage, die eine neue Liga gleich bekommt (Admin kann sie danach ändern): Rennblöcke aus dem Kalender */
export const defaultMatchdays = (league) => calendarProposal(league);

/** Knöpfe für „Spieltage automatisch vorschlagen“ (Admin → Spieltage) */
export function MatchdayProposals({ c, setGen, a }) {
  return html`<div class="row">
        <button class="primary" onClick=${() => a.run(async () => {
          const p = await calendarProposal(c.league);
          if (!p) throw new Error('Für diese Saison sind noch keine großen Rundfahrten im Kalender – nimm vorerst „Monatlich“.');
          setGen(p);
        })}>Aus Rennkalender</button>
        <button onClick=${() => setGen(proposal('monthly', c.league.season_start, c.league.season_end))}>Monatlich</button>
        <button onClick=${() => setGen(proposal('weekly', c.league.season_start, c.league.season_end))}>Wöchentlich</button>
      </div>`;
}
