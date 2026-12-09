"""Prototyp: Radsport-Podcasts abschreiben und Hinweise auf Starts finden (kostenlos, nur lesen).

Ablauf:
1. Neueste Folge(n) aus dem RSS-Feed laden (z. B. Lanterne Rouge).
2. Abschrift mit Whisper (faster-whisper, läuft auf dem GitHub-Rechner, kostenlos).
3. Sätze suchen, in denen ein Fahrer aus unserer Liste und ein Hinweis vorkommen
   („will ride“, „skipping“, „crash“ …) – optional mit Rennen aus unserem Kalender.
4. Bericht als Markdown (Zusammenfassung des Laufs) und Abschrift als Datei.

Schreibt nichts in die Datenbank. Die Datenbank wird nur gelesen, um Fahrer- und Rennnamen zu kennen.
"""
import os
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import date, timedelta

import requests

UA = "UCI-Fantasy-Podcast-Prototyp/0.1 (privates Fantasy-Spiel)"
# Podcasts: Feed direkt oder über das öffentliche Apple-Podcast-Verzeichnis (ID bzw. Suche + Namensteil)
PODCASTS = {
    "lanterne-rouge": {"name": "Lanterne Rouge", "lang": "en",
                       "feed": "https://feeds.acast.com/public/shows/6565736dd2e37200126fbf93"},
    "cycling-podcast": {"name": "The Cycling Podcast", "lang": "en", "apple": 665713706},
    "fantasy-cycling": {"name": "The Fantasy Cycling Podcast", "lang": "en", "apple": 1732696958},
    "cyclingdane": {"name": "thecyclingdane", "lang": "en", "apple": 1515044036},
    "escape-collective": {"name": "Escape Collective", "lang": "en", "search": "Escape Collective",
                          "match": "escape collective"},
    "tourfunk": {"name": "Sportschau Tourfunk", "lang": "de", "search": "Sportschau Tourfunk", "match": "tourfunk"},
    "besenwagen": {"name": "Besenwagen", "lang": "de", "search": "Besenwagen Radsport Podcast",
                   "match": "besenwagen", "exclude": "worldwide"},
}

# Hinweise, nach Bedeutung gruppiert – je Sprache des Podcasts
SIGNALS = {"en": {
    "startet": [r"\bwill (?:be )?rid(?:e|ing)\b", r"\b(?:is|are|'s) riding\b", r"\bon the start ?list\b",
                r"\bline(?:s)? up\b", r"\bdebut\b", r"\bset to (?:ride|race|start)\b", r"\bconfirmed\b",
                r"\bheading to\b", r"\breturn(?:s|ing)? (?:at|to|in)\b", r"\bcomeback\b"],
    "Ziel": [r"\btarget(?:s|ing|ed)?\b", r"\bfocus(?:es|ing|ed)? on\b", r"\bpeak(?:s|ing)? for\b",
             r"\bgoal\b", r"\bleader\b", r"\bfavou?rite\b"],
    "fehlt": [r"\bskip(?:s|ping|ped)?\b", r"\b(?:will|to|would) miss\b", r"\bmiss(?:es|ing|ed)? (?:out|the (?:race|tour|giro|vuelta|classics|start))\b", r"\bwon'?t (?:ride|race|start)\b",
              r"\bnot (?:riding|racing|starting)\b", r"\bpull(?:s|ed)? out\b", r"\bwithdr[ae]w", r"\bdnf\b",
              r"\babandon"],
    "Verletzung": [r"\binjur", r"\bcrash(?:ed|es)?\b", r"\bbroke(?:n)?\b", r"\bfracture", r"\bsurgery\b",
                   r"\bill(?:ness)?\b", r"\bsick\b", r"\bcovid\b", r"\bconcussion\b"],
}, "de": {
    "startet": [r"\bf(?:ä|ae)hrt\b", r"\bstartet\b", r"\bam start\b", r"\b(?:ist|sind|wäre|wird) (?:(?!nicht\b|kein)[\w'’]+ ){0,5}dabei\b", r"\bdebüt",
                r"\bcomeback\b", r"\bkehrt .{0,40}zurück\b", r"\bgemeldet\b", r"\bbestätigt\b"],
    "Ziel": [r"\b(?:sein|ihr|großes|klares) ziel\b", r"\bkapitän\b", r"\bfavorit", r"\bkonzentriert sich\b", r"\bfokus\b",
             r"\bsaisonhöhepunkt\b", r"\bleader\b"],
    "fehlt": [r"\bverzicht", r"\bfehlt\b", r"\bnicht dabei\b", r"\bauslass", r"\blässt .{0,30} aus\b",
              r"\bnicht (?:am start|starten)\b", r"\babgesagt\b", r"\baufgegeben\b", r"\baufgabe\b"],
    "Verletzung": [r"\bverletz", r"\bsturz\b", r"\bgestürzt\b", r"\bgebrochen\b", r"(?:bein|arm|hand|hüft|wirbel|rippen|knochen)bruch\b",
                   r"\boperation\b", r"\boperiert\b", r"\bkrank", r"\bgehirnerschütterung\b"],
}}
SIGNAL_RES = {lang: {k: [re.compile(p, re.I) for p in v] for k, v in groups.items()}
              for lang, groups in SIGNALS.items()}


