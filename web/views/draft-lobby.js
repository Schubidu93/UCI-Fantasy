// Draft vorbereiten (Liga im Aufbau): Termin und Uhr, Keeper, Vormerkliste für den Snake-Draft, Offline-Import.
// Erwartet die Liga im Kontext c (app.js); Start und Regeln prüft die Datenbank (start_draft, set_keeper …).
import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { Msg, q, rpc, sb, useAction, useLoad } from '../lib.js';
import { pid, rank, RiderCell, selectable, SPORT } from '../sport/index.js';
import { DraftRoster } from '../sport/lineup.js';
import { RiderPicker } from './picker.js';
import { serverNow, syncClock } from './draft-clock.js';
import { QueueList, useQueue } from './draft-snake.js';

export function DraftLobby({ c }) {
  const a = useAction();
  const offline = c.league.draft_mode === 'offline';
  const snake = c.league.draft_mode === 'snake';
  return html`<section class="card stack">
    <h2>Draft</h2>
    ${offline
      ? html`<p>Diese Liga nutzt einen <strong>Offline-Draft</strong>. Der Admin trägt die Kader unter „Admin“ ein.</p>`
      : snake
      ? html`<p><strong>Snake-Draft:</strong> Die Manager wählen reihum je einen ${SPORT.oneAcc}, in jeder Runde dreht sich die
          Reihenfolge um (1–2–3 … 3–2–1). Pro Pick gibt es ${c.league.bid_seconds} Sekunden – danach wird der oberste noch freie
          ${SPORT.one} deiner Vormerkliste gewählt, sonst automatisch ${SPORT.autoPick}. Die Reihenfolge wird beim Start ausgelost.</p>`
      : c.league.draft_mode === 'blind'
      ? html`<p><strong>Blind-Auktion</strong> mit ${c.league.budget} Budgetpunkten pro Manager. Pro ${SPORT.one} haben alle
          ${c.league.bid_seconds} Sekunden für ein verdecktes Gebot – das höchste gewinnt sofort. Bei Gleichstand wird um +1 gestochen.
          Reihenfolge: ${c.league.draft_order === 'ranking' ? SPORT.orderLabel : 'reihum nominieren'}.</p>`
      : html`<p>Live-Auktion mit ${c.league.budget} Budgetpunkten pro Manager. Jedes Gebot setzt
          die Uhr auf ${c.league.bid_seconds} Sekunden zurück. Reihenfolge: ${c.league.draft_order === 'ranking' ? SPORT.orderLabel : 'reihum nominieren'}.</p>`}
    ${!offline && html`<${DraftSchedule} c=${c} />`}
    ${c.league.keeper_count > 0 && c.league.prev_league && html`<${Keepers} c=${c} />`}
    <h3>Manager (${c.managers.length}/${c.league.max_managers})</h3>
    <ul class="list">${c.managers.map((m) => html`<li key=${m.id}>${m.team_name}
      ${m.user_id ? '' : html`<span class="tag">Platzhalter</span>`}</li>`)}</ul>
    ${c.me && html`<h3>Dein Kader</h3><${DraftRoster} c=${c} managerId=${c.me.id} />`}
    ${snake && c.me && html`<${LobbyQueue} c=${c} />`}
    ${c.isAdmin && !offline && html`<div class="row">
      <button class="primary" disabled=${a.busy || c.managers.length < 2}
        onClick=${() => a.run(async () => { await rpc('start_draft', { p_league: c.league.id }); c.reload(); })}>Draft starten</button>
      <span class="muted small">Alle sollten jetzt im Draft-Raum sein.</span></div>`}
    ${c.isAdmin && offline && html`<a class="button primary" href=${`#/league/${c.league.id}/admin/import`}>Kader eintragen</a>`}
    ${!c.isAdmin && !offline && html`<p class="muted">Warte, bis der Admin den Draft startet – diese Seite aktualisiert sich dann.</p>`}
    <${Msg} msg=${a.msg} />
    <${AutoReload} c=${c} />
  </section>`;
}

// Snake-Draft: Vormerkliste schon vor dem Start in Ruhe anlegen
function LobbyQueue({ c }) {
  const qu = useQueue(c, 0);
  const free = c.people.filter((r) => !c.owner[pid(r)] && !r.inactive && rank(r) && selectable(r, c.league));
  return html`<div class="stack">
    <h3>Vormerken</h3>
    <p class="muted small">Leg dir vor dem Draft eine Wunschliste an (☆). Läuft im Draft deine Uhr ab, wird der oberste noch freie ${SPORT.one} gewählt.</p>
    <${RiderPicker} people=${free} limit=${40} marked=${qu.queued} onMark=${qu.mark} />
    <${QueueList} c=${c} qu=${qu} />
  </div>`;
}

