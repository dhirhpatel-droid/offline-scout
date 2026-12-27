// Pit scouting: what a Team's robot is like, asked in the pits.
//   #pit        – the event's Teams: still to visit, and done
//   #pit/4069   – one Team's Pit report
// Works with no signal and no event. Every answer saves as it's tapped; there
// is no Save button, because a visit to a pit can be cut short at any moment.
// The rules are in js/pit.js; the questions are in the Game config ("pit").

import { backHref } from '../nav.js';
import { h, icon, bumper, topbar, fill, emptyState, savedStatus, confirmDialog } from '../ui.js';
import { currentGroup, cachedProfile } from '../account.js';
import { isLead } from '../group-rules.js';
import { loadConfig, isAnswered } from '../config.js';
import { withoutHidden } from '../custom-rules.js';
import { cachedQuestions } from '../custom.js';
import { cachedEvent } from '../events.js';
import { listRecords, updateSubmission, deleteSubmission } from '../db.js';
import { pitConfig, newPitReport, answerPit, pitReports, openReport, pitAnswers, isPhoto } from '../pit.js';
import { renderField } from '../fields.js';
import { nowScoutingBar } from '../now-scouting.js';
import { syncNow } from '../sync.js';

export async function renderPit({ param }) {
  const group = await currentGroup();
  const ev = group.currentEvent ?? null;
  const [config, data, questions, me, records] = await Promise.all([
    loadConfig(group.game_config_id), cachedEvent(ev?.id), cachedQuestions(group.id), cachedProfile(), listRecords('pit'),
  ]);
  if (!config.pit) {
    return { el: h('div', { class: 'screen' }, topbar('Pit scouting', backHref('#home')),
      h('main', { class: 'content' }, emptyState('Not in this game yet', 'This game has no pit questions.'))) };
  }
  const reports = pitReports(records, { groupId: group.id, eventId: ev?.id });
  const all = { group, ev, config, data, questions, me, reports };
  const team = Number(param);
  return Number.isInteger(team) && team > 0 ? renderReport(team, all) : renderList(all);
}

// ---------- the list ----------
async function renderList({ group, ev, config, data, questions, reports }) {
  const seesAll = isLead(group) || group.settings?.scoutsSeeAll === true;
  const names = new Map((data?.teams ?? []).map((t) => [t.team_number, t.team_name]));
  const teams = [...new Set([...names.keys(), ...reports.map((r) => r.summary.team)])].sort((a, b) => a - b);
  const byTeam = (t) => reports.filter((r) => r.summary.team === t);
  const cfg = withoutHidden(pitConfig(config, questions), group.settings?.hiddenFields);
  const total = cfg.sections.reduce((n, s) => n + s.fields.length, 0);

  const row = (t) => {
    const mine = byTeam(t);
    const name = names.get(t);
    const real = name && name !== `Team ${t}` ? name : null;
    const sub = mine.map((r) => `${pitAnswers(cfg, r).length} of ${total} answered · ${r.summary.scout}`).join(', ');
    return h('li', {}, h('a', { class: 'row has-lead', href: `#pit/${t}` },
      h('span', { class: 'row-lead pit-lead' }, bumper(t)),
      h('span', { class: 'row-main' }, h('span', { class: 'title' }, real ?? (mine.length ? 'Visited' : 'Not visited yet')),
        sub ? h('span', { class: 'sub' }, sub) : null), icon('next', 20)));
  };

  // One box does both: type to find a Team in the list, or to open any Team
  // (before the event is picked there is no list yet).
  const input = h('input', { class: 'input num-input', id: 'pit-team', inputmode: 'numeric', maxlength: 5, autocomplete: 'off', enterkeyhint: 'go' });
  const problem = h('p', { class: 'error-text', role: 'alert', hidden: true });
  const form = h('form', { class: 'pick-any', novalidate: true, onsubmit: (e) => {
    e.preventDefault();
    const n = Number(input.value);
    problem.hidden = n > 0;
    if (n > 0) location.hash = `#pit/${n}`; else { problem.textContent = 'Type a team number.'; input.focus(); }
  } }, h('label', { class: 'field-label', for: 'pit-team' }, 'Team number'),
  h('div', { class: 'pick-any-row' }, input, h('button', { class: 'pill', type: 'submit' }, 'Open')), problem);

  const lists = h('div', {});
  const draw = () => {
    const shown = teams.filter((t) => String(t).includes(input.value));
    const todo = shown.filter((t) => !byTeam(t).length);
    const done = shown.filter((t) => byTeam(t).length);
    fill(lists,
      todo.length ? h('section', {}, h('h2', { class: 'section-h' }, `To visit (${todo.length})`), h('ul', { class: 'rows' }, todo.map(row))) : null,
      done.length ? h('section', {}, h('h2', { class: 'section-h' }, `Done (${done.length})`), h('ul', { class: 'rows' }, done.map(row))) : null,
      !teams.length ? emptyState('No teams yet', ev ? 'The team list downloads when this phone has signal. You can type any team above.'
        : 'Type any team above to start. With an event picked, all its teams are listed here.')
        : !shown.length ? h('p', { class: 'plain' }, `${input.value} isn’t on the list. Tap Open to pit scout it anyway.`) : null);
  };
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, ''); problem.hidden = true; draw(); });
  draw();

  const visited = teams.filter((t) => byTeam(t).length).length;
  return { el: h('div', { class: 'screen' },
    topbar('Pit scouting', backHref('#home')),
    h('main', { class: 'content' },
      h('p', { class: 'group-lede' }, [ev?.name, teams.length ? `${visited} of ${teams.length} teams done` : null].filter(Boolean).join(' · ') || 'No event picked'),
      seesAll ? null : h('p', { class: 'plain teams-note' }, 'You see your own reports here. Another scout may have visited a team already.'),
      form, lists),
    await nowScoutingBar()) };
}

