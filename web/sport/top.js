// Top-Ergebnisse: einzelne Ergebnisse mit den meisten Punkten in einem Zeitraum (Standard: laufender Spieltag, sonst so viele Tage,
// dass die letzten zwei WorldTour-Rennen drin sind – mindestens 30, sonst eine runde Zahl wie 60 oder 90, siehe recentWindow);
// Filter: freie bzw. vergebene Fahrer, ab dem ersten Spieltag auch nur die Ergebnisse, die einem Team der Liga Punkte gebracht haben
import { html, useState } from '../vendor/preact-htm.js';
import { FilterBar } from '../views/ui.js';
import { daysAgo, flag, fmtDate, fmtPts, Loading, openRider, q, rpc, sb, today, useLoad, useResultOwners } from '../lib.js';
import { labelText } from './index.js';
import { WT } from './races.js';
import { recentWindow } from './periods.js';

const PERIODS = [['7', 'Letzte 7 Tage'], ['30', 'Letzte 30 Tage'], ['year', 'Dieses Jahr'], ['custom', 'Eigener Zeitraum']];
function range(period, from, to, matchdays) {
  const md = period.startsWith('md:') && matchdays.find((m) => `md:${m.id}` === period);
  if (md) return [md.starts_on, md.ends_on < today() ? md.ends_on : today()];
  if (period === 'year') return [`${new Date().getFullYear()}-01-01`, today()];
  if (period === 'custom') return [from || '2023-01-01', to || today()];
  return [daysAgo(Number(period) - 1), today()];
}

// Auswahl bleibt beim Zurückkehren aus einem Fahrerprofil erhalten
const saved = { period: null, from: daysAgo(29), to: today(), team: '' };
const keep = (key, setter) => (v) => { saved[key] = v; setter(v); };

