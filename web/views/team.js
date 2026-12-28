// Reiter Team: Kader (eigener und fremde), Aufstellung, laufender Spieltag, Teamname und Logo, Tausch-Seite.
// Kaderregeln und Tausch prüft die Datenbank (propose_trade, respond_trade …).
import { html, useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { FixedSlot, Lineup, loadFixedLineup } from '../sport/lineup.js';

import { NextDeadline } from './deadline.js';
import { ask, budgetRelevant, fmtDate, fmtPts, Loading, Msg, openRider, q, rpc, sb, SOURCE_LABEL, today, useAction, useLoad, useRiderPoints12m } from '../lib.js';
import { LineupGapHint, RiderCell, SPORT } from '../sport/index.js';
import { defaultColor, LOGO_SYMBOLS, parseLogo, squareImage, Ico, StatTiles, TEAM_COLORS, TeamBadge, TeamSelect } from './ui.js';

export function Team({ c, sub, sub2 }) {
  // alte Links #/league/<id>/team/trade/<Person> führen zum Reiter Tausch
  useEffect(() => { if (sub === 'trade') location.replace(`#/league/${c.league.id}/trade${sub2 ? `/${sub2}` : ''}`); }, [sub, sub2]);
  const [mid, setMid] = useState(c.managerMap[sub] ? sub : c.me?.id || c.managers[0]?.id);
  useEffect(() => { if (c.managerMap[sub]) setMid(sub); }, [sub]);   // Link aus Profil oder Athletenliste
  const pts = useLoad(() => rpc('league_points', { p_league: c.league.id }), [c.league.id]);
  const m = c.managerMap[mid];
  const isMe = c.me && mid === c.me.id;
  // Laufender Spieltag (Stichtag vorbei, noch nicht zu Ende): Kader und Aufstellung sind dafür fest
  const heute = today();
  const running = [...c.matchdays].reverse().find((x) => new Date(x.deadline) <= new Date() && x.ends_on >= heute);
  const [view, setView] = useState('now');
  const showNow = running && view === 'now';

  return html`<div class="stack">
    ${isMe && html`<${NextDeadline} c=${c} compact />`}
    <div class="row between team-pick">
      <${TeamSelect} c=${c} value=${mid} onChange=${setMid} />
      ${m && budgetRelevant(c.league) && html`<span class="muted">Restbudget ${m.budget_left}${c.league.waiver_mode === 'faab' ? ' (FAAB)' : ''}</span>`}
    </div>
    ${running && html`<div class="seg small">
      <button class=${showNow ? 'active' : ''} onClick=${() => setView('now')}>Laufender Spieltag</button>
      <button class=${showNow ? '' : 'active'} onClick=${() => setView('next')}>Nächster Spieltag</button>
    </div>`}
    ${!pts.data ? html`<${Loading} error=${pts.error} />`
      : showNow ? html`<${MatchdayRoster} c=${c} managerId=${mid} md=${running} points=${pts.data} key=${mid + running.id} />`
      : html`<${Roster} c=${c} managerId=${mid} points=${pts.data} />`}
    ${!showNow && isMe && c.league.scoring_mode === 'lineup' && html`<${Lineup} c=${c} />`}
    ${!showNow && isMe && c.league.scoring_mode !== 'lineup' && html`<p class="muted small">In dieser Liga zählen alle ${SPORT.many} im Kader – eine Aufstellung gibt es nicht (Einstellung „Gesamtkader zählt“).</p>`}
    ${m && html`<${ManagerProfile} c=${c} managerId=${mid} key=${mid} />`}
    ${isMe && html`<${TeamName} c=${c} open=${sub === 'logo'} />`}
    ${isMe && !c.isAdmin && html`<${LeaveLeague} c=${c} />`}
  </div>`;
}

// Manager-Profil: Saisons (mit Vorsaisons), Titel und die punktbesten Zugänge je Weg
function ManagerProfile({ c, managerId }) {
  const prof = useLoad(() => rpc('manager_profile', { p_manager: managerId }), [managerId]);
  if (!prof.data) return prof.error ? html`<${Loading} error=${prof.error} />` : null;
  const { seasons, best } = prof.data;
  const titles = seasons.filter((x) => x.champion).length;
  const name = (id) => c.riderMap[id]?.name || id;
  const ways = [['draft', 'Bester Draft-Pick'], ['trade', 'Bester Zugang per Tausch'], ['waiver', `Bester Zugang per ${SPORT.waiver}`]]
    .filter(([k]) => best[k]);
  return html`<section class="card">
    <div class="row between"><h3>Manager-Profil</h3>${titles > 0 && html`<span title="Titel">${'🏆'.repeat(Math.min(titles, 5))}</span>`}</div>
    <ul class="list compact">${seasons.map((x, i) => html`<li key=${i}>
      <span>${x.year} · ${x.league}${x.champion ? ' 🏆' : ''}</span>
      <span class="muted">${!x.position ? '–' : x.status === 'finished' ? `Platz ${x.position} von ${x.teams} · ${fmtPts(x.total)} Pkt.`
        : `läuft: Platz ${x.position} von ${x.teams} · ${fmtPts(x.total)} Pkt.`}</span></li>`)}</ul>
    ${ways.length > 0 && html`<ul class="list compact">${ways.map(([k, label]) => html`<li key=${k}>
      <span>${label}</span><span><button type="button" class="linkish" title="Ergebnisse anzeigen" onClick=${() => openRider(best[k].athlete_id)}><strong>${name(best[k].athlete_id)}</strong></button> <span class="muted">${fmtPts(best[k].points)} Pkt.</span></span></li>`)}</ul>`}
  </section>`;
}

function Roster({ c, managerId, points }) {
  const entries = c.active.filter((r) => r.manager_id === managerId);
  const past = c.roster.filter((r) => r.manager_id === managerId && r.released_on);
  const started = c.matchdays.filter((md) => md.starts_on <= today());
  const p = (slug, md) => points.filter((x) => x.manager_id === managerId && x.athlete_id === slug && (!md || x.matchday_id === md))
    .reduce((s, x) => s + Number(x.points), 0);
  const total = points.filter((x) => x.manager_id === managerId).reduce((s, x) => s + Number(x.points), 0);
  const scored = entries.filter((r) => p(r.athlete_id) > 0).length;

  return html`<section class="card">
    <h3>Kader</h3>
    <${StatTiles} items=${[[fmtPts(total), 'Punkte'], [`${scored}/${entries.length}`, 'gepunktet'],
      [entries.filter((r) => r.source !== 'draft').length, 'Zugänge']]} />
    <div class="scroll-x"><table class="tbl">
      <thead><tr><th>${SPORT.one}</th><th class="num">Preis</th>
        ${started.map((md) => html`<th class="num" title=${md.name}>${md.name}</th>`)}
        <th class="num">Gesamt</th></tr></thead>
      <tbody>
        ${entries.sort((a, b) => p(b.athlete_id) - p(a.athlete_id)).map((r) => html`<tr key=${r.id}>
          <td><${RiderCell} r=${c.riderMap[r.athlete_id]} noRank />
            ${r.source !== 'draft' && html`<span class="tag">${SOURCE_LABEL[r.source]} ab ${fmtDate(r.acquired_on)}</span>`}</td>
          <td class="num">${r.price}</td>
          ${started.map((md) => html`<td class="num">${fmtPts(p(r.athlete_id, md.id))}</td>`)}
          <td class="num"><strong>${fmtPts(p(r.athlete_id))}</strong></td></tr>`)}
      </tbody>
    </table></div>
    ${past.length > 0 && html`<details><summary>Abgegebene ${SPORT.many} (${past.length})</summary>
      <ul class="list compact">${past.map((r) => html`<li key=${r.id}>
        <span>${c.riderMap[r.athlete_id]?.name || r.athlete_id}</span>
        <span class="muted">${fmtDate(r.acquired_on)} – ${fmtDate(r.released_on)} · ${fmtPts(p(r.athlete_id))} Pkt.</span></li>`)}</ul>
    </details>`}
  </section>`;
}

// Kader im laufenden Spieltag, wie er dafür fest gilt (nur ansehen): Aufstellung, Punkte, Ab- und Zugänge.
// Mit Aufstellung zählt der Kader am Spieltagstart, sonst jeder, der während des Spieltags im Kader war.
function MatchdayRoster({ c, managerId, md, points }) {
  const lineup = (md.scoring_mode || c.league.scoring_mode) === 'lineup';
  const fixed = useLoad(() => (lineup ? loadFixedLineup(md, managerId) : Promise.resolve([])), [md.id, managerId]);
  if (!fixed.data) return html`<${Loading} error=${fixed.error} />`;
  const mine = points.filter((x) => x.manager_id === managerId && x.matchday_id === md.id);
  const p = (id) => mine.filter((x) => x.athlete_id === id).reduce((s, x) => s + Number(x.points), 0);
  const total = mine.reduce((s, x) => s + Number(x.points), 0);
  const entries = c.roster.filter((r) => r.manager_id === managerId && (!r.released_on || r.released_on > md.starts_on)
    && r.acquired_on <= (lineup ? md.starts_on : md.ends_on));
  const byId = Object.fromEntries(entries.map((r) => [r.athlete_id, r]));
  const slotOf = Object.fromEntries(fixed.data.map((x) => [x.athlete_id, x.slot]));
  const set = fixed.data.map((x) => byId[x.athlete_id]).filter(Boolean);
  const rest = entries.filter((r) => !(r.athlete_id in slotOf)).sort((a, b) => p(b.athlete_id) - p(a.athlete_id));
  const counts = (r) => !lineup || r.athlete_id in slotOf;
  const row = (r) => html`<li key=${r.id} class=${counts(r) ? 'on' : ''}>
    <div class="ath-main">
      ${slotOf[r.athlete_id] && html`<span class="ath-slot"><${FixedSlot} slot=${slotOf[r.athlete_id]} /></span>`}
      <${RiderCell} r=${c.riderMap[r.athlete_id]} noRank />
      ${(r.acquired_on > md.starts_on || r.released_on) && html`<span class="row ath-tags">
        ${r.acquired_on > md.starts_on && html`<span class="tag">${SOURCE_LABEL[r.source]} ab ${fmtDate(r.acquired_on)}</span>`}
        ${r.released_on && html`<span class="tag">abgegeben ab ${fmtDate(r.released_on)}</span>`}</span>`}
    </div>
    <span class="ath-pts">${counts(r) ? fmtPts(p(r.athlete_id)) : '–'}</span></li>`;
  const shown = lineup ? set : rest;
  return html`<section class="card">
    <h3>${md.name}</h3>
    <${StatTiles} items=${[[fmtPts(total), 'Punkte'], [`${shown.filter((r) => p(r.athlete_id) > 0).length}/${shown.length}`, 'gepunktet'],
      [fmtDate(md.ends_on).slice(0, 6), 'Spieltag bis']]} />
    <div class="slot-head">${lineup ? 'Aufstellung' : SPORT.many} · fest, nur ansehen</div>
    <ul class="ath-list">${shown.map(row)}</ul>
    ${lineup && rest.length > 0 && html`<div class="slot-head">Nicht aufgestellt · punkten nicht</div><ul class="ath-list">${rest.map(row)}</ul>`}
  </section>`;
}

// open: aus Mehr → „Teamname und Logo“ (#/league/<id>/team/logo) gleich aufgeklappt und sichtbar
function TeamName({ c, open }) {
  const [name, setName] = useState(c.me.team_name);
  const a = useAction();
  const ref = useRef(null);
  useEffect(() => { if (open && ref.current) { ref.current.open = true; ref.current.scrollIntoView({ block: 'start' }); } }, [open]);
  return html`<details class="card" ref=${ref}><summary>Teamname und Logo ändern</summary>
    <form class="row" onSubmit=${(e) => { e.preventDefault(); a.run(async () => { await rpc('set_team_name', { p_league: c.league.id, p_team_name: name }); c.reload(); }, 'Gespeichert.'); }}>
      <input aria-label="Teamname" value=${name} onInput=${(e) => setName(e.target.value)} /><button disabled=${a.busy}>Speichern</button>
    </form><${Msg} msg=${a.msg} />
    <${LogoPicker} c=${c} /></details>`;
}

// Logo wählen: Kürzel oder Symbol in einer Farbe, oder ein eigenes Bild (sehen alle in der Liga); jede Wahl wird sofort gespeichert
function LogoPicker({ c }) {
  const a = useAction();
  // zuletzt gespeichertes Logo sofort merken: wer gleich danach die Farbe tippt, behält das Symbol (auch bevor die Liga neu geladen ist)
  const [mine, setMine] = useState(c.me.logo);
  const cur = parseLogo(mine);
  const color = cur.color ?? defaultColor(c, c.me.id);
  const store = async (logo) => { await rpc('set_team_logo', { p_league: c.league.id, p_logo: logo }); setMine(logo); c.reload(); };
  const save = (logo) => a.run(() => store(logo));
  const pick = (kind) => save(kind === 'ini' ? `ini:${color}` : `sym:${kind}:${color}`);
  const recolor = (i) => save(cur.kind === 'sym' ? `sym:${cur.sym}:${i}` : `ini:${i}`);
  const upload = (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) a.run(async () => store(await squareImage(f))); };
  const active = (kind) => (cur.kind === 'sym' ? cur.sym === kind : cur.kind === kind);
  return html`<div class="logo-picker">
    <div class="row"><span class="logo-preview"><${TeamBadge} c=${c} id=${c.me.id} logo=${mine} /></span>
      <span class="muted small">Dein Logo steht in Tabelle, Übersicht und Duell.</span></div>
    <div class="slot-head">Symbol</div>
    <div class="logo-grid">${['ini', ...Object.keys(LOGO_SYMBOLS)].map((k) => html`<button type="button" key=${k}
        class=${active(k) ? 'active' : ''} title=${k === 'ini' ? 'Kürzel' : k} aria-label=${k === 'ini' ? 'Kürzel' : k} disabled=${a.busy}
        onClick=${() => pick(k)}><${TeamBadge} c=${c} id=${c.me.id} logo=${k === 'ini' ? `ini:${color}` : `sym:${k}:${color}`} /></button>`)}</div>
    ${cur.kind !== 'img' && html`<div class="slot-head">Farbe</div>
      <div class="logo-colors">${TEAM_COLORS.slice(0, 12).map((col, i) => html`<button type="button" key=${col} aria-label=${`Farbe ${i + 1}`}
        class=${i === color ? 'active' : ''} style=${`background:${col}`} disabled=${a.busy} onClick=${() => recolor(i)}></button>`)}</div>`}
    <div class="slot-head">Eigenes Bild</div>
    <div class="row">
      <label class="button small">Bild wählen<input type="file" accept="image/*" hidden onChange=${upload} /></label>
      ${mine && html`<button type="button" class="small" disabled=${a.busy} onClick=${() => save(null)}>Zurück zum Kürzel</button>`}
    </div>
    <p class="muted small">Das Bild wird auf 128 × 128 Pixel verkleinert und ist für alle in der Liga sichtbar.</p>
    <${Msg} msg=${a.msg} />
  </div>`;
}

