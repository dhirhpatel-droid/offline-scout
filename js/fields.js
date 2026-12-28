// Builds one input widget from one field in the game config.
// This is why no scouting field is written into the HTML: the config says
// { "type": "counter", "label": "HIVE TIPs", "points": 20 } and this file
// turns it into a −/+ counter row.
//
// renderField(field, value, onChange, config) returns an element.
// onChange(newValue) is called on every tap so the match screen can autosave.
// config is the whole game config (the position widget needs its alliances).

import { h, icon, buzz } from './ui.js';
import { isPhoto, MAX_PHOTO } from './pit.js';
import { alliancePositions, allianceOf, positionLabel } from './submissions.js';

let uid = 0;
const nextId = () => `f${++uid}`;

export function renderField(field, value, onChange, config) {
  const render = RENDERERS[field.type];
  if (!render) throw new Error(`No widget for field type "${field.type}"`);
  const el = render(field, value, onChange, config);
  el.dataset.fieldId = field.id;
  // "width": "half" in the config puts two short fields side by side.
  if (field.width === 'half') el.classList.add('half');
  return el;
}

function pointsHint(field) {
  if (!field.points) return field.hint ?? null;
  const unit = field.points === 1 ? 'pt' : 'pts';
  const pts = field.type === 'counter' ? `${field.points} ${unit} each` : `+${field.points} ${unit}`;
  return field.hint ? `${pts} · ${field.hint}` : pts;
}

function labelBlock(field, labelId) {
  const hint = pointsHint(field);
  return h('div', {},
    h('div', { class: 'field-label', id: labelId }, field.label),
    hint && h('div', { class: 'field-hint' }, hint),
  );
}

