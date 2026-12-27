// Gemeinsame Helfer: Supabase-Zugang, Datenabruf, Formatierung
import { html, useState, useEffect, useCallback, useRef } from './vendor/preact-htm.js';
import cfg from './config.js';
import { SPORT } from './sport/config.js';
import { tr } from './i18n.js';

export const sb = window.supabase.createClient(cfg.url, cfg.anonKey);

export async function rpc(fn, args = {}) {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

export async function q(builder) {
  const { data, error } = await builder;
  if (error) throw new Error(error.message);
  return data;
}

// Alle Zeilen holen (Supabase liefert max. 1000 pro Abfrage)
export async function all(makeQuery) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const rows = await q(makeQuery().range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

// Funktion mit vielen Ergebniszeilen seitenweise abrufen (die API liefert max. 1000 Zeilen pro Abfrage)
export const rpcAll = (fn, args = {}) => all(() => sb.rpc(fn, args));

// Daten, die sich nur mit dem Ergebnisabruf ändern, beim Wechsel zwischen den Seiten kurz behalten (gleicher Schlüssel =
// gleiche Anfrage, auch wenn sie noch läuft; Fehler werden nicht behalten)
const CACHE = new Map();
export function cached(key, load, minutes = 5) {
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < minutes * 60e3) return hit.promise;
  const promise = load();
  CACHE.set(key, { at: Date.now(), promise });
  promise.catch(() => CACHE.delete(key));
  return promise;
}

// Punkte aller Personen (Athleten bzw. Fahrer) je Person, einmal geladen und zwischengespeichert
const pointsCache = {};
function usePointsMap(key, load) {
  const [map, setMap] = useState(pointsCache[key] || null);
  useEffect(() => {
    if (pointsCache[key]) return;
    load().then((rows) => { pointsCache[key] = Object.fromEntries(rows.map((r) => [r.athlete_id, Number(r.points)])); setMap(pointsCache[key]); })
      .catch(() => setMap({}));
  }, [key]);
  return map || {};
}
// … im laufenden Jahr
export function useRiderPoints(gender) {
  const year = new Date().getFullYear();
  return usePointsMap(`${gender}-${year}`, () => rpcAll('athlete_points', { p_gender: gender, p_year: year }));
}
// … in den letzten 30 Tagen (Form, Aufstellungs-Vorschlag)
export function useRiderPoints30d(gender) {
  return usePointsMap(`${gender}-30d`, () => rpcAll('athlete_points_recent', { p_gender: gender, p_days: 30 }));
}
// … in den letzten 12 Monaten (Tausch-Bewertung: zu Jahresbeginn hat im laufenden Jahr kaum jemand Punkte)
export function useRiderPoints12m(gender) {
  return usePointsMap(`${gender}-365d`, () => rpcAll('athlete_points_recent', { p_gender: gender, p_days: 365 }));
}

// Für welches Team hat ein Ergebnis gezählt (im Kader und ggf. aufgestellt)? owner(athlete, competition) → Manager oder undefined.
// Für Markierungen in Ergebnislisten – der heutige Besitzer (c.owner) kann ein anderer sein.
export function useResultOwners(c, competitions) {
  const key = [...new Set(competitions)].sort().join('|');
  const rows = useLoad(() => (key ? rpcAll('result_owners', { p_league: c.league.id, p_competitions: key.split('|') }) : Promise.resolve([])),
    [c.league.id, key]).data || [];
  const map = Object.fromEntries(rows.map((r) => [`${r.athlete_id}|${r.competition_id}`, r.manager_id]));
  return (athlete, competition) => c.managerMap[map[`${athlete}|${competition}`]];
}

// ---- Formatierung --------------------------------------------------------

// Einheitlich TT.MM.JJ (z. B. 04.07.26)
export const fmtDate = (d) => (d ? new Date(d.length === 10 ? d + 'T00:00:00' : d)
  .toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '–');
export const fmtDateTime = (d) =>
  d ? new Date(d).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–';
// Punkte im Format der Sportart (Athletics Fantasy: zwei Nachkommastellen, UCI Fantasy: höchstens eine)
export const fmtPts = (n) => (Number(n) || 0).toLocaleString('de-DE', SPORT.ptsFormat);
// Fristende anzeigen: 0:00 Uhr heißt „bis Ende des Vortags“ → nur das Datum des Vortags; sonst Datum mit Uhrzeit
export function fmtUntil(ts, { weekday = false } = {}) {
  if (!ts) return '–';
  const tz = { timeZone: 'Europe/Berlin' };                  // Fristen gelten in deutscher Zeit
  const d = new Date(ts);
  const time = d.toLocaleTimeString('de-DE', { ...tz, hour: '2-digit', minute: '2-digit' });
  const midnight = time === '00:00';
  const day = midnight ? new Date(d.getTime() - 60000) : d;
  const date = day.toLocaleDateString('de-DE', { ...tz, day: '2-digit', month: '2-digit', year: '2-digit', ...(weekday ? { weekday: 'short' } : {}) });
  return midnight ? date : `${date}, ${time} Uhr`;
}
export const today = () => new Date().toISOString().slice(0, 10);

// Namen vergleichbar machen: "POGAČAR Tadej" == "tadej pogacar"
export function normName(s) {
  return (s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/).filter(Boolean).sort().join(' ');
}

// Budget spielt nur eine Rolle, wenn Personen im Draft etwas kosten (Auktion/Offline) oder Waiver per FAAB laufen
export const draftCosts = (l) => l.draft_mode !== 'snake';
export const budgetRelevant = (l) => draftCosts(l) || l.waiver_mode === 'faab';

export const SOURCE_LABEL = { draft: 'Draft', offline: 'Offline-Draft', waiver: SPORT.waiver, trade: 'Tausch', admin: 'Admin', free: 'Freie Phase' };

// ---- Flaggen ---------------------------------------------------------------
// Personen kommen mit IOC-Codes (SLO, GER, NED …), UCI-Rennen mit ISO-3-Codes (SVN, DEU …).
const ISO2 = {ABW:'AW',AFG:'AF',AIA:'AI',AGO:'AO',ALB:'AL',ALG:'DZ',AND:'AD',ANG:'AO',ANT:'AG',ARE:'AE',ARG:'AR',ARM:'AM',ARU:'AW',ASA:'AS',ATG:'AG',AUS:'AU',AUT:'AT',AZE:'AZ',BAH:'BS',BAN:'BD',BAR:'BB',BDI:'BI',BEL:'BE',BEN:'BJ',BER:'BM',BFA:'BF',BGD:'BD',BGR:'BG',BHR:'BH',BHS:'BS',BHU:'BT',BIH:'BA',BIZ:'BZ',BLR:'BY',BOL:'BO',BOT:'BW',BRA:'BR',BRB:'BB',BRN:'BH',BRU:'BN',BUL:'BG',BUR:'BF',CAF:'CF',CAM:'KH',CAN:'CA',CAY:'KY',CGO:'CG',CHA:'TD',CHE:'CH',CHI:'CL',CHL:'CL',CHN:'CN',CIV:'CI',CMR:'CM',COD:'CD',COK:'CK',COL:'CO',COM:'KM',CPV:'CV',CRC:'CR',CRI:'CR',CRO:'HR',CUB:'CU',CUR:'CW',CUW:'CW',CYP:'CY',CZE:'CZ',DEN:'DK',DEU:'DE',DJI:'DJ',DMA:'DM',DNK:'DK',DOM:'DO',DZA:'DZ',ECU:'EC',EGY:'EG',ERI:'ER',ESA:'SV',ESP:'ES',EST:'EE',ETH:'ET',FIJ:'FJ',FIN:'FI',FJI:'FJ',FRA:'FR',FRO:'FO',FSM:'FM',GAB:'GA',GAM:'GM',GBR:'GB',GBS:'GW',GEO:'GE',GEQ:'GQ',GER:'DE',GHA:'GH',GIB:'GI',GLP:'GP',GMB:'GM',GNB:'GW',GRC:'GR',GRE:'GR',GRL:'GL',GRN:'GD',GTM:'GT',GUA:'GT',GUI:'GN',GUM:'GU',GUY:'GY',HAI:'HT',HKG:'HK',HND:'HN',HON:'HN',HRV:'HR',HUN:'HU',IDN:'ID',INA:'ID',IND:'IN',IRI:'IR',IRL:'IE',IRN:'IR',IRQ:'IQ',ISL:'IS',ISR:'IL',ISV:'VI',ITA:'IT',IVB:'VG',JAM:'JM',JOR:'JO',JPN:'JP',KAZ:'KZ',KEN:'KE',KGZ:'KG',KHM:'KH',KIR:'KI',KNA:'KN',KOR:'KR',KOS:'XK',KSA:'SA',KUW:'KW',KWT:'KW',LAO:'LA',LAT:'LV',LBA:'LY',LBN:'LB',LBR:'LR',LBY:'LY',LCA:'LC',LES:'LS',LIE:'LI',LKA:'LK',LSO:'LS',LTU:'LT',LUX:'LU',LVA:'LV',MAC:'MO',MAD:'MG',MAR:'MA',MAS:'MY',MAW:'MW',MCO:'MC',MDA:'MD',MDG:'MG',MDV:'MV',MEX:'MX',MGL:'MN',MHL:'MH',MKD:'MK',MLI:'ML',MLT:'MT',MMR:'MM',MNE:'ME',MNG:'MN',MON:'MC',MOZ:'MZ',MRI:'MU',MRT:'MR',MSR:'MS',MTN:'MR',MTQ:'MQ',MUS:'MU',MWI:'MW',MYA:'MM',MYS:'MY',NAM:'NA',NCA:'NI',NCL:'NC',NED:'NL',NEP:'NP',NER:'NE',NGA:'NG',NGR:'NG',NIC:'NI',NIG:'NE',NLD:'NL',NOR:'NO',NRU:'NR',NZL:'NZ',OMA:'OM',OMN:'OM',PAK:'PK',PAN:'PA',PAR:'PY',PER:'PE',PHI:'PH',PHL:'PH',PLE:'PS',PLW:'PW',PNG:'PG',POL:'PL',POR:'PT',PRI:'PR',PRK:'KP',PRT:'PT',PRY:'PY',PSE:'PS',PUR:'PR',PYF:'PF',QAT:'QA',REU:'RE',ROU:'RO',RSA:'ZA',RUS:'RU',RWA:'RW',SAM:'WS',SAU:'SA',SDN:'SD',SEN:'SN',SEY:'SC',SGP:'SG',SIN:'SG',SKN:'KN',SLB:'SB',SLE:'SL',SLO:'SI',SLV:'SV',SMR:'SM',SOL:'SB',SOM:'SO',SRB:'RS',SRI:'LK',SSD:'SS',STP:'ST',SUD:'SD',SUI:'CH',SUR:'SR',SVK:'SK',SVN:'SI',SWE:'SE',SWZ:'SZ',SXM:'SX',SYC:'SC',SYR:'SY',TAN:'TZ',TCA:'TC',TGA:'TO',THA:'TH',TJK:'TJ',TKM:'TM',TLS:'TL',TOG:'TG',TON:'TO',TPE:'TW',TTO:'TT',TUN:'TN',TUR:'TR',TUV:'TV',TWN:'TW',TZA:'TZ',UAE:'AE',UGA:'UG',UKR:'UA',URU:'UY',URY:'UY',USA:'US',UZB:'UZ',VAN:'VU',VCT:'VC',VEN:'VE',VGB:'VG',VIE:'VN',VIN:'VC',VIR:'VI',VNM:'VN',WSM:'WS',YEM:'YE',ZAF:'ZA',ZAM:'ZM',ZIM:'ZW',ZMB:'ZM',ZWE:'ZW'};
// Einheitlich IOC-Codes anzeigen (Rennen kommen mit ISO-3: DEU → GER, NLD → NED …)
const IOC = {DEU:'GER',NLD:'NED',CHE:'SUI',DNK:'DEN',PRT:'POR',HRV:'CRO',SVN:'SLO',GRC:'GRE',ARE:'UAE',ZAF:'RSA',IRN:'IRI',
  BGR:'BUL',CHL:'CHI',CRI:'CRC',DZA:'ALG',IDN:'INA',KWT:'KUW',LVA:'LAT',MYS:'MAS',MNG:'MGL',NGA:'NGR',PHL:'PHI',PRY:'PAR',
  SAU:'KSA',URY:'URU',VNM:'VIE',SLV:'ESA',GTM:'GUA',HND:'HON',NIC:'NCA',TWN:'TPE',MDG:'MAD',BFA:'BUR',ZWE:'ZIM',ZMB:'ZAM',
  LKA:'SRI',KHM:'CAM',BGD:'BAN',MMR:'MYA',PRI:'PUR',ABW:'ARU',BRB:'BAR',OMN:'OMA',LBY:'LBA',TGO:'TOG',MRT:'MTN',GIN:'GUI',
  SYC:'SEY',SGP:'SIN',CUW:'CUR',VCT:'VIN',KNA:'SKN',GMB:'GAM',BHS:'BAH'};
export const nationCode = (code) => { const c = (code || '').trim().toUpperCase(); return IOC[c] || c; };

export function flag(code) {
  const iso = ISO2[(code || '').trim().toUpperCase()];
  if (!iso) return '';
  return String.fromCodePoint(...[...iso].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}
export const withFlag = (code) => (code ? `${flag(code)} ${nationCode(code)}`.trim() : '');
// Länderauswahl (IOC-Codes), Deutschland und Nachbarn zuerst
export const COUNTRY_CODES = (() => {
  const all = [...new Set(Object.keys(ISO2).map((c) => nationCode(c)))].filter((c) => ISO2[c]).sort();
  const top = ['GER', 'AUT', 'SUI', 'NED', 'BEL', 'FRA', 'ITA', 'ESP', 'GBR', 'USA'];
  return [...top, ...all.filter((c) => !top.includes(c))];
})();

// ---- Hooks ---------------------------------------------------------------

/** Wie useState, aber für die Sitzung gemerkt (sessionStorage): Filter bleiben beim Zurückspringen und
 *  Seitenwechsel erhalten, bis die App geschlossen wird. Schlüssel enthält die Liga, wenn der Wert ligaabhängig ist. */
export function useSaved(key, init) {
  const k = `saved:${key}`;
  const [v, setV] = useState(() => {
    try { const s = sessionStorage.getItem(k); return s === null ? init : JSON.parse(s); } catch { return init; }
  });
  const set = useCallback((x) => {
    setV(x);
    try { sessionStorage.setItem(k, JSON.stringify(x)); } catch { /* ohne Speicher: nur bis zum Seitenwechsel */ }
  }, [k]);
  return [v, set];
}

// Lädt Daten und bietet reload(); zeigt Fehler an
export function useLoad(fn, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const data = await fn();
      if (n === seq.current) setState({ data, error: null, loading: false });
    } catch (e) {
      if (n === seq.current) setState((s) => ({ ...s, error: e.message, loading: false }));
    }
  }, deps);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}

