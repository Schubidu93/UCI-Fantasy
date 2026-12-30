"""Künftige Rennen aus dem UCI-Wettkampfverzeichnis (vorläufige Kalendereinträge)."""
import unittest
from datetime import date

from helpers import FakeDb
import uci_calendar
from uci_calendar import gender_dates, genders, provisional_rows

TODAY = date(2026, 11, 17)


def item(name, cls, start, end=None, cats=None, country="FRA"):
    return {"name": name, "classCode": cls, "startDate": start, "endDate": end, "categoryCodes": cats or [],
            "countryCode": country, "seasonYear": int(start[:4]) if start else None}


class Genders(unittest.TestCase):
    def test_aus_kategorien(self):
        self.assertEqual(genders(item("X", "1.1", "2027-03-01", cats=["ME", "WE", "MU"])), ["men", "women"])
        self.assertEqual(genders(item("X", "1.1", "2027-03-01", cats=["WE"])), ["women"])

    def test_meisterschaften_beide(self):
        self.assertEqual(genders(item("Championnats", "CM", "2027-09-20")), ["men", "women"])
        self.assertEqual(genders(item("Continental", "CC", "2027-06-20")), ["men", "women"])

    def test_frauen_aus_klasse_oder_name(self):
        self.assertEqual(genders(item("Tour", "2.WWT", "2027-05-01")), ["women"])
        self.assertEqual(genders(item("Tour de France Femmes", "2.1", "2027-07-25")), ["women"])
        self.assertEqual(genders(item("Giro d'Italia Donne", "2.1", "2027-07-05")), ["women"])
        self.assertEqual(genders(item("Paris-Roubaix", "1.UWT", "2027-04-11")), ["men"])

    def test_junioren_und_u23_keine_elite(self):
        self.assertEqual(genders(item("Ronde van Vlaanderen", "1.1", "2027-05-09", cats=["MJ"])), [])
        self.assertEqual(genders(item("Liège-Bastogne-Liège", "1.2U", "2027-04-17", cats=["MU"])), [])
        self.assertEqual(genders(item("Junioren-Rundfahrt", "2.1", "2027-04-17", cats=["WJ"])), [])
        self.assertEqual(genders(item("UEC Road European Championships", "CC", "2027-09-28",
                                      cats=["ME", "MJ", "MU", "WE", "WJ"])), ["men", "women"])


class GenderDates(unittest.TestCase):
    def race(self, cat, day):
        return {"categoryCode": cat, "startDate": day, "endDate": day}

    def test_wm_je_wertung(self):
        # WM 2027: Männer-Straßenrennen 29.8., Zeitfahren 1.9., Mixed-Staffel 2.9.; Frauen-Straßenrennen 5.9.
        wm = item("2027 UCI Cycling World Championships - Road", "CM", "2027-08-24", "2027-09-05")
        wm["races"] = [self.race("MJ", "2027-08-27"), self.race("ME", "2027-08-29"), self.race("ME", "2027-09-01"),
                       self.race("WE", "2027-09-01"), self.race("XE", "2027-09-02"), self.race("WE", "2027-09-05")]
        self.assertEqual(gender_dates(wm, "men"), ("2027-08-29", "2027-09-02"))
        self.assertEqual(gender_dates(wm, "women"), ("2027-09-01", "2027-09-05"))
        self.assertEqual(provisional_rows([wm], "men", [], set(), TODAY)[0]["start_date"], "2027-08-29")

    def test_platzhalter_ganzes_rennen(self):
        wm = item("WM", "CM", "2027-08-24", "2027-09-05")
        wm["races"] = [self.race("ME", "2027-08-24"), self.race("WE", "2027-08-24")]
        self.assertEqual(gender_dates(wm, "men"), ("2027-08-24", "2027-09-05"))
        self.assertEqual(gender_dates(item("Tour", "2.UWT", "2027-07-02", "2027-07-25"), "men"), ("2027-07-02", "2027-07-25"))


class ProvisionalRows(unittest.TestCase):
    def test_filter(self):
        items = [
            item("Paris-Roubaix", "1.UWT", "2027-04-11"),
            item("Paris-Roubaix", "1.UWT", "2027-04-11"),                 # doppelt → einmal
            item("Tour Nachwuchs", "2.2U", "2027-05-01"),                 # Klasse nicht geführt
            item("Gestern", "1.1", "2026-11-17"),                         # nicht in der Zukunft
            item("Ohne Datum", "1.1", None),
            item("Schon bei DataRide", "1.Pro", "2027-02-02"),           # DataRide ±3 Tage, gleiche Klasse
            item("Andere Klasse", "1.1", "2027-02-03"),                   # gleiche Zeit, andere Klasse → bleibt
            item("Belegt", "1.2", "2027-03-03"),                          # ID schon von DataRide vergeben
            item("Frauenrennen", "1.WWT", "2027-04-12"),                  # andere Wertung
        ]
        dataride_cal = [{"category": "1.Pro", "start_date": "2027-02-05"}]
        rows = provisional_rows(items, "men", dataride_cal,
                                {"belegt/2027"}, TODAY)
        self.assertEqual(sorted(r["id"] for r in rows), ["andere-klasse/2027", "paris-roubaix/2027"])
        pr = next(r for r in rows if r["id"] == "paris-roubaix/2027")
        self.assertEqual(pr, {"id": "paris-roubaix/2027", "name": "Paris-Roubaix", "gender": "men",
                              "category": "1.UWT", "country": "FRA", "start_date": "2027-04-11",
                              "end_date": "2027-04-11", "season": 2027, "provisional": True})

    def test_gleicher_name_junioren_ueberschreiben_nicht(self):
        # echtes Beispiel 2027: Junioren-Ronde (1.1, MJ) am 9. Mai nach der Elite-Ronde (1.UWT) am 4. April
        items = [item("Ronde van Vlaanderen", "1.UWT", "2027-04-04", cats=["ME"]),
                 item("Ronde van Vlaanderen", "1.1", "2027-05-09", cats=["MJ"]),
                 item("Liège-Bastogne-Liège", "1.UWT", "2027-04-25", cats=["ME"]),
                 item("Liège-Bastogne-Liège", "1.1", "2027-05-08")]          # ohne Kategorie: niedrigere Klasse verliert
        rows = {r["id"]: r for r in provisional_rows(items, "men", [], set(), TODAY)}
        self.assertEqual(rows["ronde-van-vlaanderen/2027"]["start_date"], "2027-04-04")
        self.assertEqual(rows["liege-bastogne-liege/2027"]["category"], "1.UWT")

    def test_frauen_eigene_id(self):
        rows = provisional_rows([item("Paris-Roubaix Femmes", "1.WWT", "2027-04-10")], "women", [], set(), TODAY)
        self.assertEqual(rows[0]["id"], "paris-roubaix-femmes/2027/w")


class Sync(unittest.TestCase):
    def test_vorlaeufige_neu_setzen(self):
        db = FakeDb({"competitions": [{"id": "belegt/2027"}]}).install()
        uci_calendar.sync("men", [], TODAY, [item("Belegt", "1.2", "2027-03-03"), item("Neu", "1.2", "2027-03-04")])
        self.assertEqual(db.of("delete", "competitions"), [("delete", "competitions", {"gender": "eq.men", "provisional": "is.true"})])
        (_, _, rows, key), = db.of("upsert", "competitions")
        self.assertEqual(([r["id"] for r in rows], key), (["neu/2027"], "id"))


if __name__ == "__main__":
    unittest.main()
