// Zeiten in Ergebnislisten (web/sport/times.js): Sieger mit Zeit, sonst Rückstand
import { describe, expect, it } from "vitest";
// @ts-expect-error – reines JavaScript der App
import { byPlace, fmtTime, parseTime, resultText } from "../web/sport/times.js";

describe("Ergebniszeiten", () => {
  it("liest die Schreibweisen der UCI", () => {
    expect(parseTime("3:53:05")?.sec).toBe(3 * 3600 + 53 * 60 + 5);
    expect(parseTime("+02")).toMatchObject({ sec: 2, plus: true });
    expect(parseTime("06h12'53''")?.sec).toBe(6 * 3600 + 12 * 60 + 53);
    expect(parseTime("13h 27' 33''")?.sec).toBe(13 * 3600 + 27 * 60 + 33);
    expect(parseTime("53")).toBeNull();
    expect(parseTime("")).toBeNull();
    expect(fmtTime(12)).toBe("0:12");
    expect(fmtTime(1954.46, true)).toBe("32:34.46");
  });

  it("Sieger mit Zeit, alle anderen mit Rückstand", () => {
    expect(resultText("03:53:05", "03:53:05", 1)).toBe("3:53:05");
    expect(resultText("+02", "3:53:05", 4)).toBe("+0:02");
    expect(resultText("+0", "3:53:05", 4)).toBe("+0:00");
    expect(resultText("00:00:12", "03:26:22", 2)).toBe("+0:12");   // Rückstand ohne „+“
    expect(resultText("03:26:34", "03:26:22", 2)).toBe("+0:12");   // Gesamtzeit
    expect(resultText("03:26:22", "03:26:22", 3)).toBe("+0:00");
    expect(resultText("4:01:10", "3:53:05", 30)).toBe("+8:05");
    expect(resultText("00:32:40.12", "00:32:34.46", 2)).toBe("+0:05.66");
  });

  it("lässt Punkte und Unbekanntes stehen", () => {
    expect(resultText("53", "120", 2)).toBe("53");
    expect(resultText("5.42.43", "5.40.00", 2)).toBe("5.42.43");
    expect(resultText(null, "3:53:05", 2)).toBe("");
  });
});

describe("byPlace", () => {
  it("sortiert nach Platz, Fahrer ohne Platz ans Ende (Liste der UCI in Startreihenfolge)", () => {
    const rows = [
      { sort_order: 1, rank: 23, rank_text: "23" },
      { sort_order: 2, rank: 10, rank_text: "DNF" },
      { sort_order: 3, rank: 1, rank_text: "1" },
      { sort_order: 4, rank: null, rank_text: "DNS" },
      { sort_order: 5, rank: 2, rank_text: null },
    ];
    expect(byPlace(rows).map((r: { sort_order: number }) => r.sort_order)).toEqual([3, 5, 1, 2, 4]);
    expect(rows[0].sort_order).toBe(1);
  });
});