// Mitspieler verlässt die Liga selbst (der Admin erfährt es per Mitteilung); der Admin muss vorher die Rechte übertragen
function LeaveLeague({ c }) {
  const a = useAction();
  const setup = c.league.status === 'setup';
  const leave = () => ask('Liga wirklich verlassen?') && a.run(async () => {
    await rpc('remove_manager', { p_league: c.league.id, p_manager: c.me.id });
    location.hash = '#/';
  });
  return html`<details class="card"><summary>Liga verlassen</summary>
    <p class="muted small">${setup ? 'Dein Team wird aus der Liga entfernt.'
      : 'Dein Kader bleibt in der Liga und kann von einem Nachfolger übernommen werden.'} <span>Der Admin bekommt eine Mitteilung.</span></p>
    <button class="danger" disabled=${a.busy} onClick=${leave}>Liga verlassen</button><${Msg} msg=${a.msg} /></details>`;
}

const TRADE_STATUS = { proposed: 'offen', declined: 'abgelehnt',
  cancelled: 'zurückgezogen', vetoed: 'vom Admin rückgängig gemacht', done: 'ausgeführt', failed: 'gescheitert' };
const TRADE_TAG = { proposed: 'warn', done: 'ok' };

// Reiter Team → Tausch (#/league/<id>/trade[/<Person>]): Angebote und neues Angebot
export function TradesPage({ c, sub }) {
  if (c.league.status !== 'active' || !c.me) return html`<p class="muted">Tauschen ist möglich, solange die Saison läuft.</p>`;
  return html`<div class="stack"><${NextDeadline} c=${c} compact /><${Trades} c=${c} preset=${sub || null} /></div>`;
}

