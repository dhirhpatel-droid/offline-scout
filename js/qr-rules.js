// QR backup (docs/adr/0004), the rules: turning one Submission into the short
// text inside a QR code, and back. No network, no camera; tested in
// tests/qr-rules.test.js.
//
// The text is "OS1:" followed by a JSON array. To keep each code small enough
// to scan off a phone screen, field names aren't sent: the answers are listed
// in the Game config's own order, so both phones must have the same config
// version (checked when scanning). Times are milliseconds in base 36.
//
//   [format, id, groupId, eventId, scoutId, scoutName, event, configId,
//    configVersion, createdAt, updatedAt, submittedAt, deletedAt,
//    [answers in config order], { answers not in the config, e.g. Custom questions },
//    [which code this is, how many the Scout is showing] (optional)]

import { fieldKey } from './scoring.js';
import { refresh } from './submissions.js';

export const PREFIX = 'OS1:';
const FORMAT = 1;
// Format 2 is the same, but the answers carry their names. It's longer, and
// used for a match scouted with an older version of the game, where the order
// of the questions was different.
const NAMED = 2;

const toTime = (iso) => (iso ? Date.parse(iso).toString(36) : 0);
const fromTime = (t) => (t ? new Date(parseInt(t, 36)).toISOString() : null);
// A time in a scanned code: base 36, and a real date (else the code is bad).
const goodTime = (t) => t === 0 || (typeof t === 'string' && /^[0-9a-z]{1,12}$/.test(t) && Number.isFinite(parseInt(t, 36)));
// What an answer can be. Anything else in a code is left out.
const plainValue = (v) => typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && v.length <= 2000);
const CUSTOM_KEY = /^[a-z][a-z0-9_]*\.custom-[0-9a-f-]{36}$/;
const configKeys = (config) => config.sections.flatMap((s) => s.fields.filter((f) => f.retired === undefined).map((f) => fieldKey(s.id, f.id)));

// One Submission → the text for one QR code. part = [i, n] when the Scout is
// showing n codes, so the Lead's screen can say "Maya: 3 of 4".
export function pack(config, sub, part = null) {
  const keys = configKeys(config);
  const named = sub.configVersion !== config.version;
  const answers = named ? [] : keys.map((k) => sub.values?.[k] ?? null);
  while (answers.length && answers.at(-1) === null) answers.pop(); // trailing blanks cost bytes
  const extra = Object.fromEntries(Object.entries(sub.values ?? {}).filter(([k, v]) => (named || !keys.includes(k)) && v != null));
  // Plain ASCII only: any other character (’, é, emoji) becomes a \uXXXX
  // escape that JSON reads back exactly, so every scanner gets the same text.
  return PREFIX + JSON.stringify([
    named ? NAMED : FORMAT, sub.id, sub.groupId ?? null, sub.eventId ?? null, sub.scoutId ?? null, sub.summary?.scout ?? '',
    sub.event ?? '', sub.configId, sub.configVersion,
    toTime(sub.createdAt), toTime(sub.updatedAt), toTime(sub.submittedAt), toTime(sub.deletedAt),
    answers, extra, ...(part ? [part] : []),
  ]).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The text from a QR code → { sub } or { error } (words for the Lead).
// configs: the Game configs this phone has, by id.
export function unpack(text, configs) {
  if (typeof text !== 'string' || !text.startsWith(PREFIX)) return { error: 'That isn’t an Offline Scout code.' };
  let a;
  try { a = JSON.parse(text.slice(PREFIX.length)); } catch { return { error: 'That code didn’t read fully. Hold steady and try again.' }; }
  if (!Array.isArray(a) || ![FORMAT, NAMED].includes(a[0])) return { error: 'That code comes from a newer version of Offline Scout. Update this phone.' };
  const [, id, groupId, eventId, scoutId, scoutName, event, configId, configVersion, created, updated, submitted, deleted, answers, extra, part] = a;
  const bad = { error: 'That code didn’t read fully. Hold steady and try again.' };
  if (!UUID.test(id ?? '') || ![created, updated, submitted, deleted].every(goodTime)) return bad;
  if ([groupId, eventId, scoutId].some((x) => x != null && !UUID.test(x))) return bad;
  // Whose match it is must be in the code, or it would become the Lead's.
  if (!scoutId) return { error: 'That match doesn’t say which Scout made it. It stays on their phone and sends when it has signal.' };
  const config = Object.hasOwn(configs, configId) ? configs[configId] : null;
  if (!config) return { error: 'That match is for a game this phone doesn’t have.' };
  const named = a[0] === NAMED;
  if (!named && config.version !== configVersion) {
    // Can't be fixed with no signal: say so, and that nothing is lost.
    return { error: `The Scout’s phone has version ${configVersion} of the game and this one has ${config.version}, so this match can’t be copied. It stays on the Scout’s phone and sends when it has signal.` };
  }
  const values = {};
  const list = Array.isArray(answers) ? answers : [];
  configKeys(config).forEach((k, i) => { if (list[i] != null && plainValue(list[i])) values[k] = list[i]; });
  const known = new Set(config.sections.flatMap((s) => s.fields.map((f) => fieldKey(s.id, f.id))));
  // Named answers: this game's questions (format 2) and Custom questions, only plain values.
  for (const [k, v] of Object.entries(extra && typeof extra === 'object' ? extra : {})) {
    if ((CUSTOM_KEY.test(k) || (named && known.has(k))) && plainValue(v)) values[k] = v;
  }
  const sub = {
    id, groupId, eventId, scoutId, event: String(event ?? '').slice(0, 120), configId, configVersion, values,
    createdAt: fromTime(created), updatedAt: fromTime(updated), submittedAt: fromTime(submitted), deletedAt: fromTime(deleted),
    syncedAt: null, // the Lead's phone uploads it when it has signal
    viaQr: true,
  };
  refresh(config, sub, new Date(sub.updatedAt));
  sub.updatedAt = fromTime(updated); // refresh() stamps the time; keep the Scout's
  if (typeof scoutName === 'string' && scoutName && !sub.summary.scout) sub.summary.scout = scoutName.slice(0, 60);
  return { sub, part: Array.isArray(part) ? { i: part[0], n: part[1] } : null };
}

// What to do with a scanned Submission, given this phone's copy (if any):
//   'add'     – new to this phone
//   'replace' – the scanned one is a newer edit
//   'have'    – this phone already has it (or a newer edit)
export function mergeAction(local, scanned) {
  if (!local) return 'add';
  return Date.parse(scanned.updatedAt) > Date.parse(local.updatedAt) ? 'replace' : 'have';
}
