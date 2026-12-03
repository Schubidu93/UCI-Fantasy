"""
Vorhersage (Prototyp): erwartete UCI-Punkte und erwartete Platzierungen für kommende WorldTour-Rennen.

Nur eigene Daten (UCI DataRide), keine weiteren Quellen:

1. Etappentyp aus dem Ergebnis ablesen (statt Streckenprofil):
   Zeitfahren (Zeiten mit Zehnteln/Prolog), Massensprint (großes Feld zeitgleich), kleine Gruppe (Top 10 innerhalb
   von 30 s) oder schwer (große Abstände: Bergankunft, Kopfsteinpflaster, Ausreißer). Gesamt-, Punkte- und Bergwertung
   sind eigene Typen.
2. Stärke je Fahrer und Typ: gewichtete Platzierungen (Top 30) in allen WorldTour-Wertungen dieses Typs,
   jüngere Rennen zählen mehr (Halbwertszeit 1 Jahr), wenige Starts werden zur Mitte gezogen.
3. Startwahrscheinlichkeit ohne Startliste: im Vorjahr dabei → hoch; sonst nach Anzahl WorldTour-Starts,
   so skaliert, dass die erwartete Feldgröße der des Vorjahres entspricht.
4. Rennen = Vorjahresausgabe als Vorlage (gleiche Etappentypen, gleiche Punktetabellen) – bis Streckenprofile
   der neuen Ausgabe vorliegen. Viele Durchläufe (Monte Carlo): Starter auslosen, je Wertung Reihenfolge
   nach Stärke + Zufall, Punkte laut Vorlage → Mittelwerte = erwartete Punkte, erwarteter Gesamtrang.
5. Rückblick (Backtest): Rennen 2026 mit Daten nur bis zum Starttag vorhersagen und mit dem echten Ergebnis vergleichen.

Aufruf: python forecast.py  (liest nur; Bericht als Markdown nach stdout bzw. FORECAST_OUT)
Umgebung: SIMS (Durchläufe je Rennen, Standard 400), GENDERS (men,women)
"""
import math
import os
import random
import re
import zlib
from collections import defaultdict
from datetime import date

WT = {"men": ("1.UWT", "2.UWT"), "women": ("1.WWT", "2.WWT")}
TYPES = ("sprint", "hilly", "hard", "tt", "gc", "points", "kom")
TYPE_LABEL = {"sprint": "Massensprint", "hilly": "kleine Gruppe", "hard": "schwer", "tt": "Zeitfahren",
              "gc": "Gesamtwertung", "points": "Punktewertung", "kom": "Bergwertung"}
HALF_LIFE = 365          # Tage
SHRINK = 2.0             # so viele „leere“ Starts zieht jede Stärke zur Mitte
ALPHA = float(os.environ.get("FORECAST_ALPHA", "15"))    # wie stark die Stärke gegenüber dem Zufall zählt
BLEND = float(os.environ.get("FORECAST_BLEND", "0.6"))    # Anteil der Gesamtstärke (alle Typen) an der Typ-Stärke
P_REPEAT = 0.75          # Startwahrscheinlichkeit, wenn im Vorjahr dabei


# ---- 1. Etappentyp aus dem Ergebnis ------------------------------------------------------------

def gap_seconds(text):
    """'+1:12' → 72, '+45' → 45, '+0' / '' / None → 0; absolute Zeit (Sieger) → 0."""
    t = (text or "").strip().lstrip("+").strip()
    if not text or not (text or "").strip().startswith("+"):
        return 0
    if not t:
        return 0
    try:
        parts = [float(p) for p in t.split(":")]
    except ValueError:
        return 0
    s = 0.0
    for p in parts:
        s = s * 60 + p
    return s


