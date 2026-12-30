"""
Künftige Straßenrennen aus dem UCI-Wettkampfverzeichnis (uci-competition.tech.uci.ch).

Die UCI trägt Rennen in DataRide erst kurz vorher ein; im Wettkampfverzeichnis stehen sie schon
Monate früher (Name, Termin, Land, Klasse). Diese Termine werden als „vorläufig“ gespeichert
(races.provisional) und automatisch ersetzt, sobald DataRide das Rennen liefert.

Nur Straße (disciplineCode ROA: kein Cross, keine Bahn, kein MTB) und nur Rennen mit Elite-Wertung
(Kategorie ME bzw. WE); reine Junioren-/U23-Rennen gleichen Namens zählen nicht. WM (CM) und Kontinental-
meisterschaften wie die EM (CC) gelten für Männer und Frauen.

Abrufe sparsam (100 Rennen je Abfrage, Pause dazwischen) und mit ehrlicher Kennung.
"""
import re
import time
from datetime import date

import requests

from dataride import USER_AGENT, competition_id

API = "https://uci-competition.tech.uci.ch/api/competitions"
PAUSE = 1.0

# Elite-Rennen, die auch DataRide führt (ohne U23, Nationencup, Junioren, nationale Meisterschaften)
CLASSES = {"1.UWT", "2.UWT", "1.WWT", "2.WWT", "1.Pro", "2.Pro", "1.1", "2.1", "1.2", "2.2", "CC", "CM"}
# Rangfolge der Klassen (höher zuerst), falls zwei Rennen eines Jahres dieselbe ID bekämen
RANK = ["CM", "1.UWT", "2.UWT", "1.WWT", "2.WWT", "CC", "1.Pro", "2.Pro", "1.1", "2.1", "1.2", "2.2"]
WOMEN_WORDS = re.compile(r"women|woman|femen|f[eé]minin|femmes|donne|dames|ladies|vrouwen|frauen|\bwe\b", re.I)


def fetch(date_from):
    """Alle Straßenrennen ab date_from (Liste der Einträge des Verzeichnisses)."""
    s = requests.Session()
    s.headers["User-Agent"] = USER_AGENT
    items, offset = [], 0
    while True:
        r = s.get(API, params={"disciplineCode": "ROA", "dateFrom": date_from.isoformat(), "sortBy": "startDate",
                               "sortOrder": "asc", "limit": 100, "offset": offset}, timeout=60)
        r.raise_for_status()
        d = r.json()
        items += d.get("items") or []
        offset += 100
        if offset >= (d.get("count") or 0) or not d.get("items"):
            break
        time.sleep(PAUSE)
    # Meisterschaften (WM, EM …): Einzelrennen mit eigenem Datum je Wertung stehen nur in der Detailansicht
    for it in items:
        if it.get("classCode") in ("CC", "CM") and it.get("id"):
            time.sleep(PAUSE)
            r = s.get(f"{API}/{it['id']}", timeout=60)
            if r.ok:
                it["races"] = r.json().get("races") or []
    return items


def gender_dates(item, gender):
    """Termin einer Wertung: bei Meisterschaften nur die Tage ihrer Elite-Rennen (inkl. Mixed-Staffel), sonst das
    ganze Rennen. Solange die UCI allen Einzelrennen nur den ersten Tag einträgt (Platzhalter), gilt das ganze Rennen."""
    start, end = item["startDate"], item.get("endDate") or item["startDate"]
    races = item.get("races") or []
    if len({r.get("startDate") for r in races}) <= 1:
        return start, end
    cat = {"men": "ME", "women": "WE"}[gender]
    days = [d for r in races if r.get("categoryCode") in (cat, "XE")
            for d in (r.get("startDate"), r.get("endDate") or r.get("startDate")) if d]
    return (min(days), max(days)) if days else (start, end)


def genders(item):
    """Wertungen eines Rennens: aus den Kategorien, sonst aus Klasse bzw. Name."""
    cats = set(item.get("categoryCodes") or [])
    g = [x for x, c in (("men", "ME"), ("women", "WE")) if c in cats]
    if g or cats:   # nur Junioren/U23 (MJ, MU …): keine Elite-Wertung – sonst überschreibt z. B. die Junioren-Ronde die echte
        return g
    cls = item.get("classCode")
    if cls in ("CC", "CM"):
        return ["men", "women"]
    if cls in ("1.WWT", "2.WWT") or WOMEN_WORDS.search(item.get("name") or ""):
        return ["women"]
    return ["men"]


def provisional_rows(items, gender, dataride_cal, taken_slugs, today):
    """Kalenderzeilen für eine Wertung – ohne Rennen, die DataRide schon liefert
    (gleiche Klasse, Start höchstens 3 Tage auseinander) und ohne belegte Rennen-IDs."""
    known = [(c["category"], date.fromisoformat(c["start_date"])) for c in dataride_cal]
    rows = {}
    for it in items:
        if it.get("classCode") not in CLASSES or gender not in genders(it) or not it.get("startDate"):
            continue
        start = date.fromisoformat(it["startDate"])
        if start <= today:
            continue
        if any(cls == it["classCode"] and abs((d - start).days) <= 3 for cls, d in known):
            continue
        slug = competition_id(it["name"], start.year, gender)
        if slug in taken_slugs:
            continue
        if slug in rows and RANK.index(rows[slug]["category"]) <= RANK.index(it["classCode"]):
            continue   # gleicher Name im selben Jahr: das höher eingestufte Rennen behalten
        first, last = gender_dates(it, gender)
        rows[slug] = {"id": slug, "name": it["name"].strip(), "gender": gender, "category": it["classCode"],
                      "country": it.get("countryCode"), "start_date": first,
                      "end_date": last, "season": it.get("seasonYear"),
                      "provisional": True}
    return list(rows.values())


def sync(gender, dataride_cal, today, items):
    """Vorläufige Kalendereinträge einer Wertung neu setzen."""
    import db
    taken = {r["id"] for r in db.select("competitions", {"select": "id", "gender": f"eq.{gender}",
                                                         "provisional": "is.false",
                                                         "start_date": f"gte.{today.year}-01-01",
                                                         "limit": 5000})}
    rows = provisional_rows(items, gender, dataride_cal, taken, today)
    db.delete("competitions", {"gender": f"eq.{gender}", "provisional": "is.true"})
    if rows:
        db.upsert("competitions", rows, "id")
    print(f"  {len(rows)} künftige Rennen aus dem UCI-Wettkampfverzeichnis (vorläufig)")
