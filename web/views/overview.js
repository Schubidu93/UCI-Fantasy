// Liga-Übersicht (Startseite einer Liga): Fristen, mein Duell, Tabelle kurz, Liga-Ticker, mein Kader, letzte Punkte, offene Tausche
import { html } from '../vendor/preact-htm.js';
import { fmtDeadline, NextDeadline, transferPhase } from './deadline.js';
import { flag, fmtDate, fmtPts, Loading, openRider, q, rpc, rpcAll, sb, today, useLoad } from '../lib.js';
import { labelText, RosterNote, SPORT } from '../sport/index.js';
import { Ico, RankList, rankTrend, TeamBadge } from './ui.js';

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
    const [table, mdPts, pts, recent, trades, duels, ticker, champs, claims] = await Promise.all([
      started ? rpc('league_table', { p_league: L }) : [],
      started ? rpc('league_points', { p_league: L }) : [],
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
    return { table, mdPts, pts: Object.fromEntries(pts.map((p) => [p.athlete_id, Number(p.points)])), recent, trades, duels, ticker, claims,
      champ: champs.find((x) => x.league_id === L) || {} };
  }, [L, c.me?.id, mine.length]);
  if (!data.data) return html`<${Loading} error=${data.error} />`;
  const { table, mdPts, pts, recent, trades, duels, ticker, champ, claims } = data.data;
  const trend = duelMode ? {} : rankTrend(table, mdPts, c.matchdays);
  const cupTag = (r) => ([champ.champion, champ.defender].includes(r.manager_id) ? ' 🏆' : '');
  const wd = transferPhase(c).wd;   // Auswertung der offenen Anträge
  const before = ['setup', 'drafting'].includes(c.league.status);
  const myRow = table.find((r) => r.manager_id === c.me?.id);
  const name = (s) => c.riderMap[s]?.name || s;

  return html`<div class="stack">
    ${before && html`<section class="card">
      <h3>${c.league.status === 'drafting' ? `${SPORT.emoji} Der Draft läuft` : 'Vor dem Draft'}</h3>
      <p class="muted">${c.league.status === 'drafting' ? 'Ab in den Draft-Raum!' : 'Sobald der Draft vorbei ist, siehst du hier Tabelle, Kader und neue Punkte.'}</p>
      <a class="button primary" href=${href('draft')}>Zum Draft</a></section>`}
    ${myRow && html`<${Hero} c=${c} row=${myRow} of=${table.length} trend=${trend[myRow.manager_id]} duelMode=${duelMode} duels=${duels} mdPts=${mdPts} />`}
    <${NextDeadline} c=${c} compact />
    ${trades.length > 0 && html`<a class="card link note-card" href=${href('trade')}><strong><${Ico} name="swap" /> ${trades.length} offenes Tauschangebot${trades.length > 1 ? 'e' : ''}</strong>
      <span class="muted small">Annehmen oder ablehnen unter Team → Tausch</span></a>`}

    ${claims.length > 0 && html`<a class="card link note-card" href=${href('waiver')}><strong><${Ico} name="list" /> Offene ${SPORT.waiver}-Anträge: ${claims.length}</strong>
      ${claims.map((x) => html`<span class="small" key=${x.id}>${name(x.add_athlete)}${x.drop_athlete ? html` <span class="muted">für ${name(x.drop_athlete)}</span>` : ''}</span>`)}
      <span class="muted small">${wd ? `Ausgewertet ${fmtDeadline(wd)}` : 'Ausgewertet zum nächsten Stichtag'} – ändern oder zurückziehen unter ${SPORT.waiver}</span></a>`}

    ${!before && html`<section class="card">
      <div class="row between"><h3>Tabelle</h3><a class="more" href=${href('table')}>Alle →</a></div>
      ${table.length === 0 ? html`<p class="muted small">Noch keine Punkte – die Tabelle füllt sich ab dem ersten Spieltag.</p>`
        : html`<${RankList} c=${c} rows=${table.slice(0, 3).concat(myRow && myRow.position > 3 ? [myRow] : [])} trend=${trend} extra=${cupTag}
            value=${(r) => (duelMode ? `${r.duel_points} Pkt.` : fmtPts(r.total))}
            sub=${(r) => (duelMode ? `${r.duel_wins}-${r.duel_draws}-${r.duel_losses}` : `${r.matchday_wins} ${r.matchday_wins === 1 ? 'Sieg' : 'Siege'}`)} />`}
    </section>`}

    ${ticker.length > 0 && html`<${Ticker} c=${c} rows=${ticker} />`}

    ${c.me && mine.length > 0 && html`<section class="card">
      <div class="row between"><h3>Mein Kader</h3><a class="more" href=${href('team')}>Kader →</a></div>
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

