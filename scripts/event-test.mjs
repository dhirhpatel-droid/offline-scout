// A whole pretend event (TEST data): npm run test:event
//
// Four phones, one per station, scout 12 matches by tapping the real screens,
// with no signal and the web server switched off. Then everything is combined
// and every team's average is checked against sums worked out separately here.
//
// Nothing real is touched: scripts/helpers/pretend-event.mjs says how.
import { pretendEvent, scanAll, check, sleep, id, TAPS } from './helpers/pretend-event.mjs';

const MATCHES = 12;
const STATIONS = ['red1', 'red2', 'blue1', 'blue2'];

// ---- the truth: what each robot did in each match, and its points by hand ----
const TEAMS = [101, 102, 103, 104, 105, 106, 107, 108];
const schedule = Array.from({ length: MATCHES }, (_, i) => {
  const t = (k) => TEAMS[(i * 3 + k * (i % 2 ? 1 : 3)) % 8];
  return { number: i + 1, red: [t(0), t(1)], blue: [t(2), t(3)] };
});
const robot = (m, s) => ({ leave: (m + s) % 2 === 0, autoTips: (m * 2 + s) % 3, pollen: (m + 2 * s) % 5, cell: (m * s) % 4, tips: (m + s) % 3, flower: m % 4, park: (m + s) % 3 === 0 });
const byHand = (r) => (r.leave ? 3 : 0) + r.autoTips * 20 + r.pollen * 1 + r.cell * 2 + r.tips * 20 + r.flower * 2 + (r.park ? 5 : 0);
const truth = [];
schedule.forEach((m) => STATIONS.forEach((pos, s) => truth.push({ match: m.number, pos, s, team: (s < 2 ? m.red : m.blue)[s % 2], ...robot(m.number, s) })));

const { phones, ask, GROUP, server, start, stop, rows } = await pretendEvent({ port: 8341, program: 'FTC', season: 2026,
  game: 'ftc-2026-biobuzz', teams: TEAMS, schedule, stations: STATIONS, names: ['Lee', 'Ann', 'Bo', 'Cy'] });

async function scoutFirstHalf(phone, r) {
  await phone.until(`document.querySelector('#tab-pre')`, 'match screen');
  await phone.run(`${TAPS} tab('pre'); await settle(); type('match', '${r.match}'); type('team', '${r.team}');
    field('position').querySelector('button[data-value="${r.pos}"]').click(); await settle();
    tab('auto'); ${r.leave ? `field('leave').click();` : ''} plus('hiveTips', ${r.autoTips}); await settle(); await settle();`);
}
async function scoutSecondHalf(phone, r) {
  await phone.until(`document.querySelector('#tab-pre')`, 'match screen');
  await phone.run(`${TAPS} tab('teleop'); plus('gardenPollen', ${r.pollen}); plus('cellNectar', ${r.cell}); plus('hiveTips', ${r.tips});
    tab('end'); plus('flower', ${r.flower}); ${r.park ? `field('park').click();` : ''} await settle();
    tab('post'); await settle(); [...document.querySelectorAll('.bottombar .pill')].at(-1).click();`);
  await phone.until(`document.querySelector('.finish-title')?.textContent === 'Q${r.match} saved'`, `Q${r.match} saved`);
  const shown = await phone.run(`return document.querySelector('.finish-total').textContent`);
  if (Number(shown) !== byHand(r)) throw new Error(`Q${r.match} ${r.pos}: the phone says ${shown}, by hand it is ${byHand(r)}`);
}
const nextMatch = (phone) => phone.run(`[...document.querySelectorAll('.finish-actions .pill')][0].click(); await new Promise((r) => setTimeout(r, 150))`);

