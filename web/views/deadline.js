// Fristen transparent: wann ist der nächste Stichtag, was passiert dort, was muss man bis dahin tun
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { fmtDate, fmtUntil, today } from '../lib.js';
import { SPORT } from '../sport/index.js';
import { Ico } from './ui.js';

export const fmtDeadline = (d) => fmtUntil(d, { weekday: true });

// Countdown als Kästchen: Tage und Stunden, unter einem Tag Stunden und Minuten
export function Countdown({ to }) {
  const ms = new Date(to) - Date.now();
  if (ms <= 0) return html`<span class="tag warn">abgelaufen</span>`;
  const min = Math.floor(ms / 60000), h = Math.floor(min / 60), days = Math.floor(h / 24);
  const parts = days >= 1 ? [[days, days === 1 ? 'Tag' : 'Tage'], [String(h % 24).padStart(2, '0'), 'Std']]
    : [[h, 'Std'], [String(min % 60).padStart(2, '0'), 'Min']];
  return html`<span class="countdown" title=${untilText(to)}>${parts.map(([v, u]) => html`<span key=${u}>${v}<small>${u}</small></span>`)}</span>`;
}

// „in 3 Tagen 4 Std.“ / „in 45 Min.“
export function untilText(d) {
  const ms = new Date(d) - Date.now();
  if (ms <= 0) return 'abgelaufen';
  const min = Math.floor(ms / 60000), h = Math.floor(min / 60), days = Math.floor(h / 24);
  if (days >= 1) return `in ${days} ${days === 1 ? 'Tag' : 'Tagen'}${h % 24 ? ` ${h % 24} Std.` : ''}`;
  if (h >= 1) return `in ${h} Std. ${min % 60} Min.`;
  return `in ${min} Min.`;
}

// Zeitraum, in dem Anträge/Aufstellung für einen Spieltag gelten: vom vorigen Stichtag bis zu seinem eigenen
export const windowStart = (c, md) => {
  const i = c.matchdays.findIndex((m) => m.id === md.id);
  return i > 0 ? c.matchdays[i - 1].deadline : null;
};

// Erster Spieltag der Liga: davor keine Wechsel-Runde, gleich nach dem Draft freie Phase (_first_matchday in der Datenbank)
export const isFirstMatchday = (c, md) => c.matchdays[0]?.id === md.id;

// Aktuelle Transferphase für den nächsten Spieltag
export function transferPhase(c) {
  const md = c.nextMatchday;
  if (!md) return { md: null, phase: null };
  const first = isFirstMatchday(c, md);
  const two = c.league.transfer_mode === 'waiver_free' && !first;   // Wechsel-Runde und danach freie Phase
  const wd = md.waiver_deadline || md.deadline;
  const free = first ? md.waivers_done : two && (md.waivers_done || new Date(wd) <= new Date());
  return { md, two, first, wd, lock: md.deadline, phase: free ? 'free' : 'waiver' };
}

export function NextDeadline({ c, compact }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 60000); return () => clearInterval(t); }, []);
  if (c.league.status !== 'active') return null;
  const { md, two, first, wd, lock, phase } = transferPhase(c);
  const heute = today();
  const running = c.matchdays.find((m) => m.starts_on <= heute && m.ends_on >= heute);
  if (!md) return html`<section class="card deadline"><p class="muted small">Kein kommender Spieltag angelegt – Transfers und Aufstellung sind erst wieder möglich, wenn es einen nächsten Spieltag gibt.
    ${c.isAdmin ? html` <a href=${`#/league/${c.league.id}/admin`}>Jetzt anlegen →</a>` : ' Der Admin legt sie fest.'}</p></section>`;
  const lineup = c.league.scoring_mode === 'lineup';
  const next = two && phase === 'waiver' ? wd : lock;
  const steps = first ? [
    ['Freie Phase', `bis ${fmtDeadline(lock)}`, `vor dem ersten Spieltag ohne ${SPORT.waiver}-Runde: freie ${SPORT.many} sofort holen und abgeben, wer zuerst kommt`, true],
    ['Stichtag', `danach`, `Kader${lineup ? ' und Aufstellung' : ''} für ${md.name} sind fest`, false],
  ] : two ? [
    [`${SPORT.waiver}-Runde`, `bis ${fmtDeadline(wd)}`, `Anträge stellen – ausgewertet in ${SPORT.waiver}-Reihenfolge`, phase === 'waiver'],
    ['Freie Phase', `bis ${fmtDeadline(lock)}`, `freie ${SPORT.many} sofort holen und abgeben, wer zuerst kommt`, phase === 'free'],
    ['Stichtag', `danach`, `Kader${lineup ? ' und Aufstellung' : ''} für ${md.name} sind fest`, false],
  ] : [
    [SPORT.waiver, `bis ${fmtDeadline(lock)}`, `Anträge stellen${lineup ? ', Aufstellung festlegen' : ''}`, true],
    ['Stichtag', `danach`, `${SPORT.waiver} werden ausgewertet, Kader${lineup ? ' und Aufstellung' : ''} für ${md.name} sind fest`, false],
  ];
  return html`<section class="card deadline">
    <div class="deadline-head">
      <span class="deadline-icon" aria-hidden="true"><${Ico} name="clock" /></span>
      <div class="deadline-text">
        <div class="muted small">${phase === 'free' ? 'Freie Phase läuft' : two ? `${SPORT.waiver}-Runde läuft` : 'Nächster Stichtag'} · für ${md.name} (${fmtDate(md.starts_on)} – ${fmtDate(md.ends_on)})</div>
        <div class="deadline-time">${two && phase === 'waiver' ? `${SPORT.waiver} bis ` : phase === 'free' ? 'Frei bis ' : 'bis '}${fmtDeadline(next)}</div>
      </div>
      <${Countdown} to=${next} />
    </div>
    ${!compact && html`<ol class="small phase-list">${steps.map(([t, when, what, active]) => html`<li class=${active ? 'active' : ''}>
        <strong>${t}</strong> <span class="muted">${when}</span><br />${what}</li>`)}</ol>
      <p class="muted small">Alle Wechsel gelten ab ${md.name}${running && running.id !== md.id ? ` – im laufenden Spieltag ${running.name} bleibt dein Kader${lineup ? ' samt Aufstellung' : ''} unverändert` : ''}. Danach gestellte Anträge gelten für den folgenden Spieltag.</p>`}
  </section>`;
}
