// "3 matches have no event": shown on Matches and Teams when matches were
// scouted before this phone knew the event. They'd be missing from the Teams
// table, so one tap (and a confirm that lists them) adds them.

import { h, icon, confirmDialog } from '../ui.js';
import { updateSubmission } from '../db.js';
import { matchCode, laterThan } from '../submissions.js';
import { strays } from '../team-stats.js';
import { syncNow } from '../sync.js';

export function strayRow(subs, group, me) {
  const ev = group?.currentEvent;
  const list = ev ? strays(subs, group, ev, me) : [];
  if (!list.length) return null;
  const many = list.length > 1;
  const btn = h('button', { class: 'row', type: 'button' },
    h('span', { class: 'row-main' },
      h('span', { class: 'title' }, `Add ${list.length} ${many ? 'matches' : 'match'} to ${ev.name}`),
      h('span', { class: 'sub' }, 'Scouted before the event was picked')),
    icon('next', 20));
  btn.addEventListener('click', async () => {
    const names = list.slice(0, 8).map((s) => `${matchCode(s.summary)} (${s.summary?.team ?? '?'})`).join(', ');
    const ok = await confirmDialog({
      title: `Add to ${ev.name}?`,
      body: `${names}${list.length > 8 ? ` and ${list.length - 8} more` : ''}. ${many ? 'They were' : 'It was'} scouted on this event’s days but ${many ? 'have' : 'has'} no event, so ${many ? 'they don’t' : 'it doesn’t'} count in Teams yet.`,
      confirmLabel: many ? 'Add matches' : 'Add match', danger: false,
    });
    if (!ok) return;
    for (const s of list) {
      await updateSubmission(s.id, (now) => (now && !now.eventId
        ? { ...now, eventId: ev.id, event: ev.name, updatedAt: laterThan(now.updatedAt) } : undefined));
    }
    syncNow();
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  return h('ul', { class: 'rows' }, h('li', {}, btn));
}
