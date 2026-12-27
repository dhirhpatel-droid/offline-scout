// Lead views (Milestone 6):
//   #teams        – All Teams: every Team at the Current event, how often it's
//                   been scouted (Coverage) and its average Estimated points
//   #team/<num>   – one Team: its averages, every field summed up, its
//                   matches and each Submission
// Built from the Submissions on this phone (Leads' phones download the
// group's), so it works offline. It shows data; it never ranks for a pick.

import { backHref } from '../nav.js';
import { h, icon, bumper, station, topbar, fill, emptyState } from '../ui.js';
import { currentGroup, currentUser } from '../account.js';
import { isLead } from '../group-rules.js';
import { loadConfig, isScored } from '../config.js';
import { officialStats } from '../official.js';
import { pitReports, pitConfig } from '../pit.js';
import { reportView } from './pit.js';
import { loadPicks, changePicks } from './picks.js';
import { addPick } from '../picks.js';
import { withCustom } from '../custom-rules.js';
import { cachedQuestions } from '../custom.js';
import { listSubmissions, listRecords, getSetting, setSetting } from '../db.js';
import { cachedEvent } from '../events.js';
import { positionOf, timeOf } from '../schedule.js';
import { positionLabel, matchCode } from '../submissions.js';
import { forEvent, teamRows, sortRows, formatAvg, fieldSummary, scoringSections, unlinked, strays, startSort } from '../team-stats.js';
import { timeAgo } from '../sync.js';
import { submissionRow } from './saved.js';
import { strayRow } from './strays.js';
import { nowScoutingBar } from '../now-scouting.js';
import { dataChecks, checksFor, openChecks, fieldScores } from '../data-checks.js';
import { checkButtons, checkBody, okKeys, okButton } from './checks.js';

// Everything the Lead views need (also used by the Checks screen).
export async function load() {
  const group = await currentGroup();
  const ev = group?.currentEvent;
  const [base, data, all, lastSyncAt, questions, me] = await Promise.all([
    loadConfig(group.game_config_id), cachedEvent(ev?.id), listSubmissions(), getSetting('lastSyncAt'), cachedQuestions(group.id), currentUser(),
  ]);
  // Custom questions are summed up on Team pages too, hidden ones included
  // (their answers are still worth reading).
  const config = withCustom(base, questions.map((q) => ({ ...q, hidden_at: null })));
  const canSeeAll = isLead(group) || group.settings?.scoutsSeeAll === true;
  const subs = ev ? forEvent(all, { groupId: group.id, eventId: ev.id }) : [];
  // From official results, for games that show them (js/official.js).
  const official = config.officialStats ? officialStats(data?.matches, config.alliance.robotsPerAlliance) : null;
  return { group, ev, config, data, subs, official, questions, canSeeAll, lastSyncAt, all, me, noEvent: unlinked(all, { groupId: group.id }) };
}

// The shared top bar, with Back to where you came from.
const bar = (title, fallback = '#home') => topbar(title, backHref(fallback));

// Why there's nothing to show, as a screen.
function notice(title, heading, text, link) {
  return { el: h('div', { class: 'screen' }, bar(title),
    h('main', { class: 'content' }, emptyState(heading, text, link))) };
}

// OPR in words, wherever it's shown.
const OPR_HELP = 'OPR is the points a robot seems to add to its alliance, worked out from official scores and who played with whom. '
  + 'It needs no scouting, but includes fouls and shared points, and says nothing until enough matches are played.';

// ---------- All Teams ----------

const COLUMNS = (config) => [
  { key: 'team', label: 'Team' },
  { key: 'scouted', label: 'Matches' }, // matches scouted (Coverage); the caption says so
  ...(isScored(config) ? [{ key: 'avg', label: 'Avg' }] : []),
  // A config can give a period a short heading ("End" for Endgame).
  ...scoringSections(config).map((s) => ({ key: s.id, label: s.shortLabel ?? s.label })),
  ...(config.officialStats ? [{ key: 'opr', label: 'OPR' }, { key: 'won', label: 'Record' }] : []),
];

