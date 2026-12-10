import { html, useState } from '../vendor/preact-htm.js';
import { draftCosts, fmtDate, fmtPts, Loading, rpc, useLoad } from '../lib.js';
import { ShareButton } from './share.js';

const COLORS = ['#2a6fdb', '#e8590c', '#2f9e44', '#c2255c', '#7048e8', '#0c8599', '#f08c00', '#5c940d',
  '#d6336c', '#1971c2', '#e67700', '#087f5b', '#9c36b5', '#c92a2a', '#364fc7', '#66a80f', '#a61e4d', '#0b7285', '#5f3dc4', '#862e9c'];

export function Table({ c }) {
  const table = useLoad(() => rpc('league_table', { p_league: c.league.id }), [c.league.id]);
  const pts = useLoad(() => rpc('league_points', { p_league: c.league.id }), [c.league.id]);
  const duel = c.league.table_mode === 'duel';
  const duels = useLoad(() => (duel ? rpc('league_duels', { p_league: c.league.id }) : Promise.resolve([])), [c.league.id, duel]);
  // 🏆 hinter dem Meister (beendete Liga) bzw. dem Titelverteidiger aus der Vorsaison
  const champ = useLoad(async () => (await rpc('league_champions')).find((x) => x.league_id === c.league.id) || {}, [c.league.id]);
  const [view, setView] = useState('total');
  if (!table.data || !pts.data || !duels.data) return html`<${Loading} error=${table.error || pts.error || duels.error} />`;

  const mds = c.matchdays.filter((m) => m.status !== 'planned');
  const faab = c.league.waiver_mode === 'faab';   // Budget zählt nach dem Draft nur noch für FAAB-Gebote
  const sum = (mid, md) => pts.data.filter((p) => p.manager_id === mid && p.matchday_id === md).reduce((s, p) => s + Number(p.points), 0);

  const Team = ({ r }) => html`${r.team_name}${r.manager_id === champ.data?.champion ? html` <span title="Meister">🏆</span>`
    : r.manager_id === champ.data?.defender ? html` <span title="Titelverteidiger">🏆</span>` : ''}`;
  const empty = !c.matchdays.some((m) => m.starts_on <= new Date().toISOString().slice(0, 10));
  // Teilen-Bild: Gesamttabelle bzw. letzter laufender oder abgeschlossener Spieltag
  const cup = (r) => (r.manager_id === champ.data?.champion || r.manager_id === champ.data?.defender ? ' 🏆' : '');
  const tableCard = () => ({
    title: c.league.name, subtitle: mds.length ? `Tabelle nach ${mds[mds.length - 1].name}` : 'Tabelle',
    rows: table.data.map((r) => ({ rank: r.position, text: r.team_name + cup(r), me: r.manager_id === c.me?.id,
      ...(duel ? { extra: `${r.duel_wins}-${r.duel_draws}-${r.duel_losses}`, value: String(r.duel_points) } : { value: fmtPts(r.total) }) })),
  });
  const last = mds[mds.length - 1];
  const mdCard = () => {
    const rows = table.data.map((r) => ({ text: r.team_name, me: r.manager_id === c.me?.id, pts: sum(r.manager_id, last.id) }))
      .sort((a, b) => b.pts - a.pts);
    return { title: c.league.name, subtitle: last.status === 'closed' ? `${last.name} · Spieltagssieg: ${rows[0].text}` : `${last.name} · Zwischenstand`,
      rows: rows.map((r, i) => ({ ...r, rank: rows.findIndex((x) => x.pts === r.pts) + 1, text: i === 0 && r.pts > 0 && last.status === 'closed' ? `${r.text} 🥇` : r.text, value: fmtPts(r.pts) })) };
  };
  return html`<div class="stack">
    ${empty && html`<p class="note small">${c.matchdays.length
      ? `Die Tabelle füllt sich ab dem ersten Spieltag (${c.matchdays[0].name}, ab ${fmtDate(c.matchdays[0].starts_on)}).`
      : 'Noch keine Spieltage angelegt – ohne Spieltage gibt es keine Punkte.'}${!c.matchdays.length && c.isAdmin ? html` <a href=${`#/league/${c.league.id}/admin`}>Spieltage anlegen →</a>` : ''}</p>`}
    <section class="card">
      <div class="row between"><h2>Tabelle</h2>
        <div class="seg small">
          <button class=${view === 'total' ? 'active' : ''} onClick=${() => setView('total')}>Gesamt</button>
          ${duel && html`<button class=${view === 'duel' ? 'active' : ''} onClick=${() => setView('duel')}>Duelle</button>`}
          <button class=${view === 'md' ? 'active' : ''} onClick=${() => setView('md')}>Pro Spieltag</button>
        </div></div>
      ${view === 'total' && duel ? html`<table class="tbl">
        <thead><tr><th>#</th><th>Team</th><th class="num" title="Duell-Punkte: Sieg 3, Unentschieden 1">Pkt.</th>
          <th class="num" title="Siege – Unentschieden – Niederlagen">S-U-N</th><th class="num">Punkte</th></tr></thead>
        <tbody>${table.data.map((r) => html`<tr key=${r.manager_id} class=${r.manager_id === c.me?.id ? 'me' : ''}>
          <td>${r.position}</td><td><${Team} r=${r} /></td><td class="num"><strong>${r.duel_points}</strong></td>
          <td class="num">${r.duel_wins}-${r.duel_draws}-${r.duel_losses}</td><td class="num">${fmtPts(r.total)}</td></tr>`)}</tbody>
      </table>
      <p class="muted small">Duelle je Spieltag: Sieg 3, Unentschieden 1 Punkt. Gleichstand: zuerst mehr Gesamtpunkte, dann Spieltagssiege.</p>`
      : view === 'duel' ? html`<${Duels} c=${c} duels=${duels.data} />`
      : view === 'total' ? html`<table class="tbl">
        <thead><tr><th>#</th><th>Team</th><th class="num">Punkte</th><th class="num" title="Spieltagssiege">Siege</th>
          <th class="num" title="bester Spieltag">Bester</th>${faab && html`<th class="num" title="Restbudget für FAAB-Gebote">Budget</th>`}</tr></thead>
        <tbody>${table.data.map((r) => html`<tr key=${r.manager_id} class=${r.manager_id === c.me?.id ? 'me' : ''}>
          <td>${r.position}</td><td><${Team} r=${r} /></td><td class="num"><strong>${fmtPts(r.total)}</strong></td>
          <td class="num">${r.matchday_wins}</td><td class="num">${fmtPts(r.best_matchday)}</td>${faab && html`<td class="num">${c.managerMap[r.manager_id]?.budget_left}</td>`}</tr>`)}</tbody>
      </table>
      <p class="muted small">Gleichstand: zuerst mehr Spieltagssiege, dann höchster Einzelspieltag${draftCosts(c.league) ? ', dann weniger ausgegebenes Budget' : ''}.</p>`
      : html`<div class="scroll-x"><table class="tbl">
        <thead><tr><th>Team</th>${mds.map((m) => html`<th class="num">${m.name}</th>`)}</tr></thead>
        <tbody>${table.data.map((r) => {
          return html`<tr key=${r.manager_id} class=${r.manager_id === c.me?.id ? 'me' : ''}><td>${r.team_name}</td>
            ${mds.map((m) => {
              const v = sum(r.manager_id, m.id);
              const best = Math.max(...table.data.map((x) => sum(x.manager_id, m.id)));
              return html`<td class=${`num ${v > 0 && v === best ? 'win' : ''}`}>${fmtPts(v)}</td>`;
            })}</tr>`;
        })}</tbody></table></div>`}
      ${mds.length > 0 && (view === 'total' || view === 'md') && html`<div class="row share-row">
        <${ShareButton} card=${view === 'md' ? mdCard : tableCard} name=${view === 'md' ? 'spieltag' : 'tabelle'} /></div>`}
    </section>
    ${mds.length > 0 && html`<section class="card"><h3>Verlauf</h3><${Chart} c=${c} teams=${table.data} mds=${mds} sum=${sum} /></section>`}
  </div>`;
}

// Duelle je Spieltag (Spielplan reihum): abgeschlossene mit Ergebnis, laufende mit Zwischenstand, kommende als Vorschau
function Duels({ c, duels }) {
  const mds = c.matchdays;
  const today = new Date().toISOString().slice(0, 10);
  const team = (id) => c.managerMap[id]?.team_name || '–';
  return html`<div class="stack">${mds.map((m) => {
    const games = duels.filter((d) => d.matchday_id === m.id && d.manager_id < d.opponent_id);
    if (!games.length) return null;
    const live = m.starts_on <= today && m.ends_on >= today, upcoming = m.starts_on > today;
    return html`<div key=${m.id}>
      <div class="row between split"><strong>${m.name}</strong><span class="muted small">${upcoming ? `ab ${fmtDate(m.starts_on)}` : live ? 'läuft' : fmtDate(m.ends_on)}</span></div>
      <ul class="list compact">${games.map((g) => {
        const mine = [g.manager_id, g.opponent_id].includes(c.me?.id);
        const win = (a, b) => !upcoming && !live && Number(a) > Number(b);
        return html`<li key=${g.manager_id} class=${mine ? 'me' : ''}>
          <span class=${win(g.points, g.opp_points) ? 'strong' : ''}>${team(g.manager_id)}</span>
          <span class="num">${upcoming ? '–' : `${fmtPts(g.points)} : ${fmtPts(g.opp_points)}`}</span>
          <span class=${win(g.opp_points, g.points) ? 'strong' : ''}>${team(g.opponent_id)}</span></li>`;
      })}</ul>
      ${(() => { const free = c.managers.filter((x) => !duels.some((d) => d.matchday_id === m.id && d.manager_id === x.id));
        return free.length ? html`<p class="muted small">Spielfrei: ${free.map((x) => x.team_name).join(', ')}</p>` : ''; })()}
    </div>`;
  })}</div>`;
}

// Kumulierte Punkte pro Spieltag als Linien
function Chart({ c, teams, mds, sum }) {
  const W = 640, H = 260, P = { l: 44, r: 12, t: 12, b: 28 };
  const series = teams.map((t, i) => {
    let acc = 0;
    return { t, color: COLORS[i % COLORS.length], pts: [0, ...mds.map((m) => (acc += sum(t.manager_id, m.id)))] };
  });
  const max = Math.max(1, ...series.flatMap((s) => s.pts));
  const x = (i) => P.l + (i * (W - P.l - P.r)) / Math.max(1, mds.length);
  const y = (v) => H - P.b - (v / max) * (H - P.t - P.b);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f));
  return html`<svg viewBox=${`0 0 ${W} ${H}`} class="chart" role="img" aria-label="Punkteverlauf">
    ${ticks.map((v) => html`<g><line x1=${P.l} x2=${W - P.r} y1=${y(v)} y2=${y(v)} class="grid" />
      <text x=${P.l - 6} y=${y(v) + 4} text-anchor="end" class="axis">${v.toLocaleString('de-DE')}</text></g>`)}
    ${mds.map((m, i) => html`<text x=${x(i + 1)} y=${H - 8} text-anchor="middle" class="axis">${m.name.slice(0, 12)}</text>`)}
    ${series.map((s) => html`<polyline fill="none" stroke=${s.color} stroke-width=${s.t.manager_id === c.me?.id ? 3 : 1.6}
      points=${s.pts.map((v, i) => `${x(i)},${y(v)}`).join(' ')}><title>${s.t.team_name}</title></polyline>`)}
  </svg>
  <ul class="legend">${series.map((s) => html`<li><span style=${`background:${s.color}`}></span>${s.t.team_name}</li>`)}</ul>`;
}
