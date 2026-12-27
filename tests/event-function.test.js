// The event-data server function, run in Node against a stand-in for Supabase,
// FRC Events and FTCScout (TEST data), because the real one needs a key and a
// deploy. The answers have the shape FIRST's API docs show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const dir = new URL('../supabase/functions/event-data/', import.meta.url);
const code = stripTypeScriptTypes(readFileSync(new URL('index.ts', dir), 'utf8'))
  .replace(/import \{ createClient \} from '[^']+';/, 'const { createClient } = globalThis.fakeSupabase;')
  .replaceAll("from './", `from '${dir.href}`);
let copies = 0;

// Starts a fresh copy of the function. Returns { call, saved, asked }.
async function start({ key = true, user = { id: 'u1' }, api } = {}) {
  const saved = {}; const asked = [];
  let handler;
  globalThis.fakeSupabase = { createClient: () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: (table) => {
      const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: null }), single: async () => ({ data: { id: 'ev1' } }),
        upsert: (rows) => { saved[table] = rows; return Object.assign(Promise.resolve({ error: null }), q); } };
      return q;
    },
  }) };
  const env = { SUPABASE_URL: 'https://test.invalid', SUPABASE_ANON_KEY: 'x', SUPABASE_SERVICE_ROLE_KEY: 'y', ...(key ? { FRC_API_USERNAME: 'test-user', FRC_API_TOKEN: 'test-token' } : {}) };
  globalThis.Deno = { env: { get: (k) => env[k] }, serve: (h) => { handler = h; } };
  globalThis.fetch = async (url, options) => {
    asked.push({ url: String(url), auth: options?.headers?.Authorization });
    const body = api(String(url), options);
    return body === undefined ? new Response('', { status: 404 }) : body instanceof Response ? body : Response.json(body);
  };
  await import(`data:text/javascript;base64,${Buffer.from(`${code}\n// ${copies += 1}`).toString('base64')}`);
  const call = async (body, origin = 'https://offline-scout.vercel.app') => {
    const res = await handler(new Request('https://test.invalid', { method: 'POST', headers: { Origin: origin }, body: JSON.stringify(body) }));
    return { status: res.status, cors: res.headers.get('Access-Control-Allow-Origin'), ...(await res.json()) };
  };
  return { call, saved, asked };
}

const side = (color, teams) => teams.map((teamNumber, i) => ({ teamNumber, station: `${color}${i + 1}` }));
const EVENT = { code: 'TESTON', name: 'TEST Event', city: 'Sudbury', stateprov: 'ON', country: 'Canada', timezone: 'Eastern Standard Time', dateStart: '2027-03-05T00:00:00', dateEnd: '2027-03-07T23:59:59' };
const frcApi = (url) => {
  if (url.endsWith('/2027/events')) return { Events: [EVENT] };
  if (url.includes('/2027/events?eventCode=TESTON')) return { Events: [EVENT], eventCount: 1 };
  if (url.includes('/teams?')) return { teams: [{ teamNumber: url.endsWith('page=2') ? 9002 : 9001, nameShort: 'TEST' }], pageTotal: 2 };
  if (url.includes('/schedule/TESTON?tournamentLevel=Qualification')) return { Schedule: [{ tournamentLevel: 'Qualification', matchNumber: 1, startTime: '2027-03-05T09:30:00', teams: [...side('Red', [1, 2, 3]), ...side('Blue', [4, 5, 6])] }] };
  if (url.includes('/matches/TESTON?tournamentLevel=Qualification')) return { Matches: [{ tournamentLevel: 'Qualification', matchNumber: 1, scoreRedFinal: 50, scoreBlueFinal: 40, teams: [] }] };
  return undefined; // no playoffs yet: "not found"
};

test('FRC: import saves the event, every page of teams, and the matches with scores', async () => {
  const f = await start({ api: frcApi });
  const r = await f.call({ action: 'import', program: 'FRC', season: 2027, code: 'teston' });
  assert.deepEqual([r.status, r.eventId, r.teams, r.matches], [200, 'ev1', 2, 1]);
  assert.equal(f.saved.events.program, 'FRC');
  assert.deepEqual(f.saved.event_teams.map((t) => [t.event_id, t.team_number]), [['ev1', 9001], ['ev1', 9002]]);
  assert.deepEqual(f.saved.event_matches, [{ event_id: 'ev1', level: 'qual', number: 1, game: 1, scheduled_at: '2027-03-05T14:30:00.000Z',
    red: [1, 2, 3], blue: [4, 5, 6], red_score: 50, blue_score: 40, played: true }]);
  assert.ok(f.asked.every((a) => a.auth === `Basic ${btoa('test-user:test-token')}`));
});
test('FRC: search, an unknown event, and FIRST being down', async () => {
  const f = await start({ api: frcApi });
  assert.equal((await f.call({ action: 'search', program: 'FRC', season: 2027, text: 'sudbury' })).events[0].code, 'TESTON');
  assert.equal((await f.call({ action: 'import', program: 'FRC', season: 2027, code: 'NOPE' })).status, 404);
  const down = await start({ api: () => new Response('', { status: 500 }) });
  const r = await down.call({ action: 'search', program: 'FRC', season: 2027 });
  assert.equal(r.status, 502);
  assert.ok(!/token|500/.test(r.error));
});
test('FRC without a key says so and asks nobody', async () => {
  const f = await start({ key: false, api: frcApi });
  const r = await f.call({ action: 'search', program: 'FRC', season: 2027 });
  assert.equal(r.status, 503);
  assert.match(r.error, /aren’t set up yet/);
  assert.equal(f.asked.length, 0);
});
test('only signed-in people, only from the app or its test links', async () => {
  assert.equal((await (await start({ user: null, api: frcApi })).call({ program: 'FRC', season: 2027 })).status, 401);
  const f = await start({ api: frcApi });
  const from = async (origin) => (await f.call({ action: 'x', program: 'FRC', season: 2027 }, origin)).cors === origin;
  assert.equal(await from('https://offline-scout-git-frc-foundation-dhir-patels-projects.vercel.app'), true);
  assert.equal(await from('https://offline-scout-git-x-someone-else.vercel.app'), false);
  assert.equal(await from('https://evil.example'), false);
});
test('FTC still works the same way, and never touches the FRC source', async () => {
  const f = await start({ key: false, api: (url, options) => (/possibleTypes/.test(options.body) ? { data: { __type: { possibleTypes: [] } } }
    : { data: { eventByCode: { code: 'TESTFTC', name: 'TEST FTC', start: '2026-12-12', end: '2026-12-12', teams: [{ teamNumber: 101, team: { name: 'TEST' } }],
      matches: [{ id: 1, tournamentLevel: 'Quals', matchNum: 1, series: 0, hasBeenPlayed: false,
        teams: [{ alliance: 'Red', station: 'One', teamNumber: 101 }, { alliance: 'Blue', station: 'Two', teamNumber: 102 }] }] } } }) });
  const r = await f.call({ action: 'import', program: 'FTC', season: 2026, code: 'TESTFTC' });
  assert.equal(r.status, 200);
  assert.equal(f.saved.events.program, 'FTC');
  assert.equal(f.saved.event_matches[0].event_id, 'ev1');
  assert.equal(f.saved.event_matches[0].red[0], 101);
  assert.ok(f.asked.every((a) => !a.url.includes('firstinspires')));
});
