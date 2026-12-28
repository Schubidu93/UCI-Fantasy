"""Ganzer Lauf von race_results.main() mit nachgebildetem DataRide und Datenbank (FakeDb): was gespeichert wird."""
import unittest
from datetime import date, timedelta
from unittest import mock

from helpers import FakeDb, ms
import race_results as rr

TODAY = date.today()
DONE = TODAY - timedelta(days=2)        # gerade beendetes Eintagesrennen
SOON = TODAY + timedelta(days=30)       # kommendes Rennen (Kalender)


class FakeDataRide:
    """Saison mit einem gefahrenen WorldTour-Rennen (eine Wertung, zwei Fahrer) und einem kommenden Rennen."""

    def __init__(self, fail_races=False):
        self.fail_races = fail_races

    def season(self, year=None):
        return {"Id": 1, "Name": str(TODAY.year), "Year": TODAY.year}

    def competitions(self, gender, season_id):
        if gender != "men":
            return []
        return [
            {"CompetitionId": 11, "CompetitionName": "Testklassiker ", "ClassCode": "1.UWT", "CountryIsoCode3": "BEL",
             "StartDate": ms(DONE), "EndDate": ms(DONE)},
            {"CompetitionId": 12, "CompetitionName": "Zukunftsrennen", "ClassCode": "1.Pro", "CountryIsoCode3": "GER",
             "StartDate": ms(SOON), "EndDate": ms(SOON)},
        ]

    def races(self, competition_id):
        if self.fail_races:
            raise RuntimeError("DataRide nicht erreichbar")
        return [{"Id": 21, "RaceName": "Testklassiker", "StartDate": ms(DONE), "CategoryCode": "Men Elite"},
                {"Id": 22, "RaceName": "Testklassiker U23", "StartDate": ms(DONE), "CategoryCode": "Men Under 23"}]

    def events(self, race_id):
        return [{"EventId": 31, "EventName": "Result", "WinnerName": "Anna Erste"}] if race_id == 21 else [{"EventId": 32}]

    def results(self, event_id, keep_top=25):
        return [{"DisplayName": "ERSTE Anna", "SortOrder": 1, "Rank": "1", "TeamName": "Team A", "PointPcR": 400},
                {"DisplayName": "Unbekannt Ohne", "SortOrder": 2, "Rank": "2", "PointPcR": 320},
                {"DisplayName": "", "SortOrder": 3, "Rank": "3"}]


def run(dr):
    db = FakeDb({"athletes": [{"id": "uci-1", "name": "Anna Erste"}]}).install()
    with mock.patch.object(rr, "DataRide", lambda: dr), \
         mock.patch.object(rr.uci_calendar, "fetch", lambda today: []), \
         mock.patch.object(rr.uci_calendar, "sync", mock.Mock()), \
         mock.patch.object(rr, "DRY_RUN", False), mock.patch.object(rr, "LIVE", False), \
         mock.patch.object(rr, "LIMIT", 0), mock.patch.object(rr, "CLASSES", set()), \
         mock.patch("builtins.print"):
        rr.main()
    return db


class Main(unittest.TestCase):
    def test_kalender_ergebnisse_punkte_und_nacharbeiten(self):
        db = run(FakeDataRide())
        comps = [r for c in db.of("upsert", "competitions") for r in c[2]]
        self.assertIn("zukunftsrennen", {r["id"].split("/")[0] for r in comps}, "kommendes Rennen im Kalender")
        race = next(r for r in comps if r["dataride_id"] == 11)
        self.assertEqual((race["name"], race["category"], race["start_date"]), ("Testklassiker", "1.UWT", DONE.isoformat()))
        # nur die Elite-Wertung, Zeilen ohne Namen fallen weg, Fahrer über den Namen verknüpft
        events = [r for c in db.of("upsert", "race_events") for r in c[2]]
        self.assertEqual([e["id"] for e in events], [31])
        rows = [r for c in db.of("upsert", "event_results") for r in c[2]]
        self.assertEqual([(r["athlete_name"], r["athlete_id"], r["points"]) for r in rows],
                         [("ERSTE Anna", "uci-1", 400), ("Unbekannt Ohne", None, 320)])
        # Punkte in die Wertung nur für verknüpfte Fahrer
        pts = [r for c in db.of("upsert", "results") for r in c[2]]
        self.assertEqual([(p["athlete_id"], p["points"], p["result_date"]) for p in pts], [("uci-1", 400.0, DONE.isoformat())])
        self.assertTrue(any(u[1] == "competitions" and "loaded_at" in u[3] for u in db.of("update")), "Rennen als geladen markiert")
        self.assertEqual([c[1] for c in db.of("rpc")][:2], ["relink_event_riders", "results_from_events"])
        self.assertIn("run_maintenance", [c[1] for c in db.of("rpc")])
        status = next(u for u in db.of("update") if u[1] == "sync_status")
        self.assertTrue(status[3]["ok"])

    def test_fehler_bei_einem_rennen_speichert_nichts_davon_und_laeuft_weiter(self):
        db = run(FakeDataRide(fail_races=True))
        self.assertEqual(db.of("upsert", "race_events"), [])
        self.assertEqual(db.of("upsert", "event_results"), [])
        self.assertIn("run_maintenance", [c[1] for c in db.of("rpc")])


if __name__ == "__main__":
    unittest.main()
