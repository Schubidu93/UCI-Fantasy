// Datum und Namen (web/format.js): Kalendertage in deutscher Zeit, Fristen um 0:00 als Vortag, vergleichbare Namen
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error – reines JavaScript der App
import { byMonth, daysAgo, fmtDate, fmtUntil, isoDate, monthTitle, normName, today } from "../web/format.js";

afterEach(() => { vi.useRealTimers(); });

describe("Datum", () => {
  it("heute gilt in deutscher Zeit, nicht in UTC", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T23:30:00Z"));   // in Deutschland schon 1.1., 0:30 Uhr
    expect(today()).toBe("2027-01-01");
    expect(daysAgo(1)).toBe("2026-12-31");
    vi.setSystemTime(new Date("2026-07-01T22:30:00Z"));   // Sommerzeit: 2.7., 0:30 Uhr
    expect(today()).toBe("2026-07-02");
  });
  it("isoDate und fmtDate", () => {
    expect(isoDate("2026-03-05T12:00:00Z")).toBe("2026-03-05");
    expect(fmtDate("2026-03-05")).toBe("05.03.26");
    expect(fmtDate(null)).toBe("–");
  });
  it("Frist um 0:00 Uhr zeigt den Vortag ohne Uhrzeit, sonst mit Uhrzeit", () => {
    expect(fmtUntil("2026-12-30T23:00:00Z")).toBe("30.12.26");          // 31.12., 0:00 deutscher Zeit
    expect(fmtUntil("2026-12-30T17:30:00Z")).toBe("30.12.26, 18:30 Uhr");
    expect(fmtUntil(null)).toBe("–");
  });
});

describe("Namen", () => {
  it("Reihenfolge, Groß-/Kleinschreibung und Akzente egal", () => {
    expect(normName("POGAČAR Tadej")).toBe(normName("tadej pogacar"));
    expect(normName("Jean-Pierre MÜLLER")).toBe("jean muller pierre");
    expect(normName(null)).toBe("");
  });
});

describe("byMonth / monthTitle", () => {
  it("gruppiert eine sortierte Liste nach dem Startmonat", () => {
    const list = [{ id: 1, start_date: "2026-12-28" }, { id: 2, start_date: "2026-12-01" }, { id: 3, start_date: "2026-11-30" }];
    expect(byMonth(list).map((m: { key: string; items: { id: number }[] }) => [m.key, m.items.map((x) => x.id)]))
      .toEqual([["2026-12", [1, 2]], ["2026-11", [3]]]);
    expect(monthTitle("2026-03")).toBe("März 2026");
  });
});