// Führt eine Aktion aus und zeigt Fehler/Erfolg
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const run = async (fn, okText) => {
    setBusy(true); setMsg(null);
    try {
      const r = await fn();
      if (okText) setMsg({ ok: true, text: okText });
      return r;
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };
  return { busy, msg, run, setMsg };
}

// ---- kleine Bausteine ----------------------------------------------------

export const Msg = ({ msg }) =>
  msg ? html`<p class=${msg.ok ? 'note ok' : 'note err'} role="status">${msg.text}</p>` : null;

export const Loading = ({ error }) =>
  error ? html`<p class="note err">${error}</p>` : html`<p class="muted">Lädt …</p>`;

// Profil einer Person öffnen (Ergebnisse und Punkte der Saison), siehe sport/rider.js
/** Rückfrage mit OK/Abbrechen in der Sprache der Liga (Browser-Abfragen übersetzt die Seite sonst nicht) */
export const ask = (text) => confirm(tr(text));

export const openRider = (slug) => dispatchEvent(new CustomEvent('rider:open', { detail: slug }));

// Teamnamen lesbarer: "UAE TEAM EMIRATES XRG" → "UAE Team Emirates XRG" (bekannte Kürzel bleiben groß)
const ACRONYMS = new Set(['UAE', 'XRG', 'CMA', 'CGM', 'EF', 'BMC', 'NSN', 'DSM', 'MBH', 'JCL', 'TDT', 'UNO', 'X', 'BB', 'SD',
  'VF', 'GW', 'TBV', 'KTM', 'TNL', 'AG', 'CCC', 'SPS', 'DMT', 'ABB', 'USA', 'GB', 'II', 'III', 'FDJ', 'ISD']);
