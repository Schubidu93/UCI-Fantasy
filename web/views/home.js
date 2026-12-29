// Startseite „Meine Ligen“: Ligen mit eigenem Logo, Beitreten, neue Liga anlegen, Benachrichtigungen.
// Dazu die Formularteile der Liga-Einstellungen (LeagueSettingsFields), die auch Admin → Einstellungen nutzt.
import { html, useState } from '../vendor/preact-htm.js';
import { LEAGUE_DEFAULTS, SEASON_END, GENDER_OPTIONS, genderLabel, DRAFT_MODE_ORDER, adjustSettings, settingsPayload, SquadFields } from '../sport/settings.js';
import { PushToggle } from './push.js';
import { BellBadge, unreadByLeague } from './inbox.js';
import { fmtDate, fmtDateTime, Loading, Msg, q, rpc, sb, today, useAction, useLoad } from '../lib.js';
import { SPORT } from '../sport/index.js';
import { defaultMatchdays } from '../sport/matchdays.js';
import { createMatchdays } from './admin/matchdays.js';
import { Choice, NumberChips, TeamBadge } from './ui.js';

// Echter Stand der Liga: Draft geplant/läuft/abgeschlossen, Saison läuft mit aktuellem Spieltag, beendet
function leagueStatus(l, mds) {
  const heute = today();
  if (l.status === 'setup') return [l.draft_at ? `Draft am ${fmtDateTime(l.draft_at)}` : 'Draft steht bevor', ''];
  if (l.status === 'drafting') return ['Draft läuft', 'ok'];
  if (l.status === 'finished' || heute > l.season_end) return ['Saison beendet', ''];
  if (heute < l.season_start) return [`Draft abgeschlossen · Saisonstart ${fmtDate(l.season_start)}`, ''];
  const now = mds.find((m) => m.starts_on <= heute && m.ends_on >= heute);
  if (now) return [`Saison läuft · ${now.name}`, 'ok'];
  const next = mds.find((m) => m.starts_on > heute);
  return [next ? `Saison läuft · nächster Spieltag ${next.name} ab ${fmtDate(next.starts_on)}` : 'Saison läuft', 'ok'];
}