export async function renderTeams() {
  const { group, ev, config, data, subs, official, canSeeAll, lastSyncAt, noEvent, all, me } = await load();
  const scored = isScored(config);
  if (!canSeeAll) {
    return notice('Teams', 'For Leads', 'A Lead can let Scouts see it in Group settings.');
  }
  if (!ev) return notice('Teams', 'No event yet', 'The Teams table follows your event.', h('a', { class: 'pill', href: '#event' }, 'Pick your event'));

  const rows = teamRows(config, subs, data?.teams ?? []).map((r) => {
    const o = official?.get(r.team);
    const played = o ? o.wins + o.losses + o.ties : 0;
    // "won" sorts the Record column: the share won, a tie counting half.
    return { ...r, opr: o?.opr ?? null, record: o?.record ?? null, won: played ? (o.wins + o.ties / 2) / played : null };
  });
  const columns = COLUMNS(config);
  // Sort: what this phone last chose, else the group's default (a Group
  // setting). If a Lead changes the default, phones start from the new one.
  const groupDefault = startSort(config, group.settings?.teamsSort ?? 'avg');
  const saved = (await getSetting('teamsSort')) ?? {};
  const fresh = saved.groupDefault === groupDefault;
  let sort = { key: fresh ? saved.key : groupDefault, dir: fresh ? saved.dir : null };
  // A saved column that no longer exists (the game changed): start over.
  const exists = (key) => columns.some((c) => c.key === key);
  if (!exists(sort.key)) sort = { key: groupDefault, dir: null };
  const scouted = rows.filter((r) => r.scouted).length;

  const table = h('table', { class: 'teams-table', style: `--cols: ${columns.length}` });
  // Find a team: type a number to narrow the table (faster than scrolling
  // 30-60 rows); an exact match opens that team when you press Go.
  let find = '';
  const findInput = h('input', { class: 'input find-input', type: 'search', inputmode: 'numeric', autocomplete: 'off',
    placeholder: 'Find a team', 'aria-label': 'Find a team by number' });
  findInput.addEventListener('input', () => { find = findInput.value.replace(/\D/g, ''); draw(); });
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && rows.some((r) => String(r.team) === find)) location.hash = `#team/${find}`;
  });
  function draw() {
    const sorted = sortRows(rows, sort.key, sort.dir ?? undefined).filter((r) => !find || String(r.team).includes(find));
    const dir = sort.dir ?? (sort.key === 'team' ? 'asc' : 'desc');
    fill(table, 
      h('caption', { class: 'visually-hidden' }, `Teams at ${ev.name}. Matches: how many matches your group scouted. Tap a column heading to sort.`),
      h('thead', {}, h('tr', {}, columns.map((c) => {
        const active = c.key === sort.key;
        return h('th', { scope: 'col', 'aria-sort': active ? (dir === 'asc' ? 'ascending' : 'descending') : null },
          h('button', { type: 'button', class: `sort${active ? ' on' : ''}`, onclick: () => {
            // Same column: flip the direction. New column: its natural direction.
            sort = active ? { key: c.key, dir: dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: null };
            setSetting('teamsSort', { ...sort, groupDefault });
            draw();
            table.querySelector('th button.on')?.focus();
          } }, c.label, active ? icon(dir === 'asc' ? 'sortUp' : 'sortDown', 14) : null));
      }))),
      // The whole row opens the Team page: the link in the team cell is for
      // keyboards and screen readers; a tap anywhere on the row does the same.
      h('tbody', {}, sorted.map((r) => h('tr', { class: r.scouted ? 'team-row' : 'team-row unscouted',
        onclick: (e) => { if (!e.target.closest('a')) location.hash = `#team/${r.team}`; } },
        h('th', { scope: 'row' }, h('a', { href: `#team/${r.team}`, class: 'team-link' },
          bumper(r.team), r.name && r.name !== `Team ${r.team}` ? h('span', { class: 'team-link-name' }, r.name) : null)),
        h('td', { class: 'num' }, r.scouted ? String(r.scouted) : avgCell(null, 'not scouted')),
        scored ? h('td', { class: 'num strong' }, avgCell(r.avg), r.matches === 1 ? h('span', { class: 'visually-hidden' }, ' (from 1 match)') : null) : null,
        scoringSections(config).map((s) => h('td', { class: 'num' }, avgCell(r.bySection[s.id]))),
        official ? [h('td', { class: `num${scored ? '' : ' strong'}` }, avgCell(r.opr)), h('td', { class: 'num' }, r.record ?? avgCell(null))] : null))));
  }
  draw();
  // The team column gets a stronger edge once the table is scrolled sideways.
  const wrap = h('div', { class: 'teams-wrap', onscroll: (e) => e.currentTarget.classList.toggle('scrolled', e.currentTarget.scrollLeft > 0) }, table);

  // Data checks live with the Teams (Leads): how many need a look.
  let checksRow = null;
  if (isLead(group)) {
    const byId = new Map(subs.map((s) => [s.id, s]));
    const open = openChecks(dataChecks(config, subs, data ?? {}, group.settings?.checkSensitivity ?? 'normal'),
      (await getSetting(`checksOk:${group.id}`)) ?? [], byId);
    checksRow = h('ul', { class: 'rows' }, h('li', {}, h('a', { class: 'row', href: '#checks' },
      h('div', {}, h('div', { class: 'title' }, 'Data checks'),
        h('div', { class: 'sub' }, open.length ? `First: ${open[0].title}` : 'Nothing looks off')),
      open.length ? h('span', { class: 'row-end' }, h('span', { class: 'num row-count', 'aria-label': `${open.length} to look at` }, open.length), icon('next', 20))
        : icon('next', 20))));
  }

  const el = h('div', { class: 'screen' },
    bar('Teams'),
    h('main', { class: 'content' },
      h('p', { class: 'group-lede' }, `${ev.name} · ${scouted} of ${rows.length} teams scouted`),
      h('ul', { class: 'rows' },
        h('li', {}, h('a', { class: 'row', href: '#preview' }, h('div', {}, h('div', { class: 'title' }, 'Match preview'),
          h('div', { class: 'sub' }, 'Both alliances side by side')), icon('next', 20))),
        h('li', {}, h('a', { class: 'row', href: '#compare' }, h('div', {}, h('div', { class: 'title' }, 'Compare teams'),
          h('div', { class: 'sub' }, 'Up to 3, for picking partners')), icon('next', 20))),
        config.pickList && isLead(group) ? h('li', {}, h('a', { class: 'row', href: '#picks' }, h('div', {}, h('div', { class: 'title' }, 'Pick list'),
          h('div', { class: 'sub' }, 'Your order for alliance selection')), icon('next', 20))) : null,
        config.pit ? h('li', {}, h('a', { class: 'row', href: '#pit' }, h('div', {}, h('div', { class: 'title' }, 'Pit scouting'),
          h('div', { class: 'sub' }, 'Robots, up close')), icon('next', 20))) : null),
      checksRow,
      h('p', { class: 'plain teams-note' }, [
        scored ? 'Avg = estimated points per match, no-shows left out.' : config.waiting ?? '',
        lastSyncAt ? ` As of ${timeAgo(lastSyncAt)}.` : ' Not synced yet: only what’s on this phone.',
      ].join('')),
      strayRow(all, group, me?.id),
      noEvent > strays(all, group, ev, me?.id).length ? h('p', { class: 'plain teams-note' }, `${noEvent} saved ${noEvent === 1 ? 'match has' : 'matches have'} no event, so ${noEvent === 1 ? 'it isn’t' : 'they aren’t'} counted here.`) : null,
      findInput,
      wrap,
      h('details', { class: 'help-item teams-help' },
        h('summary', {}, h('span', {}, 'What the columns mean'), icon('next', 18)),
        h('dl', {},
          h('dt', {}, 'Matches'), h('dd', {}, 'How many matches your group scouted this team in (two scouts on one match count once).'),
          scored ? [h('dt', {}, 'Avg'), h('dd', {}, 'Estimated points per match, from your scouts’ taps. Not the official score; no-shows left out.')] : null,
          scoringSections(config).map((s) => [h('dt', {}, s.shortLabel ?? s.label), h('dd', {}, `The same average for ${s.label} only.`)]),
          official ? [h('dt', {}, 'OPR'), h('dd', {}, OPR_HELP),
            h('dt', {}, 'Record'), h('dd', {}, 'Wins, losses and ties in qualification matches, from the official results.')] : null,
          h('dt', {}, '—'), h('dd', {}, official ? 'Nothing to show yet.' : 'Not scouted yet.')))),
    await nowScoutingBar(),
  );
  return { el };
}

