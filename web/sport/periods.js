// Zeiträume für Ranglisten (ohne Abhängigkeiten, damit testbar)
const WINDOWS = [30, 60, 90, 120, 180, 365];
// Kleinster runder Zeitraum (Tage), in dem das zweitjüngste der übergebenen Rennen (Starttage) liegt – z. B. im Winter 60 oder 90
export function recentWindow(starts, heute) {
  const second = [...starts].sort().reverse()[1];
  if (!second) return 30;
  const days = Math.round((Date.parse(heute) - Date.parse(second)) / 864e5) + 1;
  return WINDOWS.find((w) => w >= days) || WINDOWS[WINDOWS.length - 1];
}
