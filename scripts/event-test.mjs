// A whole pretend event (TEST data): npm run test:event
//
// Four phones, one per station, scout 12 matches by tapping the real screens,
// with no signal and the web server switched off. Then everything is combined
// and every team's average is checked against sums worked out separately here.
//
// Nothing real is touched: each phone is its own private Chrome profile, and
// every request to Supabase is caught and answered from a throwaway Postgres
// (PGlite) built from supabase/migrations/, so the real access rules apply.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshDatabase } from '../tests/helpers/database.js';

const PORT = 8341; const DEBUG = 9341; const APP = `http://localhost:${PORT}/`;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MATCHES = 12;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, what) => { if (!ok) throw new Error(what); console.log(`✓ ${what}`); };
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const people = ['Lee', 'Ann', 'Bo', 'Cy'].map((n, i) => ({ id: id(i + 1), name: `TEST ${n}`, email: `test${i + 1}@example.com` }));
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

// ---- the pretend Supabase ----
const { db, signUp, as } = await freshDatabase();
let queue = Promise.resolve(); // one connection, so one question at a time
const ask = (...a) => { const p = queue.then(() => as(...a)); queue = p.catch(() => {}); return p; };
for (const p of people) await signUp(p);
const [{ create_group: GROUP }] = await ask(people[0], `select public.create_group('FTC', 101, 'TEST Group', 'ftc-2026-biobuzz')`);
for (const p of people.slice(1)) await ask(null, `insert into memberships (group_id, user_id, role) values ($1, $2, 'scout')`, [GROUP, p.id]);
const today = new Date().toLocaleDateString('en-CA');
const [{ id: EVENT }] = await ask(null, `insert into events (program, season, code, name, starts_on, ends_on) values ('FTC', 2026, 'TEST', 'TEST Event', $1, $1) returning id`, [today]);
for (const t of TEAMS) await ask(null, 'insert into event_teams (event_id, team_number, team_name) values ($1, $2, $3)', [EVENT, t, `TEST ${t}`]);
for (const m of schedule) await ask(null, `insert into event_matches (event_id, level, number, game, red, blue, played) values ($1, 'qual', $2, 1, $3, $4, false)`, [EVENT, m.number, m.red, m.blue]);
await ask(people[0], 'select public.set_current_event($1, $2)', [GROUP, EVENT]);

const session = (p, seconds) => ({ access_token: 'test', refresh_token: 'test', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + seconds,
  user: { id: p.id, email: p.email, aud: 'authenticated', role: 'authenticated', user_metadata: {} } });
const SAFE = /^[a-z_]+$/;
async function answer(p, method, url, body, single) {
  const { pathname: path, searchParams: q } = new URL(url);
  if (path === '/auth/v1/user') return session(p, 3600).user;
  if (path.startsWith('/auth/')) return session(p, 3600);
  if (path.startsWith('/functions/')) return {};
  const [, , , table, fn] = path.split('/');
  if (table === 'rpc') {
    const names = Object.keys(body);
    const [row] = await ask(p, `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`,
      names.map((n) => (body[n] && typeof body[n] === 'object' ? JSON.stringify(body[n]) : body[n])));
    return row.r;
  }
  if (method !== 'GET' || !SAFE.test(table)) throw new Error(`Not pretended: ${method} ${path}`);
  const where = []; const args = [];
  for (const [col, v] of q) {
    if (['select', 'order', 'limit', 'offset'].includes(col)) continue;
    const [, op, val] = v.match(/^(\w+)\.(.*)$/s);
    if (op === 'in') { args.push(val.slice(1, -1).split(',').map((x) => x.replaceAll('"', ''))); where.push(`${col}::text = any($${args.length})`); }
    else if (op === 'is') where.push(`${col} is ${val}`);
    else { args.push(val); where.push(`${col} ${{ eq: '=', gte: '>=', gt: '>' }[op]} $${args.length}`); }
  }
  const extra = { memberships: `|| jsonb_build_object('groups', (select to_jsonb(g) from groups g where g.id = t.group_id))`,
    group_events: `|| jsonb_build_object('events', (select to_jsonb(e) from events e where e.id = t.event_id))` }[table] ?? '';
  const order = q.getAll('order').join(',').split(',').filter(Boolean).map((o) => o.replace('.', ' ').replace(/\..*/, '')).join(', ');
  const rows = (await ask(p, `select to_jsonb(t) ${extra} as r from ${table} t ${where.length ? `where ${where.join(' and ')}` : ''} ${order ? `order by ${order}` : ''} ${q.get('limit') ? `limit ${Number(q.get('limit'))}` : ''}`, args)).map((x) => x.r);
  return single ? rows[0] : rows;
}