def classify_stage(stage_name, rows):
    """rows: Ergebnisliste der Etappe (sortiert), je {'rank', 'result'}. Liefert sprint/hilly/hard/tt."""
    ranked = [r for r in rows if r.get("rank")]
    ranked.sort(key=lambda r: r["rank"])
    if not ranked:
        return None
    name = (stage_name or "").lower()
    winner = (ranked[0].get("result") or "")
    if "prolog" in name or "time trial" in name or re.search(r"\d\.\d", winner):
        return "tt"
    gaps = [gap_seconds(r.get("result")) for r in ranked[:30]]
    same = sum(1 for g in gaps if g <= 1)
    if same >= 15:
        return "sprint"
    g10 = gaps[9] if len(gaps) >= 10 else gaps[-1]
    return "hilly" if g10 <= 30 else "hard"


def event_kind(event_name, stage_type, one_day):
    """Welche Stärke entscheidet über diese Wertung? None = nicht vorhersagen (Nachwuchs, Mannschaft)."""
    e = (event_name or "").lower()
    if one_day:
        return stage_type
    if "youth" in e or "team" in e:
        return None
    if "points" in e:
        return "points"
    if "mountain" in e:
        return "kom"
    if e == "stage classification":
        return stage_type
    if "general" in e:
        return "gc"
    return None


# ---- Daten laden ---------------------------------------------------------------------------------

def _page(db, table, params, size=1000):
    out, off = [], 0
    while True:
        rows = db.select(table, {**params, "limit": size, "offset": off})
        out += rows
        if len(rows) < size:
            return out
        off += size


def load(db, gender):
    comps = _page(db, "competitions", {"select": "id,name,category,start_date,end_date,provisional",
                                       "gender": f"eq.{gender}", "category": f"in.({','.join(WT[gender])})",
                                       "start_date": "gte.2025-01-01", "order": "start_date,id"})
    ids = [c["id"] for c in comps]
    events = []
    for i in range(0, len(ids), 40):
        part = ",".join('"%s"' % x for x in ids[i:i + 40])
        events += _page(db, "race_events", {"select": "id,competition_id,stage_name,stage_no,event_name,event_date",
                                            "competition_id": f"in.({part})", "order": "id"})
    rows = []
    evids = [e["id"] for e in events]
    for i in range(0, len(evids), 60):
        part = ",".join(str(x) for x in evids[i:i + 60])
        rows += _page(db, "event_results", {"select": "event_id,rank,athlete_id,result,points",
                                            "event_id": f"in.({part})", "order": "event_id,sort_order"})
    athletes = _page(db, "athletes", {"select": "id,name", "gender": f"eq.{gender}", "order": "id"})
    return comps, events, rows, athletes


# ---- Aufbereitung ----------------------------------------------------------------------------------

class Data:
    """Rennen mit Wertungen; je Wertung Typ, Datum, Ergebnisliste und Punktetabelle."""

    def __init__(self, comps, events, rows, athletes):
        self.comps = {c["id"]: c for c in comps}
        self.names = {a["id"]: a["name"] for a in athletes}
        by_event = defaultdict(list)
        for r in rows:
            by_event[r["event_id"]].append(r)
        stage_races = {e["competition_id"] for e in events if (e["event_name"] or "").lower() == "stage classification"}
        self.races = defaultdict(list)           # competition → Wertungen in Reihenfolge
        for e in sorted(events, key=lambda e: (e["competition_id"], e.get("stage_no") or 0, e["id"])):
            comp, res = e["competition_id"], by_event[e["id"]]
            one_day = comp not in stage_races
            if one_day and (e["event_name"] or "").lower() != "general classification":
                continue
            is_stage = one_day or (e["event_name"] or "").lower() == "stage classification"
            st = classify_stage(e["stage_name"], res) if is_stage else None
            kind = event_kind(e["event_name"], st, one_day)
            if kind is None:
                continue
            self.races[comp].append({
                "id": e["id"], "label": f'{e["stage_name"]} · {e["event_name"]}', "kind": kind,
                "date": date.fromisoformat(e["event_date"]) if e.get("event_date") else None,
                "results": [(r["rank"], r["athlete_id"]) for r in res if r.get("rank") and r.get("athlete_id")],
                "points": {r["rank"]: float(r["points"]) for r in res if r.get("rank") and r.get("points")},
                "is_stage": is_stage,
                "final": one_day or e.get("stage_no") == 999,   # Tagesergebnis bzw. Schlusswertung
            })
        self._starters = {}

    def starters(self, comp):
        """Fahrer, die in einem Rennen gestartet sind (aus den Etappen- bzw. Tagesergebnissen)."""
        if comp not in self._starters:
            s = set()
            for ev in self.races.get(comp, []):
                if ev["is_stage"]:
                    s.update(a for _, a in ev["results"])
            self._starters[comp] = s
        return self._starters[comp]

    def actual_points(self, comp):
        tot = defaultdict(float)
        for ev in self.races.get(comp, []):
            for rank, a in ev["results"]:
                tot[a] += ev["points"].get(rank, 0.0)
        return tot


