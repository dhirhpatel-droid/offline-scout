// Matches: the Submissions on this phone, newest first, grouped by event.
//   #saved           – my matches
//   #saved/everyone  – everyone's (Leads, or Scouts if the group allows it)
// Tap one to view or edit it (delete is inside).

import { backHref } from '../nav.js';
import { loadConfig, isScored } from '../config.js';
import { h, icon, busy, bumper, topbar } from '../ui.js';
import {
  listRecords, getSetting, listDeleted, restoreSubmission, listDiscarded, restoreDiscarded,
} from '../db.js';
import { positionLabel, matchCode, syncStatus, needsSync, kindOf } from '../submissions.js';
import { nowScoutingBar } from '../now-scouting.js';
import { currentUser, currentGroup } from '../account.js';
import { isLead, qrOn } from '../group-rules.js';
import { strayRow } from './strays.js';
import { syncNow, sendStatus, lastResult } from '../sync.js';
import { isOnline } from '../supabase.js';

export async function renderSaved({ param }) {
  const [records, bar, me, group, lastSyncAt] = await Promise.all([
    listRecords(), nowScoutingBar(), currentUser(), currentGroup(), getSetting('lastSyncAt'),
  ]);
  const all = records.filter((s) => kindOf(s) === 'match');
  const canSeeAll = isLead(group) || group?.settings?.scoutsSeeAll === true;
  const everyone = canSeeAll && param === 'everyone';
  // "Mine" = scouted by me (matches from before accounts existed count as mine).
  const mine = (s) => !s.scoutId || s.scoutId === me?.id;
  const inGroup = (s) => !s.groupId || s.groupId === group?.id;
  const submissions = all.filter((s) => inGroup(s) && (everyone || mine(s)));
  // The status counts everything waiting to be sent; QR codes carry matches only.
  const waiting = records.filter((s) => mine(s) && needsSync(s));
  const unsent = waiting.length;
  const forQr = waiting.filter((s) => kindOf(s) === 'match').length;
  const scored = await gamesWithPoints(submissions);

  // Group by event, keeping newest-first order.
  const byEvent = new Map();
  for (const s of submissions) {
    const key = s.event || 'No event';
    if (!byEvent.has(key)) byEvent.set(key, []);
    byEvent.get(key).push(s);
  }

  const switcher = canSeeAll ? h('div', { class: 'segmented wide list-switch', role: 'group', 'aria-label': 'Whose matches' },
    h('a', { class: 'seg-link', href: '#saved', 'aria-current': everyone ? null : 'page' }, 'Mine'),
    h('a', { class: 'seg-link', href: '#saved/everyone', 'aria-current': everyone ? 'page' : null }, 'Everyone')) : null;

  const body = submissions.length
    ? [...byEvent].map(([event, subs]) => h('section', {},
        h('h2', { class: 'section-h' }, `${event} · ${subs.length}`),
        h('ul', { class: 'submission-list' }, subs.map((s) => h('li', {}, submissionRow(s, submissions, everyone, scored.has(s.configId)))))))
    : h('div', { class: 'empty-state' },
        h('h2', {}, everyone ? 'No matches from your group yet' : 'No matches yet'),
        h('p', {}, everyone
          ? 'Matches your scouts save show up here once their phones have had signal.'
          : 'Matches you save show up here, even with no signal.'),
        everyone ? null : h('a', { class: 'pill', href: '#match' }, 'Start scouting'));

  // Footer: where my matches are, and a way to send now that says what happened.
  const st = sendStatus({ unsent, lastSyncAt, result: lastResult });
  const statusEl = h('p', { class: `status ${st.state}`, role: 'status' },
    icon(st.state === 'sent' ? 'check' : 'device', 18), h('span', {}, st.text));
  // Offline there's nothing to send with: the status line says they'll send
  // later, and with QR backup on, the Scout can show them as QR codes instead.
  // Phones often *think* they have signal in a gym (venue wifi, one bar) when
  // sending fails, so with QR backup on, Show as QR is always there too.
  const sendBtn = unsent && isOnline() ? h('button', { class: 'pill', type: 'button' }, 'Send now') : null;
  // Show as QR is a row at the top of the list (the bottom bar stays calm:
  // the status and, with signal, Send now).
  const qrRow = forQr && qrOn(group) ? h('ul', { class: 'rows' }, h('li', {}, h('a', { class: 'row', href: '#qr' },
    h('span', { class: 'row-main' }, h('span', { class: 'title' }, 'Show my matches as QR'),
      h('span', { class: 'sub' }, `${forQr} waiting · for your Lead to scan`)), icon('next', 20)))) : null;
  sendBtn?.addEventListener('click', () => busy(sendBtn, 'Sending…', async () => {
    const r = await syncNow();
    if (r.error) statusEl.replaceChildren(icon('device', 18), h('span', {}, sendStatus({ unsent: r.waiting, result: r }).text));
  }));

  const el = h('div', { class: 'screen' },
    topbar('Matches', backHref('#home')),
    h('main', { class: 'content' }, switcher, qrRow, strayRow(all, group, me?.id), body, await recentlyDeleted(everyone, mine, inGroup)),
    bar,
    h('footer', { class: 'bottombar' },
      statusEl,
      sendBtn),
  );
  return { el };
}

