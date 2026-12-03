// Snake-Draft im Profil einer Person: „Draften“ (wenn man dran ist) und „Vormerken“ – wie im Draft-Raum.
// Erscheint nur, solange in der Liga ein Snake-Draft läuft und die Person frei ist; die Regeln prüft die Datenbank.
import { html } from '../vendor/preact-htm.js';
import { ask, Msg, q, rpc, sb, useAction, useLoad } from '../lib.js';
import { SPORT } from '../sport/index.js';

export function DraftActions({ league, athleteId, name, selectable = true }) {
  const a = useAction();
  const st = useLoad(async () => {
    if (!league || !athleteId || !selectable) return null;
    const [d] = await q(sb.from('draft_state').select('status,phase,nominator').eq('league_id', league));
    if (!d || d.status !== 'running' || d.phase !== 'snake') return null;
    const uid = (await sb.auth.getUser()).data?.user?.id;
    const [me] = await q(sb.from('managers').select('id').eq('league_id', league).eq('user_id', uid));
    const taken = await q(sb.from('roster_entries').select('id').eq('league_id', league).eq('athlete_id', athleteId));
    const queue = await q(sb.from('draft_queue').select('athlete_id,pos').eq('league_id', league).order('pos'));
    return { myTurn: !!me && d.nominator === me.id, me: me?.id, free: taken.length === 0, queue: queue.map((x) => x.athlete_id) };
  }, [league, athleteId, selectable]);
  const s = st.data;
  if (!s || !s.me || !s.free) return a.msg ? html`<${Msg} msg=${a.msg} />` : null;
  const queued = s.queue.includes(athleteId);
  const draft = () => ask(`${name} draften?`) && a.run(async () => {
    await rpc('draft_snake_pick', { p_league: league, p_rider: athleteId });
    await st.reload();
  }, `${name} gedraftet.`);
  const toggle = () => a.run(async () => {
    await rpc('set_draft_queue', { p_league: league, p_athletes: queued ? s.queue.filter((x) => x !== athleteId) : [...s.queue, athleteId] });
    await st.reload();
  });
  return html`<div class="row draft-actions">
    ${s.myTurn && html`<button class="small primary" disabled=${a.busy} onClick=${draft}>Draften</button>`}
    <button class="small" disabled=${a.busy} onClick=${toggle}>${queued ? '★ Vorgemerkt' : `☆ Vormerken`}</button>
    ${!s.myTurn && html`<span class="muted small">Snake-Draft: ${queued ? 'auf deiner Vormerkliste' : `${SPORT.one} für deinen nächsten Pick vormerken`}</span>`}
    <${Msg} msg=${a.msg} />
  </div>`;
}
