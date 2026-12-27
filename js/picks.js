// The pick list (GLOSSARY.md), the rules: the Teams a group would like to
// play with, in the order its Leads choose. The app never orders it.
// Pure functions, tested in tests/picks.test.js.
//
// One list per group and Event, saved like a Submission (docs/adr/0005) so
// every Lead's phone has it. If two Leads change it at once, the later change wins.

import { laterThan } from './submissions.js';

// The same id on every phone, worked out from the group and Event, so two
// Leads who both start a list with no signal end up with one.
export async function picksId(groupId, eventId) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`picks:${groupId}:${eventId}`))).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80; // marks it as a UUID made from data (version 8)
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function newPicks(config, id, { scout, scoutId, groupId, event }, now = new Date()) {
  const at = now.toISOString();
  return { id, configId: `${config.id}.picks`, configVersion: config.version, groupId, scoutId, eventId: event.id, event: event.name,
    values: {}, summary: { scout, level: null, match: null, team: null, position: null, alliance: null },
    estimatedPoints: 0, createdAt: at, updatedAt: at, submittedAt: at, syncedAt: null };
}

const numbers = (text) => [...new Set(String(text ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))];
// { order: [teams, best first], taken: Set of teams already picked }
export function readPicks(record) {
  const order = numbers(record?.values?.['picks.order']);
  return { order, taken: new Set(numbers(record?.values?.['picks.taken'])) };
}
export const writePicks = (record, { order, taken }, now = new Date()) => ({
  ...record, deletedAt: null, updatedAt: laterThan(record.updatedAt, now),
  values: { 'picks.order': order.join(','), 'picks.taken': [...taken].join(',') },
});

// Changes: each takes { order, taken } and returns a new one.
export const addPick = (p, team) => (p.order.includes(team) ? p : { ...p, order: [...p.order, team] });
export const removePick = (p, team) => ({ ...p, order: p.order.filter((t) => t !== team) });
export function movePick(p, team, to) {
  if (!p.order.includes(team)) return p;
  const order = p.order.filter((t) => t !== team);
  order.splice(Math.max(0, Math.min(order.length, to)), 0, team);
  return { ...p, order };
}
export function toggleTaken(p, team) {
  const taken = new Set(p.taken);
  if (!taken.delete(team)) taken.add(team);
  return { ...p, taken };
}
