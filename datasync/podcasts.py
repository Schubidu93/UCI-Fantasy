"""Prototyp: Radsport-Podcasts abschreiben und Hinweise auf Starts finden (kostenlos, nur lesen).

Ablauf:
1. Neueste Folge(n) aus dem RSS-Feed laden (z. B. Lanterne Rouge).
2. Abschrift mit Whisper (faster-whisper, läuft auf dem GitHub-Rechner, kostenlos).
3. Sätze suchen, in denen ein Fahrer aus unserer Liste und ein Hinweis vorkommen
   („will ride“, „skipping“, „crash“ …) – optional mit Rennen aus unserem Kalender.
4. Zusätzlich liest eine KI (GitHub Models, kostenlos mit Tageslimit) die Abschrift und listet Fahrer, Rennen,
   Status (startet/fehlt/Ziel/Verletzung/Form) mit Zitat; Namen werden auf unsere Fahrer- und Rennliste abgebildet.
5. Bericht als Markdown (Zusammenfassung des Laufs) und Abschrift als Datei.

Schreibt nichts in die Datenbank. Die Datenbank wird nur gelesen, um Fahrer- und Rennnamen zu kennen.
"""
import os
import re
import difflib
import json
import sys
import time
import unicodedata
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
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
                          "match": "escape", "prefer": ["how the race was won", "spin cycle", "placeholder"]},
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
    """Passender Eintrag aus dem Verzeichnis; bei mehreren Sendungen eines Anbieters die bevorzugte."""
    for want in p.get("prefer", []):
        for r in results:
            if r.get("feedUrl") and want in r.get("collectionName", "").lower():
                return r["feedUrl"]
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


def _date(text):
    try:
        return parsedate_to_datetime(text).date()
    except (TypeError, ValueError):
        return None


def episodes(url, n, max_age=None):
    r = requests.get(url, headers={"User-Agent": UA}, timeout=60)
    r.raise_for_status()
    out = []
    for item in ET.fromstring(r.content).iter("item"):
        enc = item.find("enclosure")
        if enc is None or not enc.get("url"):
            continue
        when = _date(item.findtext("pubDate"))
        if max_age and when and (date.today() - when).days > max_age:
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
                "march", "april", "money", "major", "great", "small", "short", "storm", "stage", "giro", "double",
                "single", "little", "baker", "summer", "winter"}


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

    def lookup(self, name):
        """Fahrer zu einem Namen, wie ihn die KI nennt – auch bei kleinen Schreibfehlern der Abschrift."""
        t = norm(name)
        if t in self.full:
            return self.full[t]
        if t in self.surname:
            return self.surname[t]
        flipped = " ".join(t.split()[1:] + t.split()[:1])          # „Tadej Pogacar“ ↔ „Pogacar Tadej“
        if flipped in self.full:
            return self.full[flipped]
        close = difflib.get_close_matches(t, list(self.full), n=1, cutoff=0.85) \
            or difflib.get_close_matches(flipped, list(self.full), n=1, cutoff=0.85)
        if close:
            return self.full[close[0]]
        close = difflib.get_close_matches(t.split()[-1] if t else "", list(self.surname), n=1, cutoff=0.88)
        return self.surname[close[0]] if close else None

    def race_lookup(self, text):
        found = self.races_in(text or "")
        if found:
            return found[0]
        close = difflib.get_close_matches(norm(text), list(self.races), n=1, cutoff=0.8)
        return self.races[close[0]] if close else None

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


# ---- KI-Auswertung (GitHub Models, kostenlos mit Tageslimit) ------------------------------------------

LLM_URL = "https://models.github.ai/inference/chat/completions"
STATUS = ["startet", "fehlt", "Ziel", "Verletzung", "Form", "unklar"]
PROMPT = """You read a transcript chunk of a professional road cycling podcast ({lang}). The transcript comes from
speech recognition, so rider names may be misspelled - write them as the real rider's full name if you recognise it.
Extract every statement about whether a rider will or will not race a specific race or season goal, and about
injuries, illness or form that affect upcoming races. Ignore pure race history unless it says something about
upcoming plans. Answer only with JSON: {{"mentions": [{{"rider": "full name", "race": "race name or empty",
"status": one of {status}, "quote": "short original quote (max 25 words)", "confidence": "high"|"medium"|"low"}}]}}.
"status": startet = will race it, fehlt = will not race it, Ziel = main goal / leader there, Verletzung = injury or
illness, Form = notable good or bad form, unklar = rumour or open. Empty list if nothing relevant."""


def chunks(segments, max_chars=14000):
    """Abschrift in Stücke teilen, die ins Eingabelimit passen (gratis: ca. 8000 Tokens je Anfrage)."""
    out, buf, start = [], [], None
    for t, text in segments:
        if buf and sum(len(x) for x in buf) + len(text) > max_chars:
            out.append((start, " ".join(buf)))
            buf, start = [], None
        start = t if start is None else start
        buf.append(text)
    if buf:
        out.append((start, " ".join(buf)))
    return out


