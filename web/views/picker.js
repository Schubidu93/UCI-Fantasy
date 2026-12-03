// Personenauswahl mit Suche (Draft, Offline-Draft, Korrekturen): Name oder Gruppe/Team, z. B. „1500“ oder „UAE“
import { html, useState } from '../vendor/preact-htm.js';
import { normName } from '../lib.js';
import { pid, RiderCell, searchText, SPORT } from '../sport/index.js';

// onPick: Hauptknopf (z. B. „Wählen“); onMark + marked: Vormerk-Stern (Snake-Draft), ohne onPick nur der Stern
export function RiderPicker({ people, onPick, placeholder = `${SPORT.one} suchen …`, limit = 30, action = 'Wählen', marked = [], onMark = null }) {
  const [term, setTerm] = useState('');
  const t = normName(term);
  const list = people.filter((r) => !t || t.split(' ').every((w) => searchText(r).includes(w))).slice(0, limit);
  return html`<div class="picker">
    <input type="search" placeholder=${placeholder} value=${term} onInput=${(e) => setTerm(e.target.value)} />
    <ul class="list">
      ${list.map((r) => html`<li key=${pid(r)}>
        <${RiderCell} r=${r} />
        <span class="row picker-actions">
          ${onMark && html`<button class="small ghost" onClick=${() => onMark(r)} aria-label=${marked.includes(pid(r)) ? 'nicht mehr vormerken' : 'vormerken'}>${marked.includes(pid(r)) ? '★' : '☆'}</button>`}
          ${onPick && html`<button class="small" onClick=${() => onPick(r)}>${action}</button>`}
        </span>
      </li>`)}
      ${list.length === 0 ? html`<li class="muted">Keine Treffer</li>` : ''}
    </ul>
  </div>`;
}
