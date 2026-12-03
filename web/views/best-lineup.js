// Aufstellungs-Vorschlag „beste Form“: Athleten nach Form (score) absteigend, jeder auf die erste freie passende
// Disziplin-Position, sonst auf eine freie Wildcard. ok(slot, athlete) = Positionsregel der Sportart (Leichtathletik: slotOk; Radsport: jede Position passt).
export function bestLineup(slots, athletes, score, ok) {
  const out = {};
  const free = (wild) => (a) => slots.find((s) => !out[s] && s.startsWith('WC') === wild && ok(s, a));
  for (const a of [...athletes].sort((x, y) => score(y) - score(x))) {
    const s = free(false)(a) || free(true)(a);
    if (s) out[s] = a.id;
  }
  return out;
}
// Form: Punkte der letzten 30 Tage, bei Gleichstand (z. B. in der Saisonpause) die der letzten 12 Monate
export const formScore = (p30, p12m) => (a) => (p30[a.id] || 0) * 1e6 + (p12m[a.id] || 0);
