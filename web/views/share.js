// Teilen-Bild: Tabelle, Spieltag oder Draft-Noten als Bild (PNG) – über das Teilen-Menü des iPhones direkt in WhatsApp & Co.,
// sonst als Download. Alles synchron bis navigator.share (Safari erlaubt Teilen nur unmittelbar nach dem Tippen).
import { html } from '../vendor/preact-htm.js';
import { Ico } from './ui.js';
import { tr } from '../i18n.js';
import { fmtDate } from '../lib.js';

const W = 1080, PAD = 64, ROW = 84, FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

/** Text auf Breite kürzen (nur im Bild) */
function fit(ctx, s, max) {
  if (ctx.measureText(s).width <= max) return s;
  while (s.length > 1 && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
  return s.trimEnd() + '…';
}

/** Bild zeichnen: { title, subtitle, rows: [{ rank, badge: { text, color }, text, extra, value, me }], note } → Canvas */
export function drawCard({ title, subtitle, rows, note }) {
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ff7a57';
  const head = 250, foot = note ? 150 : 110;
  const c = document.createElement('canvas');
  c.width = W; c.height = head + rows.length * ROW + foot;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#16171b'; ctx.fillRect(0, 0, W, c.height);
  ctx.fillStyle = accent; ctx.fillRect(0, 0, W, 12);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = accent; ctx.font = `700 30px ${FONT}`;
  ctx.fillText(document.title.toUpperCase(), PAD, 72);
  ctx.fillStyle = '#ffffff'; ctx.font = `800 60px ${FONT}`;
  ctx.fillText(fit(ctx, title, W - 2 * PAD), PAD, 140);
  ctx.fillStyle = '#a8abb3'; ctx.font = `500 32px ${FONT}`;
  ctx.fillText(fit(ctx, tr(subtitle), W - 2 * PAD), PAD, 200);
  rows.forEach((r, i) => {
    const y = head + i * ROW, mid = y + ROW / 2;
    if (r.me) { ctx.fillStyle = accent; ctx.globalAlpha = 0.18; ctx.fillRect(PAD - 20, y + 4, W - 2 * PAD + 40, ROW - 8); ctx.globalAlpha = 1;
      ctx.fillStyle = accent; ctx.fillRect(PAD - 20, y + 4, 6, ROW - 8); }
    else if (i % 2) { ctx.fillStyle = '#1e2025'; ctx.fillRect(PAD - 20, y + 4, W - 2 * PAD + 40, ROW - 8); }
    let x = PAD;
    if (r.badge) {
      ctx.fillStyle = r.badge.color; ctx.beginPath(); ctx.arc(x + 30, mid, 30, 0, 2 * Math.PI); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.font = `800 30px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText(r.badge.text, x + 30, mid + 1);
      ctx.textAlign = 'left'; x += 84;
    } else if (r.rank != null) {
      ctx.fillStyle = i < 3 ? accent : '#a8abb3'; ctx.font = `800 36px ${FONT}`; ctx.fillText(String(r.rank), x, mid); x += 76;
    }
    let right = W - PAD;
    if (r.value != null) {
      ctx.fillStyle = '#ffffff'; ctx.font = `800 36px ${FONT}`; ctx.textAlign = 'right';
      ctx.fillText(String(r.value), right, mid); right -= ctx.measureText(String(r.value)).width + 28; ctx.textAlign = 'left';
    }
    if (r.extra) {
      ctx.fillStyle = '#a8abb3'; ctx.font = `500 28px ${FONT}`; ctx.textAlign = 'right';
      const e = tr(r.extra); ctx.fillText(e, right, mid); right -= ctx.measureText(e).width + 28; ctx.textAlign = 'left';
    }
    ctx.fillStyle = '#ffffff'; ctx.font = `${r.me ? 800 : 600} 36px ${FONT}`;
    ctx.fillText(fit(ctx, r.text, right - x), x, mid);
  });
  let y = head + rows.length * ROW + 50;
  ctx.fillStyle = '#a8abb3'; ctx.font = `500 26px ${FONT}`;
  if (note) { ctx.fillText(fit(ctx, tr(note), W - 2 * PAD), PAD, y); y += 46; }
  ctx.fillText(fmtDate(new Date().toISOString().slice(0, 10)), PAD, y);
  return c;
}

/** Bild teilen (Teilen-Menü) oder herunterladen */
export async function shareCard(card, name) {
  const url = drawCard(card).toDataURL('image/png');
  const bin = atob(url.split(',')[1]), buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  const file = new File([buf], `${name}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e?.name === 'AbortError') return; }   // sonst herunterladen
  }
  const a = document.createElement('a');
  a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove();
}

/** Knopf „Als Bild teilen“; card() liefert die Daten erst beim Tippen */
export const ShareButton = ({ card, name }) =>
  html`<button class="small share-btn" type="button" onClick=${() => shareCard(card(), name)}><${Ico} name="share" /> Als Bild teilen</button>`;