// ---------- One Team ----------

export async function renderTeam({ param }) {
  const team = Number(param);
  const { group, ev, config, data, subs, official, questions, canSeeAll } = await load();
  if (!canSeeAll) return notice(`Team ${team}`, 'For Leads', 'A Lead can let Scouts see Team pages in Group settings.');
  const mine = subs.filter((s) => s.summary?.team === team);
  const [row] = teamRows(config, mine, (data?.teams ?? []).filter((t) => t.team_number === team));
  const name = row?.name;
  const sections = scoringSections(config);

  // Its matches at this event, from the schedule. A playoff series has a row
  // per game; Submissions don't record the game, so a series is one row.
  const matches = [];
  for (const m of (data?.matches ?? []).filter((x) => positionOf(x, team))) {
    const same = matches.find((x) => x.level === m.level && x.number === m.number);
    if (same) Object.assign(same, { ...m, games: same.games + 1 }); else matches.push({ ...m, games: 1 });
  }
  // Scouted matches the schedule doesn't have this team in (a typo in the
  // match or team number?). They count in the averages, so show them too.
  const offSchedule = [];
  for (const s of mine) {
    const level = s.summary?.level ?? 'qual';
    if (matches.some((m) => m.level === level && m.number === s.summary?.match)) continue;
    if (!offSchedule.some((x) => x.level === level && x.number === s.summary?.match)) offSchedule.push({ level, number: s.summary?.match });
  }
  // Estimated points in one match (averaged if two Scouts watched it), or null.
  const perMatchPoints = (m) => {
    const here = mine.filter((s) => (s.summary?.level ?? 'qual') === m.level && s.summary?.match === m.number);
    return here.length ? teamRows(config, here)[0]?.avg ?? null : null;
  };
  const points = (pts) => (isScored(config) ? h('span', { class: 'num team-match-pts' }, `${formatAvg(pts)} pts`) : 'Scouted');
  const scoutedIn = (m) => mine.filter((s) => (s.summary?.level ?? 'qual') === m.level && s.summary?.match === m.number).length;

  const cover = h('section', { class: 'now team-cover', 'data-alliance': 'none' },
    h('div', { class: 'now-top' },
      h('a', { class: 'icon-btn', href: backHref('#teams'), 'aria-label': 'Back' }, icon('back')),
      h('span', { class: 'now-top-title', 'aria-hidden': 'true' }, 'Team'), null),
    h('h1', { class: 'now-hero num', tabindex: '-1' }, team),
    // (Some events only list a placeholder name like "Team 23810": skip it.)
    name && name !== `Team ${team}` ? h('p', { class: 'team-cover-name' }, name)
      : !name && data ? h('p', { class: 'team-cover-name' }, 'Not on this event’s team list') : null,
    h('p', { class: 'now-sub' }, !row?.scouted ? 'Not scouted yet'
      : [`Scouted in ${row.scouted} ${row.scouted === 1 ? 'match' : 'matches'}`,
        row.submissions > row.scouted ? `${row.submissions} Submissions` : null,
        row.noShows ? `${row.noShows} no-show${row.noShows > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ')));

  // Data checks about this Team, first: the Lead should see them before trusting the numbers.
  const byId = new Map(subs.map((s) => [s.id, s]));
  const ok = await okKeys(group.id);
  const mineChecks = ev ? openChecks(checksFor(dataChecks(config, subs, data ?? {}, group.settings?.checkSensitivity ?? 'normal'), team),
    ok, byId) : [];
  // How many of this Team's Submissions those checks are about: the averages
  // below include them, and the Lead should know.
  const flagged = new Set(mineChecks.flatMap((c) => c.subs).filter((id) => byId.get(id)?.summary?.team === team)).size;
  // The team's data checks, folded under the averages (the numbers come
  // first; the checks open in place when the Lead wants them).
  const checksEl = mineChecks.length ? h('details', { class: 'team-list team-checks' },
    h('summary', {}, `${mineChecks.length} data ${mineChecks.length === 1 ? 'check' : 'checks'} about this team`, icon('next', 18)),
    h('ul', { class: 'checks' }, mineChecks.map((c) => h('li', { class: `check ${c.kind}` },
      h('h3', { class: 'check-title' }, c.title), checkBody(c),
      checkButtons(c, byId, okButton(c, byId, group.id, ok))))),
    h('p', { class: 'plain teams-note team-checks-all' }, h('a', { href: '#checks' }, 'All data checks'))) : null;

  // Averages, laid out like the results screen.
  const averages = isScored(config) && row?.matches ? h('section', {},
    h('h2', { class: 'section-h' }, 'Average per match'),
    h('dl', { class: 'parts team-parts' },
      sections.map((s) => h('div', { class: 'part' },
        h('dt', { class: 'part-label' }, s.label), h('dd', { class: 'part-value num' }, formatAvg(row.bySection[s.id])))),
      h('div', { class: 'part total' },
        h('dt', { class: 'part-label' }, `Estimated, over ${row.matches} ${row.matches === 1 ? 'match' : 'matches'}`),
        h('dd', { class: 'part-value num' }, formatAvg(row.avg)))),
    flagged ? h('p', { class: 'plain teams-note flagged-note' },
      `Includes ${flagged} ${flagged === 1 ? 'Submission' : 'Submissions'} with a data check (open them below).`) : null) : null;

  // Official results, for games that show them.
  const o = official?.get(team);
  const officialEl = o ? h('section', {},
    h('h2', { class: 'section-h' }, 'Official results'),
    h('div', { class: 'team-fields' }, h('dl', {},
      h('div', { class: 'team-field' }, h('dt', {}, 'OPR'), h('dd', { class: 'num' }, o.opr == null ? 'After more matches' : formatAvg(o.opr))),
      h('div', { class: 'team-field' }, h('dt', {}, 'Record'), h('dd', { class: 'num' }, o.record)))),
    h('p', { class: 'plain teams-note' }, OPR_HELP)) : null;

  // What Scouts learned in the pits.
  const reports = config.pit ? pitReports(await listRecords('pit'), { groupId: group.id, eventId: ev?.id }).filter((r) => r.summary.team === team) : [];
  const pitEl = config.pit ? h('section', {},
    h('h2', { class: 'section-h' }, 'In the pits'),
    reports.length ? reports.map((r) => reportView(pitConfig(config, questions.map((x) => ({ ...x, hidden_at: null })), r.values), r)) : null,
    h('a', { class: 'pill secondary block', href: `#pit/${team}` }, reports.length ? 'Open the pit report' : `Pit scout ${team}`, icon('next', 20))) : null;

  // Leads: straight onto the pick list.
  const picks = ev && config.pickList && isLead(group) ? await loadPicks(group, ev) : null;
  const place = picks ? picks.order.indexOf(team) + 1 : 0;
  const pickBtn = !picks ? null : place ? h('a', { class: 'pill secondary block team-plan', href: '#picks' }, `Number ${place} on your pick list`, icon('next', 20))
    : h('button', { class: 'pill secondary block team-plan', type: 'button', onclick: async () => {
      await changePicks(group, ev, config, (p) => addPick(p, team));
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } }, icon('plus', 20), 'Add to pick list');

  // Every field in the Game config, summed up.
  const summary = mine.length ? fieldSummary(config, mine) : [];
  const bySection = new Map();
  for (const item of summary) {
    if (!bySection.has(item.section)) bySection.set(item.section, []);
    bySection.get(item.section).push(item);
  }
  const details = summary.length ? h('section', {},
    h('h2', { class: 'section-h' }, 'What scouts saw'),
    [...bySection].map(([section, items]) => h('div', { class: 'team-fields' },
      h('h3', { class: 'team-fields-h' }, section),
      h('dl', {}, items.map(fieldRow))))) : null;

  const schedule = matches.length || offSchedule.length ? h('section', {},
    h('h2', { class: 'section-h' }, 'Matches here'),
    // Every match in match order: scheduled ones and ones scouted for a
    // match this team isn't in (shown with a "?" plate, so columns line up).
    h('ul', { class: 'team-matches' }, [
      ...matches.map((m) => ({ m, el: (() => {
        const pos = positionOf(m, team);
        const n = scoutedIn(m);
        const pts = perMatchPoints(m);
        const code = matchCode({ level: m.level, match: m.number });
        return h('li', {},
          h('span', { class: 'num team-match-code' }, code, m.games > 1 ? h('span', { class: 'team-match-games' }, `${m.games} games`) : null),
          station(positionLabel(pos), pos.replace(/\d/, '')),
          h('span', { class: 'team-match-when' }, outcome(m, pos, fieldScores(config, subs, m.level, m.number))),
          h('span', { class: `team-match-scouted${n ? '' : ' none'}` },
            pts != null ? points(pts) : n ? 'No-show' : m.played ? 'Not scouted' : ''));
      })() })),
      ...offSchedule.map((m) => ({ m, el: (() => {
        const pts = perMatchPoints(m);
        return h('li', { class: 'off-schedule' },
          h('span', { class: 'num team-match-code' }, matchCode({ level: m.level, match: m.number })),
          station('?', null),
          h('span', { class: 'team-match-when off' }, `Not in ${team}’s schedule`),
          h('span', { class: 'team-match-scouted' }, pts != null ? points(pts) : 'No-show'));
      })() })),
    ].sort((a, b) => (a.m.level === b.m.level ? a.m.number - b.m.number : a.m.level === 'qual' ? -1 : 1)).map((x) => x.el))) : null;

  const list = mine.length ? h('section', {},
    h('h2', { class: 'section-h' }, 'Submissions'),
    h('ul', { class: 'submission-list' }, mine.map((s) => h('li', {}, submissionRow(s, mine, true, isScored(config)))))) : null;

  const el = h('div', { class: 'screen' },
    cover,
    h('main', { class: 'content' },
      !ev ? h('p', { class: 'plain' }, 'Pick your event to see this team’s matches.') : null,
      // Nothing scouted yet: say so first, not at the very bottom.
      !mine.length && ev ? emptyState('Not scouted yet', 'No one in your group has scouted this team here.') : null,
      averages, officialEl, checksEl, pitEl, schedule, details, list, pickBtn,
      // Straight to Assignments with this team ready for a Team watch.
      mine.length ? h('a', { class: 'pill secondary block team-plan', href: `#compare/${team}` }, `Compare ${team} with another team`, icon('next', 20)) : null,
      isLead(group) ? h('a', { class: 'pill secondary block team-plan', href: `#assign/${team}` }, `Plan who watches ${team}`, icon('next', 20)) : null,
    ),
    await nowScoutingBar(),
  );
  return { el };
}

// An average, or "—" with words for screen readers.
function avgCell(n, words = 'no data') {
  return n == null ? [h('span', { 'aria-hidden': 'true' }, '—'), h('span', { class: 'visually-hidden' }, words)] : formatAvg(n);
}

// How a match went from this Team's side: "Won 45–30", "Lost 30–45",
// "Tied 20–20". The official score when it has downloaded; otherwise the one
// scouts read off the field screen, marked "(scouts)"; else the time.
function outcome(m, pos, seen) {
  const official = m.played && m.red_score != null;
  if (!official && !seen) return m.played ? 'Played' : timeOf(m) ?? '';
  const red = official ? m.red_score : seen.red;
  const blue = official ? m.blue_score : seen.blue;
  const [ours, theirs] = pos.startsWith('red') ? [red, blue] : [blue, red];
  const words = `${ours > theirs ? 'Won' : ours < theirs ? 'Lost' : 'Tied'} ${ours}–${theirs}`;
  return official ? words : `${words} (scouts)`;
}

// One field's summary as a definition row: "LEAVE · 4 of 5".
function fieldRow(item) {
  let value;
  if (item.kind === 'average') value = item.value == null ? '—' : `${formatAvg(item.value)} a match`;
  else if (item.kind === 'yes') value = `${item.yes} of ${item.answered}`;
  else if (item.kind === 'choices') value = item.counts.length ? item.counts.map((c) => `${c.label} ${c.count}`).join(' · ') : '—';
  else {
    return h('div', { class: 'team-field texts' },
      h('dt', {}, item.label),
      h('dd', {}, item.texts.length
        ? h('ul', { class: 'team-notes' }, item.texts.map((t) => h('li', {},
          h('span', { class: 'num' }, matchCode(t.sub.summary)), ` ${t.text}`,
          t.sub.summary?.scout ? h('span', { class: 'team-note-by' }, ` · ${t.sub.summary.scout}`) : null)))
        : '—'));
  }
  return h('div', { class: 'team-field' }, h('dt', {}, item.label), h('dd', { class: 'num' }, value));
}