def norm(s):
    """Kleinbuchstaben ohne Akzente, nur Buchstaben und Leerzeichen."""
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z]+", " ", s).strip()


def surname(name):
    """Nachname aus „Tadej POGAČAR“ bzw. „POGAČAR Tadej“ (Großbuchstaben) – sonst letztes Wort."""
    words = (name or "").split()
    upper = [w for w in words if len(w) > 1 and w.isupper()]
    return " ".join(upper) if upper else (words[-1] if words else "")


# ---- Feed und Abschrift ----------------------------------------------------------------------------

def feed_url(p):
    """Feed-Adresse: direkt angegeben oder aus dem Apple-Podcast-Verzeichnis (öffentliche Suche)."""
    if p.get("feed"):
        return p["feed"]
    if p.get("apple"):
        params = {"id": p["apple"], "entity": "podcast"}
        url = "https://itunes.apple.com/lookup"
    else:
        params = {"term": p["search"], "media": "podcast", "limit": 25}
        url = "https://itunes.apple.com/search"
    r = requests.get(url, params=params, headers={"User-Agent": UA}, timeout=30)
    r.raise_for_status()
    return pick_feed(r.json().get("results", []), p)


def pick_feed(results, p):
    for r in results:
        text = f"{r.get('collectionName', '')} {r.get('artistName', '')}".lower()
        if not r.get("feedUrl"):
            continue
        if p.get("match") and p["match"] not in text:
            continue
        if p.get("exclude") and p["exclude"] in text:
            continue
        return r["feedUrl"]
    raise RuntimeError(f"Kein Feed gefunden für {p['name']}")


def episodes(url, n):
    r = requests.get(url, headers={"User-Agent": UA}, timeout=60)
    r.raise_for_status()
    out = []
    for item in ET.fromstring(r.content).iter("item"):
        enc = item.find("enclosure")
        if enc is None or not enc.get("url"):
            continue
        out.append({"title": (item.findtext("title") or "").strip(),
                    "date": (item.findtext("pubDate") or "").strip(),
                    "audio": enc.get("url")})
        if len(out) >= n:
            break
    return out


def transcribe(audio_url, model_name, hint, path, lang="en"):
    from faster_whisper import WhisperModel  # nur hier nötig – die Tests kommen ohne aus

    with requests.get(audio_url, headers={"User-Agent": UA}, stream=True, timeout=120) as r:
        r.raise_for_status()
        with open(path, "wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)
    # Audio selbst mit ffmpeg umwandeln (16 kHz mono) – faster-whispers eigener Decoder hängt an der av-Version
    import subprocess
    import numpy as np
    raw = subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-i", path, "-f", "s16le", "-ac", "1",
                          "-ar", "16000", "-"], check=True, capture_output=True).stdout
    audio = np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0
    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    segments, _ = model.transcribe(audio, language=lang, vad_filter=True, initial_prompt=hint)
    return [(s.start, s.text.strip()) for s in segments]