export function Home({ session }) {
  const leagues = useLoad(() => q(sb.from('managers')
    .select('id, team_name, leagues!managers_league_id_fkey(id, name, status, season_start, season_end, gender, draft_at, admin_user)')
    .eq('user_id', session.user.id)), [session.user.id]);
  const ids = (leagues.data || []).map((m) => m.leagues?.id).filter(Boolean);
  const mds = useLoad(() => (ids.length ? q(sb.from('matchdays').select('league_id,name,starts_on,ends_on').in('league_id', ids).order('starts_on'))
    : Promise.resolve([])), [ids.join()]);
  const unread = useLoad(unreadByLeague, [ids.join()]);
  // Teams je Liga in der Reihenfolge der Liga (wie in app.js), damit das eigene Logo dieselbe Farbe hat wie in der Liga
  const teams = useLoad(async () => {
    if (!ids.length) return {};
    const rows = await q(sb.from('managers').select('id, league_id, team_name, logo').in('league_id', ids)
      .order('draft_position', { nullsFirst: false }).order('joined_at'));
    const by = {};
    for (const m of rows) (by[m.league_id] ||= { managers: [], managerMap: {} }).managers.push(m);
    for (const c of Object.values(by)) for (const m of c.managers) c.managerMap[m.id] = m;
    return by;
  }, [ids.join()]);
  const champs = useLoad(async () => Object.fromEntries((await rpc('league_champions')).map((x) => [x.league_id, x])), [ids.join()]);
  const [creating, setCreating] = useState(false);
  const [code, setCode] = useState('');

  return html`<main class="wrap stack home">
    <div class="row between">
      <div class="brand"><img src="logo.svg" alt="" class="logo-img" /> ${SPORT.app}</div>
      <button class="ghost" onClick=${() => sb.auth.signOut()}>Abmelden</button>
    </div>
    <h2>Meine Ligen</h2>
    ${!leagues.data ? html`<${Loading} error=${leagues.error} />` : leagues.data.length === 0
      ? html`<p class="muted">Du bist noch in keiner Liga. Lege eine an oder tritt mit einem Einladungscode bei.</p>`
      : html`<ul class="cards">${leagues.data.filter((m) => m.leagues).map((m) => html`<li key=${m.leagues.id}>
          <a class="card link" href=${`#/league/${m.leagues.id}`}>
            <span class="row between card-head"><span class="row league-title">${teams.data?.[m.leagues.id]
              && html`<${TeamBadge} c=${teams.data[m.leagues.id]} id=${m.id} name=${m.team_name} />`}<strong>${m.leagues.name}</strong></span>
              <span class="row card-head-side"><${BellBadge} n=${unread.data?.[m.leagues.id] || 0} /></span></span>
            <span class="muted">${m.team_name} · ${genderLabel(m.leagues.gender)}</span>
            ${champs.data?.[m.leagues.id]?.champion && html`<span class="small">🏆 Meister: <strong>${champs.data[m.leagues.id].champion_team}</strong></span>`}
            <span class="row card-tags">${(([text, cls]) => html`<span class=${`tag ${cls}`}>${text}</span>`)(leagueStatus(m.leagues, (mds.data || []).filter((x) => x.league_id === m.leagues.id)))}
              ${m.leagues.admin_user === session.user.id && html`<span class="tag admin-tag" title="Du verwaltest diese Liga">Admin</span>`}</span>
            <span class="muted small">${fmtDate(m.leagues.season_start)} – ${fmtDate(m.leagues.season_end)}</span>
          </a></li>`)}</ul>`}

    <${PushToggle} />
    <div class="grid2">
      <div class="card">
        <h3>Liga beitreten</h3>
        <form class="row" onSubmit=${(e) => { e.preventDefault(); if (code.trim()) location.hash = `#/join/${code.trim()}`; }}>
          <input placeholder="Einladungscode" value=${code} onInput=${(e) => setCode(e.target.value)} />
          <button>Weiter</button>
        </form>
      </div>
      <div class="card">
        <h3>Neue Liga</h3>
        ${creating ? html`<${CreateLeague} onCancel=${() => setCreating(false)} />`
          : html`<button class="primary" onClick=${() => setCreating(true)}>Liga anlegen</button>`}
      </div>
    </div>
  </main>`;
}

function CreateLeague({ onCancel }) {
  const y = new Date().getMonth() >= 9 ? new Date().getFullYear() + 1 : new Date().getFullYear();
  const [f, setF] = useState({
    name: '', team_name: '', max_managers: 8, draft_order: 'ranking', waiver_mode: 'priority', transfer_mode: 'waiver_free', table_mode: 'total',
    season_start: `${y}-01-01`, season_end: `${y}-${SEASON_END}`, ...LEAGUE_DEFAULTS,
  });
  const a = useAction();
  const set = (k) => (e) => setF(adjustSettings(f, k, e.target.value));   // ggf. passende Folgewerte (Sportart)

  const submit = (e) => {
    e.preventDefault();
    a.run(async () => {
      const s = {
        max_managers: +f.max_managers, roster_size: +f.roster_size, scoring_mode: f.scoring_mode,
        draft_mode: f.draft_mode, draft_order: f.draft_order,
        bid_seconds: +f.bid_seconds, waiver_mode: f.waiver_mode, transfer_mode: f.transfer_mode, table_mode: f.table_mode, gender: f.gender,
        ...settingsPayload(f), season_start: f.season_start, season_end: f.season_end,
      };
      const id = await rpc('create_league', { p_name: f.name, p_team_name: f.team_name, p_settings: s });
      // Spieltage gleich vorschlagen und anlegen (Sportart: z. B. Saisonblöcke); der Admin kann sie danach ändern.
      // Klappt das nicht (z. B. Kalender noch leer), bleibt die Liga ohne Spieltage – sie lassen sich im Admin-Bereich anlegen.
      try {
        const [league] = await q(sb.from('leagues').select('*').eq('id', id));
        const list = await defaultMatchdays(league);
        if (list?.length) await createMatchdays(id, list);
      } catch (_) { /* Spieltage lassen sich danach unter Admin → Spieltage anlegen */ }
      location.hash = `#/league/${id}/admin/invite`;   // gleich Mitspieler einladen
    });
  };

  return html`<form class="stack" onSubmit=${submit}>
    <label>Name der Liga<input required value=${f.name} onInput=${set('name')} /></label>
    <label>Dein Teamname<input required value=${f.team_name} onInput=${set('team_name')} /></label>
    <${LeagueSettingsFields} f=${f} set=${set} locked=${false} />
    <div class="row">
      <button class="primary" disabled=${a.busy}>Anlegen</button>
      <button type="button" class="ghost" onClick=${onCancel}>Abbrechen</button>
    </div>
    <${Msg} msg=${a.msg} />
  </form>`;
}

