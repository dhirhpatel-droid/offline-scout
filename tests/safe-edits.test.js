// The three rules that stop a sync from losing an edit (js/sync-rules.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterSend, canSend } from '../js/sync-rules.js';
import { needsSync, laterThan } from '../js/submissions.js';

const T1 = '2026-12-25T10:00:00.000Z';
const T2 = '2026-12-25T10:05:00.000Z';
const base = { id: 'a', submittedAt: T1, updatedAt: T1, syncedAt: null, values: { x: 1 } };

test('nothing changed while sending: marked as sent', () => {
  assert.equal(needsSync(afterSend(base, base)), false);
});
test('edited while sending: the edit stays and is sent next', () => {
  const after = afterSend({ ...base, updatedAt: T2, values: { x: 2 } }, base);
  assert.deepEqual(after.values, { x: 2 });
  assert.equal(needsSync(after), true);
});
test('deleted while sending: it stays deleted and the delete is sent next', () => {
  const after = afterSend({ ...base, updatedAt: T2, deletedAt: T2 }, base);
  assert.equal(after.deletedAt, T2);
  assert.equal(needsSync(after), true);
});
test('wiped from the phone while sending (signed out): it does not come back', () => {
  assert.equal(afterSend(undefined, base), undefined);
});
test('who sends what: your own, scanned copies, and a Lead sends edits to their group', () => {
  const lead = new Set(['g1']);
  assert.equal(canSend({ scoutId: 'me' }, 'me', new Set()), true);
  assert.equal(canSend({ scoutId: 'maya', viaQr: true }, 'me', new Set()), true);
  assert.equal(canSend({ scoutId: 'maya', groupId: 'g1' }, 'me', lead), true);
  assert.equal(canSend({ scoutId: 'maya', groupId: 'g2' }, 'me', lead), false);
  assert.equal(canSend({ scoutId: 'maya', groupId: 'g1' }, 'me', new Set()), false);
});
test('a phone clock that jumps back still makes each edit newer than the last', () => {
  assert.equal(laterThan(T2, new Date(T1)) > T2, true);
  assert.equal(laterThan(T1, new Date(T2)), T2);
});
