// Pit scouting (GLOSSARY.md: Pit report), the rules: what one Scout learned
// about a Team's robot in the pits. Pure functions, tested in tests/pit.test.js.
//
// The questions are in the Game config under "pit", so a new season edits the
// same file. A Pit report is saved as a Submission with no match
// (docs/adr/0005): offline saving, sync, restore and backup work as for matches.

import { withCustom } from './custom-rules.js';
import { isAnswered } from './config.js';
import { kindOf, laterThan } from './submissions.js';

// The pit questions as a config of their own, with the group's Custom
// questions for the pits. null = this game has none.
export function pitConfig(config, questions = [], values = {}) {
  if (!config.pit) return null;
  const { sections } = withCustom({ id: config.id, sections: config.pit.sections }, questions, values);
  return { id: `${config.id}.pit`, version: config.version, sections };
}

export function newPitReport(config, { team, scout, scoutId, groupId, event }, now = new Date()) {
  const at = now.toISOString();
  return {
    id: crypto.randomUUID(), configId: `${config.id}.pit`, configVersion: config.version,
    groupId, scoutId, eventId: event?.id ?? null, event: event?.name ?? '',
    values: {},
    summary: { scout, level: null, match: null, team, position: null, alliance: null },
    // No Draft step: talking in a pit gets interrupted, so what's there counts.
    estimatedPoints: 0, createdAt: at, updatedAt: at, submittedAt: at, syncedAt: null,
  };
}

// Save one answer (null = cleared). Returns a new version of the report.
export function answerPit(report, key, value, now = new Date()) {
  const values = { ...report.values };
  if (isAnswered(value)) values[key] = value; else delete values[key];
  return { ...report, values, updatedAt: laterThan(report.updatedAt, now) };
}

// The reports for a group at an Event (or with no Event), newest edit first.
export const pitReports = (records, { groupId, eventId = null }) => records
  .filter((r) => kindOf(r) === 'pit' && !r.deletedAt && r.groupId === groupId && (r.eventId ?? null) === (eventId ?? null))
  .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

// Which report opens for a Team: yours, else the newest one. mayEdit is false
// for another Scout's (a Lead may edit it if the group allows).
export function openReport(reports, team, { me, canEditOthers }) {
  const here = reports.filter((r) => r.summary.team === team);
  const mine = here.find((r) => r.scoutId === me);
  const report = mine ?? here[0] ?? null;
  return { report, mayEdit: !report || report === mine || canEditOthers };
}

// What a report says, in the config's order: [{ section, label, type, text }].
export function pitAnswers(config, report) {
  return config.sections.flatMap((s) => s.fields.map((f) => {
    const v = report.values[`${s.id}.${f.id}`];
    if (!isAnswered(v) || v === false) return null;
    const text = f.type === 'toggle' ? 'Yes' : f.options?.find((o) => o.value === v)?.label ?? f.labels?.[v - f.min] ?? String(v);
    return { section: s.label, label: f.label, type: f.type, text };
  }).filter(Boolean));
}

// A photo travels inside the report, so it must be small (the database takes
// 32 KB per record) and must really be a picture: a backup file could hold
// anything.
export const MAX_PHOTO = 20_000; // characters
export const isPhoto = (v) => typeof v === 'string' && v.length <= MAX_PHOTO && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(v);