// ---------- one Team ----------
async function renderReport(team, { group, ev, config, data, questions, me, reports }) {
  const lead = isLead(group);
  const canEditOthers = lead && (group.settings?.leadsCanEdit ?? true);
  const { report, mayEdit } = openReport(reports, team, { me: me?.id, canEditOthers });
  const others = reports.filter((r) => r.summary.team === team && r !== report);
  const name = data?.teams.find((t) => t.team_number === team)?.team_name;
  const full = (r) => pitConfig(config, questions.map((q) => ({ ...q, hidden_at: null })), r.values);
  const main = h('main', { class: 'content pit-report' });
  let left = false; // the screen was closed

  // The form for a report of yours (new or saved), or one a Lead is editing.
  function edit(start) {
    let current = start;
    const cfg = withoutHidden(pitConfig(config, questions, current.values), group.settings?.hiddenFields, current.values);
    // Answers are saved one after another, each onto the phone's newest copy,
    // so quick taps can't overwrite each other or something sync brought in.
    let saving = Promise.resolve();
    const change = (key) => (value) => {
      saving = saving.then(async () => {
        current = await updateSubmission(current.id, (saved) => answerPit(saved ?? current, key, value));
        remove.hidden = false;
      }).catch((err) => {
        console.error(err);
        status.replaceChildren(icon('alert', 18), h('span', {}, 'This answer wasn’t saved. Tap it again.'));
      });
    };
    const remove = h('button', { class: 'text-btn danger', type: 'button', hidden: !reports.includes(start) }, 'Delete this report');
    remove.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: `Delete the pit report for ${team}?`,
        body: 'You can bring it back from Matches → Recently deleted.', confirmLabel: 'Delete' });
      if (!ok) return;
      await saving;
      await deleteSubmission(current.id);
      location.hash = '#pit';
    });
    fill(main,
      start.scoutId !== me?.id && reports.includes(start) ? h('p', { class: 'notice' }, `You’re editing ${start.summary.scout}’s report.`) : null,
      cfg.sections.map((s) => h('section', { class: 'period' },
        h('h2', { class: 'section-title' }, s.label),
        s.note ? h('p', { class: 'section-note' }, s.note) : null,
        s.fields.map((f) => renderField(f, current.values[`${s.id}.${f.id}`], change(`${s.id}.${f.id}`), cfg)))),
      remove, seeOthers());
    footer.hidden = false;
  }
  const mine = () => newPitReport(config, { team, scout: me?.display_name ?? 'Scout', scoutId: me?.id ?? null, groupId: group.id, event: ev });
  const seeOthers = () => (others.length ? h('section', {},
    h('h2', { class: 'section-h' }, 'Other reports'), others.map((r) => reportView(full(r), r))) : null);

  // Someone else's report opens to read; changing it is a choice.
  function read() {
    fill(main, reportView(full(report), report),
      h('div', { class: 'actions' },
        mayEdit ? h('button', { class: 'pill block', type: 'button', onclick: () => edit(report) }, 'Edit this report') : null,
        h('button', { class: 'pill secondary block', type: 'button', onclick: () => { others.unshift(report); edit(mine()); } }, 'Write my own')),
      seeOthers());
    footer.hidden = true;
  }

  const status = savedStatus();
  const footer = h('footer', { class: 'bottombar' }, status, h('a', { class: 'pill', href: '#pit' }, 'Done'));
  if (report && report.scoutId !== me?.id) read(); else edit(report ?? mine());

  const el = h('div', { class: 'screen' },
    h('section', { class: 'now team-cover', 'data-alliance': 'none' },
      h('div', { class: 'now-top' },
        h('a', { class: 'icon-btn', href: backHref('#pit'), 'aria-label': 'Back' }, icon('back')),
        h('span', { class: 'now-top-title', 'aria-hidden': 'true' }, 'Pit scouting'), null),
      h('h1', { class: 'now-hero num', tabindex: '-1' }, team),
      name && name !== `Team ${team}` ? h('p', { class: 'team-cover-name' }, name)
        : data?.teams.length && !data.teams.some((t) => t.team_number === team) ? h('p', { class: 'team-cover-name' }, 'Not on this event’s team list') : null),
    main, footer);
  // Leaving sends it straight away if there's signal.
  return { el, cleanup: () => { if (!left) { left = true; syncNow(); } } };
}

// A finished report, to read (also on the Team page).
export function reportView(config, report) {
  const answers = pitAnswers(config, report);
  const photo = answers.find((a) => a.type === 'photo' && isPhoto(a.text));
  const rest = answers.filter((a) => a.type !== 'photo');
  const at = new Date(report.updatedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const labels = rest.map((a) => a.label);
  return h('div', { class: 'team-fields pit-view' },
    photo ? h('img', { class: 'photo', src: photo.text, alt: `Robot of team ${report.summary.team}` }) : null,
    rest.length ? h('dl', {}, rest.map((a) => {
      // Two sections can ask the same thing ("Notes"): say which one.
      const label = labels.filter((l) => l === a.label).length > 1 ? `${a.section}: ${a.label}` : a.label;
      const long = ['notes', 'text'].includes(a.type);
      return h('div', { class: `team-field${long ? ' texts' : ''}` }, h('dt', {}, label), h('dd', {}, a.text));
    })) : photo ? null : h('p', { class: 'plain' }, 'Nothing filled in yet.'),
    h('p', { class: 'plain teams-note' }, `By ${report.summary.scout} · ${at}`));
}
