// The group's Current event (#event).
// The event is the cover: its name, when and where, then its schedule, so
// anyone can check who's in a match. Leads search FIRST's events and pick
// the one the group is at.

import { backHref } from '../nav.js';
import { h, icon, formField, formMessage, busy, confirmDialog, bumper, fill } from '../ui.js';
import { currentGroup, cachedProfile } from '../account.js';
import { isLead } from '../group-rules.js';
import { loadConfig } from '../config.js';
import { seasonOf, timeOf } from '../schedule.js';
import { searchEvents, chooseEvent, cachedEvent, cachedPlan, refreshCurrentEvent } from '../events.js';
import { assignmentsFor } from '../assignments.js';
import { alliancePositions, positionLabel } from '../submissions.js';
import { friendlyError, isOnline } from '../supabase.js';
import { timeAgo } from '../sync.js';
import { getSetting, setSetting, getDraft } from '../db.js';
import { startPlannedMatch } from './match.js';

export async function renderEvent() {
  const group = await currentGroup();
  const lead = isLead(group);
  const config = await loadConfig(group.game_config_id);
  const season = seasonOf(config);
  // Events follow the GAME the group scouts (e.g. an FRC team practising
  // with the FTC game picks FTC events), not the group's own program label.
  const program = config.program;
  const ev = group.currentEvent;
  const data = ev ? await cachedEvent(ev.id) : null;
  const message = formMessage();

  // A note left by the last pick ("Downloaded: 10 teams, 7 matches").
  const note = await getSetting('eventNote');
  if (note) {
    message.show(note, 'info');
    await setSetting('eventNote', null);
  }

  const quals = data?.matches.filter((m) => m.level === 'qual') ?? [];
  const playoffs = data?.matches.filter((m) => m.level === 'playoff') ?? [];

  // ---------- the cover ----------
  const cover = h('section', { class: 'now event-cover', 'data-alliance': 'none' },
    h('div', { class: 'now-top' },
      h('a', { class: 'icon-btn', href: backHref('#home'), 'aria-label': 'Back' }, icon('back')),
      h('span', { class: 'now-top-title', 'aria-hidden': 'true' }, 'Event'), null),
    ev
      ? [
          h('h1', { class: 'now-hero event-title', tabindex: '-1' }, ev.name),
          h('p', { class: 'now-sub' }, [formatDates(ev.starts_on, ev.ends_on), ev.city, `${ev.program} ${ev.code}`].filter(Boolean).join(' · ')),
          h('p', { class: 'event-facts' }, data
            ? joinNoBreak([
                `${data.teams.length} teams`,
                quals.length ? `${quals.length} qualification matches` : 'schedule not out yet',
                `updated ${timeAgo(data.savedAt)}`,
              ])
            : 'Schedule downloads to this phone the next time it has signal.'),
        ]
      : [
          h('h1', { class: 'now-hero', tabindex: '-1' }, 'No event yet'),
          h('p', { class: 'now-sub' }, lead
              ? 'Pick your event. Its teams and schedule go to everyone’s phone.'
              : 'Your Lead picks the event. Its schedule then downloads to your phone.'),
        ]);

  // ---------- the schedule ----------
  // Laid out like the printed schedule posted at events: one column per
  // alliance station. Teams you're assigned to watch get a ring.
  const profile = await cachedProfile();
  const plan = ev ? await cachedPlan(group.id, ev.id) : { shifts: [], watches: [] };
  const mine = new Set(assignmentsFor({ scoutId: profile?.id, ...plan, matches: data?.matches ?? [] })
    .map((a) => `${a.level}:${a.number}:${a.position}`));
  const positions = alliancePositions(config);
  const all = [...quals, ...playoffs];
  const nextMatch = all.find((x) => !x.played);
  // The next 8 matches to start with (the whole day is a tap away), so the
  // screen doesn't open with 60 rows.
  const SHOWN = 8;
  const from = Math.max(0, all.indexOf(nextMatch) - 1);
  const first = nextMatch ? all.slice(from, from + SHOWN) : all.slice(-SHOWN);
  const tbody = h('tbody', {}, first.map((m) => matchRow(m, m === nextMatch, positions, mine)));
  const showAll = all.length > first.length ? h('button', { class: 'pill secondary block', type: 'button', onclick: () => {
    fill(tbody, ...all.map((m) => matchRow(m, m === nextMatch, positions, mine)));
    showAll.remove();
  } }, `Show all ${all.length} matches`) : null;
  const schedule = data && all.length
    ? h('section', {},
        h('h2', { class: 'section-h' }, 'Schedule'),
        nextMatch ? h('p', { class: 'plain schedule-hint' }, 'Tap a team in a match still to play to scout it.') : null,
        // The key explains every look a team can have here.
        mine.size ? h('p', { class: 'schedule-key', 'aria-hidden': 'true' },
          h('span', { class: 'schedule-key-item' }, bumper('1234', 'red', { mine: true }), 'yours'),
          h('span', { class: 'schedule-key-item schedule-key-played' }, bumper('1234', 'red', { mine: true }), 'yours, played')) : null,
        h('table', { class: 'schedule', style: `--stations: ${positions.length}` },
          h('caption', { class: 'visually-hidden' }, 'Match schedule. Your matches are marked “you scout”.'),
          h('thead', {}, h('tr', {},
            h('th', { scope: 'col' }, 'Match'),
            // FRC has 6 stations: short headings (R1) with the full name for screen readers.
            positions.map((p) => h('th', { scope: 'col', class: `st ${p.replace(/\d/, '')}` },
              positions.length > 4 ? h('abbr', { title: positionLabel(p) }, positionLabel(p).replace(/[a-z ]/g, '')) : positionLabel(p))))),
          tbody),
        showAll)
    : data ? h('p', { class: 'notice' }, 'The schedule isn’t out yet. It downloads by itself when FIRST posts it.') : null;

  const teams = data?.teams.length ? h('details', { class: 'team-list' },
    h('summary', {}, `All ${data.teams.length} teams`, icon('next', 18)),
    h('ul', {}, data.teams.map((t) => h('li', {}, h('span', { class: 'num' }, t.team_number), ` ${t.team_name ?? ''}`)))) : null;

  // ---------- Leads: find and pick an event ----------
  let picker = null;
  if (lead) {
    if (!isOnline()) {
      picker = h('p', { class: 'plain' }, ev ? 'Changing the event needs signal. This schedule is saved on your phone.' : 'Picking the event needs signal.');
    } else {
      const results = h('ul', { class: 'rows', 'aria-label': 'Events found', 'aria-live': 'polite' });
      const search = formField(ev ? 'Change event' : 'Find your event',
        { type: 'search', autocomplete: 'off', enterkeyhint: 'search', placeholder: 'Event name or city' },
        `${program} ${config.season} season`);
      const go = h('button', { class: 'pill block', type: 'submit' }, 'Search');
      picker = h('form', { class: 'form', novalidate: true, role: 'search' },
        h('h2', { class: 'section-h' }, ev ? 'Change event' : 'Find your event'),
        search.el, h('div', { class: 'actions' }, go), results);
      search.el.querySelector('label').classList.add('visually-hidden');

      picker.addEventListener('submit', (e) => {
        e.preventDefault();
        busy(go, 'Searching…', async () => {
          try {
            const found = await searchEvents({ program, season, text: search.input.value });
            results.replaceChildren(...(found.length ? found.map(resultRow) : [
              h('li', { class: 'plain', style: 'padding: 12px 0' }, 'No events match. Try the city, or part of the name.')]));
          } catch (err) { message.show(friendlyError(err), 'error'); }
        });
      });

      function resultRow(r) {
        const use = h('span', { class: 'small-btn primary' }, 'Use this event');
        const row = h('button', { class: 'row event-result', type: 'button' },
          h('div', {},
            h('div', { class: 'title' }, r.name),
            h('div', { class: 'sub' }, [formatDates(r.starts_on, r.ends_on), r.city].filter(Boolean).join(' · '))),
          use);
        row.addEventListener('click', async () => {
          // Replacing the event changes it for the whole group: ask first.
          if (ev && ev.code !== r.code) {
            const ok = await confirmDialog({
              title: `Switch everyone to ${r.name}?`,
              body: `Your group’s phones download its schedule the next time they have signal. Matches already scouted at ${ev.name} stay as they are.`,
              confirmLabel: 'Switch event',
            });
            if (!ok) return;
          }
          busy(use, 'Downloading…', async () => {
            try {
              const id = await chooseEvent(group, { program, season, code: r.code });
              const saved = await cachedEvent(id);
              const q = saved?.matches.filter((m) => m.level === 'qual').length ?? 0;
              await setSetting('eventNote', `Downloaded ${r.name}: ${saved?.teams.length ?? 0} teams, ${q ? `${q} qualification matches` : 'schedule not out yet'}. Your scouts’ phones get it next time they have signal.`);
              window.dispatchEvent(new HashChangeEvent('hashchange'));
            } catch (err) { message.show(friendlyError(err), 'error'); }
          });
        });
        return h('li', {}, row);
      }
    }
  }

  const refreshBtn = ev && isOnline()
    ? h('button', { class: 'pill secondary block', type: 'button' }, 'Update schedule now') : null;
  refreshBtn?.addEventListener('click', () => busy(refreshBtn, 'Updating…', async () => {
    try {
      await refreshCurrentEvent();
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (err) { message.show(friendlyError(err), 'error'); }
  }));

  const el = h('div', { class: 'screen' },
    cover,
    h('main', { class: 'content' }, message.el,
      // Leads' things to do come first, as rows; then the schedule.
      lead && ev ? h('ul', { class: 'rows' }, h('li', {}, h('a', { class: 'row', href: '#assign' },
        h('span', { class: 'row-main' }, h('span', { class: 'title' }, 'Plan who watches what'),
          h('span', { class: 'sub' }, 'Position shifts and Team watches')), icon('next', 20)))) : null,
      schedule,
      teams, refreshBtn, picker,
      // FIRST asks everyone who uses its FRC data to say so, with this link.
      program === 'FRC' ? h('p', { class: 'plain teams-note' }, 'Event data provided by ',
        h('a', { href: 'https://frc-events.firstinspires.org/services/API', target: '_blank', rel: 'noopener' }, 'FIRST'), '.') : null),
  );
  return { el };
}

// One schedule row: the match (with its time, or the score once played),
// then a bumper per station.
function matchRow(m, isNext, positions, mine) {
  const code = m.level === 'qual' ? `Q${m.number}` : `P${m.number}${m.game > 1 ? `-${m.game}` : ''}`;
  // Played: each side's score with its letter and colour (R 102 · B 84),
  // the winner in bold. Otherwise the time ("Next" on the next match).
  const score = m.played && m.red_score != null && m.blue_score != null
    ? h('span', { class: `schedule-score${positions.length > 4 ? ' stacked' : ''}`, 'aria-label': `Red ${m.red_score}, Blue ${m.blue_score}` },
      h('span', { class: `red${m.red_score > m.blue_score ? ' won' : ''}` }, `R ${m.red_score}`), positions.length > 4 ? null : ' · ',
      h('span', { class: `blue${m.blue_score > m.red_score ? ' won' : ''}` }, `B ${m.blue_score}`))
    : null;
  const when = m.played ? (score ?? 'Played') : isNext ? `Next ${timeOf(m) ?? ''}` : timeOf(m) ?? '';
  return h('tr', { class: `${m.played ? 'played' : ''}${isNext ? ' next-up' : ''}` },
    h('th', { scope: 'row' }, h('span', { class: 'schedule-code num' }, code),
      isNext ? h('span', { class: 'schedule-time next' }, 'Next') : null,
      h('span', { class: 'schedule-time' }, isNext ? timeOf(m) ?? '' : when)),
    positions.map((p) => {
      const color = p.replace(/\d/, '');
      const team = m[color]?.[Number(p.slice(color.length)) - 1] ?? null;
      const isMine = mine.has(`${m.level}:${m.number}:${p}`);
      const plate = bumper(team, color, { mine: isMine });
      // A shortcut: tap a team in a match still to play to scout it.
      if (m.played || !team) return h('td', {}, plate);
      return h('td', {}, h('button', { class: 'schedule-pick', type: 'button',
        'aria-label': `Scout ${team} in ${code}, ${positionLabel(p)}${isMine ? ', your assignment' : ''}`,
        onclick: () => scoutFromSchedule({ level: m.level, number: m.number, position: p, team }, code) }, plate));
    }));
}

// Start scouting a team picked from the schedule. An unfinished match would
// be replaced, so ask first.
async function scoutFromSchedule(item, code) {
  // Either of the two Drafts (two Teams in one match) counts.
  const drafts = await Promise.all([getDraft(), getDraft('second')]);
  if (drafts.some((d) => d && d.createdAt !== d.updatedAt)) {
    const ok = await confirmDialog({
      title: `Start ${code} · ${item.team} instead?`,
      body: 'Your unfinished match will be thrown away. Matches you already saved are not affected.',
      confirmLabel: `Scout ${item.team}`,
    });
    if (!ok) return;
  }
  await startPlannedMatch([item]);
}

// "a · b · c" where each piece stays on one line.
function joinNoBreak(parts) {
  return parts.flatMap((p, i) => [i ? ' · ' : '', h('span', { class: 'nowrap' }, p)]);
}

// "Dec 13" or "Dec 13–14"
export function formatDates(start, end) {
  if (!start) return '';
  const opts = { month: 'short', day: 'numeric', timeZone: 'UTC' };
  const a = new Date(`${start}T00:00:00Z`).toLocaleDateString([], opts);
  if (!end || end === start) return a;
  const b = new Date(`${end}T00:00:00Z`).toLocaleDateString([], { day: 'numeric', timeZone: 'UTC' });
  return `${a}–${b}`;
}
