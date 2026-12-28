// Bereich "Mehr": Menü (Regeln, Draft, Admin, Feedback, Meine Ligen), Benachrichtigungen, Abmelden
import { html } from '../vendor/preact-htm.js';
import { PushToggle } from './push.js';
import { MenuItem } from './ui.js';
import { sb } from '../lib.js';
import { SPORT } from '../sport/index.js';

export function More({ c }) {
  const L = c.league.id;
  const before = ['setup', 'drafting'].includes(c.league.status);
  return html`<div class="stack">
    <nav class="card menu">
      <${MenuItem} href=${`#/league/${L}/rules`} icon="log" title="Regeln" desc="Spielregeln und Einstellungen dieser Liga" />
      ${!before && html`<${MenuItem} href=${`#/league/${L}/draft`} icon="draft" title="Draft" desc="Ergebnis des Drafts" />`}
      ${c.isAdmin && html`<${MenuItem} href=${`#/league/${L}/admin`} icon="gear" title="Admin" desc="Einstellungen, Mitglieder, Spieltage, Korrekturen" />`}
    </nav>
    <nav class="card menu">
      ${c.me && html`<${MenuItem} href=${`#/league/${L}/team/logo`} icon="shirt" title="Teamname und Logo" desc="Eigenes Kürzel, Symbol oder Bild für dein Team" />`}
      <${MenuItem} href=${`#/league/${L}/feedback`} icon="chat" title="Feedback" desc="Fehler melden oder Ideen schicken" />
      <${MenuItem} href="#/" icon="home" title="Meine Ligen" desc="Liga wechseln oder neue anlegen" />
    </nav>
    <${PushToggle} />
    <div class="row"><button class="ghost" onClick=${() => sb.auth.signOut()}>Abmelden</button></div>
    <p class="muted small">${SPORT.dataLine}</p>
  </div>`;
}
