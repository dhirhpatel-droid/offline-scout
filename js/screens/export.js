// Export and backup (#export). Works with no signal: the files are made on
// the phone from the matches it holds.

import { backHref } from '../nav.js';
import { h, icon, topbar, formMessage, busy } from '../ui.js';
import { currentGroup, cachedGroups } from '../account.js';
import { isLead } from '../group-rules.js';
import { listAllSubmissions, updateSubmission } from '../db.js';
import { loadConfig } from '../config.js';
import { withCustom } from '../custom-rules.js';
import { cachedQuestions } from '../custom.js';
import { toCsv, toPitCsv, toBackup, readBackup } from '../export-rules.js';
import { kindOf } from '../submissions.js';
import { pitConfig } from '../pit.js';
import { mergeAction } from '../qr-rules.js';
import { syncNow } from '../sync.js';
import { nowScoutingBar } from '../now-scouting.js';

// Phones: the share sheet (Files, Drive, a message). Computers: a download.
async function giveFile(name, content, type) {
  const file = new File([content], name, { type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return 'Shared'; } catch (err) {
      if (err.name === 'AbortError') return null; // closed the share sheet
    }
  }
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'Downloaded';
}

export async function renderExport() {
  const [group, all] = await Promise.all([currentGroup(), listAllSubmissions()]);
  const inGroup = all.filter((s) => s.submittedAt && (!s.groupId || s.groupId === group.id));
  const saved = inGroup.filter((s) => !s.deletedAt && kindOf(s) === 'match');
  const pits = inGroup.filter((s) => !s.deletedAt && kindOf(s) === 'pit');
  const ev = group.currentEvent;
  const here = ev ? saved.filter((s) => s.eventId === ev.id) : [];
  const message = formMessage();
  const stamp = new Date().toLocaleDateString('en-CA');
  const count = (n) => `${n} ${n === 1 ? 'match' : 'matches'}`;

  const csvButton = (label, subs, tag, cls = '') => {
    const btn = h('button', { class: `pill block${cls}`, type: 'button', disabled: !subs.length }, icon('install', 22), label);
    btn.addEventListener('click', () => busy(btn, 'Making it…', async () => {
      const questions = (await cachedQuestions(group.id)).map((q) => ({ ...q, hidden_at: null }));
      // One file per game: different games have different columns.
      for (const id of new Set(subs.map((s) => s.configId))) {
        const config = withCustom(await loadConfig(id), questions);
        const mine = subs.filter((s) => s.configId === id);
        const done = await giveFile(`offline-scout-${group.team_number}-${tag}-${stamp}.csv`, toCsv(config, mine), 'text/csv');
        if (done) message.show(`${done}: ${count(mine.length)}.`, 'info');
      }
    }));
    return btn;
  };

  const pitBtn = pits.length ? h('button', { class: 'pill secondary block', type: 'button' }, icon('install', 22), `Pit reports (${pits.length})`) : null;
  pitBtn?.addEventListener('click', () => busy(pitBtn, 'Making it…', async () => {
    const questions = (await cachedQuestions(group.id)).map((q) => ({ ...q, hidden_at: null }));
    for (const id of new Set(pits.map((s) => s.configId))) {
      const config = pitConfig(await loadConfig(id.replace(/\.pit$/, '')), questions);
      const done = await giveFile(`offline-scout-${group.team_number}-pits-${stamp}.csv`, toPitCsv(config, pits.filter((s) => s.configId === id)), 'text/csv');
      if (done) message.show(`${done}: ${pits.length} pit ${pits.length === 1 ? 'report' : 'reports'}.`, 'info');
    }
  }));

  const backupBtn = h('button', { class: 'pill secondary block', type: 'button', disabled: !inGroup.length }, icon('install', 22), 'Save a backup file');
  backupBtn.addEventListener('click', () => busy(backupBtn, 'Making it…', async () => {
    const done = await giveFile(`offline-scout-${group.team_number}-backup-${stamp}.json`, toBackup(inGroup), 'application/json');
    if (done) message.show(`${done}: a backup of ${count(saved.length)}${pits.length ? ` and ${pits.length} pit ${pits.length === 1 ? 'report' : 'reports'}` : ''}.`, 'info');
  }));

  const picker = h('input', { type: 'file', accept: '.json,application/json', class: 'visually-hidden', id: 'backup-file', tabindex: '-1', 'aria-hidden': 'true' });
  const restoreBtn = h('button', { class: 'pill secondary block', type: 'button', onclick: () => picker.click() }, 'Read a backup file');
  picker.addEventListener('change', () => busy(restoreBtn, 'Reading…', async () => {
    const [file] = picker.files;
    picker.value = '';
    if (!file) return;
    const { subs, skipped, error } = readBackup(await file.text(), new Set((await cachedGroups()).map((g) => g.id)));
    if (error) { message.show(error, 'error'); return; }
    let added = 0;
    for (const s of subs) {
      // The same rule as sync and QR: the later edit wins, nothing doubles.
      await updateSubmission(s.id, (local) => {
        if (mergeAction(local, s) === 'have') return undefined;
        added += 1;
        return s;
      });
    }
    message.show([`${added} added or updated, ${subs.length - added} already here.`,
      skipped ? `${skipped} skipped (another group, or damaged).` : ''].filter(Boolean).join(' '), 'info');
    syncNow();
  }));

  const el = h('div', { class: 'screen' },
    topbar('Export and backup', backHref('#group')),
    h('main', { class: 'content' },
      message.el,
      h('p', { class: 'group-lede' }, isLead(group) || group.settings?.scoutsSeeAll
        ? 'Your group’s matches on this phone. Works with no signal.' : 'The matches on this phone. Works with no signal.'),
      h('h2', { class: 'section-h' }, 'Spreadsheet'),
      h('p', { class: 'plain setting-note' }, 'One row per saved match, with every answer. Opens in Google Sheets or Excel.'),
      h('div', { class: 'actions export-actions' },
        ev ? csvButton(`${ev.name} (${here.length})`, here, 'event') : null,
        !ev || saved.length !== here.length ? csvButton(`All matches (${saved.length})`, saved, 'all', ev ? ' secondary' : '') : null,
        pitBtn),
      h('h2', { class: 'section-h' }, 'Backup file'),
      h('p', { class: 'plain setting-note' }, 'A full copy that any phone in your group can read back in. Matches already there aren’t doubled.'),
      h('div', { class: 'actions export-actions' }, backupBtn, restoreBtn, picker)),
    await nowScoutingBar());
  return { el };
}
