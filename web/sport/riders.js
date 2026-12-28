// Fahrer-Übersicht: alle Fahrer der Wertung mit UCI-Punkten der Saison und Besitzer in der Liga
import { html, useState, useMemo } from '../vendor/preact-htm.js';
import { teamHref } from '../views/owner.js';
import { FilterBar } from '../views/ui.js';
import { Loading, normName, rpc, rpcAll, SearchSelect, teamName, useLoad, useSaved, withFlag } from '../lib.js';
import { RiderCell } from './index.js';

export function Riders({ c }) {
  const years = useLoad(() => rpc('result_years'), []);
  const [sort, setSort] = useSaved(`riders:${c.league.id}:sort`, String(new Date().getFullYear()));   // Jahr oder 'rank'
  // Punkte des gewählten Jahres; bei Sortierung nach UCI-Rang die des laufenden Jahres
  // gewähltes Jahr noch ohne Ergebnisse (z. B. Jahresanfang) → neuestes Jahr mit Ergebnissen
  const ys = (years.data || []).map(String);
  const recent = sort === 'recent';
  const sel = recent || sort === 'rank' || !ys.length || ys.includes(sort) ? sort : ys[0];
  const year = sel === 'rank' || recent ? +(ys[0] || new Date().getFullYear()) : +sel;
  const pts = useLoad(() => recent ? rpcAll('athlete_points_recent', { p_gender: c.league.gender, p_days: 30 })
    : rpcAll('athlete_points', { p_gender: c.league.gender, p_year: year }), [c.league.gender, year, recent]);
  // Heiße freie Fahrer: die 10 freien mit den meisten Punkten der letzten 30 Tage (🔥 in der Liste)
  const hot = useLoad(() => rpcAll('athlete_points_recent', { p_gender: c.league.gender, p_days: 30 }), [c.league.gender]);
  const hotSet = useMemo(() => new Set((hot.data || []).filter((p) => !c.owner[p.athlete_id] && c.riderMap[p.athlete_id])
    .sort((a, b) => b.points - a.points).slice(0, 10).map((p) => p.athlete_id)), [hot.data]);
  const [term, setTerm] = useSaved(`riders:${c.league.id}:term`, '');
  const [team, setTeam] = useSaved(`riders:${c.league.id}:team`, '');
  const [nation, setNation] = useSaved(`riders:${c.league.id}:nation`, '');
  const [owner, setOwner] = useSaved(`riders:${c.league.id}:owner`, '');          // '' alle, 'free' frei, 'mine' meine, sonst Manager-ID
  const [limit, setLimit] = useState(100);

  const pmap = useMemo(() => Object.fromEntries((pts.data || []).map((p) => [p.athlete_id, p])), [pts.data]);
  const teams = useMemo(() => [...new Set(c.people.map((r) => r.team).filter(Boolean))].sort(), [c.people]);
  const nations = useMemo(() => [...new Set(c.people.map((r) => r.nation).filter(Boolean))].sort(), [c.people]);
  if (!pts.data) return html`<${Loading} error=${pts.error} />`;

  const t = normName(term);
  const list = c.people
    .filter((r) => recent ? pmap[r.id] : r.pool_rank || pmap[r.id] || c.owner[r.id])   // 30 Tage: nur wer gepunktet hat
    .filter((r) => (!team || normName(team).split(' ').every((w) => normName(r.team || '').includes(w))) && (!nation || r.nation === nation))
    .filter((r) => !owner || (owner === 'free' ? !c.owner[r.id] : owner === 'mine' ? c.owner[r.id] === c.me?.id : c.owner[r.id] === owner))
    .filter((r) => !t || t.split(' ').every((w) => normName(r.name).includes(w)))
    .sort((a, b) => sel === 'rank'
      ? (a.pool_rank ?? 1e9) - (b.pool_rank ?? 1e9)
      : (Number(pmap[b.id]?.points) || 0) - (Number(pmap[a.id]?.points) || 0) || (a.pool_rank ?? 1e9) - (b.pool_rank ?? 1e9));

  const cur = String(years.data?.[0] ?? new Date().getFullYear());   // neuestes Jahr = Standard-Sortierung
  return html`<section class="card">
    <div class="row between"><h2>Fahrer</h2><span class="muted small">${list.length} Fahrer · UCI-Punkte ${recent ? 'letzte 30 Tage' : year}</span></div>
    <${FilterBar} search=${html`<input type="search" placeholder="Name" value=${term} onInput=${(e) => { setTerm(e.target.value); setLimit(100); }} />`}
      count=${[team, nation, sel !== cur && !(recent && owner === 'free'), !['', 'free', 'mine'].includes(owner)].filter(Boolean).length}
      onReset=${() => { setTeam(''); setNation(''); setSort(cur); if (!['', 'free', 'mine'].includes(owner)) setOwner(''); }}
      chips=${[{ key: 'all', label: 'Alle', on: !owner, onClick: () => { setOwner(''); if (recent) setSort(cur); } },
        ...(c.league.status === 'active' ? [{ key: 'hot', label: '🔥 Heiße freie Fahrer', on: recent && owner === 'free',
          onClick: () => { if (recent && owner === 'free') { setSort(cur); setOwner(''); } else { setSort('recent'); setOwner('free'); } setLimit(100); } }] : []),
        // „Nur freie“ und „Mein Kader“ erst, wenn es Kader gibt (nach dem Draft)
        ...(Object.keys(c.owner || {}).length ? [{ key: 'free', label: 'Nur freie', on: owner === 'free' && !recent, onClick: () => { setOwner('free'); if (recent) setSort(cur); } },
          ...(c.me ? [{ key: 'mine', label: 'Mein Kader', on: owner === 'mine', onClick: () => setOwner(owner === 'mine' ? '' : 'mine') }] : [])] : [])]}>
      <${SearchSelect} value=${team} onChange=${setTeam} options=${teams} label=${teamName} placeholder="Team (z. B. UAE)" />
      <select value=${nation} onChange=${(e) => setNation(e.target.value)} aria-label="Nation"><option value="">Alle Nationen</option>${nations.map((x) => html`<option value=${x}>${withFlag(x)}</option>`)}</select>
      <select value=${['', 'free', 'mine'].includes(owner) ? '' : owner} onChange=${(e) => setOwner(e.target.value)} aria-label="Kader">
        <option value="">Alle Kader</option>
        ${c.managers.filter((m) => m.id !== c.me?.id).map((m) => html`<option value=${m.id}>Kader ${m.team_name}</option>`)}
      </select>
      <select value=${sel} onChange=${(e) => setSort(e.target.value)} aria-label="Sortierung">
        ${(years.data?.length ? years.data : [year]).map((yy) => html`<option value=${String(yy)}>Sortiert nach Punkten ${yy}</option>`)}
        <option value="recent">Sortiert nach Punkten letzte 30 Tage</option>
        <option value="rank">Sortiert nach UCI-Rang (aktuell)</option>
      </select>
    <//>
    <div class="scroll-x"><table class="tbl people-tbl">
      <thead><tr><th class="num hide-sm col-no">#</th><th>Fahrer</th><th class="col-owner hide-sm">Kader</th><th class="num hide-sm col-res">Ergebnisse</th><th class="num col-pts" title=${recent ? 'UCI-Punkte der letzten 30 Tage' : `UCI-Punkte ${year}`}>Pkt.</th></tr></thead>
      <tbody>${list.slice(0, limit).map((r, i) => {
        const m = c.managerMap[c.owner[r.id]];
        const p = pmap[r.id];
        // Kader: am Handy klein unter den Punkten, sonst eigene Spalte
        const own = m ? html`<a class="owner-name" href=${teamHref(c.league.id, m.id)}>${m.team_name}</a>` : html`<span class="tag ok">frei</span>${hotSet.has(r.id) ? html` <span title="Heiß: unter den 10 freien Fahrern mit den meisten Punkten der letzten 30 Tage">🔥</span>` : ''}`;
        return html`<tr key=${r.id} class=${m && m.id === c.me?.id ? 'me' : ''}>
          <td class="num muted hide-sm">${i + 1}</td>
          <td><${RiderCell} r=${r} /></td>
          <td class="col-owner hide-sm">${own}</td>
          <td class="num hide-sm">${p?.results || 0}</td>
          <td class="num"><strong>${Math.round(Number(p?.points) || 0).toLocaleString('de-DE')}</strong><span class="owner-sm">${own}</span></td></tr>`;
      })}</tbody>
    </table></div>
    ${list.length > limit && html`<div class="row"><button onClick=${() => setLimit(limit + 200)}>Mehr anzeigen (${list.length - limit} weitere)</button></div>`}
    ${(pts.data || []).length === 0 && html`<p class="muted small">Noch keine Ergebnisse ${recent ? 'in den letzten 30 Tagen' : 'für dieses Jahr'} – Rennergebnisse werden täglich um 20 Uhr abgerufen.</p>`}
  </section>`;
}
