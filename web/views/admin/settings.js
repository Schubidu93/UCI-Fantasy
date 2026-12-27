// Admin → Einstellungen (je Abschnitt eine Seite: Allgemein, Kader, Draft, Wechsel) und Saison: neue Saison, Draft zurücksetzen, Liga löschen
import { html, useState } from '../../vendor/preact-htm.js';
import { LeagueSettingsFields } from '../home.js';
import { adjustSettings, SEASON_END, settingsInit, settingsPayload } from '../../sport/settings.js';
import { ask, Msg, rpc, useAction } from '../../lib.js';
import { SPORT } from '../../sport/index.js';

export function Settings({ c, part }) {
  const l = c.league;
  const locked = l.status !== 'setup';
  // Kadergröße und Positionen: nach dem Draft noch bis zum ersten Stichtag (vorher hat nichts gezählt)
  const started = c.matchdays.some((m) => m.locked || new Date(m.deadline) <= new Date());
  const squadLocked = locked && (l.status !== 'active' || started);
  const [f, setF] = useState({ table_mode: l.table_mode, ...settingsInit(l) });
  const set = (k) => (e) => setF(adjustSettings(f, k, e.target.value));
  const a = useAction();
  const save = (e) => {
    e.preventDefault();
    const s = { name: f.name, scoring_mode: f.scoring_mode, waiver_mode: f.waiver_mode, transfer_mode: f.transfer_mode, season_end: f.season_end,
      ...(f.table_mode !== l.table_mode ? { table_mode: f.table_mode } : {}),
      ...settingsPayload(f, { locked, squadLocked }), ...(squadLocked ? {} : { roster_size: +f.roster_size }) };
    if (!locked) Object.assign(s, {
      max_managers: +f.max_managers,
      draft_mode: f.draft_mode, draft_order: f.draft_order, bid_seconds: +f.bid_seconds, gender: f.gender, season_start: f.season_start,
    });
    a.run(async () => { await rpc('update_league_settings', { p_league: l.id, p_settings: s }); c.reload(); }, 'Gespeichert.');
  };
  return html`<section class="card">
    <form class="stack" onSubmit=${save}>
      ${part === 'general' && html`<label>Name der Liga<input value=${f.name} onInput=${set('name')} /></label>`}
      <${LeagueSettingsFields} f=${f} set=${set} locked=${locked} squadLocked=${squadLocked} parts=${[part]} />
      ${part === 'squad' && locked && !squadLocked && html`<p class="muted small">Bis zum ersten Stichtag kannst du noch Kadergröße und Aufstellung ändern. Kein Team darf dabei zu viele ${SPORT.many} haben;
        gesetzte Aufstellungen werden zurückgesetzt.</p>`}
      ${locked && html`<p class="muted small">Nach dem Draft sind nur noch Wertungsmodus (gilt ab dem nächsten Stichtag), Transfers, ${SPORT.waiver}-Modus, Saisonende und – bis zum ersten Spieltag – die Tabelle änderbar.
        Beim Wechsel der Transfers werden die Standardfristen künftiger Spieltage neu gesetzt.</p>`}
      <div class="row"><button class="primary" disabled=${a.busy}>Speichern</button></div>
      <${Msg} msg=${a.msg} />
    </form>
  </section>`;
}

/** Admin → Saison: neue Saison anlegen, Draft zurücksetzen, Liga löschen */
export function Season({ c }) {
  return html`<section class="card stack">
    <${NewSeason} c=${c} />
    ${c.league.status !== 'setup' && html`<${ResetDraft} c=${c} />`}
    <${DeleteLeague} c=${c} />
  </section>`;
}

function NewSeason({ c }) {
  const y = +c.league.season_end.slice(0, 4) + 1;
  const [f, setF] = useState({ name: c.league.name.replace(/\b20\d\d\b/, '').trim() + ` ${y}`, start: `${y}-01-01`, end: `${y}-${SEASON_END}`, keepers: 0, surcharge: 5 });
  const a = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return html`<details class="season-zone"><summary>Neue Saison anlegen</summary>
    <p class="small muted">Legt eine neue Liga mit denselben Mitspielern und Einstellungen an. Alle sind sofort Mitglied.
      Mit Keepern darf jeder Manager ${SPORT.many} aus seinem jetzigen Kader behalten – zum diesjährigen Preis plus Aufschlag.</p>
    <div class="grid2 compact">
      <label>Name<input value=${f.name} onInput=${set('name')} /></label>
      <label>Saisonstart<input type="date" value=${f.start} onInput=${set('start')} /></label>
      <label>Saisonende<input type="date" value=${f.end} onInput=${set('end')} /></label>
      <label>Keeper pro Manager (0–10)<input type="number" min="0" max="10" value=${f.keepers} onInput=${set('keepers')} /></label>
      ${+f.keepers > 0 && html`<label>Aufschlag auf den Preis<input type="number" min="0" max="50" value=${f.surcharge} onInput=${set('surcharge')} /></label>`}
    </div>
    <div class="row"><button class="primary" disabled=${a.busy}
      onClick=${() => a.run(async () => {
        const id = await rpc('copy_league', { p_league: c.league.id, p_name: f.name, p_season_start: f.start, p_season_end: f.end,
          p_keeper_count: +f.keepers, p_keeper_surcharge: +f.surcharge });
        location.hash = `#/league/${id}/admin`;
      })}>Neue Saison anlegen</button></div>
    <${Msg} msg=${a.msg} /></details>`;
}

// Draft zurücksetzen: doppelte Rückfrage; die Datenbank lässt es nur zu, solange noch nichts gezählt hat
function ResetDraft({ c }) {
  const a = useAction();
  const reset = () => ask('Draft wirklich zurücksetzen? Alle Picks und Kader werden gelöscht.')
    && ask('Ganz sicher? Das lässt sich nicht rückgängig machen.')
    && a.run(async () => { await rpc('reset_draft', { p_league: c.league.id }); c.reload(); location.hash = `#/league/${c.league.id}/draft`; });
  return html`<details class="danger-zone"><summary>Draft zurücksetzen</summary>
    <p class="small">Löscht alle Picks, Gebote und Kader. Die Liga steht danach wieder vor dem Draft, du legst einen neuen Termin fest.
      Alle Mitspieler bekommen eine Mitteilung. Nur möglich bis zum ersten Stichtag; Tausche und ${SPORT.waiver} seit dem Draft werden mit gelöscht.</p>
    <button class="danger" disabled=${a.busy} onClick=${reset}>Draft zurücksetzen</button>
    <${Msg} msg=${a.msg} /></details>`;
}

function DeleteLeague({ c }) {
  const [confirm, setConfirm] = useState('');
  const a = useAction();
  return html`<details class="danger-zone"><summary>Liga löschen</summary>
    <p class="small">Löscht die Liga mit allen Kadern und Punkten unwiderruflich. Zum Bestätigen den Liganamen eingeben.</p>
    <div class="row"><input value=${confirm} onInput=${(e) => setConfirm(e.target.value)} placeholder=${c.league.name} />
      <button class="danger" disabled=${confirm !== c.league.name || a.busy}
        onClick=${() => a.run(async () => { await rpc('delete_league', { p_league: c.league.id }); location.hash = '#/'; })}>Endgültig löschen</button></div>
    <${Msg} msg=${a.msg} /></details>`;
}
