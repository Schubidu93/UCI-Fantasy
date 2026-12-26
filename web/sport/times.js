// Zeiten in Ergebnislisten einheitlich: Sieger mit Gesamtzeit, alle anderen mit Rückstand („+0:12“).
// Die UCI liefert mal Rückstände („+02“, „00:00:12“), mal Gesamtzeiten („03:26:34“) und in Punkte-/Bergwertungen
// Zahlen („53“) – Zahlen ohne Doppelpunkt bleiben unverändert.

// Text → Sekunden (mit Nachkommastellen) und ob ein „+“ davorstand; null, wenn es keine Zeit ist
export function parseTime(text) {
  let s = String(text ?? '').trim();
  if (!s) return null;
  const plus = s.startsWith('+');
  if (plus) s = s.slice(1).trim();
  // „06h12'53''“ / „13h 27' 33''“
  const hms = s.match(/^(?:(\d+)\s*h)?\s*(?:(\d+)\s*')?\s*(?:(\d+(?:[.,]\d+)?)\s*(?:''|"))?$/);
  if (hms && /[h'"]/.test(s)) {
    return { sec: (+hms[1] || 0) * 3600 + (+hms[2] || 0) * 60 + (parseFloat((hms[3] || '0').replace(',', '.'))), plus, frac: /[.,]/.test(s) };
  }
  if (/^\d+(?::\d+){1,2}(?:[.,]\d+)?$/.test(s) || (plus && /^\d+(?:[.,]\d+)?$/.test(s))) {
    const parts = s.replace(',', '.').split(':');
    const sec = parts.reduce((a, p) => a * 60 + parseFloat(p), 0);
    return { sec, plus, frac: /\./.test(s.replace(',', '.')) };
  }
  return null;
}

// Sekunden → „3:53:05“ bzw. „0:12“ (Hundertstel nur, wenn vorhanden)
export function fmtTime(sec, frac = false) {
  const whole = Math.floor(sec + 1e-9);
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60;
  const rest = frac ? (sec - whole).toFixed(2).slice(1) : '';
  const ss = String(s).padStart(2, '0') + (rest === '.00' ? '' : rest);
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// Anzeige einer Ergebniszeile; winner = Ergebnistext des Siegers derselben Wertung
export function resultText(value, winner, rank) {
  const t = parseTime(value);
  if (!t) return value || '';
  const w = parseTime(winner);
  if (rank === 1 || (!w && !t.plus)) return fmtTime(t.sec, t.frac);
  // Rückstand: mit „+“, ohne Siegerzeit, oder deutlich kleiner als die Siegerzeit (Rückstand ohne „+“)
  if (t.plus || !w || w.plus || t.sec < w.sec / 2) return `+${fmtTime(t.sec, t.frac)}`;
  return `+${fmtTime(Math.max(0, t.sec - w.sec), t.frac || w.frac)}`;
}

// Ergebnisliste nach Platz: die UCI liefert manche Listen in Startreihenfolge. Gewertete Fahrer nach Rang,
// danach alle ohne Platz (DNF, DNS, DSQ …) in der Reihenfolge der UCI
export function byPlace(rows) {
  const place = (r) => (r.rank && (!r.rank_text || /^\d+$/.test(r.rank_text.trim())) ? r.rank : Infinity);
  return [...rows].sort((a, b) => place(a) - place(b) || a.sort_order - b.sort_order);
}