export function teamName(t) {
  if (!t || t !== t.toUpperCase()) return t || '';
  return t.replace(/[A-ZÀ-Ý0-9.]+/g, (w) => (ACRONYMS.has(w) || /\d/.test(w) ? w : w[0] + w.slice(1).toLowerCase()));
}

// Suchfeld mit eigener Vorschlagsliste: tippen filtert die Liste, antippen übernimmt den Eintrag
export function SearchSelect({ value, onChange, options, placeholder, label = (x) => x }) {
  const [open, setOpen] = useState(false);
  const t = normName(value);
  const hits = options.filter((o) => !t || t.split(' ').every((w) => normName(label(o) + ' ' + o).includes(w))).slice(0, 30);
  return html`<div class="search-select">
    <input type="search" placeholder=${placeholder} value=${value} autocomplete="off" autocorrect="off" spellcheck="false"
      onInput=${(e) => { onChange(e.target.value); setOpen(true); }} onFocus=${() => setOpen(true)}
      onBlur=${() => setTimeout(() => setOpen(false), 150)} />
    ${open && hits.length > 0 && html`<ul class="search-select-list">${hits.map((o) => html`<li key=${o}
      onMouseDown=${(e) => { e.preventDefault(); onChange(label(o)); setOpen(false); }}>${label(o)}</li>`)}</ul>`}
  </div>`;
}

/** Kaderplätze als Kacheln (Draft): rows = [{ key, label, name, extra }]; offene Plätze (ohne name) hervorgehoben */
export function SlotTiles({ rows }) {
  const open = rows.filter((x) => !x.name).length;
  return html`<p class="muted small">${open > 0 ? `Noch ${open} von ${rows.length} Plätzen offen.` : 'Kader komplett.'}</p>
    <ul class="list draft-roster">${rows.map((x) => html`<li key=${x.key} class=${x.name ? '' : 'slot-open'}>
      <span class="slot-name">${x.label}</span><span>${x.name && x.id ? html`<button type="button" class="linkish" title="Ergebnisse anzeigen" onClick=${() => openRider(x.id)}>${x.name}</button>` : x.name || 'offen'}${x.extra ? html` <span class="muted">${x.extra}</span>` : ''}</span></li>`)}</ul>`;
}


// Übersetzung der Oberfläche: web/i18n.js
export { dictionary, lang, registerTexts, setLang, tr, translate } from './i18n.js';
