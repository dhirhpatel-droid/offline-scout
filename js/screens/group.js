// The current Scouting group: its members and Invites.
// Everyone sees the members. Leads can invite people, make someone a Lead or
// a Scout, remove members and cancel Invites. Anyone can leave.
// Needs signal: members and settings changes only load or save with it.

import { loadConfig, isScored } from '../config.js';
import { startSort } from '../team-stats.js';
import { backHref } from '../nav.js';
import { h, icon, formField, formMessage, busy, confirmDialog, offlineNote, topbar } from '../ui.js';
import {
  currentGroup, currentUser, listMembers, cachedMembers, setRole, removeMember, listGroupInvites, cancelInvite, sendInvite,
  setGroupSetting,
} from '../account.js';
import { groupLabel, isLead, isLastLead, sortMembers, isEmail, qrOn } from '../group-rules.js';
import { friendlyError, isOnline } from '../supabase.js';
import { nowScoutingBar } from '../now-scouting.js';
import { cachedQuestions } from '../custom.js';
import { currentEventData } from '../events.js';
import { timeOf } from '../schedule.js';
import { cachedAnnouncements } from '../announcements.js';

export async function renderGroup({ param } = {}) {
  const group = await currentGroup();
  if (!group) {
    location.hash = '#groups';
    return { el: h('div') };
  }
  const me = await currentUser();
  const lead = isLead(group);
  const message = formMessage();
  const membersList = h('ul', { class: 'rows', 'aria-label': 'Members' });
  const invitesList = h('ul', { class: 'rows', 'aria-label': 'Open invites' });
  const invitesSection = h('section', { hidden: true }, h('h2', { class: 'section-h' }, 'Waiting to join'), invitesList);

  const membersNote = h('p', { class: 'plain', hidden: true });
  // The member list this phone saw last shows straight away (offline too).
  const saved = sortMembers(await cachedMembers(group.id));
  if (saved.length) membersList.replaceChildren(...saved.map((m) => memberRow(m, saved)));
  async function load() {
    if (!isOnline()) {
      if (!saved.length) {
        membersNote.textContent = 'The member list downloads the next time this phone has signal.';
        membersNote.hidden = false;
      }
      return;
    }
    try {
      const members = sortMembers(await listMembers(group.id));
      membersList.replaceChildren(...members.map((m) => memberRow(m, members)));
      if (lead) {
        const invites = await listGroupInvites(group.id);
        invitesSection.hidden = !invites.length;
        invitesList.replaceChildren(...invites.map(inviteRow));
      }
    } catch (err) {
      message.show(friendlyError(err), 'error');
    }
  }

  function memberRow(m, members) {
    const isMe = m.user_id === me?.id;
    const actions = h('div', { class: 'row-actions' });
    if (lead && !isMe && isOnline()) {
      const roleBtn = h('button', { class: 'small-btn', type: 'button' }, m.role === 'lead' ? 'Make Scout' : 'Make Lead');
      roleBtn.addEventListener('click', async () => {
        // A role changes what someone can do in the whole group, so ask first
        // (like Remove), then say what changed.
        const toLead = m.role !== 'lead';
        const ok = await confirmDialog({
          title: toLead ? `Make ${m.display_name} a Lead?` : `Make ${m.display_name} a Scout?`,
          body: toLead ? 'Leads plan Assignments, pick the event, invite people and change Group settings.'
            : 'They’ll scout and see their Assignments, but can’t plan or change Group settings.',
          confirmLabel: toLead ? 'Make Lead' : 'Make Scout',
        });
        if (ok) await busy(roleBtn, '…', async () => {
        try {
          await setRole(group.id, m.user_id, toLead ? 'lead' : 'scout');
          await load();
          message.show(`${m.display_name} is now a ${toLead ? 'Lead' : 'Scout'}.`, 'info');
        } catch (err) { message.show(friendlyError(err), 'error'); }
        });
      });
      const removeBtn = h('button', { class: 'small-btn danger', type: 'button', 'aria-label': `Remove ${m.display_name}` }, 'Remove');
      removeBtn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: `Remove ${m.display_name}?`,
          body: 'They’ll lose access to this group. Matches they scouted stay with the group.',
          confirmLabel: 'Remove',
        });
        if (!ok) return;
        try {
          await removeMember(group.id, m.user_id);
          await load();
        } catch (err) { message.show(friendlyError(err), 'error'); }
      });
      // One small button on the row opens a sheet with the two actions, so
      // the name keeps the room (two buttons per row crowded it out).
      const more = h('button', { class: 'icon-btn member-more', type: 'button', 'aria-label': `Change ${m.display_name}` }, icon('more', 24));
      more.addEventListener('click', () => {
        const dialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'member-sheet-h' },
          h('h2', { id: 'member-sheet-h' }, m.display_name),
          h('p', {}, m.role === 'lead' ? 'A Lead of this group.' : 'A Scout in this group.'),
          h('div', { class: 'actions' }, roleBtn, removeBtn,
            h('button', { class: 'pill secondary block', type: 'button', onclick: () => close() }, 'Close')));
        const close = () => { dialog.close(); dialog.remove(); more.focus(); };
        dialog.addEventListener('cancel', close);
        // Each action closes the sheet first; it asks again (confirm) before doing anything.
        [roleBtn, removeBtn].forEach((b) => b.addEventListener('click', close, { capture: true }));
        roleBtn.className = 'pill secondary block';
        removeBtn.className = 'pill secondary block danger-text';
        document.body.append(dialog);
        dialog.showModal();
      });
      actions.append(more);
    }
    const lastLead = isLastLead(members, m.user_id);
    return h('li', { class: 'row' },
      h('div', {},
        h('div', { class: 'title' }, m.display_name, isMe ? ' (you)' : '',
          h('span', { class: 'role-tag' }, m.role === 'lead' ? 'Lead' : 'Scout')),
        lastLead && isMe ? h('div', { class: 'sub' }, 'You’re the only Lead') : null),
      actions);
  }

  function inviteRow(inv) {
    const cancel = h('button', { class: 'small-btn danger', type: 'button', 'aria-label': `Cancel invite for ${inv.email}` }, 'Cancel');
    cancel.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: `Cancel the invite for ${inv.email}?`,
        body: 'The link in their email stops working. You can invite them again later.',
        confirmLabel: 'Cancel invite',
      });
      if (ok) await busy(cancel, '…', async () => {
        try {
          await cancelInvite(inv.id);
          await load();
          message.show(`Invite for ${inv.email} cancelled.`, 'info');
        } catch (err) { message.show(friendlyError(err), 'error'); }
      });
    });
    const days = Math.max(0, Math.ceil((new Date(inv.expires_at) - Date.now()) / 86400000));
    return h('li', { class: 'row' },
      h('div', {}, h('div', { class: 'title' }, inv.email), h('div', { class: 'sub' }, `Invite expires in ${days} ${days === 1 ? 'day' : 'days'}`)),
      cancel);
  }

  // Invite form (Leads only)
  let inviteForm = null;
  if (lead && isOnline()) {
    const email = formField('Their email', { type: 'email', inputmode: 'email', autocomplete: 'off', autocapitalize: 'off', placeholder: 'name@school.org' },
      'They join as a Scout; you can make them a Lead after.');
    const send = h('button', { class: 'pill block', type: 'submit' }, 'Send invite');
    inviteForm = h('form', { class: 'form invite-form', novalidate: true },
      h('h2', { class: 'section-h' }, 'Invite'), email.el, h('div', { class: 'actions' }, send));
    inviteForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!isEmail(email.input.value)) return email.setError('Enter a valid email address.');
      if (!isOnline()) return message.show('This phone has no signal right now. Sending an invite needs signal.', 'error');
      await busy(send, 'Sending…', async () => {
        try {
          const address = email.input.value.trim().toLowerCase();
          await sendInvite(group.id, address);
          email.input.value = '';
          message.show(
            `Invite sent to ${address}. They’ll see it by email, or in the app if they already have an account.`,
            'info');
          await load();
        } catch (err) {
          message.show(friendlyError(err), 'error');
        }
      });
    });
  }

  // Group settings (Leads only): how this group scouts.
  const SETTINGS = [
    ['scoutsSeeAll', false, 'Scouts see everyone’s matches', 'When off, Scouts see only their own matches.'],
    ['leadsCanEdit', true, 'Leads can edit scouts’ matches', 'Every change is kept, so nothing is lost.'],
    ['twoTeams', true, 'Scouts can watch two teams at once', 'Lets a Lead assign one Scout two teams in the same match.'],
    ['qrBackup', true, 'QR backup', 'With no signal, Scouts show matches as QR codes for a Lead to scan.'],
  ];
  const settingsSection = lead ? h('section', { class: 'settings-first' },
    ...SETTINGS.map(([key, fallback, label, hint]) => {
      let on = group.settings?.[key] ?? fallback;
      // Offline: show each setting as it is, with nothing to tap.
      if (!isOnline()) {
        // The same tile, greyed (it says why in its hint), showing On/Off.
        return h('div', { class: 'field tile', role: 'switch', 'aria-checked': String(on), 'aria-disabled': 'true' },
          h('span', { class: 'tile-text' }, h('span', { class: 'field-label' }, label), h('span', { class: 'field-hint' }, `${hint} Change with signal.`)),
          h('span', { class: 'setting-state' }, on ? 'On' : 'Off'));
      }
      // Its own line says it saved (or why not), right where the Lead tapped.
      const saved = h('span', { class: 'tile-saved', role: 'status' });
      const tile = h('button', { class: 'field tile', type: 'button', 'aria-pressed': String(on) },
        h('span', { class: 'tile-text' }, h('span', { class: 'field-label' }, label), h('span', { class: 'field-hint' }, hint), saved),
        h('span', { class: 'tile-check', 'aria-hidden': 'true' }, icon('check', 26)));
      tile.addEventListener('click', async () => {
        on = !on;
        tile.setAttribute('aria-pressed', String(on));
        saved.className = 'tile-saved';
        saved.textContent = 'Saving…';
        try {
          await setGroupSetting(group.id, key, on);
          saved.textContent = `${on ? 'On' : 'Off'} · saved for the group`;
        } catch (err) {
          on = !on;
          tile.setAttribute('aria-pressed', String(on));
          saved.className = 'tile-saved error';
          saved.textContent = friendlyError(err);
        }
      });
      return tile;
    })) : null;

  // The Teams table's starting sort (each phone can still re-sort).
  const config = await loadConfig(group.game_config_id);
  const SORTS = [isScored(config) ? ['avg', 'Average points'] : null, config.officialStats ? ['opr', 'OPR'] : null,
    ['team', 'Team number'], ['scouted', 'Matches scouted']].filter(Boolean);
  let sortKey = startSort(config, group.settings?.teamsSort);
  const sortSetting = lead ? h('div', { class: 'field' },
    h('span', { class: 'field-label', id: 'sort-label' }, 'Teams table starts sorted by'),
    isOnline()
      ? h('div', { class: 'segmented wide', role: 'group', 'aria-labelledby': 'sort-label' }, SORTS.map(([key, label]) => {
        const b = h('button', { type: 'button', 'aria-pressed': String(key === sortKey) }, label);
        b.addEventListener('click', async () => {
          const before = sortKey;
          sortKey = key;
          b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
          try { await setGroupSetting(group.id, 'teamsSort', key); } catch (err) {
            sortKey = before;
            b.parentElement.querySelectorAll('button').forEach((x, i) => x.setAttribute('aria-pressed', String(SORTS[i][0] === before)));
            message.show(friendlyError(err), 'error');
          }
        });
        return b;
      }))
      : h('p', { class: 'setting-value' }, SORTS.find(([k]) => k === sortKey)?.[1])) : null;

  // How sensitive Data checks are (Leads).
  const LEVELS = [['relaxed', 'Relaxed'], ['normal', 'Normal'], ['strict', 'Strict']];
  let level = group.settings?.checkSensitivity ?? 'normal';
  const sensitivitySetting = lead ? h('div', { class: 'field' },
    h('span', { class: 'field-label', id: 'sens-label' }, 'Data checks'),
    h('p', { class: 'field-hint' }, 'Strict flags smaller differences between scouts and the official score.'),
    isOnline()
      ? h('div', { class: 'segmented wide', role: 'group', 'aria-labelledby': 'sens-label' }, LEVELS.map(([key, label]) => {
        const b = h('button', { type: 'button', 'aria-pressed': String(key === level) }, label);
        b.addEventListener('click', async () => {
          const before = level;
          level = key;
          b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
          try { await setGroupSetting(group.id, 'checkSensitivity', key); } catch (err) {
            level = before;
            b.parentElement.querySelectorAll('button').forEach((x, i) => x.setAttribute('aria-pressed', String(LEVELS[i][0] === before)));
            message.show(friendlyError(err), 'error');
          }
        });
        return b;
      }))
      : h('p', { class: 'setting-value' }, LEVELS.find(([k]) => k === level)?.[1])) : null;

  // The group's other screens, in one list near the top (the Group tab is
  // where they live): the event, announcements, QR scanning, questions.
  const questions = lead ? await cachedQuestions(group.id) : [];
  const shown = questions.filter((q) => !q.hidden_at).length;
  const [eventData, news] = await Promise.all([currentEventData(), cachedAnnouncements(group.id)]);
  const link = (href, title, sub) => h('li', {}, h('a', { class: 'row', href },
    h('div', {}, h('div', { class: 'title' }, title), h('div', { class: 'sub' }, sub)), icon('next', 20)));
  const groupLinks = h('ul', { class: 'rows group-links' },
    h('li', {}, eventRow(group, lead, eventData)),
    news.length || lead ? link('#announcements', 'Announcements',
      news.length ? `Latest: ${news[0].body}` : 'Post a message to everyone in your group') : null,
    lead && qrOn(group) ? link('#scan', 'Scan Scouts’ matches', 'QR backup: copy matches from phones with no signal') : null,
    link('#export', 'Export and backup', 'Spreadsheet of your matches, or a backup file'),
    lead ? link('#questions', 'Custom questions', [
      shown ? `${shown} extra ${shown === 1 ? 'question' : 'questions'}` : 'Add your own, or hide the game’s',
      group.settings?.hiddenFields?.length ? `${group.settings.hiddenFields.length} from the game hidden` : null,
    ].filter(Boolean).join(' · ')) : null,
    lead ? link('#group/settings', 'Group settings', 'How your group scouts: who sees what, QR backup, checks') : null);

  // Group settings live on their own screen (#group/settings), so the Group
  // screen stays about the group: its pages and its members.
  if (param === 'settings' && lead) {
    return { el: h('div', { class: 'screen' },
      topbar('Group settings', backHref('#group')),
      h('main', { class: 'content' },
        !isOnline() ? offlineNote('Settings change with signal. Scouting works as usual.') : null,
        message.el,
        settingsSection,
        sortSetting,
        sensitivitySetting),
      await nowScoutingBar()) };
  }

  const leave = h('button', { class: 'text-btn danger', type: 'button' }, 'Leave this group');
  leave.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: `Leave ${groupLabel(group)}?`,
      body: 'You’ll need a new invite to come back. Matches you scouted stay with the group.',
      confirmLabel: 'Leave group',
    });
    if (!ok) return;
    try {
      await removeMember(group.id, me.id);
      location.hash = '#groups';
    } catch (err) { message.show(friendlyError(err), 'error'); }
  });

  const el = h('div', { class: 'screen' },
    // The cover: the team number, big, like the number on its robot.
    h('section', { class: 'now group-cover', 'data-alliance': 'none' },
      h('div', { class: 'now-top' },
        h('a', { class: 'icon-btn', href: backHref('#home'), 'aria-label': 'Back' }, icon('back')),
        h('span', { class: 'now-top-title', 'aria-hidden': 'true' }, 'Group'), null),
      h('p', { class: 'now-hero num', 'aria-hidden': 'true' }, group.team_number),
      h('h1', { class: 'group-name', tabindex: '-1' }, group.name),
      h('p', { class: 'now-sub' }, `${group.program} · You’re a ${lead ? 'Lead' : 'Scout'}`)),
    h('main', { class: 'content' },
      lead && !isOnline() ? offlineNote('Invites and settings change with signal. Scouting works as usual.') : null,
      message.el,
      groupLinks,
      inviteForm,
      invitesSection,
      h('h2', { class: 'section-h' }, 'Members'),
      membersNote,
      membersList,
      h('div', { class: 'danger-zone group-footer' },
        h('a', { class: 'pill secondary block', href: '#groups' }, 'Switch group'),
        leave)),
    await nowScoutingBar(),
  );
  load();
  return { el };
}

// The Current event, with what's next in its schedule.
function eventRow(group, lead, data) {
  const ev = group.currentEvent;
  const upcoming = data?.matches.filter((m) => m.level === 'qual' && !m.played) ?? [];
  const sub = !ev ? (lead ? 'Pick your event to load its schedule' : 'Your Lead picks the event')
    : !data ? 'Schedule downloads when you have signal'
      : !data.matches.length ? `${data.teams.length} teams · schedule not out yet`
        : upcoming.length ? `${data.teams.length} teams · next match ${timeOf(upcoming[0]) ?? `Q${upcoming[0].number}`}`
          : `${data.teams.length} teams · qualifications done`;
  return h('a', { class: 'row', href: '#event' },
    h('div', {}, h('div', { class: 'title' }, ev ? ev.name : 'No event yet'), h('div', { class: 'sub' }, sub)),
    icon('next', 20));
}
