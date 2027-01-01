// Rennen der Saison mit Ergebnislisten (Rang, Fahrer, Team, Zeit, UCI-Punkte)
import { html, useState } from '../vendor/preact-htm.js';
import { all, byMonth, flag, fmtDate, fmtPts, Loading, monthTitle, MONTHS, nationCode, normName, openRider, q, sb, today, useLoad, useResultOwners, withFlag } from '../lib.js';
import { labelText } from './index.js';
import { FilterBar } from '../views/ui.js';
import { byPlace, resultText } from './times.js';

// Standard: WorldTour (Männer/Frauen), WM, EM
export const WT = ['1.UWT', '2.UWT', '1.WWT', '2.WWT'];
const isChampionship = (r) => r.category === 'CM' || (r.category === 'CC' && /europ/i.test(r.name));
const isDefault = (r) => WT.includes(r.category) || isChampionship(r);

const CLASS_GROUPS = [
  ['top', 'WorldTour + WM + EM'], ['toppro', 'WorldTour + ProSeries + WM + EM'], ['wt', 'nur WorldTour'], ['champ', 'Meisterschaften'],
  ['pro', 'ProSeries (.Pro)'], ['1', 'Klasse .1'], ['2', 'Klasse .2'], ['all', 'Alle Rennen'],
];
const matchClass = (r, g) => g === 'all' ? true : g === 'top' ? isDefault(r) : g === 'toppro' ? isDefault(r) || /\.Pro$/i.test(r.category || '') : g === 'wt' ? WT.includes(r.category)
  : g === 'champ' ? ['CM', 'CC', 'NC'].includes(r.category) || /champ/i.test(r.name)
  : g === 'pro' ? /\.Pro$/i.test(r.category || '') : (r.category || '').endsWith(`.${g}`);

// Rennklassen mit vollständigen Ergebnislisten (siehe datasync/race_results.py)
const FULL = ['1.UWT', '2.UWT', '1.WWT', '2.WWT', '1.Pro', '2.Pro', 'CM'];

// Letzter bereits gefahrener Tag eines Rennens (laufende Rundfahrt: heute)
const latestDay = (r, heute) => { const e = r.end_date || r.start_date; return e > heute ? heute : e; };

// Rennen läuft (zumindest teilweise) im Monat ym = 'JJJJ-MM'
const overlapsMonth = (r, ym) => (r.start_date || '').slice(0, 7) <= ym && (r.end_date || r.start_date || '').slice(0, 7) >= ym;


export function Races({ c, sub, sub2 }) {
  // Ergebnisse gibt es ab der Saison 2023
  const races = useLoad(() => all(() => sb.from('competitions').select('id,name,category,country,start_date,end_date')
    .eq('gender', c.league.gender).or('dataride_id.not.is.null,provisional.is.true')
    .gte('start_date', '2023-01-01').order('start_date', { ascending: false })), [c.league.gender]);
  if (sub) return html`<${RaceDetail} key=${sub + (sub2 || '')} c=${c} slug=${decodeURIComponent(sub)} initialEvent=${sub2 ? +sub2 : null} />`;
  if (!races.data) return html`<${Loading} error=${races.error} />`;
  return html`<${RaceList} c=${c} races=${races.data.map((r) => ({ ...r, country: r.country && nationCode(r.country) }))} />`;
}

// Filter bleiben beim Zurückkehren aus einem Rennen erhalten
// year 'auto': Ergebnisse = aktuelles Jahr (ohne Rennen darin: letztes Jahr mit Rennen), Kalender = alle Jahre
const saved = { mode: 'results', group: 'top', country: '', month: '', term: '', year: 'auto', md: '' };
const keep = (key, setter) => (v) => { saved[key] = v; setter(v); };

