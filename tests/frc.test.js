// FRC: its config, pit reports, OPR, the pick list and FIRST's data. TEST data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateConfig, isScored } from '../js/config.js';
import { newSubmission, refresh, alliancePositions, kindOf } from '../js/submissions.js';
import { toServer, fromServer } from '../js/sync-rules.js';
import { pitConfig, newPitReport, answerPit, pitReports, openReport, pitAnswers, isPhoto, MAX_PHOTO } from '../js/pit.js';
import { officialStats } from '../js/official.js';
import { picksId, newPicks, readPicks, writePicks, addPick, movePick, removePick, toggleTaken } from '../js/picks.js';
import { teamRows, scoringSections, compareRows, sortRows } from '../js/team-stats.js';
import { dataChecks } from '../js/data-checks.js';
import { toCsv, toPitCsv, toBackup, readBackup } from '../js/export-rules.js';
import { isReady, isTestCopy, checkNewGroup } from '../js/group-rules.js';
import { toMoment, toFrcMatches, searchFrcEvents, toFrcEvent } from '../supabase/functions/event-data/frcevents.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../configs/${f}`, import.meta.url)));
const frc = load('frc-2027-biocore.json');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const group = crypto.randomUUID(); const me = crypto.randomUUID(); const other = crypto.randomUUID();
const event = { id: crypto.randomUUID(), name: 'TEST Event' };

