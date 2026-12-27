// The pick list (#picks), Leads only: the Teams you'd like to play with, in
// your order, and who's been taken during alliance selection. The numbers
// beside each Team are there to read; the app never moves a Team by itself.
// The rules are in js/picks.js. Works with no signal.

import { backHref } from '../nav.js';
import { h, icon, bumper, topbar, fill, emptyState } from '../ui.js';
import { currentGroup, cachedProfile } from '../account.js';
import { isLead } from '../group-rules.js';
import { getSubmission, updateSubmission, getSetting, setSetting } from '../db.js';
import { isScored } from '../config.js';
import { teamRows, formatAvg } from '../team-stats.js';
import { picksId, newPicks, readPicks, writePicks, addPick, removePick, movePick, toggleTaken } from '../picks.js';
import { nowScoutingBar } from '../now-scouting.js';
import { syncNow } from '../sync.js';
import { load } from './teams.js';

export const loadPicks = async (group, ev) => readPicks(await getSubmission(await picksId(group.id, ev.id)));

// Change the list: change({ order, taken }) returns the new one. Read and
// written in one step, so a sync in between can't be overwritten.
let sendSoon = null;
export async function changePicks(group, ev, config, change) {
  const [id, me] = await Promise.all([picksId(group.id, ev.id), cachedProfile()]);
  const fresh = newPicks(config, id, { scout: me?.display_name ?? 'Lead', scoutId: me?.id ?? null, groupId: group.id, event: ev });
  const saved = await updateSubmission(id, (now) => writePicks(now ?? fresh, change(readPicks(now))));
  clearTimeout(sendSoon); // send once the tapping stops, not on every tap
  sendSoon = setTimeout(syncNow, 2500);
  return readPicks(saved);
}