// Zahl der Tauschangebote, die auf meine Antwort warten (am Reiter Tausch)
export function OpenTrades({ c }) {
  const n = useLoad(() => (c.me ? q(sb.from('trades').select('id').eq('league_id', c.league.id).eq('to_manager', c.me.id)
    .eq('status', 'proposed')) : Promise.resolve([])), [c.league, c.me?.id]);   // neu nach jedem Neuladen der Liga
  const k = n.data?.length || 0;
  return k ? html`<span class="tab-count" aria-label=${`${k} offen`}>${k}</span>` : null;
}

// preset: Person eines anderen Teams aus dem Profil (#/league/<id>/trade/<Person>) – öffnet ein Angebot an ihren Besitzer
function Trades({ c, preset }) {
  const trades = useLoad(() => q(sb.from('trades').select('*').eq('league_id', c.league.id).order('created_at', { ascending: false }).limit(50)), [c.league.id]);
  const claims = useLoad(() => q(sb.from('waiver_claims').select('drop_athlete').eq('manager_id', c.me.id).eq('status', 'pending')), [c.me.id]);
  const [partner, setPartner] = useState('');
  const [give, setGive] = useState([]);
  const [take, setTake] = useState([]);
  const [drop, setDrop] = useState([]);          // Entlass-Kandidaten, falls ich mehr bekomme (in Reihenfolge)
  const [accept, setAccept] = useState(null);    // Angebot, das ich gerade annehme (mit Entlassungen)
  const presetOwner = preset && c.owner[preset] !== c.me.id ? c.owner[preset] : null;
  const offerRef = useRef(null);
  useEffect(() => {
    if (!presetOwner) return;
    setPartner(presetOwner); setGive([]); setTake([preset]); setDrop([]);
    offerRef.current?.scrollIntoView({ block: 'start' });
  }, [preset]);
  const a = useAction();
  const pts = useRiderPoints12m(c.league.gender);   // Bewertung nach den Punkten der letzten 12 Monate
  const name = (s) => c.riderMap[s]?.name || s;
  // Namen antippbar: öffnet das Profil
  const people = (ids) => ids.map((s, i) => html`${i ? ', ' : ''}<button class="linkish" onClick=${() => openRider(s)}>${name(s)}</button>`);
  const withPts = (s) => html`${name(s)} <span class="muted small">${fmtPts(pts[s] || 0)}</span>`;
  const sumPts = (list) => list.reduce((x, s) => x + (pts[s] || 0), 0);
  // eine Seite des Tauschs: Team, was es abgibt (je Zeile eine Person) und deren Punkte der letzten 12 Monate
  const TradeSide = ({ team, ids }) => html`<div class="trade-side">
    <div class="trade-team"><strong>${team}</strong></div>
    <ul>${ids.map((s) => html`<li key=${s}><button class="linkish" onClick=${() => openRider(s)}>${name(s)}</button></li>`)}</ul>
    <div class="muted small">${fmtPts(sumPts(ids))} Pkt.</div></div>`;
  const mine = c.active.filter((r) => r.manager_id === c.me.id);
  const myIds = mine.map((r) => r.athlete_id);
  const theirs = c.active.filter((r) => r.manager_id === partner);
  const openSlots = c.league.roster_size - mine.length;
  const pendingDrops = new Set((claims.data || []).map((x) => x.drop_athlete).filter(Boolean));
  const flip = (list, set, slug) => set(list.includes(slug) ? list.filter((x) => x !== slug) : [...list, slug]);
  const act = (fn, args) => a.run(async () => { await rpc(fn, args); trades.reload(); c.reload(); });
  // Bei der Annahme: so viele entlassen, wie der Kader jetzt über die Größe käme. Beim Angebot: für jeden zusätzlichen
  // Zugang einen Kandidaten nennen – entlassen wird nur, falls der Kader beim Zustandekommen voll ist.
  const needDrop = (getN, giveN) => Math.max(0, getN - giveN - openSlots);
  const myNeed = Math.max(0, take.length - give.length);
  // mein Kader nach dem Tausch (für den Hinweis auf unbesetzbare Positionen); entlassen wird nur, was über die Größe geht
  const after = (out, inn, drops) => {
    const ids = [...myIds.filter((x) => !out.includes(x)), ...inn];
    const cut = drops.slice(0, Math.max(0, ids.length - c.league.roster_size));
    return ids.filter((x) => !cut.includes(x));
  };
  // Bewertung aus meiner Sicht: Punkte der letzten 12 Monate, die ich abgebe bzw. bekomme, und der Saldo
  const Balance = ({ give: g, take: k }) => {
    const diff = sumPts(k) - sumPts(g);
    return html`<p class="small trade-sum">Punkte der letzten 12 Monate: du gibst <strong>${fmtPts(sumPts(g))}</strong>,
      du bekommst <strong>${fmtPts(sumPts(k))}</strong> · <strong class=${diff > 0 ? 'good' : diff < 0 ? 'bad' : ''}>${diff > 0 ? '+' : ''}${fmtPts(diff)} für dich</strong></p>`;
  };
  // offer: beim Angebot (Kandidaten, nur falls nötig), sonst bei der Annahme
  const DropPicker = ({ exclude, need, sel, set, offer }) => html`<div class="drop-pick">
    ${offer ? html`<h4>Falls nötig entlassen (${sel.length}/${need})</h4>
      <p class="muted small">Du bekommst mehr ${SPORT.many} als du abgibst. Ist dein Kader beim Zustandekommen voll, werden diese in der gewählten Reihenfolge entlassen – sonst niemand. ${SPORT.many} aus offenen ${SPORT.waiver}-Anträgen sind ausgenommen.</p>`
    : html`<h4>Zusätzlich entlassen (${sel.length}/${need})</h4>
      <p class="muted small">Du bekommst mehr ${SPORT.many} als du abgibst – damit der Kader nicht zu groß wird. ${SPORT.many} aus offenen ${SPORT.waiver}-Anträgen sind ausgenommen.</p>`}
    ${mine.filter((r) => !exclude.includes(r.athlete_id)).map((r) => html`<label class="check" key=${r.id}>
      <input type="checkbox" disabled=${pendingDrops.has(r.athlete_id)} checked=${sel.includes(r.athlete_id)} onChange=${() => flip(sel, set, r.athlete_id)} />
      ${name(r.athlete_id)}${pendingDrops.has(r.athlete_id) ? html` <span class="muted small">(${SPORT.waiver}-Antrag)</span>` : html` <span class="muted small">${fmtPts(pts[r.athlete_id] || 0)}</span>`}</label>`)}
  </div>`;

  return html`<section class="card stack">
    <h2>Tausch</h2>
    <details class="help"><summary>So funktioniert der Tausch</summary><p class="muted small">Auch ungleich möglich (z. B. 1 gegen 2): Wer mehr ${SPORT.many} bekommt, entlässt dafür eigene. Beide müssen zustimmen;
      ausgeführt wird sofort mit der Zusage, die ${SPORT.many} zählen ab dem nächsten Spieltag für das neue Team.
      Der Admin kann den Tausch 24 Stunden lang rückgängig machen, längstens bis zum Stichtag.</p></details>
    ${trades.data?.length === 0 && html`<p class="muted">Noch keine Angebote. Schlag einem anderen Team einen Tausch vor.</p>`}
    ${trades.data && trades.data.length > 0 && html`<ul class="list">${trades.data.map((t) => {
      const incoming = t.to_manager === c.me.id;
      // Veto: 24 Stunden, längstens bis zum Stichtag des Spieltags, ab dem der Tausch zählt
      const effMd = c.matchdays.find((m) => m.starts_on === t.effective_on);
      const vetoOpen = t.status === 'done' && Date.now() < new Date(t.accepted_at).getTime() + 864e5
        && (!effMd || Date.now() < new Date(effMd.deadline).getTime());
      const need = needDrop(t.give_athletes.length, t.take_athletes.length);
      const mineT = t.from_manager === c.me.id || incoming;
      return html`<li key=${t.id} class="stack-sm">
        <div class="trade">
          <${TradeSide} team=${c.managerMap[t.from_manager]?.team_name} ids=${t.give_athletes} />
          <span class="trade-arrow" aria-hidden="true">⇄</span>
          <${TradeSide} team=${c.managerMap[t.to_manager]?.team_name} ids=${t.take_athletes} />
        </div>
        <div>
          ${(t.from_drop?.length || t.to_drop?.length) ? html`<div class="muted small">entlassen: ${people([...(t.from_drop || []), ...(t.to_drop || [])])}</div>` : ''}
          ${t.status === 'proposed' && t.from_drop_options?.length ? html`<div class="muted small">entlässt falls nötig: ${people(t.from_drop_options)}</div>` : ''}
          ${mineT && t.status === 'proposed' && html`<${Balance}
            give=${incoming ? t.take_athletes : t.give_athletes} take=${incoming ? t.give_athletes : t.take_athletes} />`}</div>
        <div class="row"><span class=${`tag ${TRADE_TAG[t.status] || ''}`}>${TRADE_STATUS[t.status]}</span>
          ${t.status === 'failed' && t.note ? html`<span class="muted small">${t.note}</span>` : ''}
          ${incoming && t.status === 'proposed' && html`
            <button class="small primary" onClick=${() => (need ? setAccept({ id: t.id, need, drop: [], exclude: t.take_athletes })
              : act('respond_trade', { p_trade: t.id, p_accept: true }))}>Annehmen</button>
            <button class="small" onClick=${() => act('respond_trade', { p_trade: t.id, p_accept: false })}>Ablehnen</button>`}
          ${t.status === 'done' && t.effective_on && html`<span class="muted small">zählt ab ${fmtDate(t.effective_on)}</span>`}
          ${t.status === 'proposed' && html`<span class="muted small">verfällt am ${fmtDate(new Date(new Date(t.created_at).getTime() + 14 * 864e5).toISOString())}</span>`}
          ${t.from_manager === c.me.id && t.status === 'proposed' && html`
            <button class="small ghost" onClick=${() => act('cancel_trade', { p_trade: t.id })}>Zurückziehen</button>`}
          ${c.isAdmin && vetoOpen && html`<button class="small danger" onClick=${() => act('veto_trade', { p_trade: t.id })}>Rückgängig (Veto)</button>`}
        </div>
        ${incoming && t.status === 'proposed' && html`<${LineupGapHint} c=${c} before=${myIds}
          after=${after(t.take_athletes, t.give_athletes, accept?.id === t.id ? accept.drop : [])} />`}
        ${accept?.id === t.id && html`<div class="stack">
          <${DropPicker} exclude=${accept.exclude} need=${accept.need} sel=${accept.drop} set=${(d) => setAccept({ ...accept, drop: d })} />
          <div class="row"><button class="primary" disabled=${a.busy || accept.drop.length !== accept.need}
            onClick=${() => act('respond_trade', { p_trade: t.id, p_accept: true, p_drop: accept.drop }).then(() => setAccept(null))}>Annehmen und entlassen</button>
            <button class="ghost" onClick=${() => setAccept(null)}>Abbrechen</button></div></div>`}
      </li>`;
    })}</ul>`}
    <details class="cta cta-btn" ref=${offerRef} open=${!!presetOwner}><summary><${Ico} name="swap" /> Neues Angebot</summary>
      <div class="stack">
        <label>Tauschpartner
          <select value=${partner} onChange=${(e) => { setPartner(e.target.value); setTake([]); }}>
            <option value="">– wählen –</option>
            ${c.managers.filter((m) => m.id !== c.me.id).map((m) => html`<option value=${m.id}>${m.team_name}</option>`)}
          </select></label>
        ${partner && html`<div class="grid2">
          <div><h4>Ich gebe</h4>${mine.map((r) => html`<label class="check" key=${r.id}>
            <input type="checkbox" checked=${give.includes(r.athlete_id)} onChange=${() => { flip(give, setGive, r.athlete_id); setDrop(drop.filter((x) => x !== r.athlete_id)); }} /> ${withPts(r.athlete_id)}</label>`)}</div>
          <div><h4>Ich bekomme</h4>${theirs.map((r) => html`<label class="check" key=${r.id}>
            <input type="checkbox" checked=${take.includes(r.athlete_id)} onChange=${() => flip(take, setTake, r.athlete_id)} /> ${withPts(r.athlete_id)}</label>`)}</div>
        </div>
        ${(give.length > 0 || take.length > 0) && html`<${Balance} give=${give} take=${take} />`}
        ${take.length > 0 && html`<${LineupGapHint} c=${c} before=${myIds} after=${after(give, take, drop)} />`}
        ${myNeed > 0 && html`<${DropPicker} offer exclude=${give} need=${myNeed} sel=${drop} set=${setDrop} />`}
        ${give.length > take.length && take.length > 0 && html`<p class="muted small">Du gibst mehr ${SPORT.many} ab – ${c.managerMap[partner]?.team_name} wählt bei der Annahme, wen er dafür entlässt.</p>`}
        <button class="primary" disabled=${a.busy || !give.length || !take.length || drop.length !== myNeed}
          onClick=${() => act('propose_trade', { p_league: c.league.id, p_to: partner, p_give: give, p_take: take, p_drop: myNeed ? drop : [] })
            .then(() => { setGive([]); setTake([]); setDrop([]); if (preset) location.hash = `#/league/${c.league.id}/trade`; })}>
          Angebot senden</button>`}
      </div>
    </details>
    <${Msg} msg=${a.msg} />
  </section>`;
}
