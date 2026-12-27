// Aufstellung für den nächsten Spieltag (Team → Kader): Radsport mit fester Zahl wertender Fahrer
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { fmtDeadline } from '../views/deadline.js';
import { Msg, rpc, SlotTiles, useAction, useRiderPoints12m, useRiderPoints30d } from '../lib.js';
import { bestLineup, formScore } from '../views/best-lineup.js';
import { RiderCell } from './index.js';

export function Lineup({ c }) {
  const md = c.nextMatchday;
  const size = c.league.lineup_size;
  const mine = c.active.filter((r) => r.manager_id === c.me.id);
  const [raw, setSel] = useState(null);
  // nur Fahrer, die noch im Kader sind (nach Tausch oder Waiver fliegen Abgegebene sofort heraus)
  const sel = raw && new Set([...raw].filter((id) => mine.some((r) => r.athlete_id === id)));
  const rosterKey = mine.map((r) => r.athlete_id).join();
  const a = useAction();
  const p30 = useRiderPoints30d(c.league.gender), p12 = useRiderPoints12m(c.league.gender);
  // Vorschlag „beste Form“: die besten size Fahrer (jede Position passt)
  const best = () => setSel(new Set(Object.values(bestLineup(Array.from({ length: size }, (_, i) => `P${i}`),
    mine.map((r) => ({ id: r.athlete_id })), formScore(p30, p12), () => true))));
  useEffect(() => {
    if (!md) return;
    rpc('effective_lineup', { p_matchday: md.id, p_manager: c.me.id })
      .then((rows) => setSel(new Set(rows.map((r) => (typeof r === 'string' ? r : r.effective_lineup)))))
      .catch(() => setSel(new Set()));
  }, [md?.id, rosterKey]);
  if (!md) return html`<section class="card"><h3>Aufstellung</h3><p class="muted">Kein kommender Spieltag angelegt.${c.isAdmin ? html` <a href=${`#/league/${c.league.id}/admin`}>Spieltag anlegen →</a>` : ''}</p></section>`;
  if (!sel) return null;
  const toggle = (slug) => { const s = new Set(sel); s.has(slug) ? s.delete(slug) : s.add(slug); setSel(s); };
  return html`<section class="card">
    <h3>Aufstellung für ${md.name}</h3>
    <p class="muted small">${size} von ${c.league.roster_size} Fahrern werten. Änderbar bis <strong>${fmtDeadline(md.deadline)}</strong>,
      danach ist sie für ${md.name} fest. Ohne neue Eingabe gilt die letzte Aufstellung.</p>
    <ul class="list compact">${mine.map((r) => html`<li key=${r.id}>
      <label class="check"><input type="checkbox" checked=${sel.has(r.athlete_id)} onChange=${() => toggle(r.athlete_id)} />
        <${RiderCell} r=${c.riderMap[r.athlete_id]} /></label></li>`)}</ul>
    <div class="row">
      <button class="primary" disabled=${a.busy || sel.size !== size}
        onClick=${() => a.run(() => rpc('set_lineup', { p_matchday: md.id, p_riders: [...sel] }), 'Aufstellung gespeichert.')}>
        Speichern (${sel.size}/${size})</button>
      <button type="button" onClick=${best}>✨ Beste Form aufstellen</button>
    </div>
    <p class="muted small">„Beste Form“ stellt nach den Punkten der letzten 30 Tage auf (ohne Punkte: letzte 12 Monate). Danach noch speichern.</p>
    <${Msg} msg=${a.msg} />
  </section>`;
}

// Feste Aufstellung eines laufenden Spieltags (Team → Kader → Laufender Spieltag): ohne Positionen
export const loadFixedLineup = (md, managerId) => rpc('effective_lineup', { p_matchday: md.id, p_manager: managerId })
  .then((rows) => rows.map((r) => ({ slot: null, athlete_id: typeof r === 'string' ? r : r.effective_lineup })));
export const FixedSlot = () => '';

/** Kader im Draft: Plätze als Kacheln, Fahrer in Pick-Reihenfolge (bei Auktion mit Preis) */
export function DraftRoster({ c, managerId }) {
  const mine = c.active.filter((r) => r.manager_id === managerId);
  const rows = Array.from({ length: Math.max(c.league.roster_size, mine.length) }, (_, i) => ({ key: i, label: `Platz ${i + 1}`,
    id: mine[i]?.athlete_id, name: mine[i] && (c.riderMap[mine[i].athlete_id]?.name || mine[i].athlete_id), extra: mine[i]?.price || '' }));
  return html`<${SlotTiles} rows=${rows} />`;
}