def chat(messages, model, token, tries=6):
    """Eine Anfrage an GitHub Models; bei Ratenlimit (429) warten und erneut versuchen."""
    for k in range(tries):
        r = requests.post(LLM_URL, timeout=180, headers={"Authorization": f"Bearer {token}", "User-Agent": UA,
                                                         "Content-Type": "application/json"},
                          json={"model": model, "messages": messages, "temperature": 0,
                                "response_format": {"type": "json_object"}})
        if r.status_code == 429 or r.status_code >= 500:
            wait = int(r.headers.get("retry-after") or 0) or 20 * (k + 1)
            print(f"GitHub Models: {r.status_code}, warte {min(wait, 120)} s", flush=True)
            time.sleep(min(wait, 120))
            continue
        try:
            if not r.ok:
                raise ValueError
            return r.json()["choices"][0]["message"]["content"]
        except (ValueError, KeyError, IndexError):
            raise RuntimeError(f"GitHub Models: {r.status_code} {r.headers.get('content-type')} {r.text[:300]!r}")
    raise RuntimeError("GitHub Models: Ratenlimit – später erneut versuchen")


def parse_mentions(text):
    try:
        data = json.loads(text)
    except (TypeError, ValueError):
        m = re.search(r"\{.*\}", text or "", re.S)
        data = json.loads(m.group(0)) if m else {}
    items = data.get("mentions", []) if isinstance(data, dict) else []
    return [x for x in items if isinstance(x, dict) and x.get("rider")]


def ai_hints(segments, names, lang, model, token, ask=None):
    """KI liest die Abschrift stückweise; Namen und Rennen werden auf unsere Listen abgebildet."""
    ask = ask or (lambda msgs: chat(msgs, model, token))
    system = PROMPT.format(lang="German" if lang == "de" else "English", status=STATUS)
    out = []
    for start, text in chunks(segments):
        for m in parse_mentions(ask([{"role": "system", "content": system}, {"role": "user", "content": text}])):
            rider = names.lookup(m["rider"])
            out.append({"time": start, "name": m["rider"], "rider": rider,
                        "race": names.race_lookup(m.get("race")) if m.get("race") else None,
                        "race_text": m.get("race") or "", "status": m.get("status") if m.get("status") in STATUS
                        else "unklar", "quote": m.get("quote") or "", "confidence": m.get("confidence") or ""})
    return out


def mmss(sec):
    sec = int(sec or 0)
    return f"{sec // 3600}:{sec % 3600 // 60:02d}:{sec % 60:02d}"


CONF = {"high": "sicher", "medium": "eher sicher", "low": "unsicher"}


def ai_report(items):
    lines = [f"#### KI-Auswertung – {len(items)} Hinweise", ""]
    known = [i for i in items if i["rider"]]
    per_rider = defaultdict(list)
    for i in known:
        per_rider[i["rider"]["name"]].append(i)
    for name in sorted(per_rider, key=lambda n: -len(per_rider[n])):
        lines.append(f"**{name}**")
        for i in per_rider[name]:
            race = i["race"]["name"] if i["race"] else i["race_text"]
            tag = " · ".join(x for x in [i["status"], race, CONF.get(i["confidence"], "")] if x)
            lines.append(f"- {mmss(i['time'])} ({tag}): „{i['quote']}“")
        lines.append("")
    unknown = sorted({i["name"] for i in items if not i["rider"]})
    if unknown:
        lines += [f"_Nicht in unserer Fahrerliste: {', '.join(unknown)}_", ""]
    return lines


def report(results):
    lines = []
    for show, ep, hits, *ai in results:
        lines += [f"### {show}: {ep['title']}", f"_{ep['date']}_", ""]
        if ai and ai[0] is not None:
            lines += ai_report(ai[0])
        lines += [f"#### Wortsuche (Vergleich) – {len(hits)} Hinweise", ""]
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
    model = model_for(os.environ.get("WHISPER_MODEL", "small"), p["lang"])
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
    eps = episodes(url, n, int(os.environ.get("MAX_AGE_DAYS", "60")))
    if not eps:
        results.append((p["name"], {"title": "keine neue Folge in den letzten 60 Tagen", "date": ""}, [], None))
    for k, ep in enumerate(eps):
        print(f"{p['name']}: {ep['title']} – Abschrift ({model}) …", flush=True)
        segs = transcribe(ep["audio"], model, hint, os.path.join(out_dir, f"folge{k}.mp3"), p["lang"])
        with open(os.path.join(out_dir, f"abschrift-{key}-{k}.txt"), "w") as f:
            f.write(f"{p['name']}: {ep['title']} ({ep['date']})\n\n")
            f.writelines(f"[{mmss(t)}] {s}\n" for t, s in segs)
        ai = None
        token = os.environ.get("GITHUB_TOKEN")
        if token:
            try:
                ai = ai_hints(segs, names, p["lang"], os.environ.get("LLM_MODEL", "openai/gpt-4.1-mini"), token)
            except Exception as e:  # KI ist eine Zugabe – die Wortsuche läuft trotzdem
                print(f"KI-Auswertung fehlgeschlagen: {e}", flush=True)
        results.append((p["name"], ep, find_hints(segs, names, p["lang"]), ai))
    text = report(results)
    with open(os.path.join(out_dir, f"hinweise-{key}.md"), "w") as f:
        f.write(text)
    print(text)


if __name__ == "__main__":
    sys.exit(main())
