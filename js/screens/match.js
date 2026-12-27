// The match scouting screen.
//
//   #match       – the match being scouted now (the Draft). Created if needed.
//   #match/<id>  – view or edit a saved Submission.
//
// Every tap updates the Submission and saves it straight away (Draft or saved
// Submission), so closing the tab or a phone dying mid-match loses nothing.
//
// Tabs come from the game config's sections. A section with "showWith" (e.g.
// Endgame) appears inside another section's tab, so there are fewer steps.

import { backHref, returnTo } from '../nav.js';
import { h, icon, savedStatus, confirmDialog, infoDialog, scrollBehavior, setThemeColor, lineup, station, topbar, fill, bumper } from '../ui.js';
import { renderField } from '../fields.js';
import { loadConfig, formFields, isScored, canScore } from '../config.js';
import { pointsBySection } from '../scoring.js';
import {
  newSubmission, refresh, missingRequired, allianceOf, nextMatchCarry, positionLabel, matchCode, syncStatus, laterThan,
} from '../submissions.js';
import * as db from '../db.js';
import { currentGroup, cachedProfile, currentUser } from '../account.js';
import { syncNow } from '../sync.js';
import { listenFor } from '../ui.js';
import { isLead } from '../group-rules.js';
import { findRole } from '../config.js';
import { cachedEvent } from '../events.js';
import { findMatch, teamAt, timeOf, isAtEvent } from '../schedule.js';
import { myPlan } from '../now-scouting.js';
import { withCustom, withoutHidden } from '../custom-rules.js';
import { cachedQuestions } from '../custom.js';
import { EST_PTS_HELP } from './settings.js';