// Gemeinsame Felder für "Liga anlegen" und Admin-Einstellungen, in Abschnitten (Admin zeigt je Seite einen).
// locked = nach dem Draft: nur noch Wertungsmodus, Transfers, Waiver-Modus, Saisonende änderbar.
export const SETTINGS_PARTS = ['general', 'squad', 'draft', 'transfers'];
const pick = (set, k) => (v) => set(k)({ target: { value: v } });

export function LeagueSettingsFields({ f, set, locked, squadLocked = locked, parts = SETTINGS_PARTS }) {
  return html`${parts.map((p) => html`<fieldset class="grid2 compact" key=${p}>
    ${parts.length > 1 && html`<h3 class="span2">${PART_TITLE[p]}</h3>`}
    ${p === 'general' && html`<${GeneralFields} f=${f} set=${set} locked=${locked} />`}
    ${p === 'squad' && html`<label>Wertung
        <select value=${f.gender} onChange=${set('gender')} disabled=${locked}>
          ${GENDER_OPTIONS.map(([k, label]) => html`<option value=${k}>${label}</option>`)}
        </select></label>
      <${SquadFields} f=${f} set=${set} locked=${locked} squadLocked=${squadLocked} />`}
    ${p === 'draft' && html`<${DraftFields} f=${f} set=${set} locked=${locked} />`}
    ${p === 'transfers' && html`<${TransferFields} f=${f} set=${set} />`}
  </fieldset>`)}`;
}
export const PART_TITLE = { general: 'Allgemein', squad: 'Kader und Wertung', draft: 'Draft', transfers: `${SPORT.waiver} und Tausch` };

function GeneralFields({ f, set, locked }) {
  return html`<${Choice} label="Tabelle" value=${f.table_mode || 'total'} onChange=${pick(set, 'table_mode')} options=${[
      ['total', 'Gesamtpunkte', 'Wer über die Saison die meisten Punkte sammelt, gewinnt.'],
      ['duel', 'Duelle je Spieltag', 'Jeden Spieltag tritt jedes Team gegen ein anderes an (reihum, jeder gegen jeden). Mehr Punkte am Spieltag = Sieg, bei Gleichstand entscheidet das beste Einzelergebnis. Die Tabelle zählt zuerst die Siege, dann die Gesamtpunkte.'],
    ]} />
    <label>Saisonstart<input type="date" value=${f.season_start} onInput=${set('season_start')} disabled=${locked} /></label>
    <label>Saisonende<input type="date" value=${f.season_end} onInput=${set('season_end')} /></label>`;
}

function DraftFields({ f, set, locked }) {
  return html`<${NumberChips} label="Anzahl Mitspieler (2–20)" value=${f.max_managers} chips=${[4, 6, 8, 10, 12]} min="2" max="20"
      onChange=${pick(set, 'max_managers')} disabled=${locked} />
    <${Choice} label="Draft-Modus" value=${f.draft_mode} onChange=${pick(set, 'draft_mode')} disabled=${locked}
      options=${DRAFT_MODE_ORDER.map((k) => DRAFT_MODES.find((m) => m[0] === k))} />
    ${f.draft_mode === 'snake' && html`
      <label>Sekunden pro Pick<input type="number" min="5" max="600" value=${f.bid_seconds} onInput=${set('bid_seconds')} disabled=${locked} /></label>`}
    ${(f.draft_mode === 'live' || f.draft_mode === 'blind') && html`
      <label>Reihenfolge
        <select value=${f.draft_order} onChange=${set('draft_order')} disabled=${locked}>
          <option value="ranking">${SPORT.rankingOption}</option><option value="nominate">reihum nominieren</option>
        </select></label>
      <label>${f.draft_mode === 'blind' ? `Sekunden pro ${SPORT.one}` : 'Sekunden pro Gebot'}<input type="number" min="5" max="120" value=${f.bid_seconds} onInput=${set('bid_seconds')} disabled=${locked} /></label>`}
    <p class="muted small span2">${f.draft_mode === 'snake' ? `Im Snake-Draft kosten ${SPORT.many} nichts; das Budget von 100 bleibt für FAAB-${SPORT.waiver}.` : 'Budget 100 pro Manager, Mindestgebot 1 (fest).'}</p>`;
}

