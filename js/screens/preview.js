// Reading the numbers side by side, for match strategy and alliance selection:
//   #preview              – your team's matches, to pick one
//   #preview/qual-18      – both alliances in that match
//   #compare/16415-23810  – up to three teams next to each other
// It lays out what scouts saw. It never predicts a winner or ranks a pick.

import { backHref } from '../nav.js';
import { h, icon, bumper, station, topbar, emptyState } from '../ui.js';
import { matchCode, positionLabel } from '../submissions.js';
import { findMatch, positionOf, timeOf } from '../schedule.js';
import { isScored } from '../config.js';
import { compareRows, formatAvg } from '../team-stats.js';
import { load } from './teams.js';
import { nowScoutingBar } from '../now-scouting.js';

const MAX_TEAMS = 3;

async function page(title, back, ...content) {
  return { el: h('div', { class: 'screen wide' }, topbar(title, backHref(back)), h('main', { class: 'content' }, ...content), await nowScoutingBar()) };
}

const blocked = ({ canSeeAll, ev }, title) => {
  if (!canSeeAll) return page(title, '#home', emptyState('For Leads', 'A Lead can let Scouts see it in Group settings.'));
  if (!ev) return page(title, '#teams', emptyState('No event yet', 'This follows your event.', h('a', { class: 'pill', href: '#event' }, 'Pick your event')));
  return null;
};

const show = (v) => (v == null ? [h('span', { 'aria-hidden': 'true' }, '—'), h('span', { class: 'visually-hidden' }, 'no data')]
  : typeof v === 'number' ? formatAvg(v) : v);

// The table: a column per team, the totals first, each period's questions after.
function compareTable(data, teams, alliance, caption, remove = null) {
  const { totals, details, scouted } = data;
  const line = (r) => h('tr', { class: r.kind }, h('th', { scope: 'row' }, r.label), r.values.map((v) => h('td', { class: typeof v === 'string' && !/^\d/.test(v) ? 'words' : 'num' }, show(v))));
  return h('table', { class: 'compare-table', style: `--teams: ${teams.length}` },
    h('caption', { class: 'visually-hidden' }, caption),
    h('thead', {}, h('tr', {}, h('td'), teams.map((t, i) => h('th', { scope: 'col' },
      h('a', { href: `#team/${t}`, class: 'team-link', 'aria-label': `Team ${t}${scouted[i] ? '' : ', not scouted'}` }, bumper(t, alliance)),
      remove ? h('button', { class: 'compare-remove', type: 'button', 'aria-label': `Remove ${t}`, onclick: () => remove(t) }, 'Remove') : null)))),
    h('tbody', {}, totals.map(line)),
    details.map((d) => h('tbody', {}, h('tr', { class: 'compare-period' }, h('th', { scope: 'colgroup', colspan: teams.length + 1 }, d.section)), d.rows.map(line))));
}

export async function renderPreview({ param }) {
  const all = await load();
  const stop = blocked(all, 'Match preview');
  if (stop) return stop;
  const { group, config, data, subs, official } = all;
  const scored = isScored(config);
  const [level, number] = (param ?? '').split('-');
  if (!number) return pickMatch(group, data);
  const code = matchCode({ level, match: Number(number) });
  const match = findMatch(data?.matches, level, number);
  if (!match) return page(`${code} preview`, '#preview', emptyState(`${code} isn’t in the schedule`, 'Check the match number, or wait for the schedule to download.'));

  const side = (color) => {
    const teams = (match[color] ?? []).filter(Boolean);
    const rows = compareRows(config, subs, teams, official);
    const known = rows.totals[0].values.filter((v) => v != null);
    const missing = teams.filter((t, i) => rows.totals[0].values[i] == null);
    return h('section', { class: 'preview-side', 'data-alliance': color },
      h('div', { class: 'preview-head' },
        h('h2', {}, `${positionLabel(color)} alliance`),
        h('p', { class: 'preview-total' }, h('span', { class: 'num' }, known.length ? formatAvg(known.reduce((a, b) => a + b, 0)) : '—'), scored ? ' est. pts' : official ? ' OPR' : '')),
      missing.length ? h('p', { class: 'plain teams-note preview-missing' }, `No numbers yet for ${missing.join(' and ')}${known.length ? `, so the total leaves ${missing.length > 1 ? 'them' : 'it'} out` : ''}.`) : null,
      compareTable(rows, teams, color, `${positionLabel(color)} alliance in ${code}`));
  };
  return page(`${code} preview`, '#preview',
    h('p', { class: 'group-lede' }, [timeOf(match), match.played && match.red_score != null ? `Played: red ${match.red_score}, blue ${match.blue_score}` : null].filter(Boolean).join(' · ') || all.ev.name),
    h('p', { class: 'plain teams-note' }, scored ? 'Each alliance’s total adds its robots’ averages from your scouts. It’s not a prediction: defense, fouls and shared scoring aren’t in it.'
      : 'Each alliance’s total adds its robots’ OPR, from official scores so far. It’s not a prediction.'),
    h('div', { class: 'preview-sides' }, side('red'), side('blue')));
}

