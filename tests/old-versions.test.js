// Matches scouted with an earlier version of a game must keep their points
// after the game config changes. The fixtures are the real configs that were
// live before (from git history); every value below is TEST data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { estimatePoints, pointsBySection } from '../js/scoring.js';
import { teamRows, fieldSummary } from '../js/team-stats.js';
import { formFields } from '../js/config.js';
import { pack, unpack } from '../js/qr-rules.js';
import { newSubmission, refresh } from '../js/submissions.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const now = read('../configs/ftc-2026-biobuzz.json');
const OLD = [read('./fixtures/biobuzz-v5.json'), read('./fixtures/biobuzz-v7.json')];

// Every scoring field answered: counters 1, 2, 3 (under any max), toggles Yes.
function fullMatch(config) {
  const values = {};
  let n = 0;
  for (const s of config.sections) for (const f of s.fields) {
    if (!f.points) continue;
    values[`${s.id}.${f.id}`] = f.type === 'toggle' ? true : (n++ % 3) + 1;
  }
  return values;
}

for (const old of OLD) {
  test(`a version ${old.version} match keeps its points, total and per period`, () => {
    const values = fullMatch(old);
    assert.ok(estimatePoints(old, values) > 0);
    assert.equal(estimatePoints(now, values), estimatePoints(old, values));
    assert.deepEqual(pointsBySection(now, values), pointsBySection(old, values));
    const sub = { id: 'x', values, summary: { team: 1, match: 1, level: 'qual' } };
    assert.equal(teamRows(now, [sub])[0].avg, estimatePoints(old, values));
  });
}

test('retired questions are not asked in a new match, but show on an old one that answered them', () => {
  const ids = (values) => now.sections.flatMap((s) => formFields(s, values).map((f) => `${s.id}.${f.id}`));
  assert.ok(!ids({}).includes('teleop.garden'));
  assert.ok(ids({ 'teleop.garden': 3 }).includes('teleop.garden'));
});

test('the Team page lists a retired question only when someone answered it', () => {
  const sub = (values) => ({ id: 'x', values, summary: { team: 1, match: 1, level: 'qual' } });
  const labels = (values) => fieldSummary(now, [sub(values)]).map((f) => f.label);
  const old = labels({ 'teleop.garden': 3 });
  assert.equal(old.length, labels({}).length + 1);
});

test('an old match can be copied by QR to a phone on the newest version', () => {
  const s = newSubmission(now, { scout: 'TEST', match: 3, position: 'red1' });
  Object.assign(s.values, { 'pre.team': 101, 'teleop.garden': 4, 'teleop.cell': 2 });
  Object.assign(s, { configVersion: 7, groupId: crypto.randomUUID(), scoutId: crypto.randomUUID() });
  refresh(now, s);
  s.submittedAt = s.updatedAt;
  const { sub, error } = unpack(pack(now, s), { [now.id]: now });
  assert.equal(error, undefined);
  assert.deepEqual(sub.values, s.values);
  assert.equal(sub.configVersion, 7);
  assert.equal(sub.estimatedPoints, 8);
});