function TransferFields({ f, set }) {
  return html`<${Choice} label="Transfers" value=${f.transfer_mode || 'waiver_free'} onChange=${pick(set, 'transfer_mode')} options=${[
      ['waiver_free', `${SPORT.waiver}-Runde + freie Phase`, `Bis zur ${SPORT.waiver}-Runde stellt jeder Anträge, danach ist bis zum Stichtag frei, wer zuerst kommt.`],
      ['waiver', `Nur ${SPORT.waiver} (bis zum Stichtag)`, 'Alle Anträge werden am Stichtag auf einmal entschieden.'],
    ]} />
    <${Choice} label=${`${SPORT.waiver}-Modus`} value=${f.waiver_mode} onChange=${pick(set, 'waiver_mode')} options=${[
      ['priority', 'Priorität', 'Der Tabellenletzte ist zuerst dran.'],
      ['faab', 'FAAB', 'Bieten mit dem Restbudget; das höchste Gebot gewinnt.'],
    ]} />`;
}

// Draft-Modi mit Erklärung (auch in den Regeln)
export const DRAFT_MODES = [
  ['live', 'Live-Auktion', `Alle bieten gleichzeitig auf einen ${SPORT.oneAcc}. Jedes Gebot muss das vorige um mindestens 1 übertreffen und setzt die Uhr zurück. Läuft sie ab, bekommt das Höchstgebot den ${SPORT.oneAcc}. Spannend, wenn alle gleichzeitig online sind.`],
  ['blind', 'Blind-Auktion (verdeckt)', `Pro ${SPORT.one} gibt jeder innerhalb der Zeit ein verdecktes Gebot ab – niemand sieht die anderen. Das höchste Gebot gewinnt sofort zu diesem Preis. Bei Gleichstand gibt es ein Stechen um +1 unter den Gleichauf-Bietern. Schneller als die Live-Auktion, mit Poker-Effekt.`],
  ['snake', 'Snake-Draft', `Reihum wählt jeder einen ${SPORT.oneAcc}, in jeder Runde dreht sich die Reihenfolge um (1–2–3 … 3–2–1). ${SPORT.many} kosten nichts, es gibt kein Budget. Einfach und fair, auch für Einsteiger.`],
  ['offline', 'Offline-Import', 'Ihr draftet außerhalb der App (z. B. am Stammtisch). Der Admin trägt danach die Kader samt Preisen ein.'],
];

export function Join({ code, session }) {
  const info = useLoad(() => rpc('league_by_code', { p_code: code }), [code]);
  const [team, setTeam] = useState('');
  const a = useAction();
  const join = (claim) => a.run(async () => {
    const id = await rpc('join_league', { p_code: code, p_team_name: team, p_claim: claim || null });
    location.hash = `#/league/${id}`;
  });

  if (!info.data) return html`<main class="wrap narrow">${info.data === null && !info.loading
    ? html`<p class="note err">Einladungslink ungültig.</p>` : html`<${Loading} error=${info.error} />`}</main>`;
  const l = info.data;
  if (l.already_member) { location.hash = `#/league/${l.id}`; return null; }
  return html`<main class="wrap narrow">
    <div class="card stack">
      <h2>${l.name}</h2>
      <p class="muted">${l.members} von ${l.max_managers} Plätzen belegt</p>
      <label>Dein Teamname<input value=${team} onInput=${(e) => setTeam(e.target.value)} /></label>
      ${l.status === 'setup' && html`<button class="primary" disabled=${a.busy || !team.trim()} onClick=${() => join(null)}>Beitreten</button>`}
      ${l.placeholders.length > 0 && html`<div>
        <p>Oder einen vorbereiteten Platz übernehmen:</p>
        <ul class="list">${l.placeholders.map((p) => html`<li key=${p.id}>${p.team_name}
          <button class="small" disabled=${a.busy} onClick=${() => join(p.id)}>Übernehmen</button></li>`)}</ul>
      </div>`}
      <${Msg} msg=${a.msg} />
    </div>
  </main>`;
}