export async function renderMatch({ param }) {
  const editing = Boolean(param);
  let submission = editing ? await db.getSubmission(param) : await db.getDraft();

  if (editing && (!submission || submission.deletedAt)) return { el: notFound() };
  if (!submission) submission = await startNewMatch();

  // Remember whether this Draft is brand new (nothing typed yet), before
  // anything below updates it.
  const freshDraft = !editing && submission.createdAt === submission.updatedAt;
  const group = await currentGroup();
  // The game's questions, minus any the group's Leads hid, plus the group's own.
  const config = withoutHidden(withCustom(await loadConfig(submission.configId),
    await cachedQuestions(submission.groupId ?? group?.id), submission.values),
  group?.settings?.hiddenFields, submission.values);
  // Fill in the scout from the account if a hidden field still needs it.
  const profile = await cachedProfile();
  // (Not when opening a saved match: that would put your name on someone else's.)
  if (!editing && profile?.display_name && !submission.values['pre.scout']) {
    submission.values['pre.scout'] = profile.display_name;
    refresh(config, submission);
  }

  // Someone else's match: Leads may edit it if the group allows; Scouts only view it.
  const me = await currentUser();
  const othersMatch = editing && submission.scoutId && me && submission.scoutId !== me.id;
  const readOnly = othersMatch && !(isLead(group) && (group.settings?.leadsCanEdit ?? true));

  // The Event's schedule (saved on this phone), so the team can fill itself in.
  const eventData = await cachedEvent(submission.eventId ?? (!editing ? group?.currentEvent?.id : null));
  const teamKey = findRole(config, 'teamNumber')?.key;
  const positionKey = findRole(config, 'alliancePosition')?.key;
  const scheduled = () => findMatch(eventData?.matches, submission.summary.level, submission.summary.match);
  // The team the schedule filled in (replaced if the match or position changes).
  let autoTeam = null;
  {
    const fromSchedule = teamAt(scheduled(), submission.summary.position);
    if (fromSchedule && fromSchedule === submission.values[teamKey]) autoTeam = fromSchedule;
  }

  // Tabs: sections that aren't shown inside another one.
  const tabSections = config.sections.filter((s) => !s.showWith);
  const guestsOf = (section) => config.sections.filter((s) => s.showWith === section.id);
  const tabOf = (section) => tabSections.find((t) => t.id === (section.showWith ?? section.id));

  const screen = h('div', { class: 'screen' });

  // A Draft nobody typed anything into is thrown away when you leave.
  let touched = editing;
  // Editing a saved match: every tap is saved straight away (a phone can die
  // mid-edit), so "Undo changes" puts it back the way it was when opened.
  const original = editing ? structuredClone(submission) : null;
  let changed = false;
  let stopListening = null;
  let nextUp = null; // my remaining Assignments, worked out after saving

  // Start on Setup if something needed there is still empty (the team, on a
  // fresh match); otherwise on the first period. (Set again below when
  // switching between two Teams, to stay on the same period.)
  let current = missingRequired(config, submission).length ? 0 : Math.min(1, tabSections.length - 1);

  // ---------- header ----------
  const backBtn = h('a', {
    class: 'icon-btn', href: backHref(editing ? '#saved' : '#home'),
    'aria-label': editing ? 'Back' : 'Back (this match stays saved)',
  }, icon('back'));
  const metaEl = h('div', { class: 'meta' });
  const pointsEl = h('span', { class: 'value num' });
  const pointsLabel = h('div', { class: 'label' }, 'est. pts');
  const teamEl = h('h1', { class: 'team num', tabindex: '-1' });
  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Match periods' });
  // On Setup: the whole match line-up from the schedule, to check the team.
  const lineupEl = h('div', { class: 'head-lineup' });

  // Watching two Teams in this match? A switch between their two Drafts.
  const other = !editing ? await db.getDraft('second') : null;
  const sameMatch = (a, b) => a && b && a.summary?.match === b.summary?.match
    && (a.summary?.level ?? 'qual') === (b.summary?.level ?? 'qual');
  const pair = sameMatch(submission, other) ? other : null;
  // Switching Teams keeps you on the period you were watching.
  const handover = pair ? pairHandover : null;
  pairHandover = null;
  if (handover?.tab) current = Math.max(0, tabSections.findIndex((t) => t.id === handover.tab));
  // The two Teams become the big numbers (the plain team number is then only
  // for screen readers), with the position under each.
  // Each card wears its own team's alliance colour (a Blue 2 team is blue,
  // even on a red header).
  const pill = (sub, active) => h('button', { type: 'button', 'data-alliance': allianceOf(sub.summary.position) ?? 'none', ...(active ? { 'aria-current': 'true' } : {}),
    'aria-label': active ? `${sub.summary.team ?? 'This team'}, ${positionLabel(sub.summary.position)}, showing now`
      : `Switch to ${sub.summary.team ?? 'the other team'}, ${positionLabel(sub.summary.position)}` },
    h('span', { class: 'num switch-team' }, sub.summary.team ?? '?'),
    h('span', { class: 'switch-pos' }, positionLabel(sub.summary.position), active ? ' · now' : ''));
  const thisPill = pair ? pill(submission, true) : null;
  const otherPill = pair ? pill(pair, false) : null;
  otherPill?.addEventListener('click', async () => {
    pairHandover = { tab: tabSections[current].id };
    await save();
    await db.swapDrafts();
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  const teamSwitch = pair ? h('div', { class: 'team-switch', role: 'group', 'aria-label': 'Switch between your two teams in this match' },
    thisPill, otherPill) : null;
  if (pair) teamEl.classList.add('visually-hidden');
  const header = h('header', { class: 'match-head' },
    h('div', { class: 'row1' },
      backBtn, metaEl,
      // Tap the points for what they mean (asked in the stands, not in Settings).
      // A game with no points yet shows none (not a 0 that looks real).
      isScored(config) ? h('button', { class: 'points', type: 'button',
        onclick: () => infoDialog({ title: 'Estimated points', body: EST_PTS_HELP }) },
        pointsEl, pointsLabel) : null,
    ),
    teamEl,
    teamSwitch,
    lineupEl,
    tabs,
  );

  const panel = h('main', { class: `content period${readOnly ? ' read-only' : ''}`, role: 'tabpanel', id: 'period-panel', inert: readOnly });
  let typedByHand = false; // the Scout chose to type the team, not pick it
  let folded = false;       // Team/position fields hidden (the schedule filled them)
  const bottombar = h('footer', { class: 'bottombar' });
  screen.append(header, panel, bottombar);

  // The schedule knows the match and no team was typed by hand: the
  // line-up is buttons, so one tap picks the team.
  function canPickNow() {
    const { team } = submission.summary;
    return Boolean(!readOnly && !pair && teamKey && positionKey && scheduled() && (!team || team === autoTeam));
  }

  function updateHeader() {
    const { match, team, position, alliance } = submission.summary;
    screen.dataset.alliance = alliance ?? 'none';
    teamEl.textContent = team ?? (canPickNow() ? 'Tap your team' : 'Which team?');
    teamEl.classList.toggle('empty', !team);
    if (thisPill) thisPill.querySelector('.switch-team').textContent = team ?? '?';
    // The schedule knows the match and no team was typed by hand: the
    // line-up is buttons, so one tap picks the team, and another tap
    // changes it (typing still works below).
    const canPick = canPickNow();
    if (canPick) {
      const picker = lineup(scheduled(), team ? [team] : [], pickFromLineup);
      picker.setAttribute('aria-describedby', 'lineup-hint');
      // Picked from the schedule: the Team number and position fields below
      // would only repeat it, so they fold away; this brings them back.
      const typeInstead = !typedByHand ? h('button', { class: 'link-btn on-alliance', type: 'button', onclick: () => {
        typedByHand = true;
        updateHeader();
        panel.querySelector(`[data-field-id="${teamKey.split('.')[1]}"] input`)?.focus();
      } }, 'Type the team instead') : null;
      fill(lineupEl, 
        // With no team yet the big heading already says "Tap your team", so
        // the hint is there only for screen readers (no asking twice).
        h('p', { class: `lineup-hint${team ? '' : ' visually-hidden'}`, id: 'lineup-hint' }, team ? 'Tap another team to change' : 'Tap the team you’re scouting'),
        picker, typeInstead);
    } else {
      fill(lineupEl, lineup(scheduled(), [team, pair?.summary.team].filter(Boolean)) ?? '');
    }
    // The line-up asks "which team?", so the two fields fold away whenever the
    // schedule knows the match (unless the Scout chose to type it).
    foldScheduledFields(canPick && !typedByHand && (!team || (team === autoTeam && position)));
    metaEl.textContent = [
      match ? matchCode(submission.summary) : 'Match ?',
      // With two Teams, each pill already says its position.
      // (No "pick a position" while the line-up hint already asks.)
      pair ? null : position ? positionLabel(position) : canPick ? null : 'pick a position',
      timeOf(scheduled()),
    ].filter(Boolean).join(' · ');
    // When the estimate goes up, the header number jumps too.
    // (Not on first draw, when the number is still empty.)
    if (pointsEl.textContent !== '' && Number(pointsEl.textContent) < submission.estimatedPoints) {
      pointsEl.classList.remove('jump');
      void pointsEl.offsetWidth;
      pointsEl.classList.add('jump');
    }
    pointsEl.textContent = submission.estimatedPoints;
    // Two Teams on screen: say whose estimate this is.
    if (pair) pointsLabel.textContent = `${team ?? '?'} est. pts`;
    // Tint the phone's status bar with the alliance colour.
    setThemeColor(getComputedStyle(screen).getPropertyValue('--alliance').trim());
  }

  // Hide (or show) the Team number and Alliance position fields on Setup.
  function foldScheduledFields(fold) {
    folded = Boolean(fold);
    for (const key of [teamKey, positionKey]) {
      const row = key && panel.querySelector(`[data-field-id="${key.split('.')[1]}"]`);
      if (row) row.hidden = folded;
    }
  }

  // A team tapped in the line-up fills in both the team and its position.
  function pickFromLineup(team, position) {
    submission.values[teamKey] = team;
    submission.values[positionKey] = position;
    autoTeam = team; // it came from the schedule
    touched = true;
    refresh(config, submission);
    save();
    updateHeader();
    showSection(current); // redraw the Setup fields with the new values
    teamEl.focus(); // the big team number now says who you're scouting
  }

  async function save() {
    if (editing && !changed) { changed = true; queueMicrotask(renderBottombar); }
    refresh(config, submission);
    if (editing) await db.putSubmission(submission);
    else await db.putDraft(submission);
  }

  function onFieldChange(section, field, value) {
    submission.values[`${section.id}.${field.id}`] = value;
    if (['matchLevel', 'matchNumber', 'alliancePosition'].includes(field.role)) fillTeamFromSchedule();
    if (['teamNumber', 'matchNumber', 'matchLevel'].includes(field.role)) queueMicrotask(updateTeamNote);
    // Clear the "needed" message once the field is filled in.
    const row = panel.querySelector(`[data-field-id="${field.id}"]`);
    touched = true;
    if (field.role === 'noShow') queueMicrotask(renderBottombar);
    if (row?.classList.contains('invalid') && value !== '' && value !== null) {
      row.classList.remove('invalid');
      row.querySelector('.error-text')?.remove();
    }
    updateHeaderSoon();
    save();
  }

  // Match + position known and in the schedule → the team fills itself in,
  // unless the scout typed a different team themselves.
  function fillTeamFromSchedule() {
    if (!teamKey || !eventData) return;
    refresh(config, submission);
    const team = teamAt(scheduled(), submission.summary.position);
    const current = submission.values[teamKey];
    if (team && (current == null || current === '' || current === autoTeam)) {
      submission.values[teamKey] = team;
      autoTeam = team;
      const input = panel.querySelector(`[data-field-id="${teamKey.split('.')[1]}"] input`);
      if (input) input.value = team;
    }
    queueMicrotask(updateTeamNote);
  }

  // Under the team number: where it came from, or a warning with a one-tap fix.
  function updateTeamNote() {
    const row = teamKey && panel.querySelector(`[data-field-id="${teamKey.split('.')[1]}"]`);
    if (!row) return;
    const team = Number(submission.values[teamKey]) || null;
    const { match, position } = submission.summary;
    const m = scheduled();
    const scheduledTeam = teamAt(m, position);
    const where = position ? positionLabel(position) : '';

    let note = null;
    if (team && autoTeam === team) {
      note = h('p', { class: 'team-note' }, icon('check', 16), 'From the event schedule');
    } else if (team && scheduledTeam && scheduledTeam !== team) {
      const use = h('button', { class: 'small-btn primary', type: 'button' }, `Use ${scheduledTeam}`);
      use.addEventListener('click', () => {
        submission.values[teamKey] = scheduledTeam;
        autoTeam = scheduledTeam;
        row.querySelector('input').value = scheduledTeam;
        touched = true;
        updateHeaderSoon();
        save();
        updateTeamNote();
      });
      note = warning(`The schedule has ${scheduledTeam} in ${matchCode(submission.summary)} ${where}.`, use);
    } else if (team && !isAtEvent(eventData?.teams, team)) {
      note = warning(`${team} isn’t on this event’s team list. Check the number.`);
    } else if (eventData?.matches?.length && match && !m) {
      const quals = eventData.matches.filter((x) => x.level === 'qual').map((x) => x.number);
      note = warning(`${matchCode(submission.summary)} isn’t in the schedule on this phone${
        quals.length ? ` (it has Q${Math.min(...quals)}–Q${Math.max(...quals)})` : ''}. Check the match number.`);
    }
    // Only replace the note when its text changes, so a screen reader
    // announces a warning once, not on every keystroke.
    const old = row.querySelector('.team-note');
    if (old?.textContent === note?.textContent) return;
    old?.remove();
    if (note) row.append(note);
  }

  function warning(text, action = null) {
    return h('div', { class: 'team-note warn', role: 'alert' },
      h('p', {}, h('strong', {}, 'Check this: '), text), action);
  }

  // Header + points update on the next frame (keeps fast tapping smooth).
  let frame = 0;
  function updateHeaderSoon() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { refresh(config, submission); updateHeader(); });
  }

  // ---------- tabs + panel ----------
  const tabButtons = tabSections.map((section, i) => {
    const btn = h('button', {
      type: 'button', role: 'tab', id: `tab-${section.id}`, 'aria-controls': 'period-panel',
    }, h('span', {}, section.label),
      // The field clock's time for the period ("0:30", "2:00").
      section.durationSec ? h('span', { class: 'tab-clock num', 'aria-hidden': 'true' }, clock(section.durationSec)) : null);
    btn.addEventListener('click', () => showSection(i));
    return btn;
  });
  tabs.append(...tabButtons);

  // Left/right arrow keys move between tabs (standard tab keyboard behaviour).
  tabs.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const next = (current + step + tabSections.length) % tabSections.length;
    showSection(next);
    tabButtons[next].focus();
  });

  function sectionBlock(section, isGuest) {
    // On Setup the tab already says "Setup", so its heading is for screen readers only.
    const sameAsTab = !isGuest && !section.durationSec && (section.title ?? section.label) === section.label;
    const title = isGuest
      ? h('h3', { class: 'section-h', id: `guest-${section.id}` }, section.title ?? section.label)
      : h('h2', { class: `section-title${sameAsTab ? ' visually-hidden' : ''}` }, section.title ?? section.label);
    return [
      title,
      section.note ? h('p', { class: 'section-note' }, section.note) : null,
      ...formFields(section, submission.values).filter((f) => !f.hidden).map((field) =>
        renderField(field, submission.values[`${section.id}.${field.id}`], (v) => onFieldChange(section, field, v), config)),
    ].filter(Boolean);
  }

  function showSection(i) {
    // The new period slides in from the side you moved towards.
    if (i !== current) {
      panel.classList.remove('slide-next', 'slide-prev');
      void panel.offsetWidth;
      panel.classList.add(i > current ? 'slide-next' : 'slide-prev');
    }
    current = i;
    const section = tabSections[i];
    tabButtons.forEach((b, j) => {
      b.setAttribute('aria-selected', String(j === i));
      b.tabIndex = j === i ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', `tab-${section.id}`);
    const guests = guestsOf(section);
    const host = sectionBlock(section, false);
    // A pointer under the title, so nobody misses a section further down.
    if (guests.length) {
      const pointer = h('a', { class: 'guest-link', href: `#guest-${guests[0].id}`, onclick: (e) => {
        e.preventDefault();
        panel.querySelector(`#guest-${guests[0].id}`)?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
      } }, `${guests.map((g) => g.label).join(', ')} is further down`, icon('next', 16));
      host.splice(section.note ? 2 : 1, 0, pointer);
    }
    // (Two Teams in this match: the filled card in the header already says
    // which one these counters are for, so nothing is repeated here.)
    fill(panel, ...host, ...guests.flatMap((g) => sectionBlock(g, true)));
    if (i === 0 && submission.summary.scout) {
      panel.append(h('p', { class: 'plain scouting-as' }, `Scouting as ${submission.summary.scout}`));
    }
    if (readOnly) {
      panel.prepend(h('p', { class: 'notice' }, `${submission.summary.scout ?? 'Another scout'}’s match · view only. ${
        isLead(group) ? 'Lead edits are turned off for this group.' : 'Only the scout who saved it, or a Lead, can change it.'}`));
    } else if (editing && (i === 0 || i === tabSections.length - 1)) {
      // First tab too, where Discard sits for a match being scouted.
      panel.append(deleteButton());
    }
    if (!editing && i === 0) panel.append(discardButton());
    screen.dataset.firstTab = String(i === 0); // points are hidden on Setup
    if (i === 0) queueMicrotask(updateTeamNote);
    watchGuests(section);
    renderBottombar();
    foldScheduledFields(folded); // the fields were just redrawn
    window.scrollTo({ top: 0 });
  }

  // Sections shown inside this tab (Endgame inside Teleop) sit lower down.
  // "Next" scrolls to them first, so nobody skips Endgame by accident.
  const seenGuests = new Set();
  let observer;
  function watchGuests(section) {
    observer?.disconnect();
    observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting && !seenGuests.has(e.target.id)) {
          seenGuests.add(e.target.id);
          renderBottombar();
        }
      }
    }, {
      // Only counts as seen once it's above the bottom bar (not hidden behind it)
      // and the first fields under the heading are visible too.
      rootMargin: `0px 0px -${bottombar.offsetHeight + 120}px 0px`,
    });
    for (const g of guestsOf(section)) {
      const el = panel.querySelector(`#guest-${g.id}`);
      if (el) observer.observe(el);
    }
  }
  const unseenGuest = () => guestsOf(tabSections[current]).find((g) => !seenGuests.has(`guest-${g.id}`));

  function renderBottombar() {
    const last = current === tabSections.length - 1;
    const code = matchCode(submission.summary);
    const noShow = config.sections.some((sec) => sec.fields.some((f) => f.role === 'noShow'
      && submission.values[`${sec.id}.${f.id}`] === true));
    const guest = unseenGuest();
    let action;
    if (readOnly) {
      action = last
        ? h('a', { class: 'pill', href: backHref('#saved') }, 'Back to matches')
        : h('button', { class: 'pill', type: 'button', onclick: () => showSection(current + 1) },
            `Next: ${tabSections[current + 1].label}`, icon('next', 20));
    } else if (last || (noShow && !editing)) {
      // A robot that didn't show up has nothing more to record: save straight away.
      action = h('button', { class: 'pill', type: 'button', onclick: submit },
        editing ? 'Done' : noShow && !last ? `Save ${code} (no-show)` : `Save ${code}`);
    } else if (guest) {
      action = h('button', { class: 'pill', type: 'button', onclick: () => {
        seenGuests.add(`guest-${guest.id}`);
        panel.querySelector(`#guest-${guest.id}`)?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
        renderBottombar();
      } }, `Next: ${guest.label}`, icon('next', 20));
    } else {
      action = h('button', { class: 'pill', type: 'button', onclick: () => showSection(current + 1) },
        `Next: ${tabSections[current + 1].label}`, icon('next', 20));
    }
    // Moved on without the team (the match started)? Not blocked, so Auto
    // isn't missed, but the footer says what's still needed; tap to fill it.
    const earlier = readOnly ? [] : missingRequired(config, submission)
      .filter((m) => tabSections.indexOf(tabOf(m.section)) < current);
    const status = readOnly ? h('p', { class: 'status' }, h('span', {}, `View only · ${submission.summary.scout ?? 'another scout'}`))
      : editing && changed ? h('p', { class: 'status' }, icon('device', 18),
        h('span', { role: 'status' }, 'Changes saved'),
        h('button', { class: 'link-btn', type: 'button', onclick: undoChanges }, 'Undo changes'))
      : earlier.length ? h('button', { class: 'status-missing', type: 'button', onclick: () => showMissing(earlier, 'Needed') },
        icon('alert', 18), h('span', {}, `Still needed: ${earlier.map((m) => m.field.label.toLowerCase()).join(', ')}`))
        : savedStatus(handover?.note ?? 'Saved on this phone');
    fill(bottombar, status, action);
  }

  // ---------- submit / next match ----------
  async function submit() {
    refresh(config, submission);
    const missing = missingRequired(config, submission);
    if (missing.length) {
      showMissing(missing);
      return;
    }
    submission.submittedAt ??= new Date().toISOString();
    await db.putSubmission(submission);

    if (editing) {
      syncNow();
      returnTo('#saved'); // e.g. back to Data checks
      return;
    }
    const waiting = await db.finishDraft();
    if (waiting) {
      // The other Team in this match is still to finish: go straight to it.
      pairHandover = { note: `${submission.summary.team ?? 'Team'} saved. Now ${waiting.summary.team ?? 'the other team'}.` };
      syncNow();
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      return;
    }
    await db.setSetting('nextCarry', nextMatchCarry(submission));
    nextUp = await myPlan();
    showFinish();
  }

  async function undoChanges() {
    // A new updatedAt, so the group gets the match back as it was too.
    await db.updateSubmission(original.id, (now) => ({ ...original, syncedAt: now?.syncedAt ?? original.syncedAt, updatedAt: laterThan(now?.updatedAt) }));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }

  function showMissing(missing, why = 'Needed before saving') {
    const tabIndex = tabSections.indexOf(tabOf(missing[0].section));
    showSection(tabIndex);
    for (const { section, field } of missing) {
      if (tabOf(section) !== tabSections[tabIndex]) continue;
      const row = panel.querySelector(`[data-field-id="${field.id}"]`);
      if (!row) continue;
      row.classList.add('invalid');
      row.append(h('p', { class: 'error-text', role: 'alert' }, `${why}: ${field.label.toLowerCase()}`));
    }
    panel.querySelector('.invalid input, .invalid button')?.focus();
  }

  // The finish: the alliance colour carries on from the header into a result
  // block (the moment the match is done), then the one-tap next match.
  function showFinish() {
    const code = matchCode(submission.summary);
    const carry = nextMatchCarry(submission);
    // Leads with the reassurance ("Saved on this phone"), then changes to
    // "Sent to your group" the moment a sync gets it there, even if signal
    // only comes back while this screen is open.
    const statusEl = h('p', { class: 'finish-status', role: 'status' });
    const showStatus = async (result) => {
      const latest = await db.getSubmission(submission.id);
      if (!latest) return;
      const sent = syncStatus(latest).state === 'sent';
      const failed = !sent && result?.error && !['offline', 'signed-out'].includes(result.error);
      statusEl.classList.toggle('just-sent', sent);
      statusEl.replaceChildren(icon(sent ? 'check' : 'device', 18), h('span', {},
        sent ? 'Sent to your group'
          : failed ? 'Saved on this phone · couldn’t reach your group, will retry'
            : 'Saved on this phone · sends later'));
    };
    showStatus(null);
    syncNow().then(showStatus);
    stopListening = listenFor('scout-sync', (e) => showStatus(e.detail));
    // The next Assignment (if the Lead planned any) beats "this match + 1".
    const planned = nextUp?.todo[0] ?? null;
    const nextCode = planned ? planned.code : carry.match ? matchCode({ level: carry.level, match: carry.match }) : null;
    const nextTeam = planned ? planned.items.map((a) => a.team).filter(Boolean).join(' + ')
      : carry.match ? teamAt(findMatch(eventData?.matches, carry.level, carry.match), carry.position) : null;
    const parts = pointsBySection(config, submission.values);
    const breakdown = config.sections
      .filter((s) => s.fields.some(canScore))
      .map((s) => h('div', { class: 'part' },
        h('dt', { class: 'part-label' }, s.label),
        h('dd', { class: 'part-value num' }, parts[s.id])));
    tabs.hidden = true;
    backBtn.hidden = true; // the buttons below say where to go next
    metaEl.textContent = ''; // match and position are in the result below
    screen.classList.add('finished');
    panel.removeAttribute('role');
    panel.removeAttribute('aria-labelledby');
    fill(panel, 
      h('section', { class: 'finish' },
        h('div', { class: 'finish-head' },
          h('h2', { class: 'finish-title', tabindex: '-1' }, h('span', { class: 'finish-check', 'aria-hidden': 'true' }, icon('check', 28)), `${code} saved`),
          submission.summary.position ? station(positionLabel(submission.summary.position), 'on') : null),
        // Laid out like the results screen after a match: each period, then the total.
        isScored(config) ? h('dl', { class: 'parts' }, breakdown,
          h('div', { class: 'part total' },
            h('dt', { class: 'part-label' }, 'Estimated points'),
            h('dd', { class: 'part-value num finish-total' }, submission.estimatedPoints))) : null,
        isScored(config) ? h('p', { class: 'finish-note' }, 'Estimated from your taps, not the official score.') : null,
        statusEl),
      h('div', { class: 'finish-actions' },
        h('button', { class: 'pill big block', type: 'button', onclick: () => (planned ? startPlannedMatch(planned.items) : startNext()) },
          nextCode ? `Scout ${nextCode}${nextTeam ? ` · ${nextTeam}` : ''}` : 'Scout the next match', icon('next', 22)),
        // One main button; the rest are quiet links in a row.
        h('div', { class: 'finish-links' },
          h('a', { class: 'link-btn', href: `#match/${submission.id}` }, `Edit ${code}`),
          h('a', { class: 'link-btn', href: '#saved' }, 'Matches'),
          planned ? h('button', { class: 'link-btn', type: 'button', onclick: startNext }, 'A different match') : null)),
    );
    bottombar.remove(); // the status is in the result above
    panel.querySelector('h2').focus();
    countUp(panel.querySelector('.finish-total'), submission.estimatedPoints);
  }

  // The total counts up from 0 (about half a second), like a scoreboard.
  // Shown at once when the phone asks for less motion.
  function countUp(el, total) {
    if (!el || !total || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - start) / 500);
      el.textContent = Math.round(total * (1 - (1 - t) ** 3));
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  async function startNext() {
    await startNewMatch();
    // Same URL (#match), so re-render this screen by hand.
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }

  function discardButton() {
    const btn = h('button', { class: 'text-btn danger', type: 'button' },
      h('span', { class: 'icon-label' }, icon('trash', 20), 'Discard this match'));
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Discard this match?',
        body: 'You can bring it back from Matches → Recently deleted. Matches you already saved are not affected.',
        confirmLabel: 'Discard',
      });
      if (!ok) return;
      await db.discardDraft();
      location.hash = '#home';
    });
    return h('div', { class: 'danger-zone' }, btn);
  }

  function deleteButton() {
    return h('div', { class: 'danger-zone' },
      h('button', { class: 'text-btn danger', type: 'button', onclick: onDelete },
        h('span', { class: 'icon-label' }, icon('trash', 20), `Delete ${matchCode(submission.summary)}`)));
  }

  async function onDelete() {
    const { team } = submission.summary;
    const ok = await confirmDialog({
      title: `Delete ${matchCode(submission.summary)}?`,
      body: `${matchCode(submission.summary)}, team ${team ?? '—'} will be deleted for you and, the next time this phone has signal, for your group. You can bring it back from Matches → Recently deleted.`,
      confirmLabel: 'Delete match',
    });
    if (!ok) return;
    await db.deleteSubmission(submission.id);
    returnTo('#saved'); // e.g. back to Data checks
  }

  updateHeader();
  showSection(current);
  return {
    el: screen,
    cleanup: () => {
      observer?.disconnect();
      stopListening?.();
      // Opened by mistake and left without typing anything: don't keep it.
      if (freshDraft && !touched && !submission.submittedAt && !pair) db.finishDraft();
    },
  };
}