def base_slug(comp_id):
    return comp_id.rsplit("/", 1)[0] if "/" in comp_id else comp_id


def previous_edition(data, comp_id):
    """Vorjahresausgabe: gleicher Name ohne Jahr, sonst gleiche Klasse ±25 Tage ein Jahr früher."""
    c = data.comps[comp_id]
    year = int(c["start_date"][:4])
    slug = base_slug(comp_id)
    for y in (year - 1, year - 2):
        cand = f"{slug}/{y}" + ("/w" if comp_id.endswith("/w") else "")
        if cand in data.races:
            return cand
    start = date.fromisoformat(c["start_date"])
    best = None
    for oid, o in data.comps.items():
        if oid == comp_id or o["category"] != c["category"] or oid not in data.races:
            continue
        d = date.fromisoformat(o["start_date"])
        diff = abs((start.replace(year=d.year) - d).days) if start.year - d.year == 1 else 999
        if diff <= 25 and (best is None or diff < best[0]):
            best = (diff, oid)
    return best[1] if best else None


# ---- 2. Stärke je Fahrer und Typ -------------------------------------------------------------------

def place_score(rank):
    return max(0.0, (31 - rank) / 30.0) ** 2


def strengths(data, cutoff):
    """{athlete: {type: Stärke 0..1}} aus allen Wertungen vor dem Stichtag."""
    num = defaultdict(lambda: defaultdict(float))
    den = defaultdict(lambda: defaultdict(float))
    for comp, evs in data.races.items():
        started = data.starters(comp)
        for ev in evs:
            if not ev["date"] or ev["date"] >= cutoff:
                continue
            if not (ev["is_stage"] or ev["final"]):
                continue
            w = 0.5 ** ((cutoff - ev["date"]).days / HALF_LIFE)
            placed = dict((a, r) for r, a in ev["results"])
            for a in started | set(placed):
                sc = w * place_score(placed.get(a, 99))
                num[a][ev["kind"]] += sc
                den[a][ev["kind"]] += w
                num[a]["all"] += sc
                den[a]["all"] += w
    out = {}
    for a in den:
        out[a] = {t: num[a][t] / (den[a][t] + SHRINK) for t in den[a]}
    return out


_strength_cache = {}


def strengths_cached(data, cutoff):
    key = (id(data), cutoff)
    if key not in _strength_cache:
        _strength_cache[key] = strengths(data, cutoff)
    return _strength_cache[key]


# ---- 3. Startwahrscheinlichkeit -----------------------------------------------------------------

def start_probs(data, prev, cutoff, field):
    """{athlete: p}. Vorjahresstarter P_REPEAT, übrige nach WorldTour-Starts der letzten 12 Monate, skaliert auf das Feld."""
    repeat = data.starters(prev) if prev else set()
    activity = defaultdict(int)
    for comp, evs in data.races.items():
        if not evs or not evs[0]["date"] or not (0 <= (cutoff - evs[0]["date"]).days <= 365):
            continue
        for a in data.starters(comp):
            activity[a] += 1
    probs = {a: P_REPEAT for a in repeat}
    others = {a: n for a, n in activity.items() if a not in repeat}
    rest = max(0.0, field - P_REPEAT * len(repeat))
    total = sum(others.values()) or 1
    for a, n in others.items():
        probs[a] = min(0.6, rest * n / total)
    return probs


