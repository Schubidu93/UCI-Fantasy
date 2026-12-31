// Fahrer-Fenster: Stammdaten und alle Ergebnisse (Rang, Zeit, UCI-Punkte) – Klick springt ins Rennen
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { describeEvent } from './races.js';
import { all, flag, fmtPts, Loading, q, sb, teamName } from '../lib.js';
import { DraftActions } from '../views/draftactions.js';
import { OwnerLine } from '../views/owner.js';
import { InactiveNote, StatTiles } from '../views/ui.js';
import { resultText } from './times.js';

// Ergebnisse werden ab dieser Saison geladen; ältere Einzeldaten sind lückenhaft und werden nicht angezeigt
const FIRST_YEAR = 2023;

// Zwischenstand einer Rundfahrt nach einer Etappe, z. B. „Etappe 7 · GC“
const isInterim = (x) => /^(Etappe \d+|Prolog) · /.test(describeEvent(x.ev.stage_name, x.ev.event_name));
// Berg-, Punkte- und Nebenwertungen nach einzelnen Etappen ohne UCI-Punkte – nur die Endwertung zählt
const interimSide = (x) => isInterim(x) && !/ · GC$/.test(describeEvent(x.ev.stage_name, x.ev.event_name)) && !Number(x.points);

// Eintagesrennen (Klasse 1.x) haben kein GC – dort heißt die Wertung „Ergebnis“
const label = (x) => {
  const l = describeEvent(x.ev.stage_name, x.ev.event_name);
  return l === 'GC' && /^1\./.test(x.race?.category || '') ? 'Ergebnis' : l;
};