export function TopResults({ c }) {
  const heute = today();
  const started = (c.matchdays || []).filter((m) => m.starts_on <= heute);
  const running = started.find((m) => m.ends_on >= heute);
  // die letzten zwei WorldTour-Rennen (Start) für den Standard-Zeitraum
  const wt = useLoad(() => q(sb.from('competitions').select('start_date').eq('gender', c.league.gender).in('category', WT)
    .not('dataride_id', 'is', null).lte('start_date', heute).order('start_date', { ascending: false }).limit(2)), [c.league.gender]);
  const win = wt.data ? recentWindow(wt.data.map((r) => r.start_date), heute) : 30;
  const [periodRaw, setPeriodRaw] = useState(saved.period || (running ? `md:${running.id}` : ''));
  const ready = !!periodRaw || !!wt.data || !!wt.error;
  // Zeiträume ohne ein einziges Ergebnis mit Punkten (z. B. 7 Tage im Winter) bekommen keinen Knopf
  const filled = useLoad(() => Promise.all(['7', '30', 'year'].map((k) => {
    const [x, y] = range(k, '', '', []);
    return rpc('top_results', { p_gender: c.league.gender, p_from: x, p_to: y, p_limit: 1, p_league: c.league.id, p_manager: null })
      .then((r) => [k, (r || []).length > 0]);
  })).then(Object.fromEntries), [c.league.id, c.league.gender]);
  const periods = (win > 30 ? [...PERIODS.slice(0, 2), [String(win), `Letzte ${win} Tage`], ...PERIODS.slice(2)] : PERIODS)
    .filter(([k]) => filled.data?.[k] !== false || k === String(win));
  const shown = (k) => periods.some(([x]) => x === k);
  const period = !periodRaw || (periodRaw.startsWith('md:') ? !started.some((m) => `md:${m.id}` === periodRaw) : !shown(periodRaw))
    ? String(win) : periodRaw;
  const [from, setFromRaw] = useState(saved.from);
  const [to, setToRaw] = useState(saved.to);
  const [teamRaw, setTeamRaw] = useState(saved.team);
  const setPeriod = keep('period', setPeriodRaw), setFrom = keep('from', setFromRaw), setTo = keep('to', setToRaw);
  const setTeam = keep('team', setTeamRaw);
  // „frei“/„vergeben“ nach den Kadern von heute
  const team = started.length && c.managers.some((m) => m.id === teamRaw) ? teamRaw : '';
  const who = ['free', 'taken'].includes(teamRaw) ? teamRaw : '';
  const [a, b] = range(period, from, to, started);
  const list = useLoad(() => (ready ? rpc('top_results', { p_gender: c.league.gender, p_from: a, p_to: b, p_limit: 300,
    p_league: c.league.id, p_manager: team || null }) : Promise.resolve(null)), [c.league.id, c.league.gender, a, b, team, ready]);
  const rows = (list.data || []).filter((r) => !who || (who === 'free') === !c.owner[r.athlete_id]).slice(0, 100);
  const counted = useResultOwners(c, rows.map((r) => r.competition_id));   // Team, für das ein Ergebnis gezählt hat

  return html`<section class="card">
    <h2>Top-Ergebnisse</h2>
    <p class="muted small">Die einzelnen Ergebnisse mit den meisten Punkten.${team ? ' Nur Ergebnisse, die diesem Team in der Liga Punkte gebracht haben.' : ''}</p>
    <${FilterBar} count=${[team || who].filter(Boolean).length} onReset=${() => { setTeam(''); }}
      chips=${[...[...started].reverse().map((m) => ({ key: m.id, label: m.name, on: period === `md:${m.id}`, onClick: () => setPeriod(`md:${m.id}`) })),
        ...periods.map(([k, l]) => ({ key: k, label: l, on: period === k, onClick: () => setPeriod(k) }))]}>
      <select value=${team || who} onChange=${(e) => setTeam(e.target.value)} aria-label="Team">
        <option value="">Alle Fahrer</option><option value="free">Freie Fahrer</option><option value="taken">In einem Kader</option>
        ${started.length > 0 && html`<optgroup label="Gezählt für">${c.managers.map((m) => html`<option value=${m.id}>${m.team_name}</option>`)}</optgroup>`}</select>
    <//>
    ${period === 'custom' && html`<div class="date-range">
      <label>von<input type="date" value=${from} max=${to} onChange=${(e) => setFrom(e.target.value)} /></label>
      <label>bis<input type="date" value=${to} min=${from} onChange=${(e) => setTo(e.target.value)} /></label></div>`}
    ${!list.data ? html`<${Loading} error=${list.error} />` : rows.length === 0 ? html`<p class="muted">Keine Ergebnisse mit Punkten in diesem Zeitraum.</p>` : html`
      <ul class="list compact">${rows.map((r, i) => {
        const owner = counted(r.athlete_id, r.competition_id);
        const holder = !owner && c.managerMap[c.owner[r.athlete_id]];   // heute im Kader, Ergebnis hat (noch) nicht gezählt
        return html`<li key=${`${r.athlete_id}|${r.competition_id}|${r.label}`} class=${`pts-right${owner && owner.id === c.me?.id ? ' me' : ''}`}>
          <span><span class="res-place">${i + 1}.</span>${' '}
            ${c.riderMap[r.athlete_id]?.nation ? `${flag(c.riderMap[r.athlete_id].nation)} ` : ''}<button type="button" class="linkish" onClick=${() => openRider(r.athlete_id)}>${c.riderMap[r.athlete_id]?.name || r.athlete_id}</button>
            <small class="muted"><br />${r.competition || r.competition_id}${r.category ? ` (${r.category})` : ''} · ${labelText(r.label)}${r.rank ? ` · Platz ${r.rank}` : ''}
              <span class="one-line">${fmtDate(r.result_date)}</span>
              ${(owner || holder) && html`<span class="one-line">${owner ? `für ${owner.team_name}` : `Kader: ${holder.team_name}`}</span>`}</small></span>
          <span class="top-val"><strong>${fmtPts(r.points)}</strong><small class="muted">Pkt.</small></span></li>`;
      })}</ul>`}
  </section>`;
}
