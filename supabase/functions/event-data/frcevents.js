// Turning FIRST's FRC Events data into Offline Scout's tables, like
// ftcscout.js does for FTC. Plain JavaScript with no imports, so the server
// function and the tests (tests/frcevents.test.js) both use it.
// FRC Events API v3: https://frc-api-docs.firstinspires.org — free, needs a key.

export const FRC_API = 'https://frc-api.firstinspires.org/v3.0';

// The list in an answer. FIRST's docs show "Events" and "Schedule" but "teams",
// so capitals are ignored.
export function listIn(answer, name) {
  const key = Object.keys(answer ?? {}).find((k) => k.toLowerCase() === name);
  return Array.isArray(answer?.[key]) ? answer[key] : [];
}

// FIRST gives times as the venue's own clock ("2027-03-05T09:30:00") and names
// the time zone the Windows way. This is each one's usual name.
const ZONES = {
  'Eastern Standard Time': 'America/New_York', 'US Eastern Standard Time': 'America/Indiana/Indianapolis',
  'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver', 'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles', 'Alaskan Standard Time': 'America/Anchorage', 'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Atlantic Standard Time': 'America/Halifax', 'Newfoundland Standard Time': 'America/St_Johns', 'Canada Central Standard Time': 'America/Regina',
  'Central Standard Time (Mexico)': 'America/Mexico_City', 'E. South America Standard Time': 'America/Sao_Paulo',
  'Israel Standard Time': 'Asia/Jerusalem', 'Turkey Standard Time': 'Europe/Istanbul', 'AUS Eastern Standard Time': 'Australia/Sydney',
  'China Standard Time': 'Asia/Shanghai', 'Taipei Standard Time': 'Asia/Taipei', 'UTC': 'UTC',
};
export const zoneOf = (name) => ZONES[name] ?? null;

// The venue's clock time → the real moment, daylight saving included. An
// unknown time zone gives null: no time is better than a wrong one.
export function toMoment(local, zone) {
  const wall = Date.parse(`${String(local ?? '').slice(0, 19)}Z`);
  if (!zone || !Number.isFinite(wall)) return null;
  // What a clock in the zone shows at moment t, as if it were UTC.
  const clock = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric',
      day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(t).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  };
  let t = wall;
  for (let i = 0; i < 2; i++) t += wall - clock(t); // the second pass settles clock-change days
  return new Date(t).toISOString();
}

const cityOf = (e) => [e.city, e.stateprov].filter(Boolean).join(', ') || null;
const day = (t) => (t ? String(t).slice(0, 10) : null);

export const toFrcSearchResult = (e) => ({
  code: e.code, name: e.name, starts_on: day(e.dateStart), ends_on: day(e.dateEnd), type: e.type, city: cityOf(e) ?? '',
});

// FIRST sends the season's whole list; every word typed must be in the event's
// name, city, province/state or code.
export function searchFrcEvents(events, text, limit = 15) {
  const words = String(text ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return events.filter((e) => {
    const all = [e.name, e.city, e.stateprov, e.country, e.code].filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => all.includes(w));
  }).sort((a, b) => String(a.dateStart).localeCompare(String(b.dateStart))).slice(0, limit).map(toFrcSearchResult);
}

export function toFrcEvent(e, season) {
  return {
    program: 'FRC', season, code: e.code, name: e.name, starts_on: day(e.dateStart), ends_on: day(e.dateEnd),
    timezone: zoneOf(e.timezone), city: cityOf(e), region: e.country ?? null,
  };
}
export const toFrcTeams = (teams) => teams.map((t) => ({ team_number: t.teamNumber, team_name: t.nameShort ?? null }));

// The schedule says who plays when; the results add scores. A match in only
// one of the two still counts (results can arrive first).
export function toFrcMatches(schedule, results, zone) {
  const rows = new Map();
  const add = (m) => {
    const level = m.tournamentLevel === 'Playoff' ? 'playoff' : m.tournamentLevel === 'Qualification' ? 'qual' : null;
    if (!level || !m.matchNumber) return null; // practice matches aren't scouted
    const key = `${level}${m.matchNumber}`;
    if (!rows.has(key)) rows.set(key, { level, number: m.matchNumber, game: 1, scheduled_at: null, red: [], blue: [], red_score: null, blue_score: null, played: false });
    const row = rows.get(key);
    const stations = { red: [null, null, null], blue: [null, null, null] };
    for (const t of m.teams ?? []) {
      const [, side, n] = /^(Red|Blue)([1-3])$/.exec(t.station ?? '') ?? [];
      if (side) stations[side.toLowerCase()][n - 1] = t.teamNumber || null;
    }
    // Keep each station's place even if one Team isn't known yet.
    for (const side of ['red', 'blue']) if (stations[side].some(Boolean)) row[side] = stations[side];
    return row;
  };
  for (const m of schedule) {
    const row = add(m);
    if (row) row.scheduled_at = toMoment(m.startTime, zone);
  }
  for (const m of results) {
    const row = add(m);
    if (!row) continue;
    row.red_score = m.scoreRedFinal ?? null;
    row.blue_score = m.scoreBlueFinal ?? null;
    row.played = row.red_score != null && row.blue_score != null;
  }
  return [...rows.values()];
}
