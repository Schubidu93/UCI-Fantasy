"""Podcast-Hinweise (Prototyp): Namen und Hinweise in Sätzen finden – ohne Netz und ohne Whisper."""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "datasync"))
import podcasts as pc  # noqa: E402

ATHLETES = [
    {"id": "uci-1", "name": "Tadej POGAČAR"},
    {"id": "uci-2", "name": "Jonas VINGEGAARD"},
    {"id": "uci-3", "name": "Dan MARTIN"},
    {"id": "uci-4", "name": "Guillaume MARTIN"},
    {"id": "uci-5", "name": "Mathieu VAN DER POEL"},
    {"id": "uci-6", "name": "Chloe PATRICK"},
    {"id": "uci-7", "name": "Patrick KONRAD"},
]
RACES = [{"id": "giro-d-italia/2027", "name": "Giro d'Italia"},
         {"id": "paris-roubaix/2027", "name": "Paris - Roubaix (2027)"}]


class Hints(unittest.TestCase):
    def setUp(self):
        self.names = pc.Names(ATHLETES, RACES)

    def test_surname(self):
        self.assertEqual(pc.surname("Tadej POGAČAR"), "POGAČAR")
        self.assertEqual(pc.surname("VAN DER POEL Mathieu"), "VAN DER POEL")
        self.assertEqual(pc.surname("Tom Pidcock"), "Pidcock")

    def test_riders_without_accents_and_unique_surnames(self):
        found = {a["id"] for a in self.names.riders("I think Pogacar and van der Poel are flying")}
        self.assertEqual(found, {"uci-1", "uci-5"})
        self.assertEqual(self.names.riders("Martin was strong"), [])            # zwei Martins
        self.assertEqual([a["id"] for a in self.names.riders("Guillaume Martin attacked")], ["uci-4"])
        self.assertEqual(self.names.riders("Patrick pushes so many watts"), [])  # Patrick ist auch Vorname
        self.assertEqual([a["id"] for a in self.names.riders("Chloe Patrick won")], ["uci-6"])

    def test_rider_with_race_counts_without_signal_word(self):
        hits = pc.find_hints([(0, "Van der Poel goes to Roubaix and the Giro."), (3, "Pogacar is great.")],
                             self.names)
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0]["signals"], ["Rennen"])
        self.assertEqual({c["id"] for c in hits[0]["races"]}, {"paris-roubaix/2027", "giro-d-italia/2027"})
        self.assertEqual(pc.signals("the consistency throughout moments that I miss"), [])
        self.assertEqual(pc.signals("he will miss the Tour"), ["fehlt"])

    def test_signals(self):
        self.assertEqual(pc.signals("Vingegaard will ride the Giro"), ["startet"])
        self.assertIn("fehlt", pc.signals("he is skipping Roubaix"))
        self.assertIn("Verletzung", pc.signals("after his crash in Paris-Nice"))
        self.assertEqual(pc.signals("I'll say it was a nice day"), [])

    def test_find_hints_with_race_from_neighbour_sentence(self):
        segs = [(0.0, "Let's talk about the Giro d'Italia."), (5.0, "Vingegaard will ride it this year."),
                (9.0, "Pogacar looked great."), (12.0, "Weather is nice.")]
        hits = pc.find_hints(segs, self.names)
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0]["riders"][0]["id"], "uci-2")
        self.assertEqual([c["id"] for c in hits[0]["races"]], ["giro-d-italia/2027"])
        text = pc.report([("Show", {"title": "Folge 1", "date": "heute"}, hits)])
        self.assertIn("**Jonas VINGEGAARD**", text)
        self.assertIn("### Show: Folge 1", text)
        self.assertIn("0:00:05 (startet · Rennen: Giro d'Italia)", text)

    def test_german(self):
        self.assertEqual(pc.signals("Pogacar fährt die Tour", "de"), ["startet"])
        self.assertIn("fehlt", pc.signals("Vingegaard verzichtet auf den Giro", "de"))
        self.assertIn("Verletzung", pc.signals("nach seinem Schlüsselbeinbruch", "de"))
        self.assertEqual(pc.signals("Dabei war das Ziel noch weit weg", "de"), [])
        hits = pc.find_hints([(0, "Vingegaard ist beim Giro d'Italia dabei.")], self.names, "de")
        self.assertEqual([c["id"] for c in hits[0]["races"]], ["giro-d-italia/2027"])
        self.assertEqual(pc.signals("Er ist beim Giro nicht dabei", "de"), ["fehlt"])

    def test_pick_feed_from_directory(self):
        results = [{"collectionName": "Besenwagen Worldwide", "feedUrl": "https://a"},
                   {"collectionName": "Besenwagen - der Radsport Podcast", "feedUrl": "https://b"}]
        self.assertEqual(pc.pick_feed(results, pc.PODCASTS["besenwagen"]), "https://b")
        with self.assertRaises(RuntimeError):
            pc.pick_feed([{"collectionName": "Anderes", "feedUrl": "https://c"}], pc.PODCASTS["tourfunk"])

    def test_pick_feed_prefers_race_show(self):
        results = [{"collectionName": "Geek Warning", "artistName": "Escape Collective", "feedUrl": "https://g"},
                   {"collectionName": "How the Race was Won", "artistName": "Escape Collective", "feedUrl": "https://r"}]
        self.assertEqual(pc.pick_feed(results, pc.PODCASTS["escape-collective"]), "https://r")

    def test_model_and_workflow_list(self):
        self.assertEqual(pc.model_for("base", "en"), "base.en")
        self.assertEqual(pc.model_for("base", "de"), "base")
        with open(os.path.join(os.path.dirname(__file__), "..", "..", ".github", "workflows", "podcasts.yml")) as f:
            wf = f.read()
        line = next(x for x in wf.splitlines() if x.strip().startswith("podcast: ["))
        self.assertEqual(line.split("[")[1].rstrip("]").replace(" ", "").split(","), list(pc.PODCASTS))

    def test_lookup_tolerates_transcription_errors(self):
        self.assertEqual(self.names.lookup("Tadej Pogacar")["id"], "uci-1")
        self.assertEqual(self.names.lookup("POGACAR Tadej")["id"], "uci-1")
        self.assertEqual(self.names.lookup("Jonas Vingegard")["id"], "uci-2")      # Schreibfehler
        self.assertEqual(self.names.lookup("Vingegaard")["id"], "uci-2")
        self.assertIsNone(self.names.lookup("Remco Evenepoel"))                   # nicht in der Liste
        self.assertIsNone(self.names.lookup("Martin"))
        self.assertEqual(self.names.race_lookup("Giro")["id"], "giro-d-italia/2027")
        self.assertEqual(self.names.race_lookup("Paris-Roubaix")["id"], "paris-roubaix/2027")

    def test_ai_hints_with_fake_model(self):
        segs = [(i * 10.0, "x" * 5000) for i in range(5)]
        self.assertEqual([t for t, _ in pc.chunks(segs)], [0.0, 20.0, 40.0])
        calls = []

        def ask(msgs):
            calls.append(msgs)
            if len(calls) > 1:
                return "kein JSON"
            return json.dumps({"mentions": [
                {"rider": "Jonas Vingegard", "race": "Giro", "status": "startet", "quote": "he rides the Giro",
                 "confidence": "high"},
                {"rider": "Remco Evenepoel", "race": "", "status": "Form", "quote": "flying", "confidence": "low"},
                {"rider": "Tadej Pogacar", "status": "seltsam", "quote": "?"}]})

        items = pc.ai_hints(segs, self.names, "en", "m", "t", ask=ask)
        self.assertEqual(len(calls), 3)
        self.assertIn("English", calls[0][0]["content"])
        self.assertEqual([(i["rider"] or {}).get("id") for i in items], ["uci-2", None, "uci-1"])
        self.assertEqual(items[0]["race"]["id"], "giro-d-italia/2027")
        self.assertEqual(items[2]["status"], "unklar")
        text = pc.report([("Show", {"title": "F", "date": "d"}, [], items)])
        self.assertIn("- 0:00:00 (startet · Giro d'Italia · sicher): „he rides the Giro“", text)
        self.assertIn("_Nicht in unserer Fahrerliste: Remco Evenepoel_", text)
        self.assertIn("#### Wortsuche (Vergleich) – 0 Hinweise", text)

    def test_sentences_join_segments(self):
        self.assertEqual(pc.sentences([(1, "He said"), (2, "he will ride."), (3, "Next")]),
                         [(1, "He said he will ride."), (3, "Next")])


if __name__ == "__main__":
    unittest.main()