# ---- Auswertung ------------------------------------------------------------------------------------

# Kurzformen, wie sie in Podcasts fallen → Teil des offiziellen Rennnamens
RACE_ALIASES = {"giro": "giro d italia", "vuelta": "vuelta", "tour de france": "tour de france",
                "roubaix": "roubaix", "flanders": "ronde van vlaanderen", "ronde": "ronde van vlaanderen",
                "flandern": "ronde van vlaanderen", "sanremo": "sanremo", "san remo": "sanremo",
                "lombardia": "lombardia", "lombardei": "lombardia", "liege": "liege", "luttich": "liege",
                "strade bianche": "strade bianche", "amstel": "amstel", "fleche": "fleche wallonne",
                "dauphine": "dauphine", "romandie": "romandie", "catalunya": "catalunya", "tirreno": "tirreno",
                "paris nice": "paris nice", "suisse": "suisse", "worlds": "world championships",
                "wm": "world championships", "weltmeisterschaft": "world championships"}
# Nachnamen, die auch gewöhnliche Wörter sind, nie allein als Fahrer werten
COMMON_WORDS = {"young", "power", "strong", "world", "price", "story", "black", "brown", "green", "white",
                "march", "april", "money", "major", "great", "small", "short", "storm", "stage", "giro"}


class Names:
    """Findet Fahrer (voller Name oder eindeutiger Nachname) und Rennen in einem Satz."""

    def __init__(self, athletes, races):
        by_surname = defaultdict(list)
        first_names = set()
        self.full = {}
        for a in athletes:
            self.full[norm(a["name"])] = a
            sn = norm(surname(a["name"]))
            first_names.update(set(norm(a["name"]).split()) - set(sn.split()))
            if len(sn) >= 5:
                by_surname[sn].append(a)
        # Nachname allein nur, wenn er eindeutig ist (sonst „Martin“, „Thomas“ …) und kein Vorname
        # oder gewöhnliches Wort (sonst wird aus „Patrick“ die Fahrerin Chloe Patrick)
        self.surname = {k: v[0] for k, v in by_surname.items()
                        if len(v) == 1 and k not in first_names and k not in COMMON_WORDS}
        self.races = {}
        for c in races:
            key = norm(re.sub(r"\(.*?\)|\d{4}", "", c["name"]))
            if len(key) >= 4:
                self.races.setdefault(key, c)
        for alias, part in RACE_ALIASES.items():
            race = next((c for k, c in self.races.items() if part in k), None)
            if race:
                self.races.setdefault(alias, race)

    @staticmethod
    def _has(text, key):
        return re.search(rf"\b{re.escape(key)}\b", text) is not None

    def riders(self, text):
        t = norm(text)
        found = {a["id"]: a for k, a in self.full.items() if self._has(t, k)}
        found.update({a["id"]: a for k, a in self.surname.items() if self._has(t, k)})
        return list(found.values())

    def races_in(self, text):
        t = norm(text)
        return list({c["id"]: c for k, c in self.races.items() if self._has(t, k)}.values())


def signals(text, lang="en"):
    return [k for k, res in SIGNAL_RES[lang].items() if any(r.search(text) for r in res)]


def sentences(segments):
    """Fügt Whisper-Stücke zu Sätzen zusammen (mit Startzeit)."""
    out, buf, start = [], "", None
    for t, text in segments:
        if start is None:
            start = t
        buf = f"{buf} {text}".strip()
        if re.search(r"[.!?]$", buf) or len(buf) > 400:
            out.append((start, buf))
            buf, start = "", None
    if buf:
        out.append((start or 0, buf))
    return out


