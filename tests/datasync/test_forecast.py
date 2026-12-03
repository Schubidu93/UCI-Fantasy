"""Vorhersage (Prototyp): Etappentyp aus dem Ergebnis, Stärken, Startwahrscheinlichkeit, Simulation – mit erfundenen Daten."""
import os
import sys
import unittest
from datetime import date

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "datasync"))
import forecast as fc  # noqa: E402


def rows(results):
    return [{"rank": i, "result": r} for i, r in enumerate(results, start=1)]


class GapAndType(unittest.TestCase):
    def test_gap(self):
        self.assertEqual(fc.gap_seconds("+1:12"), 72)
        self.assertEqual(fc.gap_seconds("+45"), 45)
        self.assertEqual(fc.gap_seconds("3:53:05"), 0)      # Siegerzeit
        self.assertEqual(fc.gap_seconds(None), 0)

    def test_classify(self):
        self.assertEqual(fc.classify_stage("Stage 1", rows(["4:01:00"] + ["+0"] * 29)), "sprint")
        self.assertEqual(fc.classify_stage("Stage 13", rows(["23:00.19", "+36", "+1:20"] + ["+2:00"] * 27)), "tt")
        self.assertEqual(fc.classify_stage("Prologue", rows(["7:10"] + ["+3"] * 29)), "tt")
        self.assertEqual(fc.classify_stage("Stage 5", rows(["4:00:00", "+0", "+2", "+5"] + ["+20"] * 26)), "hilly")
        self.assertEqual(fc.classify_stage("Stage 9", rows(["5:00:00", "+12", "+45"] + ["+2:30"] * 27)), "hard")

    def test_event_kind(self):
        self.assertEqual(fc.event_kind("Stage Classification", "sprint", False), "sprint")
        self.assertEqual(fc.event_kind("General Classification", None, False), "gc")
        self.assertEqual(fc.event_kind("Stage General Classification", None, False), "gc")
        self.assertEqual(fc.event_kind("Overall Points Classification", None, False), "points")
        self.assertEqual(fc.event_kind("Mountain Classification", None, False), "kom")
        self.assertIsNone(fc.event_kind("Overall Youth Classification", None, False))
        self.assertEqual(fc.event_kind("General Classification", "hilly", True), "hilly")


def build():
    """Zwei Ausgaben einer Rundfahrt mit 3 Etappen (2 Sprint, 1 Berg) und ein Eintagesrennen; Sprinter S, Kletterer K."""
    riders = ["S", "K"] + [f"x{i}" for i in range(28)]
    comps, events, res = [], [], []
    eid = 1

    def add(comp, stage_no, stage_name, event_name, day, order, times, pts=(100, 50, 30)):
        nonlocal eid
        events.append({"id": eid, "competition_id": comp, "stage_no": stage_no, "stage_name": stage_name,
                       "event_name": event_name, "event_date": day})
        for i, (a, t) in enumerate(zip(order, times), start=1):
            res.append({"event_id": eid, "rank": i, "athlete_id": a, "result": t,
                        "points": pts[i - 1] if i <= len(pts) else None})
        eid += 1

    sprint_t = ["4:00:00"] + ["+0"] * 29
    hard_t = ["5:00:00", "+40"] + ["+3:00"] * 28
    for y in (2025, 2026):
        comp = f"rundfahrt/{y}"
        comps.append({"id": comp, "name": "Rundfahrt", "category": "2.UWT", "start_date": f"{y}-03-01", "end_date": f"{y}-03-03"})
        others = [r for r in riders if r not in ("S", "K")]
        add(comp, 1, "Stage 1", "Stage Classification", f"{y}-03-01", ["S"] + others + ["K"], sprint_t)
        add(comp, 2, "Stage 2", "Stage Classification", f"{y}-03-02", ["S"] + others + ["K"], sprint_t)
        add(comp, 3, "Stage 3", "Stage Classification", f"{y}-03-03", ["K"] + others + ["S"], hard_t)
        add(comp, 999, "Final Classification", "General Classification", f"{y}-03-03", ["K"] + others + ["S"], hard_t,
            pts=(200, 150, 100))
    comps.append({"id": "rundfahrt/2027", "name": "Rundfahrt", "category": "2.UWT", "start_date": "2027-03-01",
                  "end_date": "2027-03-03", "provisional": True})
    athletes = [{"id": r, "name": r} for r in riders]
    return fc.Data(comps, events, res, athletes)


class Model(unittest.TestCase):
    def setUp(self):
        self.data = build()

    def test_types_and_starters(self):
        kinds = [ev["kind"] for ev in self.data.races["rundfahrt/2026"]]
        self.assertEqual(kinds, ["sprint", "sprint", "hard", "gc"])
        self.assertEqual(len(self.data.starters("rundfahrt/2026")), 30)

    def test_previous_edition(self):
        self.assertEqual(fc.previous_edition(self.data, "rundfahrt/2027"), "rundfahrt/2026")
        self.assertEqual(fc.previous_edition(self.data, "rundfahrt/2026"), "rundfahrt/2025")

    def test_strengths(self):
        st = fc.strengths(self.data, date(2026, 12, 1))
        self.assertGreater(st["S"]["sprint"], st["K"]["sprint"])
        self.assertGreater(st["K"]["hard"], st["S"]["hard"])
        self.assertGreater(st["K"]["gc"], st["S"]["gc"])

    def test_start_probs_fill_field(self):
        probs = fc.start_probs(self.data, "rundfahrt/2026", date(2026, 12, 1), field=30)
        self.assertAlmostEqual(probs["S"], fc.P_REPEAT)
        self.assertLessEqual(sum(probs.values()), 30 + 1e-9)

    def test_forecast_and_backtest(self):
        f = fc.forecast_race(self.data, "rundfahrt/2027", date(2026, 12, 1), sims=200)
        self.assertGreater(f["points"]["S"], f["points"].get("x25", 0))   # Sprinter vor einem Hinterherfahrer
        self.assertGreater(f["points"]["K"], f["points"].get("x25", 0))
        self.assertLess(f["gc"]["K"], f["gc"]["S"])          # Kletterer im Mittel vor dem Sprinter
        b = fc.backtest(self.data, "rundfahrt/2026", sims=200)
        self.assertGreater(b["rho"], 0)


if __name__ == "__main__":
    unittest.main()