try {
  // ---- at home, with signal ----
  const [lee, ann, bo, cy] = await start();
  // Bo's phone still has a match from the version before (v7), with no event.
  await bo.run(`const d = await import('./js/db.js'); const at = new Date().toISOString();
    await d.putSubmission({ id: '${id(77)}', configId: 'ftc-2026-biobuzz', configVersion: 7, event: '', groupId: '${GROUP}', scoutId: '${bo.person.id}',
      values: { 'pre.scout': 'TEST Bo', 'pre.level': 'qual', 'pre.match': 50, 'pre.team': 108, 'pre.position': 'blue1', 'teleop.garden': 3, 'teleop.cell': 4 },
      summary: { scout: 'TEST Bo', level: 'qual', match: 50, team: 108, position: 'blue1', alliance: 'blue' }, estimatedPoints: 11, createdAt: at, updatedAt: at, submittedAt: at, syncedAt: null });`);

  // ---- at the venue: no signal, logins run out, web server gone ----
  server.kill();
  await Promise.all(phones.map((p) => p.signal(false)));
  await Promise.all(phones.map((p) => p.go('#match')));
  check(true, 'all 4 phones open with no signal, no server and an expired login');
  await Promise.all(phones.map(async (p) => {
    for (const r of truth.filter((x) => x.pos === p.pos)) {
      await scoutFirstHalf(p, r);
      if (p === ann && r.match === 6) { await p.close(); await sleep(200); await p.open('#match'); } // battery dies after Auto
      await scoutSecondHalf(p, r);
      await nextMatch(p);
    }
  }));
  check(true, `${truth.length} matches scouted by tapping; each phone's total matches the sum by hand`);
  check(true, 'Ann’s phone was closed halfway through Q6 and carried on where it was');

  // ---- Cy never gets signal: Lee scans Cy's QR codes with the real scanner ----
  const scanned = await scanAll(cy, lee, MATCHES);
  check(true, `with no signal at all, Lee's camera screen read all ${scanned} of Cy's QR codes`);

  // ---- back in the parking lot: bad signal ----
  bo.loseReply = true; // one "saved" reply never arrives
  ann.delay = 250; // slow
  await Promise.all([lee, ann, bo].map((p) => p.signal(true)));
  const sending = ann.sync();
  await sleep(350);
  const Q1 = truth.find((x) => x.pos === 'red2' && x.match === 1);
  await ann.run(`const d = await import('./js/db.js'); const { laterThan } = await import('./js/submissions.js'); const all = await d.listSubmissions();
    for (const s of all) await d.updateSubmission(s.id, (n) => ({ ...n, values: { ...n.values, 'post.notes': 'TEST edited while sending' }, updatedAt: laterThan(n.updatedAt) }));`);
  await sending; ann.delay = 0;
  await Promise.all([ann, bo].map((p) => p.sync())); await Promise.all([ann, bo, lee].map((p) => p.sync()));
  let server1 = await rows();
  check(server1.filter((r) => r.scout_id === ann.person.id && r.values['post.notes'] === 'TEST edited while sending').length === MATCHES, 'edits made while a slow send was going all reached the group');
  check(server1.length === truth.length + 1, `the group has ${server1.length} matches: ${truth.length} + Bo's old one, none doubled (one reply was lost on the way)`);

  // ---- Bo adds the old match to the event; Lee fixes Ann's Q1, deletes and restores Bo's Q2 ----
  await bo.go('#saved');
  await bo.run(`[...document.querySelectorAll('button.row')].find((b) => b.textContent.startsWith('Add 1 match')).click(); document.querySelector('dialog .pill').click(); await new Promise((r) => setTimeout(r, 400))`);
  await bo.sync();
  const annQ1 = server1.find((r) => r.scout_id === ann.person.id && r.match_number === 1);
  await lee.go(`#match/${annQ1.id}`);
  await lee.until(`document.querySelector('#tab-teleop')`, 'Ann’s match');
  await lee.run(`${TAPS} tab('teleop'); plus('gardenPollen', 1); await settle(); await settle();`);
  Q1.pollen += 1;
  const boQ2 = server1.find((r) => r.scout_id === bo.person.id && r.match_number === 2);
  await lee.go(`#match/${boQ2.id}`);
  await lee.run(`${TAPS} tab('post'); document.querySelector('.danger-zone .danger').click(); document.querySelector('dialog .pill.danger').click(); await new Promise((r) => setTimeout(r, 300))`);
  await lee.sync(); await bo.sync();
  check((await rows()).find((r) => r.id === boQ2.id).deleted_at !== null, 'a match Lee deleted is deleted for the group');
  await lee.go('#saved/everyone');
  await lee.run(`document.querySelector('[aria-label^="Restore Q2"]').click(); await new Promise((r) => setTimeout(r, 300))`);
  await lee.sync(); await ann.sync(); await bo.sync();
  server1 = await rows();
  check(server1.find((r) => r.id === boQ2.id).deleted_at === null, 'Restore brought it back for the group');
  const fixed = server1.find((r) => r.id === annQ1.id);
  check(fixed.values['teleop.gardenPollen'] === Q1.pollen && fixed.scout_id === ann.person.id, 'Lee’s fix to Ann’s match reached the group, and it is still Ann’s');
  check(await ann.run(`const d = await import('./js/db.js'); return (await d.getSubmission('${annQ1.id}')).values['teleop.gardenPollen']`) === Q1.pollen, 'and it came down to Ann’s phone');

  // ---- Cy finally gets signal and sends the same matches Lee already uploaded ----
  await cy.signal(true); await cy.sync(); await lee.sync();
  server1 = await rows();
  check(server1.length === truth.length + 1 && server1.filter((r) => r.scout_id === cy.person.id).length === MATCHES, 'Cy’s matches, scanned AND sent, are there once each, as Cy’s');

  // ---- the Teams screen against the sums by hand ----
  const expected = new Map(TEAMS.map((t) => [t, truth.filter((r) => r.team === t).map(byHand)]));
  expected.get(108).push(3 * 1 + 4 * 2); // Bo's version-7 match
  await lee.signal(false);
  await lee.go('#teams');
  const table = await lee.run(`return [...document.querySelectorAll('.team-row')].map((r) => ({ team: Number(r.querySelector('.bumper').textContent.match(/\\d+/)[0]), n: Number(r.children[1].textContent), avg: r.children[2].textContent.match(/^[\\d.]+/)[0] }))`);
  for (const [team, points] of expected) {
    const avg = points.reduce((a, b) => a + b, 0) / points.length;
    const row = table.find((r) => r.team === team);
    if (row?.n !== points.length || Math.abs(Number(row.avg) - avg) > 0.051) throw new Error(`Team ${team}: by hand ${avg} over ${points.length}, the screen says ${row?.avg} over ${row?.n}`);
    console.log(`    team ${team}: ${points.join(' + ')} over ${points.length} = ${avg.toFixed(1)}, screen ${row.avg}`);
  }
  check(true, 'all 8 team averages match the sums by hand');
  const m1 = schedule[0];
  await lee.go('#preview/qual-1');
  const totals = await lee.run(`return [...document.querySelectorAll('.preview-total .num')].map((x) => Number(x.textContent))`);
  const mean = (t) => expected.get(t).reduce((a, b) => a + b, 0) / expected.get(t).length;
  check([m1.red, m1.blue].every((side, i) => Math.abs(totals[i] - side.reduce((a, t) => a + mean(t), 0)) < 0.051), 'the Q1 preview adds up for both alliances');

  // ---- the backup file, read on a phone that lost everything ----
  const backup = await lee.run(`const d = await import('./js/db.js'); const e = await import('./js/export-rules.js'); const c = await import('./js/config.js');
    const all = await d.listAllSubmissions(); return { file: e.toBackup(all), csv: e.toCsv(await c.loadConfig('ftc-2026-biobuzz'), all) }`);
  check(backup.csv.trim().split('\r\n').length === truth.length + 2, `the spreadsheet has ${truth.length + 1} rows and a heading`);
  const back = await cy.run(`const d = await import('./js/db.js'); for (const s of await d.listAllSubmissions()) await d.removeSubmission(s.id);
    location.hash = '#export'; await new Promise((r) => setTimeout(r, 500)); const input = document.querySelector('#backup-file'); const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(backup.file)}], 'b.json')); input.files = dt.files; input.dispatchEvent(new Event('change')); await new Promise((r) => setTimeout(r, 900));
    return (await d.listSubmissions()).length`);
  check(back === truth.length + 1, 'a wiped phone got every match back from the backup file');
  await cy.sync();
  check((await rows()).length === truth.length + 1, 'and sending afterwards doubled nothing');
  console.log('\nPASS: the pretend event works from start to finish.');
} catch (err) {
  console.error(`\nFAIL: ${err.message}`);
  process.exitCode = 1;
} finally {
  await stop();
}
