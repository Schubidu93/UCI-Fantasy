// Snake-Draft: Pick-Raum mit Uhr, Vormerkliste, Board; dazu die Reiter des Draft-Raums.
// Erwartet die Liga im Kontext c (app.js); Picks prüft die Datenbank (draft_pick, set_draft_queue).
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { Msg, openRider, q, rpc, sb, useAction, useLoad } from '../lib.js';
import { draftGap, pid, rank, selectable, SPORT, usePeopleFilter } from '../sport/index.js';
import { DraftRoster } from '../sport/lineup.js';
import { RiderPicker } from './picker.js';
import { FilterBar } from './ui.js';

// Vormerkliste (Snake-Draft): bei Zeitablauf wählt die Datenbank den obersten noch freien Eintrag (vergebene fallen dort heraus)
export function useQueue(c, reloadKey) {
  const a = useAction();
  const L = c.league.id;
  const queue = useLoad(() => (c.me ? q(sb.from('draft_queue').select('athlete_id,pos').eq('league_id', L).order('pos')) : Promise.resolve([])), [L, reloadKey]);
  const queued = (queue.data || []).map((x) => x.athlete_id).filter((id) => !c.owner[id]);
  const save = (ids) => a.run(async () => { await rpc('set_draft_queue', { p_league: L, p_athletes: ids }); await queue.reload(); });
  return {
    a, queued,
    mark: (r) => save(queued.includes(pid(r)) ? queued.filter((id) => id !== pid(r)) : [...queued, pid(r)]),
    move: (i, by) => { const ids = [...queued]; [ids[i], ids[i + by]] = [ids[i + by], ids[i]]; save(ids); },
    remove: (id) => save(queued.filter((x) => x !== id)),
  };
}

export function QueueList({ c, qu }) {
  const { a, queued } = qu;
  return html`<section class="card">
    <h3>Meine Vormerkliste (${queued.length})</h3>
    ${queued.length === 0
      ? html`<p class="muted small">Leer – mit ☆ in der Liste vormerken. Läuft deine Uhr ab, wird der oberste noch freie ${SPORT.one} gewählt, sonst automatisch ${SPORT.autoPick}.</p>`
      : html`<ol class="list compact queue">${queued.map((id, i) => html`<li key=${id}>
          <button type="button" class="linkish" title="Ergebnisse anzeigen" onClick=${() => openRider(id)}>${c.riderMap[id]?.name || id}</button>
          <span class="row">
            <button class="small ghost" disabled=${a.busy || i === 0} onClick=${() => qu.move(i, -1)} aria-label="nach oben">↑</button>
            <button class="small ghost" disabled=${a.busy || i === queued.length - 1} onClick=${() => qu.move(i, 1)} aria-label="nach unten">↓</button>
            <button class="small ghost" disabled=${a.busy} onClick=${() => qu.remove(id)} aria-label="entfernen">✕</button>
          </span></li>`)}</ol>`}
    <${Msg} msg=${a.msg} />
  </section>`;
}

// Draft-Board: Runde × Team (Spalten in Startreihenfolge), Picks per Snake-Reihenfolge
function SnakeBoard({ c, lots, order, upTo }) {
  const n = order.length;
  const byLot = Object.fromEntries(lots.map((l) => [l.lot_no, l]));
  const rounds = Math.min(c.league.roster_size, Math.ceil(upTo / n));
  const short = (id) => { const nm = c.riderMap[id]?.name || id; return nm.split(' ').filter((w) => w === w.toUpperCase() && /[A-ZÄÖÜ]/.test(w)).join(' ') || nm; };
  return html`<section class="card"><h3>Draft-Board</h3><div class="scroll-x"><table class="tbl board">
    <thead><tr><th class="num">R</th>${order.map((m) => html`<th class=${m.id === c.me?.id ? 'me' : ''}>${m.team_name}</th>`)}</tr></thead>
    <tbody>${Array.from({ length: rounds }, (_, r) => html`<tr key=${r}><td class="num muted">${r + 1}</td>${order.map((m, i) => {
      const p = r * n + (r % 2 === 0 ? i : n - 1 - i) + 1;
      const l = byLot[p];
      return html`<td class=${`small ${m.id === c.me?.id ? 'me' : ''}`}>${l ? html`<button type="button" class="linkish" title="Ergebnisse anzeigen"
        onClick=${() => openRider(l.athlete_id)}>${short(l.athlete_id)}</button>` : html`<span class="muted">${p === upTo ? '…' : ''}</span>`}</td>`;
    })}</tr>`)}</tbody></table></div></section>`;
}

// Reiter im Draft-Raum (unter dem aktuellen Pick bzw. Los): eine Ansicht statt alles untereinander
export function Tabs({ tabs, value, onChange }) {
  return html`<div class="seg draft-tabs" role="tablist" aria-label="Draft-Bereiche">${tabs.map(([k, label]) => html`<button type="button"
    key=${k} role="tab" aria-selected=${k === value} class=${k === value ? 'active' : ''} onClick=${() => onChange(k)}>${label}</button>`)}</div>`;
}

// Snake-Draft: Reihenfolge 1…n, dann n…1, usw.
function snakeManager(order, pick) {
  const n = order.length;
  const round = Math.floor((pick - 1) / n), idx = (pick - 1) % n;
  return order[round % 2 === 0 ? idx : n - 1 - idx];
}