test('the FRC config is valid, has 6 stations and no points', () => {
  assert.deepEqual(validateConfig(frc), []);
  assert.deepEqual(alliancePositions(frc), ['red1', 'red2', 'red3', 'blue1', 'blue2', 'blue3']);
  assert.equal(isScored(frc), false);
});
test('while the game isn’t out, any point value is refused', () => {
  const guess = structuredClone(frc);
  guess.sections[1].fields[1].points = 3;
  assert.match(validateConfig(guess).join(), /isn't out yet/);
  const climb = structuredClone(frc);
  climb.sections[1].fields[0].options[0].points = 12;
  assert.match(validateConfig(climb).join(), /isn't out yet/);
});
test('kickoff: adding fields to the config is all it takes (made-up TEST game)', () => {
  const game = structuredClone(frc);
  delete game.waiting;
  game.version = 2;
  game.sections[2].fields.unshift({ id: 'testPiece', type: 'counter', label: 'TEST piece', points: 2, since: 2 });
  game.sections.splice(3, 0, { id: 'end', label: 'Endgame', fields: [{ id: 'testClimb', type: 'choice', label: 'TEST climb', since: 2,
    options: [{ value: 'none', label: 'None', points: 0 }, { value: 'high', label: 'High', points: 10 }] }] });
  assert.deepEqual(validateConfig(game), []);
  // A period whose points are only on a choice counts as a scoring period.
  assert.deepEqual(scoringSections(game).map((s) => s.id), ['teleop', 'end']);
  const s = newSubmission(game, { match: 1, position: 'blue3' });
  Object.assign(s.values, { 'pre.team': 4069, 'teleop.testPiece': 4, 'end.testClimb': 'high' });
  refresh(game, s);
  assert.equal(s.estimatedPoints, 18);
  assert.equal(teamRows(game, [s])[0].bySection.end, 10);
});
test('FRC stays "coming soon" except on a test copy', () => {
  const form = { program: 'FRC', teamNumber: 4069, name: 'TEST' };
  assert.match(checkNewGroup(form).program, /coming soon/);
  assert.deepEqual(checkNewGroup(form, true), {});
  assert.equal(isReady('FTC'), true);
  assert.equal(isTestCopy('offline-scout.vercel.app'), false);
  assert.equal(isTestCopy('dhirhpatel-droid.github.io'), false);
  assert.equal(isTestCopy('offline-scout-git-x-y.vercel.app'), true);
  assert.equal(load('index.json').find((c) => c.id === frc.id).ready, false);
});
test('with no points yet, official scores never raise a false alarm', () => {
  const subs = [4069, 188, 1305].map((team, i) => {
    const s = newSubmission(frc, { match: 1, position: `red${i + 1}` });
    s.values['pre.team'] = team;
    return refresh(frc, s);
  });
  const matches = [{ level: 'qual', number: 1, game: 1, red: [4069, 188, 1305], blue: [1, 2, 3], red_score: 150, blue_score: 90, played: true }];
  assert.deepEqual(dataChecks(frc, subs, { teams: [], matches }), []);
  assert.ok(!toCsv(frc, subs).includes('Estimated points'));
});

const report = (over = {}) => newPitReport(frc, { team: 188, scout: 'TEST Ann', scoutId: me, groupId: group, event, ...over });
test('a pit report is its own kind, survives the trip to the server, and never looks like a match', () => {
  const r = answerPit(report(), 'pit_robot.drivetrain', 'swerve');
  assert.equal(kindOf(r), 'pit');
  const row = toServer(r);
  assert.equal(row.match_number, null);
  const back = fromServer({ ...row, scout_id: me });
  assert.equal(kindOf(back), 'pit');
  assert.deepEqual(back.values, r.values);
  assert.equal(back.summary.team, 188);
  assert.equal(kindOf(newSubmission(frc)), 'match');
});
test('pit answers: clearing one removes it, edits always look newer', () => {
  const r = answerPit(report(), 'pit_auto.autos', 3);
  const cleared = answerPit(r, 'pit_auto.autos', null, new Date(0)); // clock set back
  assert.deepEqual(cleared.values, {});
  assert.ok(cleared.updatedAt > r.updatedAt);
});
test('your own report opens first; another Scout’s is view only unless you may edit', () => {
  const a = report({ scoutId: other, scout: 'TEST Bo' });
  assert.equal(openReport([a], 188, { me, canEditOthers: false }).mayEdit, false);
  assert.equal(openReport([a], 188, { me, canEditOthers: true }).mayEdit, true);
  const mine = report();
  assert.equal(openReport([a, mine], 188, { me, canEditOthers: false }).report, mine);
  assert.deepEqual(openReport([a], 4069, { me, canEditOthers: false }), { report: null, mayEdit: true });
  assert.equal(pitReports([a, mine, { ...mine, eventId: null }, { ...mine, deletedAt: 'x' }], { groupId: group, eventId: event.id }).length, 2);
});
test('a group’s own pit questions show in the pits, not in matches', () => {
  const q = { id: 'q1', config_id: frc.id, section: 'pit_team', type: 'toggle', label: 'TEST question', position: 0 };
  const cfg = pitConfig(frc, [q]);
  const r = answerPit(report(), 'pit_team.custom-q1', true);
  assert.deepEqual(pitAnswers(cfg, r), [{ section: 'Team', label: 'TEST question', type: 'toggle', text: 'Yes' }]);
  assert.equal(pitConfig(load('ftc-2026-biobuzz.json')), null);
});
test('photos: only small JPEG pictures', () => {
  assert.ok(isPhoto('data:image/jpeg;base64,/9j/4AAQ=='));
  assert.ok(!isPhoto('data:image/svg+xml;base64,AAAA'));
  assert.ok(!isPhoto('javascript:alert(1)'));
  assert.ok(!isPhoto(`data:image/jpeg;base64,${'A'.repeat(MAX_PHOTO)}`));
});
test('pit reports and the pick list are in the backup; the pit sheet has one row each', async () => {
  const r = answerPit(answerPit(report(), 'pit_robot.drivetrain', 'swerve'), 'pit_robot.photo', 'data:image/jpeg;base64,AAAA');
  const list = writePicks(newPicks(frc, await picksId(group, event.id), { scout: 'TEST', scoutId: me, groupId: group, event }), { order: [188], taken: new Set() });
  const { subs, skipped } = readBackup(toBackup([r, list]), new Set([group]));
  assert.equal(skipped, 0);
  assert.deepEqual(subs.map((s) => s.values), [r.values, list.values]);
  assert.equal(subs[0].summary.level, null);
  const lines = toPitCsv(pitConfig(frc), [r]).trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^TEST Event,188,TEST Ann,Yes,Swerve,/);
  assert.ok(!lines[1].includes('base64'));
});

// Six TEST teams that always score 10, 20, … 60. Every alliance's score is
// exactly the sum, so OPR must find those numbers.
const power = { 1: 10, 2: 20, 3: 30, 4: 40, 5: 50, 6: 60 };
const sum = (l) => l.reduce((a, t) => a + power[t], 0);
const q = (number, red, blue) => ({ level: 'qual', number, red, blue, red_score: sum(red), blue_score: sum(blue), played: true });
const quals = [q(1, [1, 2, 3], [4, 5, 6]), q(2, [1, 2, 4], [3, 5, 6]), q(3, [1, 3, 5], [2, 4, 6]), q(4, [1, 4, 6], [2, 3, 5]), q(5, [1, 5, 6], [2, 3, 4]), q(6, [1, 2, 5], [3, 4, 6])];
test('OPR finds what each robot adds, and the record is right', () => {
  const stats = officialStats(quals);
  for (const [t, p] of Object.entries(power)) near(stats.get(Number(t)).opr, p);
  // By hand: team 6 is on the higher side in Q1–Q6: 150–60, 140–70, 120–90, 110–100, 120–90, 130–80.
  assert.equal(stats.get(6).record, '6–0–0');
  assert.equal(stats.get(1).record, '2–4–0');
  assert.deepEqual(sortRows([{ team: 1, opr: 5 }, { team: 2, opr: null }, { team: 3, opr: 9 }], 'opr').map((r) => r.team), [3, 1, 2]);
  const { totals } = compareRows(frc, [], [6, 1], stats);
  assert.deepEqual(totals.map((r) => r.label), ['OPR', 'Record', 'Matches scouted', 'No-shows']);
});
test('OPR says nothing until there are enough matches, and ignores playoffs', () => {
  const early = officialStats(quals.slice(0, 2));
  assert.equal(early.get(1).opr, null);
  assert.equal(early.get(1).record, '0–2–0');
  assert.equal(officialStats([{ ...quals[0], level: 'playoff' }]).size, 0);
  assert.equal(officialStats([]).size, 0);
});

test('pick list: add, move, remove, mark taken; the same id on every phone', async () => {
  let p = { order: [], taken: new Set() };
  for (const t of [188, 4069, 1305, 188]) p = addPick(p, t);
  assert.deepEqual(p.order, [188, 4069, 1305]);
  p = movePick(p, 1305, 0);
  assert.deepEqual(p.order, [1305, 188, 4069]);
  assert.deepEqual(movePick(p, 1305, 99).order, [188, 4069, 1305]);
  p = toggleTaken(p, 188);
  assert.deepEqual([...p.taken], [188]);
  assert.equal(toggleTaken(p, 188).taken.size, 0);
  assert.deepEqual(removePick(p, 1305).order, [188, 4069]);
  const id = await picksId(group, event.id);
  assert.equal(id, await picksId(group, event.id));
  assert.notEqual(id, await picksId(group, other));
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const saved = writePicks(newPicks(frc, id, { scout: 'TEST', scoutId: me, groupId: group, event }), p);
  assert.deepEqual(readPicks(saved), p);
  assert.deepEqual(readPicks(null), { order: [], taken: new Set() });
});

test('venue clock times become real moments, on both sides of the March clock change', () => {
  assert.equal(toMoment('2027-03-05T09:30:00', 'America/New_York'), '2027-03-05T14:30:00.000Z');
  assert.equal(toMoment('2027-03-19T09:30:00', 'America/New_York'), '2027-03-19T13:30:00.000Z');
  assert.equal(toMoment('2027-03-19T09:30:00', null), null);
});
// The shape of these comes from FIRST's own API examples.
const side = (color, teams) => teams.map((teamNumber, i) => ({ teamNumber, station: `${color}${i + 1}`, surrogate: false }));
test('FIRST’s schedule and results become one row per match, stations in order', () => {
  const schedule = [
    { tournamentLevel: 'Qualification', startTime: '2027-03-05T09:30:00', matchNumber: 1, teams: [...side('Blue', [4, 5, 6]), ...side('Red', [1, 2, 3]).reverse()] },
    { tournamentLevel: 'Qualification', startTime: '2027-03-05T09:37:00', matchNumber: 2, teams: side('Red', [4, null, 1]) },
    { tournamentLevel: 'Practice', matchNumber: 1, teams: [] }];
  const results = [{ tournamentLevel: 'Qualification', matchNumber: 1, scoreRedFinal: 85, scoreBlueFinal: 72, teams: [...side('Red', [1, 2, 3]), ...side('Blue', [4, 5, 6])] },
    { tournamentLevel: 'Playoff', matchNumber: 1, scoreRedFinal: 0, scoreBlueFinal: 0, teams: [] }];
  const rows = toFrcMatches(schedule, results, 'America/New_York');
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { level: 'qual', number: 1, game: 1, scheduled_at: '2027-03-05T14:30:00.000Z', red: [1, 2, 3], blue: [4, 5, 6], red_score: 85, blue_score: 72, played: true });
  assert.deepEqual(rows[1].red, [4, null, 1]);
  assert.equal(rows[1].played, false);
  assert.equal(rows[2].played, true); // 0–0 is a real score
});
test('searching FIRST’s events by any words', () => {
  const list = [{ code: 'TESTA', name: 'TEST North Event', city: 'Sudbury', stateprov: 'ON', dateStart: '2027-03-12T00:00:00', dateEnd: '2027-03-14T23:59:59', timezone: 'Eastern Standard Time' },
    { code: 'TESTB', name: 'TEST South Event', city: 'Windsor', stateprov: 'ON', dateStart: '2027-03-01T00:00:00' }];
  assert.deepEqual(searchFrcEvents(list, 'sudbury test').map((e) => e.code), ['TESTA']);
  assert.deepEqual(searchFrcEvents(list, '').map((e) => e.code), ['TESTB', 'TESTA']);
  assert.equal(toFrcEvent(list[0], 2027).timezone, 'America/New_York');
  assert.equal(toFrcEvent(list[0], 2027).ends_on, '2027-03-14');
});
