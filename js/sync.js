// Sync: sends this phone's Submissions to the group and downloads the
// group's changes, whenever there's signal. The rules are in sync-rules.js.
//
// When it runs: when the app opens, when signal comes back, right after a
// match is saved, and every minute while the app is on screen. Only one sync
// runs at a time. Without signal it simply does nothing; nothing is lost.
//
// What the phone remembers (IndexedDB settings):
//   pull:<groupId>:<who> – the server time of the last change downloaded for
//                    a group. <who> is the person and what they may see, so a
//                    Scout who becomes a Lead downloads everything again.
//   lastSyncAt     – when a sync last finished

import { sb, isOnline } from './supabase.js';
import { currentUser, cachedGroups, currentGroup, refreshAccount } from './account.js';
import {
  listAllSubmissions, updateSubmission, getSetting, setSetting,
} from './db.js';
import { toServer, decide, fromServer, hasUnsentChanges, claim, afterSend, canSend } from './sync-rules.js';
import { refreshCurrentEvent } from './events.js';
import { isLead } from './group-rules.js';
import { downloadQuestions } from './custom.js';
import { downloadAnnouncements } from './announcements.js';

let running = null;
// The last sync's result, so screens drawn later can show it too.
export let lastResult = null;

// Start a sync (or join the one already running). Resolves to a summary:
// { ok, sent, received, waiting, error? }
export function syncNow() {
  running ??= doSync().finally(() => { running = null; });
  return running;
}

export async function unsentCount() {
  // Everything this phone will send: your matches, a Lead's edits to Scouts'
  // matches, and scanned QR copies. (Matches another Scout left on a shared
  // phone wait for them, so they don't count.)
  const me = (await currentUser())?.id;
  const leads = leadGroups(await cachedGroups());
  return (await listAllSubmissions()).filter((s) => hasUnsentChanges(s) && canSend(s, me, leads)).length;
}

const leadGroups = (groups) => new Set(groups.filter(isLead).map((g) => g.id));

// Apply a row from the server to this phone, in one step with reading the
// phone's copy (so an edit made meanwhile is seen, not overwritten).
// refused: the server said no to this phone's edit, so its version comes back.
async function applyRow(row, { refused = false } = {}) {
  let changed = false;
  await updateSubmission(row.id, (local) => {
    const remote = fromServer(row);
    if (local && !hasUnsentChanges(local) && local.updatedAt === remote.updatedAt) return undefined; // have it
    const action = refused ? 'replace' : decide(local, row);
    if (action === 'keep' || action === 'skip') return undefined;
    changed = true;
    return remote; // a deleted one is kept, marked, so it can be restored
  });
  return changed;
}

async function fetchRow(id) {
  const { data, error } = await sb.from('submissions').select('*').eq('id', id).limit(1);
  if (error) throw error;
  return data?.[0] ?? null;
}

