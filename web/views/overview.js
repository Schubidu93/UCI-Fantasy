// Liga-Übersicht (Startseite einer Liga): Fristen, mein Duell, Tabelle kurz, Liga-Ticker, mein Kader, letzte Punkte, offene Tausche
import { html } from '../vendor/preact-htm.js';
import { fmtDeadline, NextDeadline, transferPhase } from './deadline.js';
import { flag, fmtDate, fmtPts, Loading, openRider, q, rpc, rpcAll, sb, today, useLoad } from '../lib.js';
import { labelText, RosterNote, SPORT } from '../sport/index.js';

export function Overview({ c }) {
  const L = c.league.id;
  const href = (t) => `#/league/${L}/${t}`;
  const year = new Date().getFullYear();
  const mine = c.me ? c.active.filter((r) => r.manager_id === c.me.id) : [];
  const started = c.league.status === 'active' || c.league.status === 'finished';
  const duelMode = c.league.table_mode === 'duel' && started;
  const data = useLoad(async () => {
    const since = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10);
    const slugs = mine.map((r) => r.athlete_id);
    const [table, pts, recent, trades, duels, ticker, champs, claims] = await Promise.all([
      started ? rpc('league_table', { p_league: L }) : [],
      rpcAll('athlete_points', { p_gender: c.league.gender, p_year: year }),
      slugs.length ? q(sb.from('results').select(`athlete_id,competition_id,label,result_date,points`)
        .in('athlete_id', slugs).gte('result_date', since).order('result_date', { ascending: false }).limit(12)) : [],
      c.me ? q(sb.from('trades').select('id').eq('league_id', L).eq('to_manager', c.me.id).eq('status', 'proposed')) : [],
      duelMode && c.me ? rpc('league_duels', { p_league: L }) : [],
      started ? rpc('league_ticker', { p_league: L }) : [],
      started ? rpc('league_champions') : [],
      c.me ? q(sb.from('waiver_claims').select('id,add_athlete,drop_athlete').eq('league_id', L).eq('manager_id', c.me.id).eq('status', 'pending')
        .order('priority')) : [],
    ]);
    return { table, pts: Object.fromEntries(pts.map((p) => [p.athlete_id, Number(p.points)])), recent, trades, duels, ticker, claims,
      champ: champs.find((x) => x.league_id === L) || {} };
  }, [L, c.me?.id, mine.length]);
  if (!data.data) return html`<${Loading} error=${data.error} />`;
  const { table, pts, recent, trades, duels, ticker, champ, claims } = data.data;
  const wd = transferPhase(c).wd;   // Auswertung der offenen Anträge
  const before = ['setup', 'drafting'].includes(c.league.status);
  const myRow = table.find((r) => r.manager_id === c.me?.id);
  const name = (s) => c.riderMap[s]?.name || s;

  return html`<div class="stack">
    ${before && html`<section class="card">
      <h3>${c.league.status === 'drafting' ? `${SPORT.emoji} Der Draft läuft` : 'Vor dem Draft'}</h3>
      <p class="muted">${c.league.status === 'drafting' ? 'Ab in den Draft-Raum!' : 'Sobald der Draft vorbei ist, siehst du hier Tabelle, Kader und neue Punkte.'}</p>
      <a class="button primary" href=${href('draft')}>Zum Draft</a></section>`}
    <${NextDeadline} c=${c} compact />
    ${trades.length > 0 && html`<a class="card link note-card" href=${href('trade')}><strong>🔁 ${trades.length} offenes Tauschangebot${trades.length > 1 ? 'e' : ''}</strong>
      <span class="muted small">Annehmen oder ablehnen unter Team → Tausch</span></a>`}

    ${claims.length > 0 && html`<a class="card link note-card" href=${href('waiver')}><strong>📋 Offene ${SPORT.waiver}-Anträge: ${claims.length}</strong>
      ${claims.map((x) => html`<span class="small" key=${x.id}>${name(x.add_athlete)}${x.drop_athlete ? html` <span class="muted">für ${name(x.drop_athlete)}</span>` : ''}</span>`)}
      <span class="muted small">${wd ? `Ausgewertet ${fmtDeadline(wd)}` : 'Ausgewertet zum nächsten Stichtag'} – ändern oder zurückziehen unter ${SPORT.waiver}</span></a>`}

    ${duelMode && c.me && html`<${MyDuel} c=${c} duels=${duels} />`}

    ${!before && html`<section class="card">
      <div class="row between"><h3>Tabelle</h3><a class="small" href=${href('table')}>Alle →</a></div>
      ${table.length === 0 ? html`<p class="muted small">Noch keine Punkte – die Tabelle füllt sich ab dem ersten Spieltag.</p>`
        : html`<table class="tbl"><tbody>${table.slice(0, 3).concat(myRow && myRow.position > 3 ? [myRow] : []).map((r) => html`
          <tr key=${r.manager_id} class=${r.manager_id === c.me?.id ? 'me' : ''}><td>${r.position}.</td>
            <td>${r.team_name}${[champ.champion, champ.defender].includes(r.manager_id) ? ' 🏆' : ''}</td>
            <td class="num"><strong>${duelMode ? `${r.duel_points} Pkt.` : fmtPts(r.total)}</strong></td></tr>`)}</tbody></table>`}
    </section>`}

    ${ticker.length > 0 && html`<${Ticker} c=${c} rows=${ticker} />`}

    ${c.me && mine.length > 0 && html`<section class="card">
      <div class="row between"><h3>Mein Kader</h3><a class="small" href=${href('team')}>Kader →</a></div>
      <ul class="list compact">${[...mine].sort((a, b) => (pts[b.athlete_id] || 0) - (pts[a.athlete_id] || 0)).map((r) => html`<li key=${r.id}>
        <button class="linkish" onClick=${() => openRider(r.athlete_id)}>${c.riderMap[r.athlete_id]?.nation ? `${flag(c.riderMap[r.athlete_id].nation)} ` : ''}${name(r.athlete_id)}</button>
        <${RosterNote} r=${c.riderMap[r.athlete_id]} pts=${pts[r.athlete_id]} year=${year} /></li>`)}</ul>
    </section>`}

    ${c.me && mine.length > 0 && html`<section class="card">
      <h3>Neue Punkte meiner ${SPORT.many}</h3>
      ${recent.length === 0 ? html`<p class="muted small">In den letzten 14 Tagen keine Punkte – ${SPORT.resultsSchedule}</p>`
        : html`<ul class="list compact">${recent.map((r, i) => html`<li key=${i}>
          <span><button type="button" class="linkish" title="Ergebnisse anzeigen" onClick=${() => openRider(r.athlete_id)}><strong>${name(r.athlete_id)}</strong></button> <span class="muted small">${labelText(r.label)}</span></span>
          <span class="muted">${fmtDate(r.result_date)} · <strong>+${fmtPts(r.points)}</strong></span></li>`)}</ul>`}
    </section>`}
  </div>`;
}

