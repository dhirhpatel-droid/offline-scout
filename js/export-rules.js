// Getting data out (and back in), the rules: no files, no screen, tested in
// tests/export-rules.test.js.
//   CSV    – one row per Submission, for Google Sheets or Excel
//   backup – every Submission exactly as the phone keeps it (JSON), which any
//            phone in the group can read back in

import { estimatePoints, fieldKey } from './scoring.js';
import { isAnswered, isScored } from './config.js';
import { allianceOf, kindOf } from './submissions.js';

// Text that starts like a formula would RUN in a spreadsheet, so notes get a
// leading ' (the spreadsheet's own sign for "this is text").
const cell = (v) => {
  if (v === undefined || v === null) return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

// Submissions of ONE game → CSV text. Columns: about the match, the points,
// then every question in the game's order (older ones only if answered).
const answer = (f, v) => {
  const option = f.type === 'choice' && f.options?.find((o) => o.value === v);
  return option ? option.label : v;
};
// The first character tells Excel the text is UTF-8 (é, –, ’).
const sheet = (lines) => `\ufeff${lines.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;

export function toCsv(config, subs) {
  const points = isScored(config); // no points column before a game has points
  const fields = config.sections.flatMap((s) => s.fields
    .filter((f) => !f.role || ['noShow', 'redScore', 'blueScore'].includes(f.role))
    .map((f) => ({ ...f, key: fieldKey(s.id, f.id), head: `${s.label}: ${f.label}` })))
    .filter((f) => f.retired === undefined || subs.some((s) => isAnswered(s.values?.[f.key])));
  const order = (s) => (s.summary?.level === 'playoff' ? 1e6 : 0) + (s.summary?.match ?? 0);
  const rows = [...subs].sort((a, b) => order(a) - order(b) || String(a.summary?.position).localeCompare(String(b.summary?.position)))
    .map((s) => [s.event, s.summary?.level === 'playoff' ? 'Playoff' : 'Qualification', s.summary?.match, s.summary?.team,
      s.summary?.position, s.summary?.scout, ...(points ? [estimatePoints(config, s.values ?? {})] : []),
      ...fields.map((f) => answer(f, s.values?.[f.key])), s.submittedAt, s.id]);
  const head = ['Event', 'Level', 'Match', 'Team', 'Position', 'Scout', ...(points ? ['Estimated points'] : []), ...fields.map((f) => f.head), 'Saved at', 'ID'];
  return sheet([head, ...rows]);
}

// Pit reports → CSV text: one row per report, by team. A photo doesn't fit
// in a spreadsheet cell, so its column only says whether there is one.
export function toPitCsv(config, reports) {
  const fields = config.sections.flatMap((s) => s.fields.map((f) => ({ ...f, key: fieldKey(s.id, f.id), head: `${s.label}: ${f.label}` })));
  const rows = [...reports].sort((a, b) => a.summary.team - b.summary.team).map((s) => [s.event, s.summary.team, s.summary.scout,
    ...fields.map((f) => (f.type === 'photo' ? Boolean(s.values?.[f.key]) : answer(f, s.values?.[f.key]))), s.updatedAt, s.id]);
  return sheet([['Event', 'Team', 'Scout', ...fields.map((f) => f.head), 'Saved at', 'ID'], ...rows]);
}

const KIND = 'offline-scout-backup';
export const toBackup = (subs, now = new Date()) =>
  JSON.stringify({ kind: KIND, version: 1, madeAt: now.toISOString(), submissions: subs }, null, 1);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isTime = (t) => typeof t === 'string' && Number.isFinite(Date.parse(t));
const iso = (t) => (isTime(t) ? new Date(t).toISOString() : null);
const plain = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
const num = (v) => (Number.isFinite(v) ? v : null);
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);

// A backup file's text → { subs, skipped } or { error }. Only matches for
// groups you're in, and only what a Submission can hold: a file can be edited
// by anyone, so nothing in it is trusted.
export function readBackup(raw, groupIds) {
  let data;
  try { data = JSON.parse(raw); } catch { return { error: 'That file isn’t an Offline Scout backup.' }; }
  if (data?.kind !== KIND || !Array.isArray(data.submissions)) return { error: 'That file isn’t an Offline Scout backup.' };
  if (data.version !== 1) return { error: 'That backup comes from a newer version of Offline Scout. Update this phone first.' };
  const subs = [];
  for (const s of data.submissions) {
    const ok = s && UUID.test(s.id ?? '') && groupIds.has(s.groupId) && UUID.test(s.scoutId ?? '')
      && (s.eventId == null || UUID.test(s.eventId)) && typeof s.configId === 'string' && Number.isInteger(s.configVersion)
      && [s.createdAt, s.updatedAt, s.submittedAt].every(isTime) && s.values && typeof s.values === 'object';
    if (!ok) continue;
    const position = /^(red|blue)\d?$/.test(s.summary?.position ?? '') ? s.summary.position : null;
    subs.push({
      id: s.id, groupId: s.groupId, scoutId: s.scoutId, eventId: s.eventId ?? null, event: text(s.event, 120) ?? '',
      configId: s.configId, configVersion: s.configVersion,
      values: Object.fromEntries(Object.entries(s.values).filter(([k, v]) => /^[a-z]\w*\.[\w-]+$/i.test(k) && plain(v))),
      summary: { scout: text(s.summary?.scout, 60), level: kindOf(s) !== 'match' ? null : s.summary?.level === 'playoff' ? 'playoff' : 'qual',
        match: num(s.summary?.match), team: num(s.summary?.team), position, alliance: allianceOf(position),
        ...(s.summary?.noShow === true ? { noShow: true } : {}) },
      estimatedPoints: num(s.estimatedPoints) ?? 0,
      createdAt: iso(s.createdAt), updatedAt: iso(s.updatedAt), submittedAt: iso(s.submittedAt), deletedAt: iso(s.deletedAt),
      syncedAt: null, // the next sync finds out whether the group has it
    });
  }
  return { subs, skipped: data.submissions.length - subs.length };
}
