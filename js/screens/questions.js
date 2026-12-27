// Custom questions (#questions), Leads only: extra questions for this group's
// Scouts, shown in a period of the match. They never add to points.
// Questions are hidden, never deleted, so answers already given keep their
// wording. Changes need signal; the list itself shows offline.

import { backHref } from '../nav.js';
import { h, icon, formField, formMessage, busy, offlineNote, topbar, emptyState } from '../ui.js';
import { currentGroup, setGroupSetting } from '../account.js';
import { isLead } from '../group-rules.js';
import { loadConfig } from '../config.js';
import { QUESTION_TYPES, checkQuestion, canHide } from '../custom-rules.js';
import { cachedQuestions, addQuestion, setHidden } from '../custom.js';
import { friendlyError, isOnline } from '../supabase.js';
import { getSetting, setSetting } from '../db.js';

const typeWord = (type) => QUESTION_TYPES.find(([t]) => t === type)?.[1] ?? type;

export async function renderQuestions() {
  const group = await currentGroup();
  if (!isLead(group)) {
    location.hash = '#home';
    return { el: h('div') };
  }
  const [config, questions] = await Promise.all([loadConfig(group.game_config_id), cachedQuestions(group.id)]);
  // The pit questions can be added to and hidden the same way.
  const sections = [...config.sections, ...(config.pit?.sections ?? []).map((s) => ({ ...s, label: `Pit: ${s.label}` }))];
  const online = isOnline();
  const message = formMessage();
  const note = await getSetting('questionsNote');
  if (note) {
    message.show(note, 'info');
    await setSetting('questionsNote', null);
  }
  const reload = async (text) => {
    await setSetting('questionsNote', text);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  };

  // One row per question, with Hide (or Show again).
  const row = (q) => {
    const btn = online ? h('button', { class: 'small-btn', type: 'button',
      'aria-label': `${q.hidden_at ? 'Show' : 'Hide'} “${q.label}”` }, q.hidden_at ? 'Show again' : 'Hide') : null;
    btn?.addEventListener('click', () => busy(btn, '…', async () => {
      try {
        await setHidden(group, q.id, !q.hidden_at);
        await reload(q.hidden_at ? `“${q.label}” is back in the match.` : `“${q.label}” is hidden. Answers already given stay.`);
      } catch (err) { message.show(friendlyError(err), 'error'); }
    }));
    const options = q.type === 'choice' ? ` · ${(q.options ?? []).join(', ')}` : '';
    return h('li', { class: `row question-row${q.hidden_at ? ' hidden-q' : ''}` },
      h('div', {}, h('div', { class: 'title' }, q.label), h('div', { class: 'sub' }, `${typeWord(q.type)}${options}`)), btn);
  };

  const visible = questions.filter((q) => !q.hidden_at);
  const hidden = questions.filter((q) => q.hidden_at);
  const sectionOf = (q) => sections.find((s) => s.id === q.section) ?? config.sections.at(-1);
  const lists = sections.map((s) => {
    const mine = visible.filter((q) => sectionOf(q) === s);
    return mine.length ? h('section', {}, h('h2', { class: 'section-h' }, s.label), h('ul', { class: 'rows' }, mine.map(row))) : null;
  });

  // ---------- the game's own questions ----------
  // A Lead can hide the ones this group doesn't use. Hiding one that scores
  // means its points stop counting in new matches.
  const hiddenFields = group.settings?.hiddenFields ?? [];
  const gameRow = (s, f) => {
    const key = `${s.id}.${f.id}`;
    const off = hiddenFields.includes(key);
    const btn = online ? h('button', { class: 'small-btn', type: 'button',
      'aria-label': `${off ? 'Show' : 'Hide'} “${f.label}”` }, off ? 'Show again' : 'Hide') : null;
    btn?.addEventListener('click', () => busy(btn, '…', async () => {
      try {
        await setGroupSetting(group.id, 'hiddenFields', off ? hiddenFields.filter((k) => k !== key) : [...hiddenFields, key]);
        await reload(off ? `“${f.label}” is back in the match.`
          : `“${f.label}” is hidden in new matches.${f.points ? ' Its points no longer count.' : ''} Answers already given stay.`);
      } catch (err) { message.show(friendlyError(err), 'error'); }
    }));
    const kind = typeWord(f.type === 'notes' ? 'text' : f.type);
    return h('li', { class: `row question-row${off ? ' hidden-q' : ''}` },
      h('div', {}, h('div', { class: 'title' }, f.label),
        h('div', { class: 'sub' }, [kind, f.points ? `${f.points} pts` : null, off ? 'hidden' : null].filter(Boolean).join(' · '))),
      btn);
  };
  const gameSections = sections.map((s) => {
    const fields = s.fields.filter(canHide);
    return fields.length ? [h('h3', { class: 'team-fields-h' }, s.label), h('ul', { class: 'rows' }, fields.map((f) => gameRow(s, f)))] : null;
  });
  const gameList = h('details', { class: 'team-list game-questions' },
    h('summary', {}, `Questions from the game${hiddenFields.length ? ` (${hiddenFields.length} hidden)` : ''}`, icon('next', 18)),
    h('p', { class: 'plain teams-note' }, 'Hide the ones your group doesn’t use. Match, team, position and scores always stay.'),
    gameSections);

  // ---------- add a question ----------
  let section = config.sections.find((s) => s.id === 'post')?.id ?? config.sections.at(-1).id;
  let type = 'toggle';
  const segmented = (label, items, current, onPick) => {
    const id = `seg-${label.replace(/\W/g, '')}`;
    const buttons = items.map(([value, text]) => h('button', { type: 'button', 'aria-pressed': String(value === current) }, text));
    buttons.forEach((b, i) => b.addEventListener('click', () => {
      buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      onPick(items[i][0]);
    }));
    return h('div', { class: 'field' }, h('span', { class: 'field-label', id }, label),
      h('div', { class: 'segmented wrap', role: 'group', 'aria-labelledby': id }, buttons));
  };
  const labelField = formField('Question', { type: 'text', maxlength: 80, autocomplete: 'off', placeholder: 'e.g. Cycled from the far side' },
    'Short, so it reads at a glance in the stands.');
  const optionsField = formField('Answers to pick from', { type: 'text', autocomplete: 'off', placeholder: 'e.g. Left, Middle, Right' },
    '2 to 6, separated by commas.');
  optionsField.el.hidden = true;
  const save = h('button', { class: 'pill block', type: 'submit' }, 'Add question');
  const form = h('form', { class: 'form question-form', novalidate: true },
    h('h2', { class: 'section-h' }, 'Add a question'),
    segmented(config.pit ? 'Where to ask it' : 'When in the match', sections.map((s) => [s.id, s.label]), section, (v) => { section = v; }),
    segmented('Answer', QUESTION_TYPES, type, (v) => { type = v; optionsField.el.hidden = type !== 'choice'; }),
    labelField.el, optionsField.el,
    h('div', { class: 'actions' }, save));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const values = { section, type, label: labelField.input.value, options: optionsField.input.value };
    const errors = checkQuestion(values);
    labelField.setError(errors.label);
    optionsField.setError(errors.options);
    if (Object.keys(errors).length) return;
    busy(save, 'Adding…', async () => {
      try {
        await addQuestion(group, values);
        const where = sections.find((s) => s.id === section)?.label ?? section;
        await reload(`Added to ${where}. Scouts’ phones get it the next time they have signal.`);
      } catch (err) { message.show(friendlyError(err), 'error'); }
    });
  });

  const el = h('div', { class: 'screen' },
    topbar('Custom questions', backHref('#group')),
    h('main', { class: 'content' },
      h('p', { class: 'group-lede' }, `Extra questions in the match${config.pit ? ' or in the pits' : ''}. They never add to points.`),
      message.el,
      visible.length ? lists : emptyState('No questions yet', 'Add one below, or hide the game’s.'),
      hidden.length ? h('details', { class: 'team-list' },
        h('summary', {}, `Hidden (${hidden.length})`, icon('next', 18)),
        h('ul', { class: 'rows' }, hidden.map(row))) : null,
      gameList,
      online ? form : offlineNote('Your questions still show in matches. Adding and hiding need signal.')),
  );
  return { el };
}
