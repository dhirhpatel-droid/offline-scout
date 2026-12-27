// The shared parts of the two pretend-event tests (scripts/event-test.mjs for
// FTC, scripts/frc-event-test.mjs for FRC): phones that are private Chrome
// profiles, and a pretend Supabase answering from a throwaway Postgres built
// from supabase/migrations/, so the real access rules apply. Only TEST data.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshDatabase } from '../../tests/helpers/database.js';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const check = (ok, what) => { if (!ok) throw new Error(what); console.log(`✓ ${what}`); };
export const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const today = new Date().toLocaleDateString('en-CA');

// people[0] makes the group; the others join it as Scouts.
export async function pretendEvent({ port, program, season, game, teams, schedule, stations, names }) {
const PORT = port; const DEBUG = port + 1000; const APP = `http://localhost:${PORT}/`;
const STATIONS = stations; const TEAMS = teams;
const people = names.map((n, i) => ({ id: id(i + 1), name: `TEST ${n}`, email: `test${i + 1}@example.com` }));

// ---- the pretend Supabase ----
const { db, signUp, as } = await freshDatabase();
let queue = Promise.resolve(); // one connection, so one question at a time
const ask = (...a) => { const p = queue.then(() => as(...a)); queue = p.catch(() => {}); return p; };
for (const p of people) await signUp(p);
const [{ create_group: GROUP }] = await ask(people[0], `select public.create_group('${program}', ${TEAMS[0]}, 'TEST Group', '${game}')`);
for (const p of people.slice(1)) await ask(null, `insert into memberships (group_id, user_id, role) values ($1, $2, 'scout')`, [GROUP, p.id]);
const [{ id: EVENT }] = await ask(null, `insert into events (program, season, code, name, starts_on, ends_on) values ('${program}', ${season}, 'TEST', 'TEST Event', $1, $1) returning id`, [today]);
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


  const giveUp = setTimeout(() => { console.error('FAIL: took over 100 seconds'); chrome.kill(); server.kill(); process.exit(1); }, 100_000);

  // Starts Chrome, signs every phone in at home (with signal), and lets the
  // hour-long login run out, as it does on the way to an event.
  async function start() {
    let version; for (let i = 0; i < 60 && !version; i++) { await sleep(200); version = await fetch(`http://localhost:${DEBUG}/json/version`).then((r) => r.json(), () => null); }
    ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); } else if (m.method === 'Fetch.requestPaused') phones.find((p) => p.session === m.sessionId)?.paused(m.params);
    });
    phones.push(...people.map((_, i) => new Phone(i)));
    await Promise.all(phones.map(async (p) => {
      await p.open();
      await p.run(`localStorage.setItem('sb-mfjuzvfdoaqztxzencot-auth-token', ${JSON.stringify(JSON.stringify(session(p.person, 3600)))}); await navigator.serviceWorker.ready;`);
      await p.go('#home');
      await p.sync();
      await p.run(`const k = 'sb-mfjuzvfdoaqztxzencot-auth-token'; const s = JSON.parse(localStorage.getItem(k)); s.expires_at -= 9000; localStorage.setItem(k, JSON.stringify(s));`);
    }));
    return phones;
  }
  async function stop() {
    clearTimeout(giveUp); ws?.close(); chrome.kill(); server.kill(); await sleep(400);
    rmSync(profile, { recursive: true, force: true }); await db.close();
  }
  return { people, phones, ask, GROUP, EVENT, server, start, stop, rows: () => ask(null, 'select * from submissions') };
}

// One phone shows its QR codes, another reads them with the app's real scanner
// (its camera is replaced by a canvas showing each code). Returns how many.
export async function scanAll(from, to, count) {
  await from.go('#qr');
  await from.until(`document.querySelector('.qr-frame svg')`, 'QR code');
  const codes = await from.run(`document.querySelector('.qr-controls .pill:nth-child(2)').click(); const out = [];
    for (let k = 0; k < ${count}; k++) { out.push(document.querySelector('.qr-frame svg').outerHTML); document.querySelector('[aria-label="Next match"]').click(); } return out;`);
  await to.go('#scan');
  await to.run(`const c = document.createElement('canvas'); c.width = c.height = 720; const g = c.getContext('2d'); window.show = async (svg) => {
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement; doc.setAttribute('width', 640); doc.setAttribute('height', 640); doc.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const img = new Image(); img.src = 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(doc)); await img.decode();
      window.paint = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, 720, 720); g.drawImage(img, 40, 40, 640, 640); }; };
    setInterval(() => window.paint?.(), 40);
    navigator.mediaDevices.getUserMedia = async () => c.captureStream(25); [...document.querySelectorAll('.pill.big')][0].click();`);
  for (const [k, svg] of codes.entries()) {
    await to.run(`await window.show(${JSON.stringify(svg)})`);
    await to.until(`document.querySelector('.qr-tally-count')?.textContent.match(/^${k + 1} of|all ${k + 1}$/)`, `code ${k + 1} scanned`);
  }
  return codes.length;
}

// Taps, as a Scout does them.
export const TAPS = `
  const field = (id) => document.querySelector('#period-panel [data-field-id="' + id + '"]');
  const plus = (id, n) => { for (let k = 0; k < n; k++) field(id).querySelector('.round.add').click(); };
  const type = (id, v) => { const x = field(id).querySelector('input'); x.value = v; x.dispatchEvent(new Event('input')); };
  const tab = (id) => document.querySelector('#tab-' + id).click();
  const settle = () => new Promise((r) => setTimeout(r, 60));`;