// ---- Chrome: one private profile per phone ----
const server = spawn('python3', ['scripts/serve.py', String(PORT)], { stdio: 'ignore' });
const profile = mkdtempSync(join(tmpdir(), 'scout-event-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-web-security',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', 'about:blank'], { stdio: 'ignore' });
let ws; const pending = new Map(); const phones = [];
const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
  const n = send.n = (send.n ?? 0) + 1;
  pending.set(n, (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
  ws.send(JSON.stringify({ id: n, method, params, sessionId }));
});

class Phone {
  constructor(i) { Object.assign(this, { i, person: people[i], pos: STATIONS[i], online: true, delay: 0, loseReply: false }); }
  async open(hash = '') {
    this.context ??= (await send('Target.createBrowserContext')).browserContextId;
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId: this.context });
    this.target = targetId;
    this.session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    for (const [m, p] of [['Page.enable'], ['Runtime.enable'], ['Network.enable'], ['Fetch.enable', { patterns: [{ urlPattern: '*supabase.co*' }] }],
      ['Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: true }],
      ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }]]) await send(m, p, this.session);
    await this.signal(this.online);
    await this.go(hash);
  }
  close() { return send('Target.closeTarget', { targetId: this.target }); }
  async signal(on) {
    this.online = on;
    await send('Network.emulateNetworkConditions', { offline: !on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, this.session);
  }
  async go(hash) { await send('Page.navigate', { url: `${APP}?${Phone.n = (Phone.n ?? 0) + 1}${hash}` }, this.session); await this.until(`document.querySelector('.screen')`, `screen ${hash}`); }
  async run(code) {
    const r = await send('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true, userGesture: true }, this.session);
    if (r.exceptionDetails) throw new Error(`${this.person.name}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }
  async until(cond, what) {
    for (let k = 0; k < 150; k++) { if (await this.run(`return Boolean(${cond})`).catch(() => false)) return; await sleep(80); }
    throw new Error(`${this.person.name}: waited for ${what}. On screen: ${await this.run(`return location.hash + ' ' + document.body.innerText.slice(0, 200)`)}`);
  }
  sync() { return this.run(`const s = await import('./js/sync.js'); await s.syncNow(); const r = await s.syncNow(); return r`); }
  async paused({ requestId, request }) {
    const reply = (code, body) => send('Fetch.fulfillRequest', { requestId, responseCode: code, body: Buffer.from(JSON.stringify(body ?? null)).toString('base64'),
      responseHeaders: [['content-type', 'application/json'], ['access-control-allow-origin', '*'], ['access-control-allow-headers', '*']].map(([name, value]) => ({ name, value })) }, this.session).catch(() => {});
    const drop = () => send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }, this.session).catch(() => {});
    if (!this.online) return drop();
    if (request.method === 'OPTIONS') return reply(200, {});
    if (this.delay) await sleep(this.delay);
    try {
      const single = /pgrst\.object/.test(request.headers.Accept ?? request.headers.accept ?? '');
      const result = await answer(this.person, request.method, request.url, request.postData ? JSON.parse(request.postData) : {}, single);
      if (this.loseReply && request.url.includes('save_submission')) { this.loseReply = false; return drop(); }
      return reply(200, result);
    } catch (err) { if (!err.code) console.log('  pretend server:', err.message); return reply(403, { code: err.code, message: err.message }); }
  }
}

// Taps, as a Scout does them.
const TAPS = `
  const field = (id) => document.querySelector('#period-panel [data-field-id="' + id + '"]');
  const plus = (id, n) => { for (let k = 0; k < n; k++) field(id).querySelector('.round.add').click(); };
  const type = (id, v) => { const x = field(id).querySelector('input'); x.value = v; x.dispatchEvent(new Event('input')); };
  const tab = (id) => document.querySelector('#tab-' + id).click();
  const settle = () => new Promise((r) => setTimeout(r, 60));`;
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

const giveUp = setTimeout(() => { console.error('FAIL: took over 100 seconds'); chrome.kill(); server.kill(); process.exit(1); }, 100_000);
try {
  let version; for (let i = 0; i < 60 && !version; i++) { await sleep(200); version = await fetch(`http://localhost:${DEBUG}/json/version`).then((r) => r.json(), () => null); }
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); } else if (m.method === 'Fetch.requestPaused') phones.find((p) => p.session === m.sessionId)?.paused(m.params);
  });
  phones.push(...people.map((_, i) => new Phone(i)));
  const [lee, ann, bo, cy] = phones;

  // ---- at home, with signal ----
  await Promise.all(phones.map(async (p) => {
    await p.open();
    await p.run(`localStorage.setItem('sb-mfjuzvfdoaqztxzencot-auth-token', ${JSON.stringify(JSON.stringify(session(p.person, 3600)))}); await navigator.serviceWorker.ready;`);
    await p.go('#home');
    await p.sync();
    // The hour runs out on the way to the event.
    await p.run(`const k = 'sb-mfjuzvfdoaqztxzencot-auth-token'; const s = JSON.parse(localStorage.getItem(k)); s.expires_at -= 9000; localStorage.setItem(k, JSON.stringify(s));`);
  }));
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
  await cy.go('#qr');
  await cy.until(`document.querySelector('.qr-frame svg')`, 'QR code');
  const codes = await cy.run(`document.querySelector('.qr-controls .pill:nth-child(2)').click(); const out = [];
    for (let k = 0; k < ${MATCHES}; k++) { out.push(document.querySelector('.qr-frame svg').outerHTML); document.querySelector('[aria-label="Next match"]').click(); } return out;`);
  await lee.go('#scan');
  await lee.run(`const c = document.createElement('canvas'); c.width = c.height = 720; const g = c.getContext('2d'); window.show = async (svg) => {
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement; doc.setAttribute('width', 640); doc.setAttribute('height', 640); doc.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const img = new Image(); img.src = 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(doc)); await img.decode();
      window.paint = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, 720, 720); g.drawImage(img, 40, 40, 640, 640); }; };
    setInterval(() => window.paint?.(), 40);
    navigator.mediaDevices.getUserMedia = async () => c.captureStream(25); [...document.querySelectorAll('.pill.big')][0].click();`);
  for (const [k, svg] of codes.entries()) {
    await lee.run(`await window.show(${JSON.stringify(svg)})`);
    await lee.until(`document.querySelector('.qr-tally-count')?.textContent.match(/^${k + 1} of|all ${k + 1}$/)`, `code ${k + 1} scanned`);
  }
  check(true, `with no signal at all, Lee's camera screen read all ${codes.length} of Cy's QR codes`);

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
  const rows = () => ask(null, 'select * from submissions');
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
  clearTimeout(giveUp); ws?.close(); chrome.kill(); server.kill(); await sleep(400);
  rmSync(profile, { recursive: true, force: true }); await db.close();
}
