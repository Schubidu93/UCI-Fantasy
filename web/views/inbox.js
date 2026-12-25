// Glocke mit den Mitteilungen des Nutzers in der geöffneten Liga (dieselben wie die Push-Nachrichten, auch ohne eingeschaltete
// Push-Nachrichten), die letzten 60 Tage. Öffnen markiert sie als gelesen; Antippen einer Mitteilung öffnet ihr Ziel in der App.
import { html, useEffect, useState } from '../vendor/preact-htm.js';
import { fmtDateTime, q, rpc, sb } from '../lib.js';

const load = (league) => q(sb.from('notifications').select('id, title, body, url, created_at, read_at')
  .eq('league_id', league).order('created_at', { ascending: false }).limit(50));

const BellIcon = () => html`<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>`;

/** Ungelesene Mitteilungen je Liga (für die Ligenliste): { [Liga]: Anzahl } */
export async function unreadByLeague() {
  const rows = await q(sb.from('notifications').select('league_id').is('read_at', null).not('league_id', 'is', null).limit(1000));
  const out = {};
  for (const r of rows) out[r.league_id] = (out[r.league_id] || 0) + 1;
  return out;
}

const Count = ({ n }) => (n > 0 ? html`<span class="bell-count">${n > 9 ? '9+' : n}</span>` : '');

/** Glocke als Anzeige (ohne eigene Aktion, z. B. auf der Karte einer Liga) */
export const BellBadge = ({ n }) => html`<span class="bell bell-badge" aria-label=${n ? `Mitteilungen (${n} neu)` : 'Mitteilungen'}
  role="img"><${BellIcon} /><${Count} n=${n} /></span>`;

export function Bell({ league }) {
  const [items, setItems] = useState(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const refresh = () => load(league).then(setItems, (e) => setError(e.message));
  useEffect(() => {
    refresh();
    // nach einer Push-Nachricht kommt man meist über den Sperrbildschirm zurück: dann neu laden
    const onShow = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [league]);
  const unread = (items || []).filter((n) => !n.read_at).length;
  const show = async () => {
    setOpen(true);
    await refresh();
    if (unread) rpc('mark_notifications_read', { p_league: league }).catch(() => {});
  };
  const close = () => { setOpen(false); setItems((xs) => (xs || []).map((n) => ({ ...n, read_at: n.read_at || new Date().toISOString() }))); };
  const go = (n) => { close(); if (n.url) location.hash = n.url; };

  return html`<button class="ghost bell" onClick=${show} aria-label=${unread ? `Mitteilungen (${unread} neu)` : 'Mitteilungen'}>
      <${BellIcon} /><${Count} n=${unread} />
    </button>
    ${open && html`<div class="modal-back" onClick=${close}>
      <div class="modal card" role="dialog" aria-modal="true" aria-label="Mitteilungen" onClick=${(e) => e.stopPropagation()}>
        <div class="modal-head">
          <div class="modal-title"><h2>Mitteilungen</h2><div class="muted small">Diese Liga · die letzten 60 Tage</div></div>
          <button class="ghost small" onClick=${close} aria-label="Schließen">✕</button>
        </div>
        ${error ? html`<p class="note err">${error}</p>` : !items ? html`<p class="muted">Lädt …</p>`
          : items.length === 0 ? html`<p class="muted">Noch keine Mitteilungen.</p>`
          : html`<ul class="list inbox">${items.map((n) => html`<li key=${n.id} class=${`${n.url ? 'clickable' : ''} ${n.read_at ? '' : 'unread'}`}
              onClick=${() => go(n)}>
              <div class="row between"><strong>${n.title}</strong><span class="muted small nowrap">${fmtDateTime(n.created_at)}</span></div>
              ${n.body && html`<div class="small">${n.body}</div>`}
            </li>`)}</ul>`}
      </div>
    </div>`}`;
}