// Mein Duell: laufender Spieltag mit Zwischenstand, sonst der nächste Gegner
function MyDuel({ c, duels }) {
  const now = today();
  const md = c.matchdays.find((m) => m.starts_on <= now && m.ends_on >= now) || c.matchdays.find((m) => m.starts_on > now);
  if (!md) return '';
  const d = duels.find((x) => x.matchday_id === md.id && x.manager_id === c.me.id);
  const opp = d && c.managerMap[d.opponent_id]?.team_name;
  const live = md.starts_on <= now;
  return html`<section class="card duel-card">
    <div class="row between"><h3>⚔️ Dein Duell · ${md.name}</h3><a class="small" href=${`#/league/${c.league.id}/table`}>Tabelle →</a></div>
    ${!d ? html`<p class="muted">An diesem Spieltag hast du spielfrei.</p>`
      : live ? html`<div class="duel-score">
          <span class="duel-team">${c.me.team_name}</span>
          <strong class=${d.points > d.opp_points ? 'good' : d.points < d.opp_points ? 'bad' : ''}>${fmtPts(d.points)} – ${fmtPts(d.opp_points)}</strong>
          <span class="duel-team">${opp}</span></div>
        <p class="muted small">Zwischenstand · Spieltag bis ${fmtDate(md.ends_on)}</p>`
      : html`<p>Gegner: <strong>${opp}</strong> <span class="muted small">ab ${fmtDate(md.starts_on)}</span></p>`}
  </section>`;
}

// Liga-Ticker: Tausche, geholte freie Personen, Spieltagssieger, beste Einzelergebnisse (letzte 30 Tage)
function Ticker({ c, rows }) {
  const team = (id) => html`<strong>${c.managerMap[id]?.team_name || '?'}</strong>`;   // Teamnamen fett, Sportler normal
  const names = (l) => (l || []).map((s) => c.riderMap[s]?.name || s).join(', ');
  const mdName = (id) => c.matchdays.find((m) => m.id === id)?.name || '';
  const line = (r) => ({
    trade: () => html`🔁 ${team(r.manager_id)} und ${team(r.other_id)} tauschen: ${names(r.athletes)} ↔ ${names(r.others)}`,
    pickup: () => html`➕ ${team(r.manager_id)} holt ${names(r.athletes)}`,
    matchday: () => html`🥇 ${mdName(r.matchday_id)}: ${team(r.manager_id)} gewinnt den Spieltag mit ${fmtPts(r.points)} Punkten`,
    top: () => html`🔥 ${names(r.athletes)} holt ${fmtPts(r.points)} Punkte für ${team(r.manager_id)}`,
  }[r.kind]?.() || '');
  const list = [...rows].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 10);
  return html`<section class="card">
    <h3>Liga-Ticker</h3>
    <ul class="list compact ticker">${list.map((r, i) => html`<li key=${i}>
      <span>${line(r)}</span><span class="muted small">${fmtDate(r.at)}</span></li>`)}</ul>
  </section>`;
}