function RaceList({ c, races }) {
  const heute = today();
  const [mode, setModeRaw] = useState(saved.mode);      // results | calendar
  const [group, setGroupRaw] = useState(saved.group);
  const [country, setCountryRaw] = useState(saved.country);
  const [monthSel, setMonthRaw] = useState(saved.month);
  const [term, setTermRaw] = useState(saved.term);
  const setMode = keep('mode', setModeRaw), setGroup = keep('group', setGroupRaw), setCountry = keep('country', setCountryRaw);
  const [yearSel, setYearRaw] = useState(saved.year);
  const [mdId, setMdRaw] = useState(saved.md);
  const setMonth = keep('month', setMonthRaw), setTerm = keep('term', setTermRaw), setYear = keep('year', setYearRaw);
  const setMd = (v) => { keep('md', setMdRaw)(v); if (v) setYear(''); };
  // Jahr bzw. Monat schließen den Spieltag aus; ein neues Jahr setzt den Monat zurück
  const pickYear = (v) => { setYear(v); setMonth(''); if (v) keep('md', setMdRaw)(''); };
  const pickMonth = (v) => { setMonth(v); if (v) keep('md', setMdRaw)(''); };
  const matchdays = c.matchdays || [];
  // Ergebnisse: nur begonnene Spieltage, Kalender: nur noch nicht beendete; nur ein angezeigter Spieltag filtert
  // (ein gemerkter, der nicht mehr passt, würde die Liste sonst unsichtbar leeren)
  const mdChips = matchdays.filter((m) => (mode === 'calendar' ? m.ends_on >= heute : m.starts_on <= heute));
  const md = mdChips.find((m) => m.id === mdId);
  const t = normName(term);
  const byMode = mode === 'calendar'
    ? races.filter((r) => (r.end_date || r.start_date) >= heute).sort((a, b) => (a.start_date > b.start_date ? 1 : -1))
    // Ergebnisse: neueste zuerst nach letztem gefahrenen Tag (laufende Rundfahrt = heute, sonst letzte Etappe)
    : races.filter((r) => r.start_date <= heute).sort((a, b) => {
      const la = latestDay(a, heute), lb = latestDay(b, heute);
      return la !== lb ? (la < lb ? 1 : -1) : (a.start_date < b.start_date ? 1 : -1);
    });
  // Auswahl nur mit Jahren und Monaten, in denen es hier Rennen gibt (Ergebnisse: neueste zuerst, Kalender: nächste zuerst)
  const years = [...new Set(byMode.map((r) => (r.start_date || '').slice(0, 4)).filter(Boolean))].sort();
  if (mode === 'results') years.reverse();
  const wanted = yearSel === 'auto' ? (mode === 'results' ? heute.slice(0, 4) : '') : yearSel;
  const year = years.includes(wanted) ? wanted : (yearSel === 'auto' && mode === 'results' ? years[0] || '' : '');
  const months = year ? MONTHS.map((_, i) => String(i + 1).padStart(2, '0'))
    .filter((m) => byMode.some((r) => overlapsMonth(r, `${year}-${m}`))) : [];
  if (mode === 'results') months.reverse();
  const month = months.includes(monthSel) ? monthSel : '';
  // alle Filter außer dem Land – daraus auch die Länder-Auswahl (nur Länder, die hier vorkommen)
  const base = byMode.filter((r) => matchClass(r, group)
    && (!year || (month ? overlapsMonth(r, `${year}-${month}`)
      : (r.start_date || '').slice(0, 4) === year || (r.end_date || '').slice(0, 4) === year))
    // Spieltag – Kalender: Rennen, die in ihm beginnen (die WM über zwei Spieltage steht so nur einmal);
    // Ergebnisse: alle, die in ihn hineinreichen (Punkte zählen am Tag des Ergebnisses)
    && (!md || (mode === 'calendar' ? r.start_date >= md.starts_on && r.start_date <= md.ends_on
      : r.start_date <= md.ends_on && (r.end_date || r.start_date) >= md.starts_on))
    && (!t || t.split(' ').every((w) => normName(r.name).includes(w))));
  const countries = [...new Set([...base.map((r) => r.country), country].filter(Boolean))].sort();
  const list = base.filter((r) => !country || r.country === country);

  return html`<section class="card">
    <div class="row between"><h2>Rennen</h2>
      <div class="seg small">
        <button class=${mode === 'results' ? 'active' : ''} onClick=${() => setMode('results')}>Ergebnisse</button>
        <button class=${mode === 'calendar' ? 'active' : ''} onClick=${() => setMode('calendar')}>Kalender</button>
      </div></div>
    <p class="muted small">${list.length} von ${byMode.length} Rennen${mode === 'calendar' ? ' · Startlisten liefert die UCI leider nicht' : ''}</p>
    ${mode === 'calendar' && byMode.length < 10 && html`<p class="note small">Die UCI trägt den Rennkalender der nächsten Saison erst nach und nach ein.
      Neue Rennen erscheinen hier automatisch (Abruf täglich um 20 Uhr).</p>`}
    <${FilterBar} search=${html`<input type="search" placeholder="Rennen suchen" value=${term} onInput=${(e) => setTerm(e.target.value)} />`} count=${[group !== 'top', country, yearSel !== 'auto'].filter(Boolean).length}
      onReset=${() => { setGroup('top'); setCountry(''); setYear('auto'); setMonth(''); }}
      chips=${mdChips.length ? [{ key: 'all', label: 'Alle Spieltage', on: !mdId, onClick: () => setMd('') },
        ...mdChips.map((m) => ({ key: m.id, label: m.name, on: m.id === mdId, onClick: () => setMd(m.id === mdId ? '' : m.id) }))] : []}>
      
      
<select class="span2" value=${group} onChange=${(e) => setGroup(e.target.value)} aria-label="Rennklasse">${CLASS_GROUPS.map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select>
      <select value=${year} onChange=${(e) => pickYear(e.target.value)} aria-label="Jahr">
        <option value="">Alle Jahre</option>${years.map((y) => html`<option value=${y}>${y}</option>`)}</select>
      <select value=${month} disabled=${!year} onChange=${(e) => pickMonth(e.target.value)} aria-label="Monat">
        <option value="">${year ? 'Alle Monate' : 'Monat'}</option>${months.map((m) => html`<option value=${m}>${MONTHS[+m - 1]}</option>`)}</select>
      <select class="span2" value=${country} onChange=${(e) => setCountry(e.target.value)} aria-label="Land"><option value="">Alle Länder</option>${countries.map((x) => html`<option value=${x}>${withFlag(x)}</option>`)}</select>
    <//>
    ${races.length === 0 ? html`<p class="muted">Noch keine Rennen geladen – der Abruf läuft täglich um 20 Uhr.</p>` : html`
    ${byMonth(list.slice(0, 300)).map((m) => html`
      <h3 class="cal-month" key=${m.key}>${monthTitle(m.key)}</h3>
      <ul class="list race-list">${m.items.map((r) => {
        const live = r.start_date <= heute && (r.end_date || r.start_date) >= heute;
        return html`<li key=${r.id} class=${live ? 'race-mark' : ''}>
        <a class="race-link cal-item" href=${`#/league/${c.league.id}/races/${encodeURIComponent(r.id)}`}>
          <span class="cal-text"><span class="race-date">${fmtDate(r.start_date)}${r.end_date && r.end_date !== r.start_date ? ` – ${fmtDate(r.end_date)}` : ''}</span>
            <span class="race-name"><strong>${r.name}</strong>${r.country && html`<small>${withFlag(r.country)}</small>`}</span></span>
          <span class="race-tags">${live ? html`<span class="tag ok">läuft</span>` : ''}<span class="tag">${r.category}</span></span>
        </a></li>`;
      })}</ul>`)}
    ${list.length > 300 && html`<p class="muted small">Die ersten 300 – Filter oder Suche grenzen die Liste ein.</p>`}`}
  </section>`;
}

