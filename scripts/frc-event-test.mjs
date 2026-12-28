// A whole pretend FRC event (TEST data): npm run test:event:frc
//
// Six phones, one per station, scout 12 matches and 12 pits by tapping the
// real screens with no signal. Then everything is combined and checked against
// sums worked out separately here. BIOCORE has no points yet, so what's checked
// is counts, pit answers, OPR and records. Nothing real is touched:
// scripts/helpers/pretend-event.mjs says how.
import { pretendEvent, scanAll, check, sleep, TAPS } from './helpers/pretend-event.mjs';

const GAME = 'frc-2027-biocore';
const STATIONS = ['red1', 'red2', 'red3', 'blue1', 'blue2', 'blue3'];
const TEAMS = [9001, 9002, 9003, 9004, 9005, 9006, 9007, 9008, 9009, 9010, 9011, 9012];

// ---- the truth ----
// Each robot always adds the same TEST points, so OPR must find exactly these.
const adds = new Map(TEAMS.map((t, i) => [t, 5 + i * 4]));
const sum = (list) => list.reduce((a, t) => a + adds.get(t), 0);
let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const shuffled = () => TEAMS.map((t) => [random(), t]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
// Two matches use all 12 teams once, so everyone plays 6 of the 12.
const schedule = Array.from({ length: 6 }, shuffled).flatMap((order, i) => [0, 6].map((from, k) => (
  { number: i * 2 + k + 1, red: order.slice(from, from + 3), blue: order.slice(from + 3, from + 6) })));
const truth = schedule.flatMap((m) => STATIONS.map((pos, s) => ({ match: m.number, pos, team: [...m.red, ...m.blue][s],
  moved: (m.number + s) % 3 !== 0, defense: ['none', 'some', 'heavy'][(m.number * 2 + s) % 3], skill: 1 + ((m.number + s) % 4), tipped: (m.number * s) % 7 === 1 })));
const pits = TEAMS.map((team, i) => ({ team, by: i % 6, drive: ['swerve', 'tank', 'mecanum'][i % 3], weight: 95 + i, autos: i % 5 }));

const { phones, ask, GROUP, EVENT, server, start, stop, rows } = await pretendEvent({ port: 8351, program: 'FRC', season: 2027, game: GAME,
  teams: TEAMS, schedule, stations: STATIONS, names: ['Lee', 'Ann', 'Bo', 'Cy', 'Di', 'Ed'] });
await ask(null, `update memberships set role = 'lead' where group_id = $1 and user_id = (select id from profiles where display_name = 'TEST Ann')`, [GROUP]);

const WIDGET = `${TAPS}
  const widget = (id, k = 0) => [...document.querySelectorAll('[data-field-id="' + id + '"]')][k];
  const pick = (id, words, k = 0) => [...widget(id, k).querySelectorAll('.segmented button')].find((b) => b.textContent === words).click();
  const fillIn = (id, v, k = 0) => { const x = widget(id, k).querySelector('input'); x.value = v; x.dispatchEvent(new Event('input')); };`;
const DEFENSE = { none: 'None', some: 'Some', heavy: 'A lot' };
const SKILL = ['Weak', 'OK', 'Good', 'Great'];
const DRIVE = { swerve: 'Swerve', tank: 'Tank', mecanum: 'Mecanum' };
const pitsStored = (phone) => phone.run(`const d = await import('./js/db.js'); return d.listRecords('pit')`);

async function scoutMatch(phone, r, dies) {
  await phone.until(`document.querySelector('#tab-pre')`, 'match screen');
  await phone.run(`${TAPS} tab('pre'); await settle(); type('match', '${r.match}'); type('team', '${r.team}');
    field('position').querySelector('button[data-value="${r.pos}"]').click(); await settle();
    tab('auto'); ${r.moved ? `field('moved').click();` : ''} await settle(); await settle();`);
  if (dies) { await phone.close(); await sleep(200); await phone.open('#match'); await phone.until(`document.querySelector('#tab-pre')`, 'match screen'); }
  await phone.run(`${WIDGET} tab('teleop'); await settle(); pick('defense', '${DEFENSE[r.defense]}'); tab('post'); await settle();
    pick('driverSkill', '${SKILL[r.skill - 1]}'); ${r.tipped ? `field('tipped').click();` : ''} await settle();
    [...document.querySelectorAll('.bottombar .pill')].at(-1).click();`);
  await phone.until(`document.querySelector('.finish-title')?.textContent === 'Q${r.match} saved'`, `Q${r.match} saved`);
  if (await phone.run(`return /pts|points/i.test(document.body.innerText)`)) throw new Error('A points number shows, but BIOCORE has none yet');
  await phone.run(`[...document.querySelectorAll('.finish-actions .pill')][0].click(); await new Promise((r) => setTimeout(r, 150))`);
}
async function scoutPit(phone, p, dies) {
  await phone.go(`#pit/${p.team}`);
  await phone.run(`${WIDGET} pick('drivetrain', '${DRIVE[p.drive]}'); fillIn('weight', '${p.weight}'); await settle(); await settle();`);
  if (dies) { await phone.close(); await sleep(200); await phone.open(`#pit/${p.team}`); }
  await phone.run(`${WIDGET} fillIn('autos', '${p.autos}'); await settle(); await settle();`);
}

try {
  const [lee, ann, bo, cy, di, ed] = await start();

  // ---- in the pits and the stands: no signal, logins run out, web server gone ----
  server.kill();
  await Promise.all(phones.map((p) => p.signal(false)));
  await Promise.all(phones.map(async (p, i) => {
    for (const [k, pit] of pits.filter((x) => x.by === i).entries()) await scoutPit(p, pit, p === ann && k === 0);
  }));
  check(true, `${pits.length} pit reports written with no signal; Ann’s phone was closed halfway through one`);
  // Ed photographs a robot: a big noisy picture, the worst case for shrinking.
  await ed.go(`#pit/${pits[5].team}`);
  // Once with the camera button, once from the library: both must work.
  check(await ed.run(`return [...document.querySelectorAll('.photo-input')].map((x) => x.getAttribute('capture')).join()`) === 'environment,', 'one photo button opens the camera, the other the library');
  for (const button of [0, 1]) {
    await ed.run(`document.querySelector('img.photo')?.closest('.photo-box').querySelector('.text-btn').click();
      const c = document.createElement('canvas'); c.width = 3000; c.height = 2000; const g = c.getContext('2d');
      for (let k = 0; k < 20000; k++) { g.fillStyle = 'hsl(' + (k * 47) % 360 + ' 80% 50%)'; g.fillRect((k * 7919) % 3000, (k * 6101) % 2000, 40, 40); }
      const file = new File([await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95))], 'TEST.jpg', { type: 'image/jpeg' });
      const dt = new DataTransfer(); dt.items.add(file); const input = document.querySelectorAll('.photo-input')[${button}]; input.files = dt.files; input.dispatchEvent(new Event('change'));`);
    await ed.until(`document.querySelector('img.photo')?.naturalWidth > 100`, 'the photo');
    await sleep(200);
    const photo = (await pitsStored(ed)).find((r) => r.values['pit_robot.photo'])?.values['pit_robot.photo'];
    check(photo?.length <= 20_000, `a 3000×2000 photo from the ${button ? 'library' : 'camera'} was shrunk to ${Math.round(photo?.length / 1000)} KB on the phone`);
  }

  await Promise.all(phones.map((p) => p.go('#match')));
  await Promise.all(phones.map(async (p) => {
    for (const r of truth.filter((x) => x.pos === p.pos)) await scoutMatch(p, r, p === bo && r.match === 6);
  }));
  check(true, `${truth.length} matches scouted by tapping at 6 stations; Bo’s phone was closed halfway through Q6`);

  // ---- both Leads start a pick list with no signal; Ann's is the later one ----
  const addPicks = (phone, teams) => phone.go('#picks').then(() => phone.run(`for (const t of ${JSON.stringify(teams)}) {
      const x = document.querySelector('#pick-team'); x.value = t; document.querySelector('.pick-add button').click(); await new Promise((r) => setTimeout(r, 250)); }`));
  await addPicks(lee, [9001, 9002]);
  await addPicks(ann, [9012, 9010, 9011]);
  await ann.run(`document.querySelector('[data-move="sortUp-9011"]').click(); await new Promise((r) => setTimeout(r, 250))`);

  check(await scanAll(cy, lee, 12) === 12, 'with no signal at all, Lee’s camera screen read all 12 of Cy’s QR codes');

  // ---- signal is back; the official scores have come in ----
  for (const m of schedule) await ask(null, 'update event_matches set played = true, red_score = $1, blue_score = $2 where event_id = $3 and number = $4', [sum(m.red), sum(m.blue), EVENT, m.number]);
  bo.loseReply = true;
  await Promise.all([lee, ann, bo, di, ed].map((p) => p.signal(true)));
  for (let k = 0; k < 2; k++) await Promise.all([lee, ann, bo, di, ed].map((p) => p.sync()));
  await cy.signal(true); await cy.sync();
  await Promise.all([lee, ann].map((p) => p.sync()));
  const all = await rows();
  const of = (kind) => all.filter((r) => (r.config_id.endsWith('.pit') ? 'pit' : r.config_id.endsWith('.picks') ? 'picks' : 'match') === kind);
  check(of('match').length === truth.length && of('pit').length === pits.length && of('picks').length === 1,
    `the group has ${truth.length} matches, ${pits.length} pit reports and 1 pick list: nothing lost or doubled`);
  check(truth.every((r) => { const row = of('match').find((x) => x.match_number === r.match && x.alliance_position === r.pos);
    return row?.team_number === r.team && (row.values['auto.moved'] === true) === r.moved && row.values['teleop.defense'] === r.defense && row.values['post.driverSkill'] === r.skill; }),
  'every answer in every match is what was tapped');
  check(pits.every((p) => { const v = of('pit').find((x) => x.team_number === p.team)?.values;
    return v?.['pit_robot.drivetrain'] === p.drive && v['pit_robot.weight'] === p.weight && v['pit_auto.autos'] === p.autos; }), 'every pit answer is what was typed');
  const order = (phone) => phone.go('#picks').then(() => phone.run(`return [...document.querySelectorAll('.pick-list .bumper')].map((b) => Number(b.textContent))`));
  check(String(await order(lee)) === '9012,9011,9010' && String(await order(ann)) === '9012,9011,9010', 'both Leads now see the same pick list (the later one)');
  await lee.run(`document.querySelector('.list-switch button:last-child').click(); document.querySelector('[data-team="9012"]').click(); await new Promise((r) => setTimeout(r, 300))`);
  await lee.sync(); await ann.sync();
  await ann.go('#picks');
  check(await ann.run(`return document.querySelector('.pick-row.taken .bumper').textContent`) === '9012', 'Lee marked 9012 taken on Ann’s list, and Ann sees it');
  check(await di.run(`const d = await import('./js/db.js'); return (await d.listRecords()).every((r) => r.scoutId === '${di.person.id}')`), 'a Scout’s phone holds only their own matches and pits, not the pick list');

  // ---- Lee's screens, offline, against the sums by hand ----
  await lee.signal(false);
  await lee.go('#teams');
  const table = await lee.run(`return [...document.querySelectorAll('.team-row')].map((r) => ({ team: Number(r.querySelector('.bumper').textContent), cells: [...r.children].slice(1).map((c) => c.textContent) }))`);
  for (const team of TEAMS) {
    const played = schedule.filter((m) => [...m.red, ...m.blue].includes(team));
    const record = played.reduce((a, m) => { const red = m.red.includes(team); const gap = (sum(m.red) - sum(m.blue)) * (red ? 1 : -1); a[gap > 0 ? 0 : gap < 0 ? 1 : 2] += 1; return a; }, [0, 0, 0]).join('–');
    const [scouted, opr, rec] = table.find((r) => r.team === team).cells;
    if (Number(scouted) !== played.length || Math.abs(Number(opr) - adds.get(team)) > 0.051 || rec !== record) {
      throw new Error(`Team ${team}: by hand ${played.length} matches, ${adds.get(team)} points, ${record}; the screen says ${scouted}, ${opr}, ${rec}`);
    }
    console.log(`    team ${team}: scouted ${scouted}, OPR ${opr} (really ${adds.get(team)}), record ${rec}`);
  }
  check(table.length === 12, 'all 12 teams: matches scouted, OPR and record match the ones by hand');
  const t = pits[5];
  await lee.go(`#team/${t.team}`);
  const page = await lee.run(`return { text: document.body.innerText, photo: Boolean(document.querySelector('.pit-view img.photo')) }`);
  const mine = truth.filter((r) => r.team === t.team);
  check(page.photo && page.text.includes(DRIVE[t.drive]) && page.text.includes(String(t.weight)), `${t.team}’s page shows its pit report and Ed’s photo`);
  check(new RegExp(`Moved in Auto\\s+${mine.filter((r) => r.moved).length} of ${mine.length}`).test(page.text), `and “Moved in Auto ${mine.filter((r) => r.moved).length} of ${mine.length}”, as counted by hand`);
  await lee.go('#preview/qual-1');
  const totals = await lee.run(`return [...document.querySelectorAll('.preview-total .num')].map((x) => Number(x.textContent))`);
  check(Math.abs(totals[0] - sum(schedule[0].red)) < 0.051 && Math.abs(totals[1] - sum(schedule[0].blue)) < 0.051, 'the Q1 preview adds up 3 robots on each side');
  await lee.go('#checks');
  check(await lee.run(`return /Nothing looks off/.test(document.body.innerText) || !document.querySelector('.check')`), 'Data checks raise no false alarms while the game has no points');

  // ---- delete and restore a pit report; the backup on a wiped phone ----
  await lee.signal(true);
  await di.go(`#pit/${pits[4].team}`);
  await di.run(`document.querySelector('.pit-report > .text-btn.danger').click(); document.querySelector('dialog .pill.danger').click(); await new Promise((r) => setTimeout(r, 400))`);
  await di.sync();
  check((await rows()).filter((r) => r.deleted_at).length === 1, 'a pit report Di deleted is deleted for the group');
  await di.go('#saved');
  await di.run(`document.querySelector('[aria-label="Restore Pit · ${pits[4].team}"]').click(); await new Promise((r) => setTimeout(r, 400))`);
  await di.sync();
  check((await rows()).every((r) => !r.deleted_at), 'and Restore brought it back');
  const backup = await lee.run(`const d = await import('./js/db.js'); const e = await import('./js/export-rules.js'); return e.toBackup(await d.listAllSubmissions())`);
  const back = await cy.run(`const d = await import('./js/db.js'); for (const s of await d.listAllSubmissions()) await d.removeSubmission(s.id);
    location.hash = '#export'; await new Promise((r) => setTimeout(r, 500)); const input = document.querySelector('#backup-file'); const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(backup)}], 'b.json')); input.files = dt.files; input.dispatchEvent(new Event('change')); await new Promise((r) => setTimeout(r, 1200));
    return [(await d.listSubmissions()).length, (await d.listRecords('pit')).length]`);
  check(String(back) === `${truth.length},${pits.length}`, 'a wiped phone got every match and pit report back from the backup file');
  await cy.sync();
  check((await rows()).length === truth.length + pits.length + 1, 'and sending afterwards doubled nothing');
  console.log('\nPASS: the pretend FRC event works from start to finish.');
} catch (err) {
  console.error(`\nFAIL: ${err.message}`);
  process.exitCode = 1;
} finally {
  await stop();
}
