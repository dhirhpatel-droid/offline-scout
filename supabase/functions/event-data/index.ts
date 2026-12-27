// Server function: Events from FIRST (docs/adr/0003).
//
//   POST { action: 'search', program, season, text }  → { events: [...] }
//   POST { action: 'import', program, season, code }  → { eventId }
//
// "import" fetches the event, its teams and its schedule (FTC from FTCScout,
// FRC from FIRST's own FRC Events) and saves them in the shared tables (events, event_teams, event_matches). It
// does this at most once every 5 minutes per event, so a whole group's
// phones asking at once costs the source one request. Only this function can
// write those tables (it uses the secret key Supabase gives it).
//
// FRC needs a free key from https://frc-events.firstinspires.org/services/api/register
// kept as two Supabase secrets, never in the repo or the app:
//   FRC_API_USERNAME and FRC_API_TOKEN. Until they're set, FRC says so.

import { createClient } from 'npm:@supabase/supabase-js@2.117.2';
import { FTCSCOUT_URL, SEARCH_QUERY, eventQuery, toRows, toMatchRow, toSearchResult } from './ftcscout.js';
import { FRC_API, listIn, searchFrcEvents, toFrcEvent, toFrcTeams, toFrcMatches } from './frcevents.js';

// Only the app itself (and a local copy while developing) may call this.
// (The GitHub address stays allowed while people move to the new one.)
const APP_ORIGINS = ['https://offline-scout.vercel.app', 'https://dhirhpatel-droid.github.io', 'http://localhost:8000'];
// Vercel's test links for this project's own branches.
const TEST_LINK = /^https:\/\/offline-scout-git-[a-z0-9-]+-dhir-patels-projects\.vercel\.app$/;
let CORS: Record<string, string> = {};
const corsFor = (req: Request) => {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': APP_ORIGINS.includes(origin) || TEST_LINK.test(origin) ? origin : APP_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const REFRESH_AFTER_MS = 5 * 60 * 1000;

async function ftcscout(query: string, variables: Record<string, unknown>) {
  const res = await fetch(FTCSCOUT_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (json.errors) throw new Error(json.errors[0]?.message ?? 'FTCScout error');
  return json.data;
}

// Which scores type FTCScout has for this season (e.g. MatchScores2026), if any.
async function scoresTypeFor(season: number) {
  const data = await ftcscout('{ __type(name: "MatchScores") { possibleTypes { name } } }', {});
  const names = (data.__type?.possibleTypes ?? []).map((t: { name: string }) => t.name);
  return names.includes(`MatchScores${season}`) ? `MatchScores${season}` : null;
}

// ---------- FRC ----------
const FRC_USER = Deno.env.get('FRC_API_USERNAME');
const FRC_TOKEN = Deno.env.get('FRC_API_TOKEN');

// One request to FRC Events. null = "not found" (e.g. a schedule not out yet).
async function frc(path: string) {
  const res = await fetch(`${FRC_API}/${path}`, {
    headers: { Accept: 'application/json', Authorization: `Basic ${btoa(`${FRC_USER}:${FRC_TOKEN}`)}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`FRC Events answered ${res.status} for ${path}`);
  return await res.json();
}

async function frcEvent(season: number, code: string) {
  const [found] = listIn(await frc(`${season}/events?eventCode=${code}`), 'events');
  if (!found) return null;
  const event = toFrcEvent(found, season);
  const levels = ['Qualification', 'Playoff'];
  const ask = (what: string) => Promise.all(levels.map((l) => frc(`${season}/${what}/${code}?tournamentLevel=${l}`)));
  const [first, schedules, results] = await Promise.all([
    frc(`${season}/teams?eventCode=${code}&page=1`), ask('schedule'), ask('matches'),
  ]);
  const teams = [...listIn(first, 'teams')];
  for (let page = 2; page <= Math.min(first?.pageTotal ?? 1, 20); page++) {
    teams.push(...listIn(await frc(`${season}/teams?eventCode=${code}&page=${page}`), 'teams'));
  }
  return {
    event, teams: toFrcTeams(teams),
    matches: toFrcMatches(schedules.flatMap((s) => listIn(s, 'schedule')), results.flatMap((r) => listIn(r, 'matches')), event.timezone),
  };
}

// ---------- FTC ----------
async function ftcEvent(season: number, code: string) {
  const data = await ftcscout(eventQuery(await scoresTypeFor(season)), { season, code });
  if (!data.eventByCode) return null;
  const { event, teams, matches } = toRows(data.eventByCode, { season });
  return { event, teams, matches: matches.map((m: unknown) => toMatchRow(m)) };
}

Deno.serve(async (req) => {
  CORS = corsFor(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Use POST' });

  const fromJson = (name: string) => {
    try { return Object.values(JSON.parse(Deno.env.get(name) ?? '{}'))[0] as string | undefined; } catch { return undefined; }
  };
  const url = Deno.env.get('SUPABASE_URL')!;
  const publicKey = Deno.env.get('SUPABASE_ANON_KEY') ?? fromJson('SUPABASE_PUBLISHABLE_KEYS') ?? req.headers.get('apikey') ?? '';
  const secretKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? fromJson('SUPABASE_SECRET_KEYS') ?? '';

  // Signed-in people only.
  const asCaller = createClient(url, publicKey, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: { user } } = await asCaller.auth.getUser();
  if (!user) return reply(401, { error: 'Sign in again, then try once more.' });

  const body = await req.json().catch(() => ({}));
  const program = String(body.program ?? 'FTC').toUpperCase();
  const season = Number(body.season);
  if (!['FTC', 'FRC'].includes(program)) return reply(400, { error: 'Unknown program.' });
  if (program === 'FRC' && !(FRC_USER && FRC_TOKEN)) {
    return reply(503, { error: 'FRC events aren’t set up yet. You can still scout: type the team numbers.' });
  }
  if (!Number.isInteger(season)) return reply(400, { error: 'Missing season.' });

  try {
    if (body.action === 'search') {
      const text = String(body.text ?? '').trim().slice(0, 60);
      if (program === 'FRC') return reply(200, { events: searchFrcEvents(listIn(await frc(`${season}/events`), 'events'), text) });
      const data = await ftcscout(SEARCH_QUERY, { season, text: text || null });
      return reply(200, { events: (data.eventsSearch ?? []).map(toSearchResult) });
    }

    if (body.action === 'import') {
      const code = String(body.code ?? '').trim().toUpperCase();
      if (!/^[A-Z0-9]{2,16}$/.test(code)) return reply(400, { error: 'That isn’t an event code.' });
      const admin = createClient(url, secretKey);

      // Fresh enough? Then don't ask again.
      const { data: existing } = await admin.from('events').select('id, fetched_at')
        .eq('program', program).eq('season', season).eq('code', code).maybeSingle();
      if (existing?.fetched_at && Date.now() - new Date(existing.fetched_at).getTime() < REFRESH_AFTER_MS) {
        return reply(200, { eventId: existing.id, fresh: false });
      }

      const found = await (program === 'FRC' ? frcEvent(season, code) : ftcEvent(season, code));
      if (!found) return reply(404, { error: `No ${program} event ${code} in the ${season} season.` });
      const { event, teams, matches } = found;

      const { data: saved, error: eventError } = await admin.from('events')
        .upsert({ ...event, fetched_at: new Date().toISOString() }, { onConflict: 'program,season,code' })
        .select('id').single();
      if (eventError) throw eventError;
      const eventId = saved.id;

      if (teams.length) {
        const { error } = await admin.from('event_teams')
          .upsert(teams.map((t: object) => ({ ...t, event_id: eventId })), { onConflict: 'event_id,team_number' });
        if (error) throw error;
      }
      const rows = matches.map((m: object) => ({ ...m, event_id: eventId }));
      if (rows.length) {
        const { error } = await admin.from('event_matches').upsert(rows, { onConflict: 'event_id,level,number,game' });
        if (error) throw error;
      }
      return reply(200, { eventId, fresh: true, teams: teams.length, matches: rows.length });
    }

    return reply(400, { error: 'Unknown action.' });
  } catch (err) {
    // The details go to the server log, not to the phone.
    console.error('event-data failed:', (err as Error).message);
    return reply(502, { error: 'Couldn’t get event data right now. Try again soon.' });
  }
});