// Creates and saves a fresh Draft, pre-filled from the last match.
// The scout's name comes from their account; the game config from their group.
// Passed from one render to the next when switching between two Teams:
// { tab } = the period to stay on, { note } = what just happened.
let pairHandover = null;

export async function startNewMatch(planned = null, slot = 'current') {
  const [group, profile, configId, event, savedCarry] = await Promise.all([
    currentGroup(), cachedProfile(), db.getSetting('configId'), db.getSetting('eventName'), db.getSetting('nextCarry'),
  ]);
  // A planned match (from an Assignment) beats the "last match + 1" guess.
  const carry = planned ? { ...savedCarry, ...planned } : savedCarry;
  const config = await loadConfig(group?.game_config_id ?? configId);
  const scout = profile?.display_name || carry?.scout;
  const submission = newSubmission(config, { ...carry, scout, event: event ?? carry?.event });
  // Whose match this is, which group and Event it's for (used when it syncs).
  submission.groupId = group?.id;
  submission.scoutId = profile?.id;
  if (group?.currentEvent) {
    submission.eventId = group.currentEvent.id;
    submission.event = group.currentEvent.name;
    // Next match carried over with a position: the schedule knows the team.
    const data = await cachedEvent(group.currentEvent.id);
    const team = teamAt(findMatch(data?.matches, submission.summary.level, submission.summary.match), submission.summary.position);
    const key = findRole(config, 'teamNumber')?.key;
    if (team && key) {
      submission.values[key] = team;
      refresh(config, submission);
    }
  }
  if (planned?.team) {
    const key = findRole(config, 'teamNumber')?.key;
    if (key) submission.values[key] = planned.team;
    refresh(config, submission);
  }
  await db.putDraft(submission, slot);
  return submission;
}

// Start an assigned match. Two Assignments in the same match (two Teams at
// once) become two Drafts, with a switch on the match screen.
export async function startPlannedMatch(items) {
  // An unfinished match makes way, but can be brought back.
  await db.discardDraft('second');
  await db.discardDraft();
  const [first, second] = items;
  await startNewMatch({ level: first.level, match: first.number, position: first.position, team: first.team });
  if (second) {
    await startNewMatch({ level: second.level, match: second.number, position: second.position, team: second.team }, 'second');
  }
  if (location.hash === '#match') window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = '#match';
}

// 30 → "0:30", 120 → "2:00", like the match clock on the field display.
function clock(sec) {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function notFound() {
  return h('div', { class: 'screen' },
    topbar('Match not found', backHref('#saved')),
    h('main', { class: 'content' },
      h('p', { class: 'plain' }, 'This match is no longer on this phone. It may have been deleted: look in Matches → Recently deleted.'),
      h('div', { class: 'actions crash-actions' }, h('a', { class: 'pill block', href: '#saved' }, 'My matches'))));
}
