import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toCsv, toBackup, readBackup } from '../js/export-rules.js';
import { compareRows, strays } from '../js/team-stats.js';
import { newSubmission, refresh } from '../js/submissions.js';

const config = JSON.parse(readFileSync(new URL('../configs/ftc-2026-biobuzz.json', import.meta.url)));
const group = crypto.randomUUID();
// TEST data
function match(number, team, values = {}) {
  const s = newSubmission(config, { scout: 'TEST', match: number, position: 'red1' });
  Object.assign(s.values, { 'pre.team': team }, values);
  Object.assign(s, { groupId: group, scoutId: crypto.randomUUID() });
  refresh(config, s);
  s.submittedAt = s.updatedAt;
  return s;
}

test('CSV: one line per match, in match order, with points and answers', () => {
  const csv = toCsv(config, [match(12, 101, { 'auto.leave': true }), match(3, 202, { 'teleop.gardenPollen': 7 })]);
  const lines = csv.slice(1).trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /,3,202,red1,TEST,7,/);
  assert.match(lines[2], /,12,101,red1,TEST,3,/);
  assert.ok(!lines[0].includes('older matches'));
});
test('CSV: notes with commas, quotes and formulas are safe in a spreadsheet', () => {
  const csv = toCsv(config, [match(1, 1, { 'post.notes': '=HYPERLINK("x"), wow' })]);
  assert.ok(csv.includes(`"'=HYPERLINK(""x""), wow"`));
});
test('a backup reads back exactly, for groups you are in', () => {
  const s = match(4, 303, { 'end.park': true });
  const { subs, skipped } = readBackup(toBackup([s]), new Set([group]));
  assert.equal(skipped, 0);
  assert.deepEqual(subs[0].values, s.values);
  assert.deepEqual(subs[0].summary, s.summary);
  assert.equal(subs[0].updatedAt, s.updatedAt);
  assert.deepEqual(readBackup(toBackup([s]), new Set()).subs, []);
});
test('a file that is not a backup is refused, and damaged matches are skipped', () => {
  assert.match(readBackup('hello', new Set()).error, /isn’t/);
  assert.match(readBackup('{"a":1}', new Set()).error, /isn’t/);
  assert.equal(readBackup(toBackup([{ ...match(1, 1), id: '<b>' }]), new Set([group])).skipped, 1);
});
test('comparing teams lines up averages, and a team nobody scouted has no numbers', () => {
  const subs = [match(1, 101, { 'auto.hiveTips': 1 }), match(2, 101, { 'auto.hiveTips': 2 }), match(1, 202)];
  const { totals, details } = compareRows(config, subs, [101, 202, 303]);
  assert.deepEqual(totals[0].values, [30, 0, null]);
  const tips = details.find((d) => d.section === 'Auto').rows.find((r) => r.label === 'HIVE TIPs');
  assert.deepEqual(tips.values, [1.5, 0, null]);
});
test('only matches from the event’s own days can be added to it', () => {
  const at = (day) => ({ ...match(1, 1), createdAt: `${day}T17:00:00.000Z`, eventId: null });
  const ev = { id: 'e', starts_on: '2026-12-12', ends_on: '2026-12-12' };
  const all = [at('2026-12-12'), at('2026-12-01')];
  assert.equal(strays(all, { id: group, role: 'lead' }, ev, 'me').length, 1);
  assert.equal(strays(all, { id: group, role: 'scout' }, ev, 'me').length, 0);
});
