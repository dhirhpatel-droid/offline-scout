// Opens every screen and fails if one crashes (TEST data): npm run test:screens
//
// For FTC and FRC, as a Lead and as a Scout, in a group with an event and in a
// new group without one, with signal and without. Unit tests can't see this:
// a screen that uses something it never imported only breaks when it's opened.
// Nothing real is touched: scripts/helpers/pretend-event.mjs says how.
import { readFileSync } from 'node:fs';
import { pretendEvent, check, sleep } from './helpers/pretend-event.mjs';

// Every address app.js knows, so a new screen is tested without being added here.
const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
const names = [...app.match(/const routes = \{([\s\S]*?)\};/)[1].matchAll(/(\w+): render/g)].map((m) => m[1]).filter((n) => n !== 'auth');

async function tour({ port, program, season, game, robots }) {
  const teams = Array.from({ length: robots * 2 }, (_, i) => 9001 + i);
  const event = await pretendEvent({ port, program, season, game, teams, names: ['Lee', 'Ann'],
    schedule: [1, 2].map((number) => ({ number, red: teams.slice(0, robots), blue: teams.slice(robots) })),
    stations: ['red', 'blue'].flatMap((c) => Array.from({ length: robots }, (_, i) => `${c}${i + 1}`)) });
  const problems = []; let opened = 0;
  try {
    // Both also lead a brand-new group with no event.
    const empty = [];
    for (const p of event.people) empty.push((await event.ask(p, `select public.create_group('${program}', 9009, 'TEST New group', '${game}') as id`))[0].id);
    const phones = await event.start();
    await Promise.all(phones.map(async (phone, i) => {
      await phone.sync();
      await phone.run(`const a = await import('./js/account.js'); await a.refreshAccount();
        window.wrong = []; addEventListener('error', (e) => window.wrong.push(e.message)); addEventListener('unhandledrejection', (e) => window.wrong.push(String(e.reason?.message ?? e.reason)));`);
      for (const [where, group] of [[i ? 'Scout' : 'Lead', event.GROUP], ['Lead, no event', empty[i]]]) {
        await phone.run(`const a = await import('./js/account.js'); await a.setCurrentGroup('${group}')`);
        for (const signal of [true, false]) {
          await phone.signal(signal);
          for (const hash of [...names.map((n) => `#${n}`), '#groups/new', '#saved/everyone', '#team/9001', '#pit/9001', '#preview/qual-1', '#compare/9001,9002']) {
            await phone.run(`document.querySelector('#app').replaceChildren(); location.hash === '${hash}' ? dispatchEvent(new HashChangeEvent('hashchange')) : location.hash = '${hash}'`);
            await phone.until(`document.querySelector('#app .screen')`, `${hash} (${where})`);
            await sleep(120);
            const wrong = await phone.run(`const d = document.querySelector('.crash-detail'); const w = window.wrong.splice(0); return [d?.textContent, ...w].filter(Boolean).join(' | ')`);
            opened += 1;
            if (wrong) problems.push(`${program} ${where}, ${signal ? 'signal' : 'no signal'}, ${hash}: ${wrong}`);
          }
        }
        await phone.signal(true);
      }
    }));
  } finally { await event.stop(); }
  check(!problems.length, `${program}: ${opened} screens opened, none crashed${problems.length ? ` … NOT TRUE:\n  ${problems.join('\n  ')}` : ''}`);
}

const results = await Promise.allSettled([
  tour({ port: 8361, program: 'FTC', season: 2026, game: 'ftc-2026-biobuzz', robots: 2 }),
  tour({ port: 8381, program: 'FRC', season: 2027, game: 'frc-2027-biocore', robots: 3 }),
]);
for (const r of results) if (r.status === 'rejected') { console.error(`FAIL: ${r.reason.message}`); process.exitCode = 1; }
if (!process.exitCode) console.log('\nPASS: every screen opens.');