export async function renderPicks() {
  const group = await currentGroup();
  const page = async (...content) => ({ el: h('div', { class: 'screen' }, topbar('Pick list', backHref('#teams')),
    h('main', { class: 'content' }, ...content), await nowScoutingBar()) });
  if (!isLead(group)) return page(emptyState('For Leads', 'Your Leads keep the pick list.'));
  const { ev, config, data, subs, official } = await load();
  if (!config.pickList) return page(emptyState('Not in this game yet', 'This game has no pick list.'));
  if (!ev) return page(emptyState('No event yet', 'The pick list is for one event.', h('a', { class: 'pill', href: '#event' }, 'Pick your event')));

  // Another Lead's list, in a group where Leads don't edit others' work: read only.
  const saved = await getSubmission(await picksId(group.id, ev.id));
  const me = await cachedProfile();
  const locked = Boolean(saved && saved.scoutId !== me?.id && group.settings?.leadsCanEdit === false);
  let picks = readPicks(saved);
  let selecting = (await getSetting('picksSelecting')) === true;
  const rows = new Map(teamRows(config, subs, data?.teams ?? []).map((r) => [r.team, r]));
  const stats = (t) => [
    isScored(config) && rows.get(t)?.avg != null ? `Avg ${formatAvg(rows.get(t).avg)}` : null,
    official?.get(t)?.opr != null ? `OPR ${formatAvg(official.get(t).opr)}` : null,
    official?.get(t)?.record ?? null,
    rows.get(t)?.scouted ? `scouted ${rows.get(t).scouted}×` : 'not scouted',
  ].filter(Boolean).join(' · ');

  const body = h('div', {});
  const said = h('p', { class: 'visually-hidden', role: 'status' }); // what a move did, for screen readers
  const apply = async (change, words, focus) => {
    picks = await changePicks(group, ev, config, change);
    said.textContent = words;
    draw();
    const target = focus && body.querySelector(focus);
    (target?.disabled ? target.parentElement.querySelector('button:not(:disabled)') : target)?.focus({ preventScroll: true });
  };

  // Building the list: type a place, or nudge a Team up or down.
  const orderRow = (t, i) => {
    const place = h('input', { class: 'input num-input pick-place num', inputmode: 'numeric', maxlength: 2, value: i + 1, disabled: locked,
      'aria-label': `Place of ${t}`, enterkeyhint: 'done' });
    place.addEventListener('focus', () => place.select());
    place.addEventListener('change', () => {
      const to = Number(place.value);
      if (!(to > 0)) { place.value = i + 1; return; }
      apply((p) => movePick(p, t, to - 1), `${t} moved to ${Math.min(to, picks.order.length)}`);
    });
    const nudge = (name, words, to, off) => h('button', { class: 'icon-btn', type: 'button', 'data-move': `${name}-${t}`, disabled: off || locked,
      'aria-label': `Move ${t} ${words}`, onclick: () => apply((p) => movePick(p, t, p.order.indexOf(t) + to), `${t} moved ${words}`, `[data-move="${name}-${t}"]`) }, icon(name, 22));
    return h('li', { class: `pick-row${picks.taken.has(t) ? ' taken' : ''}` }, place,
      h('a', { class: 'pick-main', href: `#team/${t}` }, bumper(t), h('span', { class: 'sub' }, picks.taken.has(t) ? 'Taken' : stats(t))),
      nudge('sortUp', 'up', -1, i === 0), nudge('sortDown', 'down', 1, i === picks.order.length - 1),
      h('button', { class: 'icon-btn', type: 'button', disabled: locked, 'aria-label': `Remove ${t} from the list`,
        onclick: () => apply((p) => removePick(p, t), `${t} removed`) }, icon('minus', 22)));
  };
  // Alliance selection: the whole row marks a Team taken (and tapped again, not).
  const selectRow = (t, i, next) => h('li', {}, h('button', { class: `pick-row select${picks.taken.has(t) ? ' taken' : ''}`, type: 'button', disabled: locked,
    'aria-pressed': String(picks.taken.has(t)), 'aria-label': `${t}, number ${i + 1}, taken`, 'data-team': t,
    onclick: () => apply((p) => toggleTaken(p, t), `${t} ${picks.taken.has(t) ? 'is free again' : 'taken'}`, `[data-team="${t}"]`) },
  h('span', { class: 'num pick-number' }, i + 1),
  h('span', { class: 'pick-main' }, bumper(t), h('span', { class: 'sub' }, stats(t))),
  h('span', { class: 'pick-state' }, picks.taken.has(t) ? 'Taken' : t === next ? 'Next' : '')));

  // Adding: type a number, or tap one of the event's other Teams.
  const known = () => [...rows.keys()].sort((a, b) => a - b);
  function addForm() {
    const input = h('input', { class: 'input num-input', id: 'pick-team', inputmode: 'numeric', maxlength: 5, autocomplete: 'off', enterkeyhint: 'go' });
    const problem = h('p', { class: 'error-text', role: 'alert', hidden: true });
    const others = known().filter((t) => !picks.order.includes(t));
    return [
      h('form', { class: 'pick-any pick-add', novalidate: true, onsubmit: (e) => {
        e.preventDefault();
        const n = Number(input.value);
        problem.textContent = !n ? 'Type a team number.' : picks.order.includes(n) ? `${n} is already number ${picks.order.indexOf(n) + 1}.`
          : rows.size && !rows.has(n) ? `${n} isn’t at this event.` : '';
        problem.hidden = !problem.textContent;
        if (!problem.textContent) apply((p) => addPick(p, n), `${n} added`, '#pick-team');
      } }, h('label', { class: 'field-label', for: 'pick-team' }, 'Add a team'),
      h('div', { class: 'pick-any-row' }, input, h('button', { class: 'pill', type: 'submit' }, 'Add')), problem),
      others.length ? h('details', { class: 'team-list', open: othersOpen, ontoggle: (e) => { othersOpen = e.currentTarget.open; } },
        h('summary', {}, `Not on the list (${others.length})`, icon('next', 18)),
        h('ul', { class: 'rows' }, others.map((t) => h('li', { class: 'row' },
          h('a', { class: 'pick-main', href: `#team/${t}` }, bumper(t), h('span', { class: 'sub' }, stats(t))),
          h('button', { class: 'small-btn', type: 'button', 'aria-label': `Add ${t}`, onclick: () => apply((p) => addPick(p, t), `${t} added`) }, 'Add'))))) : null,
    ];
  }
  let othersOpen = !picks.order.length;

  function draw() {
    const next = picks.order.find((t) => !picks.taken.has(t)) ?? null;
    const left = picks.order.filter((t) => !picks.taken.has(t)).length;
    const mode = (on, words) => h('button', { type: 'button', 'aria-pressed': String(selecting === on), onclick: () => {
      selecting = on;
      setSetting('picksSelecting', on);
      draw();
    } }, words);
    fill(body,
      picks.order.length ? h('div', { class: 'segmented wide list-switch', role: 'group', 'aria-label': 'What you’re doing' },
        mode(false, 'Build the list'), mode(true, 'Alliance selection')) : null,
      locked ? h('p', { class: 'notice' }, `${saved.summary.scout}’s list · view only. Lead edits are turned off for this group.`) : null,
      !picks.order.length ? emptyState('No teams on the list yet', 'Add the teams you’d like to play with, then put them in your order.')
        : selecting ? [
          h('p', { class: 'plain teams-note' }, next ? `Tap a team when it’s taken. ${left} left.` : 'Every team on your list is taken.'),
          h('ol', { class: 'pick-list' }, picks.order.map((t, i) => selectRow(t, i, next)))]
          : h('ol', { class: 'pick-list' }, picks.order.map(orderRow)),
      (selecting && picks.order.length) || locked ? null : addForm(),
      picks.order.length && !selecting ? h('p', { class: 'plain teams-note pick-foot' }, 'All your Leads share this list. If two change it at the same time, the later change is kept.') : null);
  }
  draw();
  return page(h('p', { class: 'group-lede' }, ev.name), said, body);
}
