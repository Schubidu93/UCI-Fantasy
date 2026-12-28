// Draft-Uhr: Abstand zwischen Server- und Geräteuhr, damit der Countdown auf allen Geräten gleich läuft.
// Erwartet die Datenbank-Funktion server_now.
import { rpc } from '../lib.js';

// Abstand zwischen Server- und Geräteuhr, damit der Countdown überall gleich läuft
let clockOffset = 0;
export async function syncClock() {
  const t0 = Date.now();
  const server = await rpc('server_now');
  clockOffset = new Date(server).getTime() - (t0 + Date.now()) / 2;
}
export const serverNow = () => Date.now() + clockOffset;