// Keeper aus der Vorsaison wählen (nur vor dem Draft)
function Keepers({ c }) {
  const L = c.league.id;
  const opts = useLoad(() => (c.me ? rpc('keeper_options', { p_league: L }) : Promise.resolve([])), [L]);
  const all = useLoad(() => q(sb.from('keepers').select('*').eq('league_id', L)), [L]);
  const [sel, setSel] = useState(null);
  const a = useAction();
  if (!opts.data || !all.data) return null;
  const chosen = sel || new Set(opts.data.filter((o) => o.chosen).map((o) => o.athlete_id));
  const flip = (slug) => { const s = new Set(chosen); s.has(slug) ? s.delete(slug) : s.add(slug); setSel(s); };
  const sum = opts.data.filter((o) => chosen.has(o.athlete_id)).reduce((s, o) => s + o.price, 0);
  return html`<div class="schedule">
    <strong>Keeper (bis zu ${c.league.keeper_count})</strong>
    <p class="muted small">Behalte ${SPORT.many} aus der Vorsaison – zum Vorjahrespreis + ${c.league.keeper_surcharge}. Sie stehen beim Draft-Start fest in deinem Kader.</p>
    ${opts.data.length === 0 ? html`<p class="muted small">Kein Vorjahreskader gefunden.</p>` : html`
      <ul class="list compact">${opts.data.map((o) => html`<li key=${o.athlete_id}>
        <label class="check"><input type="checkbox" checked=${chosen.has(o.athlete_id)} onChange=${() => flip(o.athlete_id)} />
          <${RiderCell} r=${c.riderMap[o.athlete_id]} /></label>
        <span class="muted small">${o.prev_price} → <strong>${o.price}</strong></span></li>`)}</ul>
      <div class="row">
        <button class="primary" disabled=${a.busy || chosen.size > c.league.keeper_count}
          onClick=${() => a.run(async () => { await rpc('set_keepers', { p_league: L, p_riders: [...chosen] }); setSel(null); opts.reload(); all.reload(); }, 'Keeper gespeichert.')}>
          Keeper speichern (${chosen.size}/${c.league.keeper_count} · ${sum} Pkt.)</button>
      </div>`}
    <${Msg} msg=${a.msg} />
    ${all.data.length > 0 && html`<details><summary>Keeper aller Manager (${all.data.length})</summary>
      <ul class="list compact">${all.data.map((k) => html`<li key=${k.athlete_id}><span>${c.riderMap[k.athlete_id]?.name || k.athlete_id}</span>
        <span class="muted small">${c.managerMap[k.manager_id]?.team_name} · ${k.price}</span></li>`)}</ul></details>`}
  </div>`;
}

// Geplanter Draft: Admin setzt Datum/Uhrzeit, alle sehen den Countdown; bei 0 startet der Draft automatisch
function DraftSchedule({ c }) {
  const at = c.league.draft_at ? new Date(c.league.draft_at) : null;
  const toLocal = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
  const [val, setVal] = useState(at ? toLocal(at) : '');
  const [now, setNow] = useState(serverNow());
  const a = useAction();
  const starting = useRef(false);
  useEffect(() => { const t = setInterval(() => setNow(serverNow()), 1000); syncClock().catch(() => {}); return () => clearInterval(t); }, []);
  const left = at ? Math.max(0, Math.floor((at.getTime() - now) / 1000)) : null;
  // Bei 0 alle 2 s versuchen (Uhren von Gerät und Server weichen minimal ab; nur der erste Aufruf wirkt)
  useEffect(() => {
    if (!at || left !== 0) return;
    const tryStart = () => {
      if (starting.current) return;
      starting.current = true;
      rpc('start_scheduled_draft', { p_league: c.league.id }).then((ok) => { if (ok) c.reload(); })
        .catch(() => {}).finally(() => { starting.current = false; });
    };
    tryStart();
    const t = setInterval(tryStart, 2000);
    return () => clearInterval(t);
  }, [left === 0, c.league.draft_at]);
  const fmt = (sec) => {
    const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    return (d ? `${d} T ` : '') + [h, m, s].map((x) => String(x).padStart(2, '0')).join(':');
  };
  return html`<div class="schedule">
    ${at ? html`<div class="row between">
        <div><div class="muted small">Draft-Start</div><strong>${at.toLocaleString('de-DE', { dateStyle: 'full', timeStyle: 'short' })}</strong></div>
        <div class="countdown">${left > 0 ? fmt(left) : 'startet …'}</div></div>`
      : html`<p class="muted small">Noch kein Termin für den Draft festgelegt.${c.isAdmin ? ' Lege unten einen Termin fest oder starte den Draft direkt.' : ' Der Admin legt ihn fest – du bekommst dann eine Push-Nachricht.'}</p>`}
    ${c.isAdmin && html`<div class="row">
      <input type="datetime-local" value=${val} onInput=${(e) => setVal(e.target.value)} />
      <button disabled=${a.busy || !val} onClick=${() => a.run(async () => {
        await rpc('schedule_draft', { p_league: c.league.id, p_at: new Date(val).toISOString() }); c.reload(); }, 'Termin gespeichert.')}>Termin speichern</button>
      ${at && html`<button class="ghost" disabled=${a.busy} onClick=${() => a.run(async () => {
        await rpc('schedule_draft', { p_league: c.league.id, p_at: null }); setVal(''); c.reload(); })}>Termin löschen</button>`}
    </div>`}
    <${Msg} msg=${a.msg} />
  </div>`;
}

// Prüft im Hintergrund, ob jemand beigetreten ist oder der Draft gestartet wurde
function AutoReload({ c }) {
  useEffect(() => {
    const t = setInterval(async () => {
      const [l, m] = await Promise.all([
        q(sb.from('leagues').select('status').eq('id', c.league.id)),
        q(sb.from('managers').select('id, team_name, user_id').eq('league_id', c.league.id)),
      ]).catch(() => [[], null]);
      const sig = (list) => list.map((x) => x.id + x.team_name + x.user_id).sort().join();
      if ((l[0] && l[0].status !== c.league.status) || (m && sig(m) !== sig(c.managers))) c.reload();
    }, 4000);
    return () => clearInterval(t);
  }, [c.league.status, c.managers]);
  return null;
}