// Deleted matches and discarded ones, folded away, each with Restore. A
// restored match counts as a new edit, so it comes back for the group too.
async function recentlyDeleted(everyone, mine, inGroup) {
  const [deleted, discarded] = await Promise.all([listDeleted(), listDiscarded()]);
  const redraw = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
  const row = (sub, what, restore) => {
    const code = `${kindOf(sub) === 'pit' ? 'Pit' : matchCode(sub.summary)} · ${sub.summary?.team ?? 'no team'}`;
    const btn = h('button', { class: 'small-btn', type: 'button', 'aria-label': `Restore ${code}` }, 'Restore');
    btn.addEventListener('click', () => busy(btn, 'Restoring…', restore));
    return h('li', { class: 'row' }, h('div', {}, h('div', { class: 'title num' }, code), h('div', { class: 'sub' }, what)), btn);
  };
  const items = [
    ...discarded.filter(inGroup).map((d) => row(d, 'Discarded before saving', async () => { await restoreDiscarded(d.id); location.hash = '#match'; })),
    ...deleted.filter((s) => kindOf(s) !== 'picks' && inGroup(s) && (everyone || mine(s))).map((s) => row(s, `Deleted · by ${s.summary?.scout ?? 'a scout'}`,
      async () => { await restoreSubmission(s.id); syncNow(); redraw(); })),
  ];
  return items.length ? h('details', { class: 'team-list' },
    h('summary', {}, `Recently deleted (${items.length})`, icon('next', 18)),
    h('ul', { class: 'rows' }, items)) : null;
}

// The games (config ids) among these matches that have points to show.
async function gamesWithPoints(subs) {
  const scored = new Set();
  for (const id of new Set(subs.map((s) => s.configId))) {
    // A game this phone doesn't have: keep showing the points it was saved with.
    if (await loadConfig(id).then(isScored, () => true)) scored.add(id);
  }
  return scored;
}

// One row: the alliance position as a coloured block, the match and team,
// the points, and where the data is. The status chip only shows when rows
// differ, so it means something when it's there.
export function submissionRow(sub, all = [sub], showScout = false, points = true) {
  const mixed = new Set(all.map((x) => syncStatus(x).state)).size > 1;
  const { team, position, alliance, scout } = sub.summary ?? {};
  const code = matchCode(sub.summary);
  const where = position ? positionLabel(position) : '';
  const time = new Date(sub.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const status = syncStatus(sub);

  return h('a', {
    class: 'submission-row', href: `#match/${sub.id}`,
    'aria-label': `${code}, team ${team ?? 'not set'}, ${where || 'no position'}, by ${scout ?? 'unknown'}, ${points ? `${sub.estimatedPoints} estimated points, ` : ''}${status.text}`,
  },
    // The team as its bumper; the position is written out below it.
    h('span', { class: 'submission-team', 'aria-hidden': 'true' }, bumper(team, alliance)),
    h('span', { class: 'submission-main' },
      h('span', { class: 'submission-title num' }, code),
      h('span', { class: 'sub' }, [where, sub.summary?.noShow ? 'no-show' : null, showScout && scout, `saved ${time}`].filter(Boolean).join(' · '))),
    h('span', { class: 'pts' },
      points ? [h('span', { class: 'value num' }, sub.estimatedPoints),
        h('span', { class: 'pts-unit', 'aria-hidden': 'true' }, 'est. pts')] : icon('next', 20),
      mixed ? h('span', { class: `sync-chip ${status.state}` }, status.state === 'sent' ? 'Sent' : 'Not sent') : null),
  );
}