export function SnakeRoom({ c, d, lots, remaining, load }) {
  const a = useAction();
  const L = c.league.id;
  const me = c.me;
  const order = [...c.managers].sort((x, y) => (x.draft_position ?? 99) - (y.draft_position ?? 99));
  const n = order.length;
  const total = n * c.league.roster_size;
  const round = Math.floor((d.lot_no - 1) / n) + 1;
  const myTurn = me && d.nominator === me.id;
  const picker = c.managerMap[d.nominator];
  const free = c.people.filter((r) => !c.owner[pid(r)] && !r.inactive && rank(r) && selectable(r, c.league));
  const [filters, matches, nFilters, resetFilters] = usePeopleFilter(c, free, { draft: true });
  const shown = free.filter(matches);
  const next = [];
  for (let p = d.lot_no + 1; p <= Math.min(total, d.lot_no + 6); p++) next.push([p, snakeManager(order, p)]);
  // Pick erst nach „Ja“ (Vertippen auf dem Handy); bei einem neuen Pick (z. B. Uhr abgelaufen) verfällt die Frage
  const [pending, setPending] = useState(null);
  useEffect(() => setPending(null), [d.lot_no]);
  // Hinweis vor dem Pick: Person passt auf keine offene Position mehr (die Uhr wählt trotzdem, siehe Regeln)
  const gap = pending && draftGap(c, d.nominator, pending);
  const pick = (r) => { setPending(null); a.run(async () => { await rpc('draft_snake_pick', { p_league: L, p_rider: pid(r) }); await load(); }); };
  const qu = useQueue(c, d.lot_no);
  const { queued, mark } = qu;
  // unter dem Pick: Reiter statt alles untereinander
  const [tab, setTab] = useState('pick');
  const mine = me ? c.active.filter((r) => r.manager_id === me.id).length : 0;
  const tabs = [['pick', 'Wählen'], ...(me ? [['queue', `Merkliste (${queued.length})`], ['roster', `Kader ${mine}/${c.league.roster_size}`]] : []), ['board', 'Board']];
  const canPick = (myTurn || c.isAdmin) && d.status === 'running';

  return html`<div class="draft">
    <section class="card auction">
      <div class="row between">
        <span class="tag">${d.status === 'paused' ? 'Pausiert' : `Pick ${d.lot_no} von ${total} · Runde ${round}`}</span>
        ${c.isAdmin && html`<button class="small ghost" disabled=${a.busy}
          onClick=${() => a.run(async () => { await rpc('pause_draft', { p_league: L, p_pause: d.status === 'running' }); load(); })}>
          ${d.status === 'running' ? 'Pausieren' : 'Fortsetzen'}</button>`}
      </div>
      <div class="lot">
        <div>
          <div class="muted small">An der Reihe</div>
          <div class="big">${picker?.team_name}${myTurn ? ' – du!' : ''}</div>
          ${myTurn && d.status === 'running' && html`<div class="your-turn">⏰ Du bist dran!</div>`}
        </div>
        <div class=${`clock ${remaining !== null && remaining < 10 ? 'hot' : ''}`} aria-live="off">
          ${d.status === 'paused' ? '⏸' : remaining !== null ? Math.ceil(remaining) : ''}
        </div>
      </div>
      ${canPick
        ? html`<p class="muted small">${myTurn ? `Wähle deinen ${SPORT.oneAcc}.` : `Admin-Modus: Du bist nicht dran – ein Pick hier geht an ${picker?.team_name}.`}${" "}
            Läuft die Uhr ab, wird der oberste noch freie ${SPORT.one} deiner Vormerkliste gewählt, sonst automatisch ${SPORT.autoPick}.</p>`
        : html`<p class="muted">Warte auf den Pick von ${picker?.team_name} …</p>
          ${me && html`<p class="muted small">Bis du dran bist, kannst du ${SPORT.many} vormerken (☆). Läuft deine Uhr ab, wird der oberste noch freie gewählt.</p>`}`}
      ${pending && html`<div class="confirm-pick">
          <p>${myTurn ? '' : html`<strong>Admin-Modus:</strong> `}<strong>${pending.name}</strong>${myTurn ? ' draften?' : ` für ${picker?.team_name} draften?`}</p>
          ${gap && html`<p class="small"><span class="tag warn">Achtung</span> Passt auf keine offene Position mehr (offen: ${gap.join(', ')}).
            Am Ende bliebe in der Aufstellung eine Position leer.</p>`}
          <div class="row"><button class="primary" disabled=${a.busy} onClick=${() => pick(pending)}>${gap ? 'Trotzdem draften' : 'Ja, draften'}</button>
            <button class="ghost" onClick=${() => setPending(null)}>Nein</button></div>
        </div>`}
      <${Msg} msg=${a.msg} />
    </section>

    <${Tabs} tabs=${tabs} value=${tab} onChange=${setTab} />
    ${tab === 'pick' && html`<section class="card">
      <${FilterBar} chips=${[]} count=${nFilters} onReset=${resetFilters}>${filters}<//>
      <${RiderPicker} people=${shown} limit=${40} action=${canPick ? 'Wählen' : null} onPick=${canPick ? (r) => { setPending(r); window.scrollTo?.(0, 0); } : null}
        marked=${queued} onMark=${me && mark} />
    </section>`}
    ${tab === 'queue' && me && html`<${QueueList} c=${c} qu=${qu} />`}
    ${tab === 'roster' && me && html`<section class="card">
      <h3>Mein Kader (${mine}/${c.league.roster_size})</h3>
      <${DraftRoster} c=${c} managerId=${me.id} />
    </section>`}
    ${tab === 'board' && html`<section class="card">
      <h3>Nächste Picks</h3>
      <ol class="list compact">${next.map(([p, m]) => html`<li key=${p}><span>${m?.team_name}${m?.id === me?.id ? ' (du)' : ''}</span>
        <span class="muted">Pick ${p}</span></li>`)}</ol>
      ${next.length === 0 && html`<p class="muted small">Letzter Pick.</p>`}
    </section>
    <${SnakeBoard} c=${c} lots=${lots} order=${order} upTo=${d.lot_no} />`}
  </div>`;
}
