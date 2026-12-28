// Draft-Seite: Live-Auktion, Snake-Draft (Uhr, Vormerkliste, Board) und Offline-Draft; danach der Draft-Report.
// Erwartet die Liga im Kontext c (app.js); die Regeln prüft die Datenbank (start_draft, draft_pick …).
import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { DraftReport } from './report.js';
import { ask, Msg, openRider, q, rpc, sb, useAction } from '../lib.js';
import { pid, RiderCell, selectable, SPORT } from '../sport/index.js';
import { DraftRoster } from '../sport/lineup.js';
import { RiderPicker } from './picker.js';
import { serverNow, syncClock } from './draft-clock.js';
import { DraftLobby } from './draft-lobby.js';
import { SnakeRoom, Tabs } from './draft-snake.js';

export function Draft({ c }) {
  const { league } = c;
  if (league.status === 'setup') return html`<${DraftLobby} c=${c} />`;
  return html`<${DraftRoom} c=${c} />`;
}

function DraftRoom({ c }) {
  const L = c.league.id;
  const [d, setD] = useState(null);
  const [lots, setLots] = useState([]);
  const [now, setNow] = useState(serverNow());
  const [amount, setAmount] = useState('');
  const [sealed, setSealed] = useState(null);      // Blind-Auktion: eigenes verdecktes Gebot
  const [lastBids, setLastBids] = useState([]);    // Blind-Auktion: offengelegte Gebote der letzten Versteigerung
  const [tab, setTab] = useState('managers');      // Reiter unter dem Los
  const a = useAction();
  const lastLot = useRef(null);
  const blind = c.league.draft_mode === 'blind';
  const loadSealed = async () => {
    if (!blind || !c.me) return;
    const [x] = await q(sb.from('draft_sealed').select('amount').eq('league_id', L).eq('manager_id', c.me.id));
    setSealed(x ? x.amount : null);
  };
  const ticking = useRef(false);

  const load = async () => {
    const [st] = await q(sb.from('draft_state').select('*').eq('league_id', L));
    setD(st);
    const key = st && `${st.lot_no}|${st.status}|${st.phase}|${st.nominator}`;
    if (st && key !== lastLot.current) {
      lastLot.current = key;
      const ls = await q(sb.from('draft_lots').select('*').eq('league_id', L).order('lot_no', { ascending: false }).limit(200));
      setLots(ls);
      if (blind && ls[0]) setLastBids(await q(sb.from('draft_bids').select('*').eq('league_id', L).eq('lot_no', ls[0].lot_no).order('id')));
      await loadSealed();
      c.reload();
      setAmount('');
    }
  };

  useEffect(() => {
    syncClock().catch(() => {});
    load();
    const ch = sb.channel(`draft-${L}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'draft_state', filter: `league_id=eq.${L}` },
        (p) => { if (p.new) { setD(p.new); load(); } })
      .subscribe();
    const poll = setInterval(load, 1500);            // Rückfall, falls Realtime hakt
    const clock = setInterval(() => setNow(serverNow()), 200);
    return () => { sb.removeChannel(ch); clearInterval(poll); clearInterval(clock); };
  }, [L]);

  // Uhr abgelaufen → Zuschlag auslösen (jeder Client darf, nur der erste wirkt)
  const remaining = d?.deadline ? Math.max(0, (new Date(d.deadline).getTime() - now) / 1000) : null;
  useEffect(() => {
    if (d?.status === 'running' && remaining === 0 && !ticking.current) {
      ticking.current = true;
      rpc('draft_tick', { p_league: L }).catch(() => {}).finally(() => { ticking.current = false; load(); });
    }
  }, [remaining === 0, d?.deadline]);

  // Du bist dran: Vibration, Tab-Titel und – wenn die App im Hintergrund ist – eine Benachrichtigung
  const myTurnNow = !!(c.me && d?.status === 'running' && d.nominator === c.me.id && !d.current_athlete);
  useEffect(() => {
    if (!myTurnNow) return;
    const title = document.title;
    document.title = `⏰ Du bist dran! – ${title}`;
    try { navigator.vibrate?.([200, 100, 200]); } catch (_) { /* ohne Vibration weiter */ }
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      navigator.serviceWorker?.getRegistration().then((reg) => reg?.showNotification('⏰ Du bist dran!',
        { body: `${c.league.name}: Dein Pick im Draft.`, tag: 'draft-turn', data: { url: location.hash } })).catch(() => {});
    }
    return () => { document.title = title; };
  }, [myTurnNow, d?.lot_no]);

  if (!d) return html`<p class="muted">Lädt …</p>`;
  if (d.status === 'done') return html`<${DraftSummary} c=${c} lots=${lots} />`;
  if (d.phase === 'snake') return html`<${SnakeRoom} c=${c} d=${d} lots=${lots} remaining=${remaining} load=${load} />`;

  const me = c.me;
  const open = (m) => c.league.roster_size - c.active.filter((r) => r.manager_id === m.id).length;
  const maxBid = (m) => (open(m) <= 0 ? 0 : m.budget_left - (open(m) - 1));
  const rider = c.riderMap[d.current_athlete];
  const minNext = Math.max(1, d.current_bid + 1);
  const iAmHigh = me && d.current_bidder === me.id;
  const canBid = me && d.status === 'running' && rider && remaining > 0 && !iAmHigh && open(me) > 0 && maxBid(me) >= minNext;
  const bid = (v) => a.run(async () => { await rpc('draft_bid', { p_league: L, p_amount: v }); setAmount(''); await load(); });
  const nominatorName = c.managerMap[d.nominator]?.team_name;
  const myTurn = me && d.nominator === me.id;
  const asAdmin = (r, action) => myTurn || adminConfirm(r, nominatorName, action);
  const drafted = new Set(lots.map((l) => l.athlete_id));
  const free = c.people.filter((r) => !c.owner[pid(r)] && !r.inactive && selectable(r, c.league));
  const tabs = [['managers', 'Manager'], ...(me ? [['roster', 'Mein Kader']] : []), ['lots', 'Zuschläge']];

  return html`<div class="draft">
    <section class="card auction">
      <div class="row between">
        <span class="tag">${d.status === 'paused' ? 'Pausiert' : d.phase === 'fill' ? 'Auffüllphase' : `Los ${d.lot_no}`}</span>
        ${c.isAdmin && html`<button class="small ghost" disabled=${a.busy}
          onClick=${() => a.run(async () => { await rpc('pause_draft', { p_league: L, p_pause: d.status === 'running' }); load(); })}>
          ${d.status === 'running' ? 'Pausieren' : 'Fortsetzen'}</button>`}
      </div>

      ${rider && blind ? html`
        <${BlindLot} c=${c} d=${d} rider=${rider} remaining=${remaining} sealed=${sealed} maxBid=${maxBid} open=${open}
          onBid=${(v) => a.run(async () => { await rpc('draft_blind_bid', { p_league: L, p_amount: v }); await loadSealed(); await load(); })}
          onRaise=${(v) => a.run(async () => { await rpc('draft_bid', { p_league: L, p_amount: v }); await load(); })} busy=${a.busy} />
      ` : rider ? html`
        <div class="lot">
          <div class="lot-rider"><${RiderCell} r=${rider} /></div>
          <div class=${`clock ${remaining !== null && remaining < 5 ? 'hot' : ''}`} aria-live="off">
            ${d.status === 'paused' ? '⏸' : remaining !== null ? Math.ceil(remaining) : ''}
          </div>
        </div>
        <div class="bid-now">
          ${d.current_bid > 0
            ? html`Höchstgebot <strong>${d.current_bid}</strong> von <strong>${c.managerMap[d.current_bidder]?.team_name}</strong>${iAmHigh ? ' (du)' : ''}`
            : html`<span class="muted">Noch kein Gebot – ohne Gebot wird der ${SPORT.one} übersprungen.</span>`}
        </div>
        ${me && html`<div class="bid-controls">
          ${[0, 1, 4, 9].map((plus) => minNext + plus <= maxBid(me) && html`
            <button class=${plus === 0 ? 'primary' : ''} disabled=${!canBid || a.busy} onClick=${() => bid(minNext + plus)}>${minNext + plus}</button>`)}
          <form class="row" onSubmit=${(e) => { e.preventDefault(); if (amount) bid(+amount); }}>
            <input type="number" min=${minNext} max=${maxBid(me)} placeholder="eigenes Gebot" value=${amount}
              onInput=${(e) => setAmount(e.target.value)} disabled=${!canBid} />
            <button disabled=${!canBid || a.busy || !amount}>Bieten</button>
          </form>
          <span class="muted small">Dein Höchstgebot: ${maxBid(me)}</span>
        </div>`}
      ` : d.phase === 'fill' ? html`
        <p>Die Rangliste ist durch. Restplätze werden reihum mit freien ${SPORT.manyDat} zum Preis 1 gefüllt.</p>
        ${myTurn && html`<div class="your-turn">⏰ Du bist dran!</div>`}
        <p>An der Reihe: <strong>${nominatorName}</strong>${myTurn ? ' – du!' : ''}</p>
        ${(myTurn || c.isAdmin) && html`<${RiderPicker} people=${free} action="Für 1 holen"
          onPick=${(r) => asAdmin(r, 'fill') && a.run(async () => { await rpc('draft_fill_pick', { p_league: L, p_rider: pid(r) }); load(); })} />`}
      ` : html`
        ${myTurn && html`<div class="your-turn">⏰ Du bist dran!</div>`}
        <p>An der Reihe zum Nominieren: <strong>${nominatorName}</strong>${myTurn ? ' – du!' : ''}</p>
        ${(myTurn || c.isAdmin) && html`<p class="muted small">${blind ? 'Danach bieten alle verdeckt.' : `Der nominierte ${SPORT.one} startet mit deinem Gebot 1.`}</p>
          <${RiderPicker} people=${free.filter((r) => !drafted.has(pid(r)))} action="Nominieren"
          onPick=${(r) => asAdmin(r, 'nominate') && a.run(async () => { await rpc('draft_nominate', { p_league: L, p_rider: pid(r) }); load(); })} />`}
      `}
      <${Msg} msg=${a.msg} />
    </section>

    <${Tabs} tabs=${tabs} value=${tab} onChange=${setTab} />
    ${tab === 'managers' && html`<section class="card">
      <h3>Manager</h3>
      <table class="tbl">
        <thead><tr><th>Team</th><th class="num">Budget</th><th class="num">Plätze frei</th><th class="num">Max.</th></tr></thead>
        <tbody>${c.managers.map((m) => html`<tr key=${m.id} class=${m.id === me?.id ? 'me' : ''}>
          <td>${m.team_name}</td><td class="num">${m.budget_left}</td><td class="num">${open(m)}</td><td class="num">${maxBid(m)}</td></tr>`)}</tbody>
      </table>
    </section>`}

    ${tab === 'roster' && me && html`<section class="card">
      <h3>Mein Kader</h3>
      <${DraftRoster} c=${c} managerId=${me.id} />
    </section>`}

    ${tab === 'lots' && html`<section class="card">
      <h3>Letzte Zuschläge</h3>
      ${blind && lots[0] && lastBids.length > 0 && html`<p class="muted small">Gebote für ${c.riderMap[lots[0].athlete_id]?.name || lots[0].athlete_id}:
        ${lastBids.map((b, i) => html`${i ? ' · ' : ''}${c.managerMap[b.manager_id]?.team_name} <strong>${b.amount}</strong>`)}</p>`}
      <ul class="list compact">${lots.slice(0, 15).map((l) => html`<li key=${l.id}>
        <button type="button" class="linkish" title="Ergebnisse anzeigen" onClick=${() => openRider(l.athlete_id)}>${c.riderMap[l.athlete_id]?.name || l.athlete_id}</button>
        <span class="muted">${l.manager_id ? `${c.managerMap[l.manager_id]?.team_name} · ${l.price}` : 'übersprungen'}</span></li>`)}</ul>
    </section>`}
  </div>`;
}

// Blind-Auktion: verdeckt bieten; bei Gleichstand Stechen um +1
function BlindLot({ c, d, rider, remaining, sealed, maxBid, open, onBid, onRaise, busy }) {
  const [val, setVal] = useState('');
  const me = c.me;
  const running = d.status === 'running' && remaining > 0;
  const clock = html`<div class=${`clock ${remaining !== null && remaining < 5 ? 'hot' : ''}`} aria-live="off">
    ${d.status === 'paused' ? '⏸' : remaining !== null ? Math.ceil(remaining) : ''}</div>`;
  const head = html`<div class="lot"><div class="lot-rider"><${RiderCell} r=${rider} /></div>${clock}</div>`;

  if (d.phase === 'tiebreak') {
    const tied = (d.tie_bidders || []).map((id) => c.managerMap[id]?.team_name).join(', ');
    const leader = c.managerMap[d.current_bidder]?.team_name;
    const iAmIn = me && (d.tie_bidders || []).includes(me.id);
    const iLead = me && d.current_bidder === me.id;
    const next = d.current_bid + 1;
    return html`${head}
      <div class="bid-now">⚖️ Gleichstand – Stechen zwischen <strong>${tied}</strong></div>
      <p>Vorn: <strong>${leader}</strong>${iLead ? ' (du)' : ''} mit <strong>${d.current_bid}</strong>.</p>
      <p class="muted small">Erhöht niemand um 1, ${iLead ? 'bekommst du' : `bekommt ${leader}`} den ${SPORT.oneAcc}.</p>
      ${iAmIn && !iLead && html`<div class="bid-controls">
        <button class="primary" disabled=${!running || busy || maxBid(me) < next} onClick=${() => onRaise(next)}>Auf ${next} erhöhen</button>
        <span class="muted small">${maxBid(me) < next ? 'Dein Budget reicht nicht für mehr.' : 'Nichts tun = aussteigen.'}</span></div>`}`;
  }

  const done = new Set(d.sealed_done || []);
  const bidders = c.managers.filter((m) => open(m) > 0 && maxBid(m) >= 1);
  const canBid = me && running && open(me) > 0 && maxBid(me) >= 1;
  const send = (v) => { onBid(v); setVal(''); };
  return html`${head}
    <div class="bid-now">${sealed ? html`Dein verdecktes Gebot: <strong>${sealed}</strong>` : html`<span class="muted">Verdeckt bieten – niemand sieht dein Gebot. Ohne Gebot wird der ${SPORT.one} übersprungen.</span>`}</div>
    ${me && html`<div class="bid-controls">
      ${[1, 5, 10, 20].filter((v) => v <= maxBid(me)).map((v) => html`
        <button class=${sealed === v ? 'primary' : ''} disabled=${!canBid || busy} onClick=${() => send(v)}>${v}</button>`)}
      <form class="row" onSubmit=${(e) => { e.preventDefault(); if (val) send(+val); }}>
        <input type="number" min="1" max=${maxBid(me)} placeholder="eigenes Gebot" value=${val}
          onInput=${(e) => setVal(e.target.value)} disabled=${!canBid} />
        <button disabled=${!canBid || busy || !val}>${sealed ? 'Ändern' : 'Bieten'}</button>
      </form>
      ${sealed && html`<button class="ghost small" disabled=${!canBid || busy} onClick=${() => send(0)}>Gebot zurückziehen</button>`}
      <span class="muted small">Dein Höchstgebot: ${maxBid(me)}</span>
    </div>`}
    <p class="muted small">Geboten: ${bidders.map((m, i) => html`${i ? ' · ' : ''}${done.has(m.id) ? '✓' : '…'} ${m.team_name}`)}
      ${' '}– haben alle geboten, wird sofort ausgewertet.</p>`;
}

// Admin wählt für einen anderen Manager: erst nachfragen, damit das nicht versehentlich passiert
function adminConfirm(r, team, action) {
  const who = team || 'einen anderen Manager';
  return ask(action === 'fill'
    ? `Du bist im Admin-Modus und gerade nicht an der Reihe. Willst du wirklich ${r.name} für ${who} holen?`
    : `Du bist im Admin-Modus und gerade nicht an der Reihe. Willst du wirklich ${r.name} für ${who} nominieren?`);
}

function DraftSummary({ c }) {
  return html`<${DraftReport} c=${c} />`;
}