const RENDERERS = {
  // Big − / number / + row. Minus is the undo.
  counter(field, value, onChange) {
    let count = Number(value) || 0;
    const labelId = nextId();
    const valueEl = h('output', { class: 'value num', 'aria-live': 'polite' }, count);
    const minus = h('button', { class: 'round', type: 'button', 'aria-label': `Remove one ${field.label}` }, icon('minus', 28));
    const plus = h('button', { class: 'round add', type: 'button', 'aria-label': `Add one ${field.label}` }, icon('plus', 30));
    // The hint sits on its own line under the controls (full width).
    const hint = pointsHint(field);
    const row = h('div', { class: 'field counter', role: 'group', 'aria-labelledby': labelId },
      h('div', {}, h('div', { class: 'field-label', id: labelId }, field.label)), minus, valueEl, plus,
      hint && h('div', { class: 'field-hint' }, hint));

    // A config may cap a counter ("max": 4 FLOWERS), so a mis-tap can't go past it.
    const top = Number.isFinite(field.max) ? field.max : Infinity;
    function set(next, flash) {
      count = Math.min(top, Math.max(0, next));
      valueEl.textContent = count;
      minus.disabled = count === 0;
      plus.disabled = count >= top;
      if (flash) {
        // Restart the flash animation even on fast repeated taps.
        row.classList.remove('flash');
        void row.offsetWidth;
        row.classList.add('flash');
      }
      buzz();
      onChange(count);
    }
    minus.disabled = count === 0;
    plus.disabled = count >= top;
    minus.addEventListener('click', () => set(count - 1, false));
    plus.addEventListener('click', () => set(count + 1, true));
    return row;
  },

  // A tap tile: the whole row is one big button. Off until tapped; tapping
  // again turns it off (the undo). Clearer in bright light than a Yes/No pair,
  // where a selected "No" and an unanswered question looked the same.
  toggle(field, value, onChange) {
    let on = value === true;
    const hint = pointsHint(field);
    const tile = h('button', { class: 'field tile', type: 'button', 'aria-pressed': String(on) },
      h('span', { class: 'tile-text' },
        h('span', { class: 'field-label' }, field.label),
        hint && h('span', { class: 'field-hint' }, hint)),
      h('span', { class: 'tile-check', 'aria-hidden': 'true' }, icon('check', 26)));
    tile.addEventListener('click', () => {
      on = !on;
      tile.setAttribute('aria-pressed', String(on));
      buzz();
      onChange(on);
    });
    return tile;
  },

  // One of several options, e.g. Played defense: None / Some / A lot.
  choice(field, value, onChange) {
    return answerable(field, value, onChange, field.options);
  },

  // Alliance position (Red 1, Red 2, Blue 1...): one row per alliance, made
  // from the config's "alliance" so FRC gets three per row with no extra code.
  position(field, value, onChange, config) {
    const labelId = nextId();
    let current = value;
    const buttons = [];
    const rows = config.alliance.colors.map((color) => {
      const row = h('div', { class: 'segmented' });
      for (const pos of alliancePositions(config).filter((p) => allianceOf(p) === color)) {
        const btn = h('button', {
          type: 'button', 'data-color': color, 'data-value': pos,
          'aria-pressed': String(pos === current),
        }, positionLabel(pos));
        btn.addEventListener('click', () => {
          current = pos;
          buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === current)));
          buzz();
          onChange(current);
        });
        buttons.push(btn);
        row.append(btn);
      }
      return row;
    });
    // With a field map in the config, the game manual's top-down picture of
    // the field sits above the buttons, with a marker for each robot. The one
    // you pick lights up, so a Scout can see which robot is theirs. Tapping a
    // marker picks it too (the buttons stay for screen readers). Marker spots
    // are in the config as % of the picture's width and height.
    const map = config.alliance.fieldMap;
    let drawing = null;
    if (map?.image && map?.spots) {
      const marks = alliancePositions(config).filter((pos) => map.spots[pos]).map((pos) => {
        const [x, y] = map.spots[pos];
        return h('span', { class: 'map-bot', 'data-color': allianceOf(pos), 'data-value': pos, style: `left:${x}%;top:${y}%` }, positionLabel(pos));
      });
      // Each alliance's drive team stands on its side of the field (seen from
      // the audience), drawn as a band in its colour like the station signs.
      const side = (color) => color && h('span', { class: 'map-side', 'data-color': color },
        `${positionLabel(alliancePositions(config).find((p) => allianceOf(p) === color)).replace(/\s*\d+$/, '')} drive team`);
      drawing = h('div', { class: 'field-map', 'aria-hidden': 'true' },
        side(map.left),
        h('div', { class: 'map-field' }, h('img', { src: map.image, alt: '', width: '560', height: '560' }), ...marks),
        side(map.right),
        h('span', { class: 'map-audience' }, 'Audience'));
      const show = () => drawing.querySelectorAll('.map-bot').forEach((g) => g.classList.toggle('picked', g.dataset.value === current));
      drawing.addEventListener('click', (e) => {
        const bot = e.target.closest('.map-bot');
        if (bot) buttons.find((b) => b.dataset.value === bot.dataset.value)?.click();
      });
      buttons.forEach((b) => b.addEventListener('click', show));
      show();
    }
    return h('div', { class: 'field' }, labelBlock(field, labelId), drawing,
      h('div', { class: 'position-grid', role: 'group', 'aria-labelledby': labelId }, rows));
  },

  // A scale as buttons, with words if the config gives them (Weak … Great).
  rating(field, value, onChange) {
    const labelId = nextId();
    const options = [];
    for (let n = field.min; n <= field.max; n++) {
      options.push({ value: n, label: field.labels?.[n - field.min] ?? String(n) });
    }
    return answerable(field, value, onChange, options, labelId);
  },

  // Numbers (match, team) open the number pad, not the full keyboard.
  number(field, value, onChange) {
    return textInput(field, value, onChange, {
      inputmode: 'numeric', pattern: '[0-9]*', class: 'input num-input', enterkeyhint: 'next',
    }, (v) => (v === '' ? null : Number(v)));
  },

  text(field, value, onChange) {
    return textInput(field, value, onChange, {
      class: 'input', autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'next',
    }, (v) => v.trim());
  },

  // A photo (Pit reports), shrunk on the phone so it's small enough to send.
  // Two buttons, because one can't promise both: `capture` opens the camera
  // straight away, and without it some Android phones offer only the library.
  // A laptop ignores `capture`, so there the camera button is hidden (app.css).
  photo(field, value, onChange) {
    const problem = h('p', { class: 'error-text', role: 'alert', hidden: true });
    const picker = (words, iconName, extra) => {
      const input = h('input', { type: 'file', accept: 'image/*', class: 'visually-hidden photo-input', ...extra });
      input.addEventListener('change', async () => {
        const [file] = input.files;
        input.value = ''; // so picking the same picture again still counts
        if (!file) return;
        const photo = await shrinkPhoto(file).catch(() => null);
        problem.hidden = Boolean(photo);
        problem.textContent = photo ? '' : 'That picture couldn’t be read. Try another one.';
        if (photo) { draw(photo); onChange(photo); }
      });
      return h('label', { class: `pill secondary photo-pick${extra ? ' photo-camera' : ''}` }, input, icon(iconName, 22), words);
    };
    const picture = h('div', { class: 'photo-holder' });
    const remove = h('button', { class: 'text-btn danger', type: 'button' }, 'Remove photo');
    remove.addEventListener('click', () => { draw(null); onChange(null); });
    function draw(photo) {
      const has = isPhoto(photo);
      picture.replaceChildren(has ? h('img', { class: 'photo', src: photo, alt: field.label }) : '');
      picture.hidden = !has;
      remove.hidden = !has;
    }
    draw(value);
    return h('div', { class: 'field', role: 'group', 'aria-label': field.label },
      h('span', { class: 'field-label' }, field.label), field.hint && h('div', { class: 'field-hint' }, field.hint),
      h('div', { class: 'photo-box' }, picture,
        h('div', { class: 'photo-actions' },
          picker('Take a photo', 'camera', { capture: 'environment' }), picker('Choose a picture', 'picture')), remove),
      problem);
  },

  // The only field meant for the keyboard.
  notes(field, value, onChange) {
    const id = nextId();
    const area = h('textarea', { id, class: 'input', rows: 4, placeholder: 'Anything the numbers miss' });
    area.value = value ?? '';
    area.addEventListener('input', () => onChange(area.value));
    const box = h('div', { class: 'field' }, h('label', { class: 'field-label', for: id }, field.label), area);
    if (area.value) return box;
    // Empty: one row until it's wanted, so the counters fit on a small phone.
    const open = h('button', { class: 'field note-open', type: 'button', 'aria-label': `Add ${field.label}` },
      h('span', { class: 'field-label' }, field.label), h('span', { class: 'note-add' }, icon('plus', 22), 'Add'));
    const holder = h('div', { class: 'note-holder' }, open);
    open.addEventListener('click', () => { holder.replaceChildren(box); area.focus(); });
    return holder;
  },
};