// Große Karte oben: eigener Platz, Punkte, Veränderung und – im Duell-Modus – das Duell des laufenden bzw. nächsten Spieltags,
// sonst die Punkte im laufenden Spieltag
function Hero({ c, row, of, trend, duelMode, duels, mdPts }) {
  const now = today();
  const md = c.matchdays.find((m) => m.starts_on <= now && m.ends_on >= now) || c.matchdays.find((m) => m.starts_on > now);
  const played = c.matchdays.filter((m) => m.status !== 'planned').length;
  const d = duelMode && md && duels.find((x) => x.matchday_id === md.id && x.manager_id === c.me.id);
  const live = md && md.starts_on <= now;
  const mine = live && mdPts.filter((p) => p.manager_id === c.me.id && p.matchday_id === md.id).reduce((s, p) => s + Number(p.points), 0);
  return html`<section class="card hero">
    <div class="hero-lbl">Dein Platz${played ? ` · nach ${played} ${played === 1 ? 'Spieltag' : 'Spieltagen'}` : ''}</div>
    <div class="hero-row">
      <div class="hero-place">${row.position}.<small>von ${of}</small></div>
      <div class="hero-pts"><strong>${duelMode ? row.duel_points : fmtPts(row.total)}</strong>
        <span>${duelMode ? 'Duell-Punkte' : 'Punkte'}${trend ? ` · ${trend > 0 ? '▲' : '▼'} ${Math.abs(trend)} ${Math.abs(trend) === 1 ? 'Platz' : 'Plätze'}` : ''}</span></div>
    </div>
    ${d ? html`<div class="hero-duel">
        <span class="side"><${TeamBadge} c=${c} id=${c.me.id} />Du</span>
        <span class="score">${live ? html`${fmtPts(d.points)}<em>:</em>${fmtPts(d.opp_points)}` : html`<em>ab ${fmtDate(md.starts_on)}</em>`}</span>
        <span class="side r">${c.managerMap[d.opponent_id]?.team_name}<${TeamBadge} c=${c} id=${d.opponent_id} /></span>
      </div>`
      : duelMode && md ? html`<div class="hero-duel single">${md.name}: spielfrei</div>`
      : live ? html`<div class="hero-duel single">${md.name} · bisher <strong>${fmtPts(mine)}</strong> Punkte · bis ${fmtDate(md.ends_on)}</div>` : ''}
  </section>`;
}

const TICK_ICON = { trade: 'swap', pickup: 'plus', matchday: 'medal', top: 'up' };

// Liga-Ticker: Tausche, geholte freie Personen, Spieltagssieger, beste Einzelergebnisse (letzte 30 Tage)
function Ticker({ c, rows }) {
  const team = (id) => html`<strong>${c.managerMap[id]?.team_name || '?'}</strong>`;   // Teamnamen fett, Sportler normal
  const names = (l) => (l || []).map((s) => c.riderMap[s]?.name || s).join(', ');
  const mdName = (id) => c.matchdays.find((m) => m.id === id)?.name || '';
  const line = (r) => ({
    trade: () => html`${team(r.manager_id)} und ${team(r.other_id)} tauschen: ${names(r.athletes)} ↔ ${names(r.others)}`,
    pickup: () => html`${team(r.manager_id)} holt ${names(r.athletes)}`,
    matchday: () => html`${mdName(r.matchday_id)}: ${team(r.manager_id)} gewinnt den Spieltag mit ${fmtPts(r.points)} Punkten`,
    top: () => html`${names(r.athletes)} holt ${fmtPts(r.points)} Punkte für ${team(r.manager_id)}`,
  }[r.kind]?.() || '');
  const list = [...rows].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 10);
  return html`<section class="card">
    <h3>Liga-Ticker</h3>
    <ul class="list compact ticker">${list.map((r, i) => html`<li key=${i}>
      <span class=${`tick-ico tick-${r.kind}`}><${Ico} name=${TICK_ICON[r.kind] || 'up'} /></span>
      <span class="tick-text">${line(r)}</span><span class="muted small">${fmtDate(r.at)}</span></li>`)}</ul>
  </section>`;
}