# ---- 4. Simulation -------------------------------------------------------------------------------

def simulate(template, probs, strength, sims=400, seed=1):
    """Erwartete Punkte und erwarteter Gesamtrang je Fahrer für ein Rennen nach Vorlage."""
    rng = random.Random(seed)
    riders = list(probs)
    exp_pts = defaultdict(float)
    gc_rank = defaultdict(float)
    gc_n = defaultdict(int)
    kinds = sorted({ev["kind"] for ev in template})

    def order(starters, kind):
        def util(a):
            u = rng.random() or 1e-12
            st = strength.get(a, {})
            s = (1 - BLEND) * st.get(kind, 0.0) + BLEND * st.get("all", 0.0)
            return ALPHA * s - math.log(-math.log(u))   # Gumbel-Zufall
        return sorted(starters, key=util, reverse=True)

    for _ in range(sims):
        starters = [a for a in riders if rng.random() < probs[a]]
        if not starters:
            continue
        fixed = {k: order(starters, k) for k in kinds if k in ("gc", "points", "kom")}
        for ev in template:
            ranking = fixed.get(ev["kind"]) or order(starters, ev["kind"])
            for i, a in enumerate(ranking[:max(ev["points"] or {0: 0})], start=1):
                exp_pts[a] += ev["points"].get(i, 0.0)
        if "gc" in fixed:
            for i, a in enumerate(fixed["gc"], start=1):
                gc_rank[a] += i
                gc_n[a] += 1
    return ({a: p / sims for a, p in exp_pts.items()},
            {a: gc_rank[a] / gc_n[a] for a in gc_n})


def forecast_race(data, comp_id, cutoff, sims, startlist=None):
    """startlist: bekannte Starter (dann sicher dabei, sonst niemand) – ohne: Startwahrscheinlichkeit geschätzt."""
    prev = previous_edition(data, comp_id)
    if not prev:
        return None
    template = data.races[prev]
    field = len(data.starters(prev)) or 150
    probs = {a: 1.0 for a in startlist} if startlist else start_probs(data, prev, cutoff, field)
    st = strengths_cached(data, cutoff)
    pts, gc = simulate(template, probs, st, sims=sims, seed=zlib.crc32(comp_id.encode()))
    return {"prev": prev, "points": pts, "gc": gc, "probs": probs,
            "types": [ev["kind"] for ev in template if ev["is_stage"]]}


# ---- 5. Rückblick ----------------------------------------------------------------------------------

def _avg_ranks(v):
    """Ränge mit Durchschnitt bei Gleichstand (viele Fahrer haben 0 Punkte)."""
    idx = sorted(range(len(v)), key=lambda i: v[i])
    r = [0.0] * len(v)
    i = 0
    while i < len(idx):
        j = i
        while j + 1 < len(idx) and v[idx[j + 1]] == v[idx[i]]:
            j += 1
        for k in range(i, j + 1):
            r[idx[k]] = (i + j) / 2
        i = j + 1
    return r


def spearman(xs, ys):
    if len(xs) < 3:
        return float("nan")
    rx, ry = _avg_ranks(xs), _avg_ranks(ys)
    mx, my = sum(rx) / len(rx), sum(ry) / len(ry)
    cov = sum((a - mx) * (b - my) for a, b in zip(rx, ry))
    vx = math.sqrt(sum((a - mx) ** 2 for a in rx))
    vy = math.sqrt(sum((b - my) ** 2 for b in ry))
    return cov / (vx * vy) if vx and vy else float("nan")


def captured(pred, actual, n=15):
    """Anteil der Punkte, die die n vorhergesagten Besten wirklich geholt haben – gemessen an den n echten Besten."""
    best = sum(sorted(actual.values(), reverse=True)[:n]) or 1.0
    top = sorted(pred, key=pred.get, reverse=True)[:n]
    return sum(actual.get(a, 0.0) for a in top) / best