def find_hints(segments, names, lang="en"):
    """Sätze mit Fahrer und Hinweiswort oder Rennen (Fahrer + Rennen im selben Satz deutet oft auf einen Start).
    Für Rennen zählen bei Hinweiswörtern auch der Satz davor und danach."""
    sents = sentences(segments)
    hits = []
    for i, (t, s) in enumerate(sents):
        riders = names.riders(s)
        if not riders:
            continue
        sig = signals(s, lang)
        if not sig:
            races = names.races_in(s)
            if races:
                hits.append({"time": t, "text": s, "signals": ["Rennen"], "riders": riders, "races": races})
            continue
        around = " ".join(x for _, x in sents[max(0, i - 1):i + 2])
        hits.append({"time": t, "text": s, "signals": sig, "riders": riders, "races": names.races_in(around)})
    return hits


def mmss(sec):
    sec = int(sec or 0)
    return f"{sec // 3600}:{sec % 3600 // 60:02d}:{sec % 60:02d}"


def report(results):
    lines = []
    for show, ep, hits in results:
        lines += [f"### {show}: {ep['title']}", f"_{ep['date']}_ – {len(hits)} Hinweise", ""]
        per_rider = defaultdict(list)
        for h in hits:
            for a in h["riders"]:
                per_rider[a["name"]].append(h)
        for name in sorted(per_rider, key=lambda n: -len(per_rider[n])):
            lines.append(f"**{name}**")
            for h in per_rider[name]:
                races = ", ".join(sorted({c["name"] for c in h["races"]}))
                tag = " · ".join(h["signals"]) + (f" · Rennen: {races}" if races else "")
                lines.append(f"- {mmss(h['time'])} ({tag}): „{h['text']}“")
            lines.append("")
    return "\n".join(lines)


# ---- Hauptprogramm ---------------------------------------------------------------------------------

def _page(db, table, params, size=1000):
    out, off = [], 0
    while True:
        rows = db.select(table, {**params, "limit": size, "offset": off})
        out += rows
        if len(rows) < size:
            return out
        off += size


def model_for(size, lang):
    """Englisch: schnellere reine Englisch-Modelle (base.en); Deutsch: mehrsprachiges Modell."""
    return f"{size}.en" if lang == "en" and size in ("tiny", "base", "small", "medium") else size


def main():
    import db

    key = os.environ["PODCAST"]
    p = PODCASTS[key]
    n = int(os.environ.get("EPISODES", "1"))
    model = model_for(os.environ.get("WHISPER_MODEL", "base"), p["lang"])
    out_dir = os.environ.get("OUT_DIR", ".")
    athletes = _page(db, "athletes", {"select": "id,name,pool_rank", "order": "pool_rank.asc.nullslast,id"})
    today = date.today()
    races = _page(db, "competitions", {"select": "id,name,start_date",
                                       "start_date": f"gte.{today - timedelta(days=30)}", "order": "start_date"})
    names = Names(athletes, races)
    # Bekannte Nachnamen helfen Whisper bei der Schreibweise (Anfangstext ist kurz begrenzt)
    intro = "Radsport-Podcast. Fahrer: " if p["lang"] == "de" else "Cycling podcast. Riders: "
    hint = intro + ", ".join(surname(a["name"]).title() for a in athletes[:60]) + "."

    url = feed_url(p)
    print(f"{p['name']}: Feed {url}", flush=True)
    results = []
    for k, ep in enumerate(episodes(url, n)):
        print(f"{p['name']}: {ep['title']} – Abschrift ({model}) …", flush=True)
        segs = transcribe(ep["audio"], model, hint, os.path.join(out_dir, f"folge{k}.mp3"), p["lang"])
        with open(os.path.join(out_dir, f"abschrift-{key}-{k}.txt"), "w") as f:
            f.write(f"{p['name']}: {ep['title']} ({ep['date']})\n\n")
            f.writelines(f"[{mmss(t)}] {s}\n" for t, s in segs)
        results.append((p["name"], ep, find_hints(segs, names, p["lang"])))
    text = report(results)
    with open(os.path.join(out_dir, f"hinweise-{key}.md"), "w") as f:
        f.write(text)
    print(text)


if __name__ == "__main__":
    sys.exit(main())