// Any picture → a small JPEG as text. Tries smaller and lower quality until it
// fits (about 15 KB: enough to recognise a robot, not to read a label on it).
async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    for (const side of [560, 480, 400, 320, 240]) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.6, 0.45, 0.3]) {
        const photo = canvas.toDataURL('image/jpeg', quality);
        if (photo.length <= MAX_PHOTO) return photo;
      }
    }
    return null;
  } finally { URL.revokeObjectURL(url); }
}

// A choice or scale, with a "Not answered yet" line until something is picked.
function answerable(field, value, onChange, options, labelId = nextId()) {
  const state = h('span', { class: 'answer-state', 'data-answered': String(value !== undefined && value !== null) }, 'Not answered yet');
  const seg = segmented(options, value, labelId, (v) => {
    state.dataset.answered = String(v !== null && v !== undefined);
    onChange(v);
  });
  seg.classList.add('wide');
  const label = labelBlock(field, labelId);
  label.append(state);
  return h('div', { class: 'field' }, label, seg);
}

function textInput(field, value, onChange, attrs, parse) {
  const id = nextId();
  const input = h('input', { id, type: 'text', ...attrs });
  input.value = value ?? '';
  // Keep only digits for number fields, even if pasted.
  input.addEventListener('input', () => {
    if (attrs.inputmode === 'numeric') input.value = input.value.replace(/\D/g, '').slice(0, 6);
    onChange(parse(input.value));
  });
  // Number fields are short, so two sit side by side unless "width": "full".
  const cls = attrs.inputmode === 'numeric' && field.width !== 'full' ? 'field half' : 'field';
  return h('div', { class: cls }, h('label', { class: 'field-label', for: id }, field.label), input);
}

// A row of buttons where one is selected. Each is a toggle button
// (aria-pressed), so screen readers say "Yes, pressed".
// Tapping the selected option again clears it, so a mis-tap can be undone.
function segmented(options, value, labelId, onChange) {
  const group = h('div', { class: 'segmented', role: 'group', 'aria-labelledby': labelId });
  let current = value;

  const buttons = options.map((opt) => {
    const btn = h('button', {
      type: 'button',
      'aria-pressed': String(opt.value === current),
      'data-color': opt.color, // e.g. a yellow card shows in yellow
    }, opt.label);
    btn.addEventListener('click', () => {
      current = current === opt.value ? null : opt.value;
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i].value === current)));
      buzz();
      onChange(current);
    });
    return btn;
  });

  group.append(...buttons);
  return group;
}