function RaceDetail({ c, slug, initialEvent }) {
  const data = useLoad(async () => {
    const [[race], events] = await Promise.all([q(sb.from('competitions').select('*').eq('id', slug)),   // gleichzeitig
      q(sb.from('race_events').select('*').eq('competition_id', slug).order('stage_no').order('id'))]);
    // Rennen ohne Elite-Ergebnisliste (z. B. U23): nur die UCI-Punkte, die Elite-Fahrer dort geholt haben
    const points = events.length ? [] : await q(sb.from('results').select('athlete_id,label,result_date,rank,points')
      .eq('competition_id', slug).order('points', { ascending: false }).limit(300));
    return { race, events, points };
  }, [slug]);
  const [eventId, setEventId] = useState(initialEvent);
  if (!data.data) return html`<${Loading} error=${data.error} />`;
  const { race, events, points } = data.data;
  // Etappen (stage_name) mit ihren Wertungen
  const stages = [];
  for (const e of events) {
    let s = stages.find((x) => x.name === e.stage_name);
    if (!s) stages.push(s = { name: e.stage_name, date: e.event_date, events: [] });
    s.events.push(e);
  }
  stages.forEach((s) => s.events.sort((a, b) => eventOrder(a.event_name) - eventOrder(b.event_name)));
  const preferred = (s) => s.events.find((e) => /^(Stage )?Classification$|Final Classification|^General Classification$/.test(e.event_name)
    && !/Points|Mountain|Youth|Team/.test(e.event_name)) || s.events[0];
  // Standard: Schlusswertung (bzw. letzte Etappe), sonst das Ergebnis des Eintagesrennens
  const current = events.find((e) => e.id === eventId) || (stages.length ? preferred(stages[stages.length - 1]) : null);
  const stageEvents = current ? stages.find((s) => s.events.includes(current)).events : [];
  // Eintagesrennen haben kein GC – dort heißt die Wertung „Ergebnis“
  const label = (n) => (/^1\./.test(race?.category || '') && eventLabel(n) === 'GC' ? 'Ergebnis' : eventLabel(n));

  return html`<div class="stack">
    <a href=${`#/league/${c.league.id}/races`} class="muted small-link">← Alle Rennen</a>
    <section class="card">
      <div class="row between"><h2>${race?.name}</h2><span class="tag">${race?.category}</span></div>
      <p class="muted small">${fmtDate(race?.start_date)}${race?.end_date !== race?.start_date ? ` – ${fmtDate(race?.end_date)}` : ''}${race?.country ? ` · ${withFlag(race.country)}` : ''}</p>
      ${stages.length > 1 && html`<label class="inline">Etappe
        <select value=${current ? stages.findIndex((s) => s.events.includes(current)) : 0}
          onChange=${(e) => setEventId(preferred(stages[+e.target.value]).id)}>
          ${stages.map((s, i) => html`<option value=${i}>${stageLabel(s.name)}${s.date ? ` · ${fmtDate(s.date)}` : ''}</option>`)}
        </select></label>`}
      ${current && stageEvents.length > 1 && html`<div class="seg small wrap-seg">${stageEvents.map((e) =>
        html`<button class=${e.id === current.id ? 'active' : ''} onClick=${() => setEventId(e.id)}>${label(e.event_name)}</button>`)}</div>`}
    </section>
    ${current ? html`<${ResultTable} c=${c} event=${current} race=${race} />`
      : points.length ? html`<section class="card">
          <p class="muted small">Für dieses Rennen führt die UCI keine Elite-Ergebnisliste (z. B. U23-Rennen). Hier die UCI-Punkte, die Fahrer dort für die Weltrangliste geholt haben:</p>
          <table class="tbl"><thead><tr><th class="num">Platz</th><th>Fahrer</th><th class="hide-sm">Wertung</th><th class="num">Pkt.</th></tr></thead>
          <tbody>${points.map((p, i) => html`<tr key=${i}><td class="num">${p.rank || ''}</td>
            <td><button class="linkish" onClick=${() => openRider(p.athlete_id)}>${c.riderMap[p.athlete_id]?.name || p.athlete_id}</button></td>
            <td class="small hide-sm">${labelText(p.label)}</td><td class="num"><strong>${fmtPts(p.points)}</strong></td></tr>`)}</tbody></table>
        </section>`
      : html`<p class="muted card">${race?.start_date > today()
        ? 'Das Rennen hat noch nicht stattgefunden. Ergebnisse erscheinen nach dem Rennen beim täglichen Abruf um 20 Uhr (WorldTour und WM schon kurz nach dem Ziel).'
        : race?.loaded_at
          ? 'Die UCI hat für dieses Rennen keine Ergebnisliste veröffentlicht.'
          : 'Noch keine Ergebnisse geladen – sie kommen beim nächsten Abruf (täglich 20 Uhr, WorldTour und WM am Renntag alle 30 Minuten), sobald die UCI sie veröffentlicht hat.'}</p>`}
  </div>`;
}

// Wertungsnamen der UCI → kurze deutsche Bezeichnung (ganzer Name wird ersetzt, kein "Stage …"-Rest)
const EVENT_LABELS = [
  [/^Stage Classification$|^Stage Result$/i, 'Etappe', 0],
  [/General Classification/i, 'GC', 1],
  [/^Final Classification$|^Result$/i, 'Ergebnis', 0],
  [/Points Classification|Sprint/i, 'Punkte', 2],
  [/Mountains? Classification|Climber|KOM/i, 'Berg', 3],
  [/Youth|Young Riders?|Best Young/i, 'Nachwuchs', 4],
  [/Team/i, 'Team', 5],
];
export const eventLabel = (n) => {
  const name = n || '';
  const hit = EVENT_LABELS.find(([re]) => re.test(name));
  if (!hit) return name.replace(/^(Stage|Overall)\s+/i, '').replace(/\s+Classification$/i, '') || name;
  // Tageswertungen einer Etappe (außer Etappe selbst und GC) als "Etappe Berg", "Etappe Punkte" …
  if (/^Stage\b/i.test(name) && !['Etappe', 'GC'].includes(hit[1])) return `Etappe ${hit[1]}`;
  return hit[1];
};
// Etappen-/Renntag-Namen der UCI auf Deutsch (Meisterschaften: Straßenrennen, Einzelzeitfahren …)
export const stageLabel = (name) => {
  const n = name || '';
  if (/final (classification|result)/i.test(n)) return 'GC';
  if (/individual time trial|\bITT\b/i.test(n)) return 'Einzelzeitfahren';
  if (/team time trial|\bTTT\b|mixed relay/i.test(n)) return 'Mannschaftszeitfahren';
  if (/road race/i.test(n)) return 'Straßenrennen';
  return labelText(n);
};

// "Etappe 6", "Etappe 6 · GC", "GC", "Punkte", "Straßenrennen" … für eine Ergebniszeile
export function describeEvent(stage, event) {
  const s = stageLabel(stage), e = eventLabel(event);
  if (s === 'GC') return e === 'Ergebnis' ? 'Ergebnis' : e;
  if (/^Etappe \d+|^Prolog/.test(s)) return e === 'Etappe' ? s : `${s} · ${e.replace(/^Etappe /, '')}`;
  return e === 'Ergebnis' || e === 'GC' ? s : `${s} · ${e}`;
}

const eventOrder = (n) => (EVENT_LABELS.find(([re]) => re.test(n || ''))?.[2] ?? 9);

function ResultTable({ c, event, race }) {
  const rows = useLoad(() => q(sb.from('event_results').select('*').eq('event_id', event.id).order('sort_order')).then(byPlace), [event.id]);
  const counted = useResultOwners(c, [event.competition_id]);   // Team, für das ein Ergebnis gezählt hat
  if (!rows.data) return html`<${Loading} error=${rows.error} />`;
  const winner = (rows.data.find((r) => r.rank === 1) || rows.data[0])?.result;   // Siegerzeit, sonst Rückstand
  return html`<section class="card"><div class="scroll-x"><table class="tbl">
    <thead><tr><th class="num">Rang</th><th>Fahrer</th><th class="hide-sm">Team</th><th class="num">Zeit</th><th class="num">Pkt.</th><th class="hide-sm">Kader</th></tr></thead>
    <tbody>${rows.data.map((r) => {
      const m = r.athlete_id && counted(r.athlete_id, event.competition_id);
      return html`<tr key=${r.sort_order} class=${m && m.id === c.me?.id ? 'me' : ''}>
        <td class="num">${r.rank_text || r.rank || ''}</td>
        <td>${r.athlete_id ? html`<button class="linkish" onClick=${() => openRider(r.athlete_id)}>${r.athlete_name}</button>` : r.athlete_name}
          ${r.nation ? html` <span class="muted small" title=${r.nation}>${flag(r.nation) || r.nation}</span>` : ''}</td>
        <td class="small hide-sm">${r.team || ''}</td>
        <td class="num">${resultText(r.result, winner, r.rank)}</td>
        <td class="num">${r.points ? html`<strong>${fmtPts(r.points)}</strong>` : ''}</td>
        <td class="small hide-sm">${m ? m.team_name : ''}</td></tr>`;
    })}</tbody></table></div>
    ${rows.data.length === 0 && html`<p class="muted">Für diese Wertung hat die UCI keine Ergebnisliste veröffentlicht.</p>`}
    <p class="muted small">${FULL.includes(race?.category) && !/Points|Mountain|Young|Youth|Team|Sprint|Combativ/i.test(event.event_name || '')
      ? 'Vollständige Ergebnisliste.' : 'Top 25 und alle weiteren Plätze mit UCI-Punkten.'} Quelle: UCI DataRide.</p>
  </section>`;
}