// Platz 1–3 als Gold/Silber/Bronze – nicht bei Zwischenständen in Rundfahrten (z. B. „Etappe 7 · GC“)
function placeLabel(x) {
  if (x.rank_text && !/^\d+$/.test(x.rank_text)) return html`<span class="muted">${x.rank_text}</span>`;
  if (!x.rank) return '';
  return x.rank <= 3 && !isInterim(x) ? html`<span class=${`medal m${x.rank}`}>${x.rank}.</span>` : `${x.rank}.`;
}
// „28.08.“ – das Jahr steht schon oben im Reiter
const shortDate = (d) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.` : '');

const leagueId = () => (location.hash.match(/^#\/league\/([^/]+)/) || [])[1];

// Stücke einer Liste gleichzeitig abfragen (lange id-Listen passen nicht in eine Adresse)
const inChunks = async (list, size, query) => {
  const parts = [];
  for (let i = 0; i < list.length; i += size) parts.push(q(query(list.slice(i, i + size))));
  return (await Promise.all(parts)).flat();
};

// Anfragen so weit wie möglich gleichzeitig (nacheinander summierten sich die Wartezeiten im Mobilfunknetz auf mehrere Sekunden)
async function loadRider(slug) {
  const [[rider], rows, stats] = await Promise.all([
    q(sb.from('athletes').select('*').eq('id', slug)),
    all(() => sb.from('event_results').select('event_id,rank,rank_text,result,points').eq('athlete_id', slug).order('event_id')),
    // Saisonplätze aller Jahre direkt mitladen (fest gespeichert, keine Berechnung nötig)
    q(sb.from('athlete_season_stats').select('year,season_rank,points,athletes').eq('athlete_id', slug)),
  ]);
  const ids = [...new Set(rows.map((r) => r.event_id))];
  const [eventRows, winnerRows] = await Promise.all([
    inChunks(ids, 150, (part) => sb.from('race_events').select('id,competition_id,stage_name,stage_no,event_name,event_date').in('id', part)),
    // Siegerzeit je Wertung – alle anderen sehen ihren Rückstand
    inChunks(ids, 150, (part) => sb.from('event_results').select('event_id,result').eq('rank', 1).in('event_id', part)),
  ]);
  const events = Object.fromEntries(eventRows.map((e) => [e.id, e]));
  const winner = {};
  for (const w of winnerRows) winner[w.event_id] ??= w.result;
  const slugs = [...new Set(eventRows.map((e) => e.competition_id))];
  const races = Object.fromEntries((await inChunks(slugs, 100, (part) => sb.from('competitions').select('id,name,category,country,start_date,season').in('id', part)))
    .map((r) => [r.id, r]));
  const season = Object.fromEntries(stats.map((x) => [x.year, x]));
  const results = rows.filter((r) => events[r.event_id]).map((r) => ({ ...r, result: resultText(r.result, winner[r.event_id], r.rank), ev: events[r.event_id], race: races[events[r.event_id].competition_id] }));
  return { rider, results, season };
}

export function RiderModal() {
  const [slug, setSlug] = useState(null);
  const [year, setYear] = useState(null);
  const [allPlaces, setAllPlaces] = useState(false);
  const [byPoints, setByPoints] = useState(false);   // false = nach Datum (je Rennen), true = beste Ergebnisse zuerst
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const open = (e) => { setSlug(e.detail); setData(null); setError(null); setYear(null); setByPoints(false); };
    const esc = (e) => { if (e.key === 'Escape') setSlug(null); };
    addEventListener('rider:open', open);
    addEventListener('keydown', esc);
    return () => { removeEventListener('rider:open', open); removeEventListener('keydown', esc); };
  }, []);

  useEffect(() => {
    if (!slug) return;
    let alive = true;
    loadRider(slug).then((d) => alive && setData(d)).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [slug]);

  const r = data?.rider;
  // Kalenderjahr des Ergebnisses
  const yearOf = (x) => +(x.ev.event_date || x.race?.start_date || '0').slice(0, 4);
  const withPoints = (data?.results || []).filter((x) => Number(x.points) > 0);
  const years = [...new Set(withPoints.map(yearOf))].filter((yy) => yy >= FIRST_YEAR).sort();
  const thisYear = new Date().getFullYear();
  const y = year || (years.includes(thisYear) ? thisYear : years[years.length - 1]);
  const shown = (allPlaces ? data?.results || [] : withPoints).filter((x) => yearOf(x) === y && !interimSide(x))
    .sort((a, b) => (b.ev.event_date || '').localeCompare(a.ev.event_date || '') || a.ev.id - b.ev.id);
  const total = withPoints.filter((x) => yearOf(x) === y).reduce((s, x) => s + Number(x.points), 0);
  // Oben immer die aktuelle UCI-Weltrangliste, darunter Punkte und Platz im gewählten Jahr
  const sr = data?.season?.[y];
  const rankLine = r && (r.pool_rank ? `UCI-Rang ${r.pool_rank} · ${fmtPts(r.ranking_points)} Ranking-Punkte` : 'Kein aktueller UCI-Rang');
  const groups = [];
  for (const x of shown) {
    let g = groups.find((grp) => grp.slug === x.ev.competition_id);
    if (!g) groups.push(g = { slug: x.ev.competition_id, race: x.race, rows: [], sum: 0 });
    g.rows.push(x); g.sum += Number(x.points) || 0;
  }
  // Rundfahrten: die Gesamtwertung (GC) immer ganz oben, darunter die Tage neueste zuerst
  for (const g of groups) g.rows.sort((a, b) => (label(b) === 'GC') - (label(a) === 'GC'));
  // Beste Ergebnisse: jedes einzelne Ergebnis mit Punkten, absteigend
  const best = withPoints.filter((x) => yearOf(x) === y)
    .sort((a, b) => Number(b.points) - Number(a.points) || (b.ev.event_date || '').localeCompare(a.ev.event_date || ''));
  const L = leagueId();
  const row = (x, withRace) => html`<div key=${x.event_id} class=${`res-row ${L ? 'clickable' : ''} ${isInterim(x) ? 'interim' : ''}`} onClick=${() => go(x)} title=${L ? 'Ganzes Ergebnis anzeigen' : ''}>
    <span class="res-date">${shortDate(x.ev.event_date)}</span>
    <span class="res-what">${withRace
      ? html`<b>${x.race?.country ? `${flag(x.race.country)} ` : ''}${x.race?.name || x.ev.competition_id}</b><small>${label(x)}${x.result ? ` · ${x.result}` : ''}</small>`
      : html`${label(x)}${x.result ? html`<small>${x.result}</small>` : ''}`}</span>
    <span class="res-place">${placeLabel(x)}</span>
    <span class="res-pts">${Number(x.points) ? fmtPts(x.points) : ''}</span>
  </div>`;
  const go = (x) => { if (!L) return; setSlug(null); location.hash = `#/league/${L}/races/${encodeURIComponent(x.ev.competition_id)}/${x.ev.id}`; };

  if (!slug) return null;
  return html`<div class="modal-back" onClick=${() => setSlug(null)}>
    <div class=${`modal card${data ? '' : ' loading'}`} role="dialog" aria-modal="true" aria-label="Fahrer" onClick=${(e) => e.stopPropagation()}>
      <div class="modal-head">
        <div class="modal-title">
          <h2>${r?.nation ? `${flag(r.nation)} ` : ''}${r?.name || html`<span class="skeleton-line"></span>`}</h2>
          ${r && html`<div class="muted small">${[r.nation && r.nation.trim(),
            r.birth_date && `${r.birth_date.slice(0, 4)} (${Math.floor((Date.now() - new Date(r.birth_date)) / 31557600000)} J.)`,
            teamName(r.team)].filter(Boolean).join(' · ')}</div>`}
          ${rankLine && html`<div class="small"><strong>${rankLine}</strong></div>`}
          ${r && y && html`<${StatTiles} items=${[[fmtPts(total), `Punkte ${y}`], [sr ? `${sr.season_rank}.` : '–', `Platz ${y}`]]} />`}
          <${InactiveNote} r=${r} />
          ${r && L && html`<${OwnerLine} league=${L} athleteId=${r.id} onGo=${() => setSlug(null)} />`}
          ${r && L && html`<${DraftActions} league=${L} athleteId=${r.id} name=${r.name} />`}
        </div>
        <button class="ghost small" onClick=${() => setSlug(null)} aria-label="Schließen">✕</button>
      </div>
      ${error ? html`<p class="note err">${error}</p>` : !data ? html`<${Loading} lines=${8} />` : html`
        <h3 class="res-title">Ergebnisse</h3>
        <div class="md-tabs" role="group" aria-label="Jahr und Sortierung">${years.length > 1 && years.map((yy) =>
          html`<button type="button" key=${yy} class=${yy === y ? 'on' : ''} onClick=${() => setYear(yy)}>${yy}</button>`)}
          <button type="button" class=${byPoints ? 'on' : ''} aria-pressed=${byPoints} onClick=${() => setByPoints(!byPoints)}>Beste zuerst</button>
          ${!byPoints && html`<button type="button" class=${!allPlaces ? 'on' : ''} aria-pressed=${!allPlaces} onClick=${() => setAllPlaces(!allPlaces)}>Nur mit Punkten</button>`}</div>
        ${(byPoints ? best : shown).length === 0 ? html`<p class="muted">Keine Ergebnisse${y ? ` in ${y}` : ''}.</p>` : html`<div class="modal-body">
          <div class="res-row res-head">
            <button class=${`linkish ${!byPoints ? 'sorted' : ''}`} onClick=${() => setByPoints(false)}>Datum${!byPoints ? ' ▾' : ''}</button>
            <span>${byPoints ? 'Rennen · Wertung' : 'Wertung · Zeit'}</span><span class="res-place">Platz</span>
            <button class=${`linkish res-pts ${byPoints ? 'sorted' : ''}`} onClick=${() => setByPoints(true)}>Pkt.${byPoints ? ' ▾' : ''}</button>
          </div>
          ${byPoints
            ? html`<div class="res-table">${best.map((x) => row(x, true))}</div>`
            : groups.map((g) => html`<div class="detail-rider" key=${g.slug}>
              <div class="row between split"><strong>${g.race?.country ? `${flag(g.race.country)} ` : ''}${g.race?.name || g.slug}${g.race?.category ? html` <span class="tag">${g.race.category}</span>` : ''}</strong>
                <span>${g.sum ? fmtPts(g.sum) : ''}</span></div>
              <div class="res-table">${g.rows.map((x) => row(x, false))}</div>
            </div>`)}
        </div>`}`}
      <p class="muted small">Quelle: UCI DataRide. Antippen öffnet das ganze Ergebnis.</p>
    </div>
  </div>`;
}