async function pickMatch(group, data) {
  const matches = data?.matches ?? [];
  if (!matches.length) return page('Match preview', '#teams', emptyState('Schedule not out yet', 'It downloads when this phone has signal. You can compare teams until then.', h('a', { class: 'pill', href: '#compare' }, 'Compare teams')));
  const seen = new Set();
  const ours = matches.filter((m) => positionOf(m, group.team_number) && !seen.has(`${m.level}${m.number}`) && seen.add(`${m.level}${m.number}`));
  const row = (m) => {
    const pos = positionOf(m, group.team_number);
    return h('li', {}, h('a', { class: 'row has-lead', href: `#preview/${m.level}-${m.number}` },
      h('span', { class: 'row-lead row-lead-code' }, h('span', { class: 'num' }, matchCode({ level: m.level, match: m.number }))),
      h('span', { class: 'row-main' }, h('span', {}, station(positionLabel(pos), pos.replace(/\d/, '')))),
      h('span', { class: 'row-end' }, m.played ? 'Played' : timeOf(m) ?? '', icon('next', 20))));
  };
  const input = h('input', { class: 'input num-input', id: 'any-match', inputmode: 'numeric', maxlength: 3, autocomplete: 'off', enterkeyhint: 'go' });
  const form = h('form', { class: 'pick-any', onsubmit: (e) => {
    e.preventDefault();
    if (Number(input.value)) location.hash = `#preview/qual-${Number(input.value)}`;
  } }, h('label', { class: 'field-label', for: 'any-match' }, 'Any qualification match'),
  h('div', { class: 'pick-any-row' }, input, h('button', { class: 'pill', type: 'submit' }, 'Show')));
  const next = ours.filter((m) => !m.played);
  const done = ours.filter((m) => m.played);
  return page('Match preview', '#teams',
    form,
    h('h2', { class: 'section-h' }, `${group.team_number}’s matches`),
    next.length ? h('ul', { class: 'rows' }, next.map(row)) : h('p', { class: 'plain' }, ours.length ? 'No matches left to play.' : `${group.team_number} isn’t in this schedule.`),
    done.length ? h('details', { class: 'team-list' }, h('summary', {}, `Played (${done.length})`, icon('next', 18)), h('ul', { class: 'rows' }, done.map(row))) : null);
}

export async function renderCompare({ param }) {
  const all = await load();
  const stop = blocked(all, 'Compare teams');
  if (stop) return stop;
  const { config, data, subs, official } = all;
  const teams = [...new Set((param ?? '').split('-').map(Number).filter(Boolean))].slice(0, MAX_TEAMS);
  const go = (list) => { location.hash = `#compare${list.length ? `/${list.join('-')}` : ''}`; };
  const known = [...new Set([...(data?.teams ?? []).map((t) => t.team_number), ...subs.map((s) => s.summary?.team).filter(Boolean)])].sort((a, b) => a - b);

  const problem = h('p', { class: 'error-text', role: 'alert', hidden: true });
  const input = h('input', { class: 'input num-input', id: 'compare-team', inputmode: 'numeric', maxlength: 5, autocomplete: 'off', enterkeyhint: 'go', list: 'compare-known' });
  const form = teams.length < MAX_TEAMS ? h('form', { class: 'pick-any', onsubmit: (e) => {
    e.preventDefault();
    const n = Number(input.value);
    problem.textContent = !n ? 'Type a team number.' : teams.includes(n) ? `${n} is already here.`
      : known.length && !known.includes(n) ? `${n} isn’t at this event.` : '';
    problem.hidden = !problem.textContent;
    if (!problem.textContent) go([...teams, n]);
  } }, h('label', { class: 'field-label', for: 'compare-team' }, teams.length ? 'Add another team' : 'Team number'),
  h('div', { class: 'pick-any-row' }, input, h('button', { class: 'pill', type: 'submit' }, 'Add')),
  h('datalist', { id: 'compare-known' }, known.map((t) => h('option', { value: t }))), problem) : null;

  return page('Compare teams', '#teams', form,
    teams.length ? compareTable(compareRows(config, subs, teams, official), teams, null, 'Teams side by side', (t) => go(teams.filter((x) => x !== t)))
      : h('p', { class: 'plain' }, 'Add up to 3 teams to see their averages next to each other.'));
}
