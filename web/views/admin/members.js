// Admin → Einladen (Link teilen) und Mitglieder: Teams, Plätze, Admin-Rechte
import { html, useState } from '../../vendor/preact-htm.js';
import { ask, Msg, rpc, useAction } from '../../lib.js';
import { Ico } from '../ui.js';

const inviteLink = (l) => `${location.origin}${location.pathname}#/join/${l.invite_code}`;

/** Einladen: großer Knopf zum Teilen (iPhone: WhatsApp & Co.), Link zum Kopieren; nach dem Anlegen einer Liga die erste Seite */
export function Invite({ c }) {
  const link = inviteLink(c.league);
  const a = useAction();
  const copy = () => navigator.clipboard.writeText(link).then(() => a.setMsg({ ok: true, text: 'Link kopiert.' }));
  const share = () => (navigator.share ? navigator.share({ title: c.league.name, text: `Spiel mit in „${c.league.name}“:`, url: link }).catch(() => {}) : copy());
  const free = c.league.max_managers - c.managers.length;
  return html`<section class="card stack invite-card">
    <span class="menu-ico"><${Ico} name="link" /></span>
    <h2>Freunde einladen</h2>
    <p class="muted small">Schick den Link an deine Mitspieler. Wer ihn öffnet und sich anmeldet, ist gleich in der Liga.</p>
    <input class="invite-link" readonly value=${link} onFocus=${(e) => e.target.select()} />
    <div class="row"><button class="primary" onClick=${share}><${Ico} name="share" /> Link teilen</button>
      <button class="ghost" onClick=${copy}>Kopieren</button></div>
    <p class="muted small">${free > 0 ? `${c.managers.length}/${c.league.max_managers} Plätze, noch ${free} frei` : `${c.managers.length}/${c.league.max_managers} Plätze`} · Code <code>${c.league.invite_code}</code></p>
    <${Msg} msg=${a.msg} />
  </section>`;
}

export function Members({ c }) {
  const [ph, setPh] = useState('');
  const a = useAction();
  const act = (fn, args, ok) => a.run(async () => { await rpc(fn, args); c.reload(); }, ok);
  return html`<section class="card stack">
    <h3>Manager · ${c.managers.length}/${c.league.max_managers}</h3>
    <ul class="list">${c.managers.map((m) => html`<li key=${m.id}>
      <span>${m.team_name} ${m.user_id === c.league.admin_user ? html`<span class="tag">Admin</span>` : ''}
        ${!m.user_id ? html`<span class="tag">frei – per Einladungslink übernehmbar</span>` : ''}</span>
      <span class="row">
        ${m.user_id && m.user_id !== c.league.admin_user && html`<button class="small ghost"
          onClick=${() => ask(`Admin-Rechte an ${m.team_name} übertragen?`) && act('transfer_admin', { p_league: c.league.id, p_manager: m.id }, 'Übertragen.')}>Zum Admin machen</button>`}
        ${m.user_id !== c.league.admin_user && html`<button class="small danger"
          onClick=${() => ask(c.league.status === 'setup' ? `${m.team_name} entfernen?` : `${m.team_name} vom Konto lösen? Der Kader bleibt und kann von einem Nachfolger übernommen werden.`)
            && act('remove_manager', { p_league: c.league.id, p_manager: m.id })}>
          ${c.league.status === 'setup' ? 'Entfernen' : 'Konto lösen'}</button>`}
      </span></li>`)}</ul>

    ${c.league.status === 'setup' && html`<form class="row" onSubmit=${(e) => { e.preventDefault(); act('add_placeholder_manager', { p_league: c.league.id, p_team_name: ph }, 'Platz angelegt.').then(() => setPh('')); }}>
      <input placeholder="Team ohne Konto anlegen (z. B. für Offline-Draft)" value=${ph} onInput=${(e) => setPh(e.target.value)} />
      <button disabled=${!ph.trim() || a.busy}>Anlegen</button></form>`}
    <${Msg} msg=${a.msg} />
  </section>`;
}