async function doSync() {
  const result = { ok: false, sent: 0, received: 0, waiting: 0, refused: 0 };
  const user = await currentUser();
  if (!user || !isOnline()) {
    result.waiting = await unsentCount();
    return finish(result, isOnline() ? 'signed-out' : 'offline');
  }
  try {
    await refreshAccount();
    const groups = await cachedGroups();
    const myGroupIds = new Set(groups.map((g) => g.id));
    const current = await currentGroup();
    const leads = leadGroups(groups);

    // 1. Send: everything with changes the server hasn't got. One that fails
    //    stays waiting, and the others still go.
    let sendError = null;
    for (let sub of await listAllSubmissions()) {
      if (!hasUnsentChanges(sub)) continue;
      if (!canSend(sub, user.id, leads)) continue;
      sub = claim(sub, { userId: user.id, groupId: current?.id });
      if (!myGroupIds.has(sub.groupId)) continue; // not in that group any more: keep it on the phone
      const { data, error } = await sb.rpc('save_submission', { s: toServer(sub) });
      if (error) {
        // Another Scout's match the database won't take from a Lead (they left
        // the group): it stays on this phone, and isn't a signal problem.
        const mine = !sub.scoutId || sub.scoutId === user.id;
        if (mine || error.code !== '42501') sendError ??= error;
        continue;
      }
      if (data === 'saved') {
        await updateSubmission(sub.id, (local) => afterSend(local, sub));
        result.sent += 1;
        continue;
      }
      // 'older': the server has this version already (the reply got lost last
      // time) or a newer edit. 'denied': not ours to change. Either way, take
      // the server's version now, so the phone never shows a change the group
      // didn't get, or keeps retrying one it can't have.
      const row = await fetchRow(sub.id).catch((err) => { sendError ??= err; return null; });
      if (data === 'denied' && sub.viaQr) {
        // A scanned copy newer than the server's: the Scout's own phone will
        // send it, so keep showing it here and stop retrying.
        await updateSubmission(sub.id, (local) => afterSend(local, sub));
      } else if (row) {
        if (await applyRow(row, { refused: data === 'denied' })) result.received += 1;
        if (data === 'denied') result.refused += 1;
      }
    }

    // 2. Download: what changed in each of my groups since last time.
    for (const g of groups) {
      const cursorKey = `pull:${g.id}:${user.id}:${g.role}:${Boolean(g.settings?.scoutsSeeAll)}`;
      let cursor = (await getSetting(cursorKey)) ?? '1970-01-01T00:00:00Z';
      // Look back a minute: when many phones send at once, a save that
      // started earlier can finish after one already downloaded. Repeats
      // are skipped below.
      let since = new Date(new Date(cursor).getTime() - 60_000).toISOString();
      for (;;) {
        const { data: rows, error } = await sb.from('submissions').select('*')
          .eq('group_id', g.id).gte('server_updated_at', since)
          .order('server_updated_at').limit(500);
        if (error) throw error;
        for (const row of rows) {
          if (cursor < row.server_updated_at) cursor = row.server_updated_at;
          if (await applyRow(row)) result.received += 1;
        }
        await setSetting(cursorKey, cursor);
        if (rows.length < 500 || cursor === since) break; // (500 with one time: can't page further)
        since = cursor;
      }
    }

    // 3. Keep the Current event's schedule and scores fresh on this phone.
    await refreshCurrentEvent().catch((err) => console.warn('Event refresh failed:', err));
    // 4. The group's Custom questions, so new matches show them offline.
    if (current) await downloadQuestions(current.id).catch((err) => console.warn('Questions download failed:', err));
    // 5. Announcements from the group's Leads.
    if (current) {
      const news = await downloadAnnouncements(current.id).catch((err) => console.warn('Announcements download failed:', err));
      result.announcements = Boolean(news?.changed);
    }

    if (sendError) throw sendError; // after downloading, so the rest still came in
    result.ok = true;
    result.waiting = await unsentCount();
    await setSetting('lastSyncAt', new Date().toISOString());
    return finish(result);
  } catch (err) {
    console.warn('Sync failed (will try again):', err);
    result.waiting = await unsentCount();
    return finish(result, err.message ?? String(err));
  }
}

// Tell the screens (they listen for "scout-sync" and refresh their status).
function finish(result, error) {
  if (error) result.error = error;
  lastResult = result;
  window.dispatchEvent(new CustomEvent('scout-sync', { detail: result }));
  return result;
}

// Runs sync at the right moments. Called once from app.js.
export function startAutoSync() {
  syncNow();
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncNow();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') syncNow();
  }, 60_000);
}

// The phrase for "where are my matches?" in the Home and My matches footers.
//   { text, state: 'waiting' | 'failed' | 'sent' | 'none' }
export function sendStatus({ unsent, lastSyncAt, result }) {
  if (unsent && result?.error && result.error !== 'offline' && result.error !== 'signed-out') {
    return { state: 'failed', text: 'Couldn’t reach your group. Your matches are safe on this phone.' };
  }
  if (result?.refused) {
    return { state: 'failed', text: 'A change wasn’t allowed by your group, so the group’s version is back.' };
  }
  if (unsent) return { state: 'waiting', text: `Saved on this phone · ${unsent} to send` };
  if (lastSyncAt) return { state: 'sent', text: `All sent · ${timeAgo(lastSyncAt)}` };
  return { state: 'none', text: 'Works with no signal' };
}

export function timeAgo(iso) {
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