def backtest(data, comp_id, sims):
    start = date.fromisoformat(data.comps[comp_id]["start_date"])
    fc = forecast_race(data, comp_id, start, sims)
    if not fc:
        return None
    actual = {a: p for a, p in data.actual_points(comp_id).items() if p > 0}
    naive = {a: p for a, p in data.actual_points(fc["prev"]).items() if p > 0}
    riders = set(actual) | set(naive) | {a for a, p in fc["points"].items() if p >= 1}
    act = [actual.get(a, 0.0) for a in riders]
    # Gegenprobe mit der echten Startliste: Wie gut ist das Modell, wenn man weiß, wer fährt?
    known = forecast_race(data, comp_id, start, sims, startlist=data.starters(comp_id))
    started = data.starters(comp_id)
    return {"rho": spearman([fc["points"].get(a, 0.0) for a in riders], act),
            "rho_naive": spearman([naive.get(a, 0.0) for a in riders], act),
            "cap": captured(fc["points"], actual), "cap_naive": captured(naive, actual),
            "cap_known": captured(known["points"], actual),
            "cap_naive_known": captured({a: p for a, p in naive.items() if a in started}, actual)}


# ---- Bericht ---------------------------------------------------------------------------------------

def report(db, genders=("men", "women"), sims=400, today=None):
    today = today or date.today()
    out = ["# Vorhersage (Prototyp)", "",
           "Nur UCI-Daten. Etappentypen aus den Ergebnissen abgeleitet, Vorlage = Vorjahresausgabe, "
           "Startwahrscheinlichkeit ohne Startliste geschätzt.", ""]
    for gender in genders:
        data = Data(*load(db, gender))
        name = data.names
        out += [f"## {'Männer' if gender == 'men' else 'Frauen'}", ""]
        # Rückblick 2026
        past = [c for c, v in data.comps.items() if v["start_date"][:4] == str(today.year)
                and date.fromisoformat(v["start_date"]) < today and c in data.races]
        rows = []
        for c in past:
            b = backtest(data, c, sims // 2)
            if b:
                rows.append((data.comps[c]["name"], b))
        if rows:
            out += ["### Rückblick: Wie gut hätte die Vorhersage 2026 getroffen?", "",
                    "Punkte-Treffer: Wie viel der Punkte der 15 echten Besten holten die 15 vorhergesagten Besten? "
                    "Rangfolge: Übereinstimmung der ganzen Reihenfolge (0 = Zufall, 1 = perfekt). "
                    "Vergleich: einfach die Punkte im selben Rennen im Vorjahr.", "",
                    "Mit Startliste: dasselbe, wenn man vorher gewusst hätte, wer startet.", "",
                    "| Rennen | Punkte-Treffer | Vorjahr | mit Startliste | Vorjahr mit Startliste | Rangfolge | Vorjahr |",
                    "|---|---|---|---|---|---|---|"]
            for n, b in rows:
                out.append(f"| {n} | {b['cap'] * 100:.0f} % | {b['cap_naive'] * 100:.0f} % | {b['cap_known'] * 100:.0f} % | "
                           f"{b['cap_naive_known'] * 100:.0f} % | {b['rho']:.2f} | {b['rho_naive']:.2f} |")
            avg = lambda k: sum(b[k] for _, b in rows if not math.isnan(b[k])) / max(1, sum(1 for _, b in rows if not math.isnan(b[k])))
            out.append(f"| **Durchschnitt** | **{avg('cap') * 100:.0f} %** | **{avg('cap_naive') * 100:.0f} %** | "
                       f"**{avg('cap_known') * 100:.0f} %** | **{avg('cap_naive_known') * 100:.0f} %** | "
                       f"**{avg('rho'):.2f}** | **{avg('rho_naive'):.2f}** |")
            out.append("")
        # Vorhersage kommender Rennen
        future = sorted((c for c, v in data.comps.items() if date.fromisoformat(v["start_date"]) >= today),
                        key=lambda c: data.comps[c]["start_date"])
        totals = defaultdict(float)
        out += ["### Kommende Rennen", ""]
        for c in future:
            fc = forecast_race(data, c, today, sims)
            if not fc:
                out += [f"**{data.comps[c]['name']}** – keine Vorjahresausgabe, keine Vorhersage.", ""]
                continue
            for a, p in fc["points"].items():
                totals[a] += p
            mix = defaultdict(int)
            for t in fc["types"]:
                mix[t] += 1
            mix_txt = ", ".join(f"{n}× {TYPE_LABEL[t]}" for t, n in sorted(mix.items(), key=lambda x: -x[1]))
            out += [f"**{data.comps[c]['name']}** ({data.comps[c]['start_date']}, Vorlage {fc['prev']}: {mix_txt})", "",
                    "| # | Fahrer | erw. Punkte | Startchance | erw. Gesamtrang |", "|---|---|---|---|---|"]
            for i, (a, p) in enumerate(sorted(fc["points"].items(), key=lambda x: -x[1])[:10], start=1):
                g = fc["gc"].get(a)
                out.append(f"| {i} | {name.get(a, a)} | {p:.0f} | {fc['probs'].get(a, 0) * 100:.0f} % | "
                           f"{'%.0f' % g if g else '–'} |")
            out.append("")
        out += ["### Summe aller kommenden WorldTour-Rennen (Top 30)", "", "| # | Fahrer | erw. Punkte |", "|---|---|---|"]
        for i, (a, p) in enumerate(sorted(totals.items(), key=lambda x: -x[1])[:30], start=1):
            out.append(f"| {i} | {name.get(a, a)} | {p:.0f} |")
        out.append("")
    return "\n".join(out)


def tune(db, sims):
    """Rückblick 2026 für mehrere Einstellungen (ALPHA, BLEND) – Durchschnitt je Einstellung."""
    global ALPHA, BLEND
    out = ["| Geschlecht | ALPHA | BLEND | Punkte-Treffer | mit Startliste |", "|---|---|---|---|---|"]
    for gender in ("men", "women"):
        data = Data(*load(db, gender))
        past = [c for c, v in data.comps.items() if v["start_date"][:4] == "2026" and c in data.races]
        naive = [b for b in (backtest(data, c, 10) for c in past) if b]
        out.append(f"| {gender} | Vorjahr | – | {sum(b['cap_naive'] for b in naive) / len(naive) * 100:.0f} % | "
                   f"{sum(b['cap_naive_known'] for b in naive) / len(naive) * 100:.0f} % |")
        for alpha in (5, 9, 15, 25):
            for blend in (0.3, 0.6):
                ALPHA, BLEND = alpha, blend
                bs = [b for b in (backtest(data, c, sims) for c in past) if b]
                out.append(f"| {gender} | {alpha} | {blend} | {sum(b['cap'] for b in bs) / len(bs) * 100:.0f} % | "
                           f"{sum(b['cap_known'] for b in bs) / len(bs) * 100:.0f} % |")
    return "\n".join(out)


def main():
    import db
    if os.environ.get("FORECAST_TUNE"):
        print(tune(db, int(os.environ.get("SIMS", "200"))))
        return
    dump = os.environ.get("FORECAST_DUMP")
    if dump:            # Rohdaten für die Abstimmung des Modells speichern (Datei als Artefakt)
        import json
        with open(dump, "w") as f:
            json.dump({g: load(db, g) for g in ("men", "women")}, f)
        return
    text = report(db, tuple(os.environ.get("GENDERS", "men,women").split(",")), int(os.environ.get("SIMS", "400")))
    path = os.environ.get("FORECAST_OUT")
    if path:
        with open(path, "w") as f:
            f.write(text)
    print(text)


if __name__ == "__main__":
    main()
