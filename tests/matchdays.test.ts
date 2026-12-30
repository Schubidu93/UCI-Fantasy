// Spieltag-Vorschlag „Aus Rennkalender“ (web/sport/matchday-plan.js): Rundfahrten als eigene Spieltage, WM im Block davor
import { describe, expect, it } from 'vitest';
// @ts-expect-error – reines JavaScript der App
import { planMatchdays } from '../web/sport/matchday-plan.js';

const league = { season_start: '2027-05-31', season_end: '2027-10-31' };
const race = (name: string, category: string, start: string, end?: string) => ({ name, category, start_date: start, end_date: end || start });

describe('planMatchdays', () => {
  it('Männer 2027: WM im Block vor der Vuelta, danach die Vuelta', () => {
    const plan = planMatchdays(league, [
      race('Tour de France', '2.UWT', '2027-07-02', '2027-07-25'),
      race('2027 UCI Cycling World Championships - Road', 'CM', '2027-08-29', '2027-09-02'),
      race('La Vuelta Ciclista a España', '2.UWT', '2027-09-04', '2027-09-26'),
    ]);
    expect(plan?.map((m: { name: string; starts_on: string; ends_on: string }) => [m.name, m.starts_on, m.ends_on])).toEqual([
      ['Saisonstart', '2027-05-31', '2027-07-01'],
      ['Tour de France', '2027-07-02', '2027-07-25'],
      ['Vuelta-Vorbereitung + WM', '2027-07-26', '2027-09-03'],
      ['La Vuelta Ciclista a España', '2027-09-04', '2027-09-26'],
      ['Herbst', '2027-09-27', '2027-10-31'],
    ]);
  });

  it('ohne WM im Block bleibt der Name', () => {
    const plan = planMatchdays(league, [race('Tour de France', '2.UWT', '2027-07-02', '2027-07-25'),
      race('La Vuelta Ciclista a España', '2.UWT', '2027-09-04', '2027-09-26')]);
    expect(plan?.[2].name).toBe('Vuelta-Vorbereitung');
  });
});
