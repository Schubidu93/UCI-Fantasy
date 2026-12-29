// Reiter Liga → Spieltage: Spieltage als Knöpfe, Rangliste je Spieltag mit Punkten der Athleten, Spielplan.
import { html, useState } from '../vendor/preact-htm.js';
import { NextDeadline } from './deadline.js';
import { fmtDate, fmtPts, fmtUntil, Loading, openRider, rpc, today, useLoad } from '../lib.js';
import { labelText, SPORT } from '../sport/index.js';
import { Medal, TeamBadge } from './ui.js';

const MD_STATUS = (md) => (md.frozen ? 'eingefroren' : md.status === 'closed' ? 'abgeschlossen (Korrekturen 7 Tage)' : md.status === 'running' ? 'läuft' : 'geplant');

export function Results({ c }) {
  const started = c.matchdays.filter((m) => m.status !== 'planned' || m.starts_on <= today());
  const [mdId, setMdId] = useState(started[started.length - 1]?.id || '');
  const details = useLoad(() => (mdId ? rpc('league_point_details', { p_league: c.league.id, p_matchday: mdId }) : Promise.resolve([])), [mdId]);
  const pts = useLoad(() => rpc('league_points', { p_league: c.league.id }), [c.league.id]);
  const [open, setOpen] = useState(null);

  // vor dem ersten Spieltag: Spielplan (zeigt „als Nächstes“); Hinweis nur, wenn noch keine Spieltage angelegt sind
  if (!started.length) return html`<div class="stack">
    <${NextDeadline} c=${c} />
    ${!c.matchdays.length && html`<p class="card muted">Noch keine Spieltage angelegt.${c.isAdmin
      ? html` <a href=${`#/league/${c.league.id}/admin`}>Jetzt anlegen →</a>` : ' Der Admin legt sie fest.'}</p>`}
    <${Schedule} c=${c} />
  </div>`;
  const md = c.matchdays.find((m) => m.id === mdId);
  const rows = (pts.data || []).filter((p) => p.matchday_id === mdId);
  const teams = c.managers.map((m) => ({
    m, total: rows.filter((r) => r.manager_id === m.id).reduce((s, r) => s + Number(r.points), 0),
  })).sort((a, b) => b.total - a.total);

  return html`<div class="stack">
    <${NextDeadline} c=${c} compact />
    <div class="stack tight">
      <div class="md-tabs" role="tablist" aria-label="Spieltag">${started.map((m) => html`<button type="button" role="tab" key=${m.id}
        aria-selected=${m.id === mdId} class=${m.id === mdId ? 'on' : ''} onClick=${() => { setMdId(m.id); setOpen(null); }}>${m.name}</button>`)}</div>
      ${md && html`<span class="muted small">${fmtDate(md.starts_on)} – ${fmtDate(md.ends_on)} · ${MD_STATUS(md)}</span>`}
    </div>
    ${!pts.data || !details.data ? html`<${Loading} error=${pts.error || details.error} />` : html`
      <section class="card"><ul class="rank-list md-rank">${teams.map(({ m, total }) => html`
          <li key=${m.id} class=${`click ${m.id === c.me?.id ? 'me' : ''}`} onClick=${() => setOpen(open === m.id ? null : m.id)} aria-expanded=${open === m.id}>
            <${Medal} pos=${teams.findIndex((t) => t.total === total) + 1} /><${TeamBadge} c=${c} id=${m.id} name=${m.team_name} />
            <span class="rank-team"><span class="rank-name">${m.team_name} <span class="md-chev" aria-hidden="true">${open === m.id ? '▾' : '▸'}</span></span></span>
            <span class="rank-val"><strong>${fmtPts(total)}</strong></span></li>
          ${open === m.id && html`<li class="md-detail" key=${`${m.id}-d`}><${TeamDetail} c=${c} rows=${rows.filter((r) => r.manager_id === m.id)}
              details=${details.data.filter((d) => d.manager_id === m.id)} /></li>`}`)}
        </ul></section>`}
    <${Schedule} c=${c} current=${mdId} />
  </div>`;
}

// Spielplan: alle Spieltage mit Zeitraum, Stichtag und Status – auch künftige
function Schedule({ c, current }) {
  const heute = today();
  if (!c.matchdays.length) return html`<section class="card"><h3>Spielplan</h3>
    <p class="muted small">${c.isAdmin ? `Lege die Spieltage unter Mehr → Admin an (z. B. ${SPORT.matchdayExamples}).` : 'Der Admin hat noch keine Spieltage festgelegt.'}</p></section>`;
  const next = c.matchdays.find((m) => m.ends_on >= heute);
  const tag = (m) => m.frozen ? html`<span class="tag">eingefroren</span>`
    : m.status === 'closed' ? html`<span class="tag">abgeschlossen</span>`
    : m.starts_on <= heute && m.ends_on >= heute ? html`<span class="tag ok">läuft</span>`
    : m === next ? html`<span class="tag warn">als Nächstes</span>` : html`<span class="tag">geplant</span>`;
  return html`<section class="card"><h3>Spielplan</h3>
    <ul class="list md-plan">${c.matchdays.map((m, i) => html`<li key=${m.id} class=${m.id === current ? 'me' : ''}>
      <span class="md-no">${i + 1}</span>
      <span class="md-what"><strong>${m.name}</strong>
        <small>${fmtDate(m.starts_on)} – ${fmtDate(m.ends_on)}</small>
        ${i === 0 ? html`<small>frei bis ${fmtUntil(m.deadline)} (vor dem ersten Spieltag ohne ${SPORT.waiver}-Runde)</small>`
          : c.league.transfer_mode === 'waiver_free'
          ? html`<small>${SPORT.waiver} bis ${fmtUntil(m.waiver_deadline || m.deadline)} · frei bis ${fmtUntil(m.deadline)}</small>`
          : html`<small>${SPORT.waiver}${c.league.scoring_mode === 'lineup' ? ' & Aufstellung' : ''} bis ${fmtUntil(m.deadline)}</small>`}</span>
      ${tag(m)}</li>`)}</ul>
  </section>`;
}

function TeamDetail({ c, rows, details }) {
  if (!rows.length) return html`<p class="muted small">Keine Punkte in diesem Spieltag.</p>`;
  return html`<div class="detail">${rows.sort((a, b) => b.points - a.points).map((r) => html`<div key=${r.athlete_id} class="detail-rider">
    <div class="row between split"><button type="button" class="linkish" title="Ergebnisse anzeigen" onClick=${() => openRider(r.athlete_id)}><strong>${c.riderMap[r.athlete_id]?.name || r.athlete_id}</strong></button>
      <span>${fmtPts(r.points)}${r.overridden ? html` <span class="tag warn" title="vom Admin korrigiert">korrigiert</span>` : ''}</span></div>
    <ul class="list compact">${details.filter((d) => d.athlete_id === r.athlete_id).map((d) => html`<li>
      <span>${d.race_name || d.competition_id} – ${labelText(d.label)}</span>
      <span class="muted">${fmtDate(d.result_date)} · ${fmtPts(d.points)}</span></li>`)}</ul>
  </div>`)}</div>`;
}
