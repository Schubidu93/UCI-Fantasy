import { describe, expect, it } from "vitest";
// @ts-expect-error – reines JavaScript der App
import { recentWindow } from "../web/sport/periods.js";

describe("recentWindow", () => {
  it("nimmt den kleinsten runden Zeitraum mit den letzten zwei WorldTour-Rennen", () => {
    expect(recentWindow(["2026-07-01", "2026-07-20"], "2026-07-25")).toBe(30);
    expect(recentWindow(["2026-10-14", "2026-10-11"], "2026-12-30")).toBe(90);
    expect(recentWindow(["2026-11-10", "2026-12-01"], "2026-12-30")).toBe(60);
    expect(recentWindow(["2025-01-20"], "2026-12-30")).toBe(30);
    expect(recentWindow(["2025-01-20", "2025-01-10"], "2026-12-30")).toBe(365);
  });
});
