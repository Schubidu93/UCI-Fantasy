// Reiter Team: Kader (eigener und fremde), Aufstellung, laufender Spieltag, Teamname und Logo, Tausch-Seite.
// Kaderregeln und Tausch prüft die Datenbank (propose_trade, respond_trade …).
import { html, useEffect, useState } from '../vendor/preact-htm.js';
import { FixedSlot, Lineup, loadFixedLineup } from '../sport/lineup.js';

import { NextDeadline } from './deadline.js';
import { ask, budgetRelevant, fmtDate, fmtPts, Loading, Msg, openRider, rpc, SOURCE_LABEL, today, useAction, useLoad } from '../lib.js';
import { RiderCell, SPORT } from '../sport/index.js';
import { defaultColor, LOGO_SYMBOLS, parseLogo, squareImage, StatTiles, TEAM_COLORS, TeamBadge, TeamSelect } from './ui.js';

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
  // Mehr → „Teamname und Logo“ (#/league/<id>/team/logo): eigene Seite, damit nachladender Kader nichts verschiebt
  if (sub === 'logo' && c.me) {
    return html`<div class="stack"><a class="back-link" href=${`#/league/${c.league.id}/more`}>‹ Mehr</a><${TeamName} c=${c} page /></div>`;
  }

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
    ${isMe && html`<${TeamName} c=${c} />`}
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

// page: eigene Seite (aus Mehr), sonst zum Aufklappen unten auf der Team-Seite
function TeamName({ c, page }) {
  const [name, setName] = useState(c.me.team_name);
  const a = useAction();
  const body = html`<form class="row" onSubmit=${(e) => { e.preventDefault(); a.run(async () => { await rpc('set_team_name', { p_league: c.league.id, p_team_name: name }); c.reload(); }, 'Gespeichert.'); }}>
      <input aria-label="Teamname" value=${name} onInput=${(e) => setName(e.target.value)} /><button disabled=${a.busy}>Speichern</button>
    </form><${Msg} msg=${a.msg} />
    <${LogoPicker} c=${c} />`;
  return page ? html`<section class="card stack"><h2>Teamname und Logo</h2>${body}</section>`
    : html`<details class="card"><summary>Teamname und Logo ändern</summary>${body}</details>`;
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
