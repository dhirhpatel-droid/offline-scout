// Small helpers shared by every screen: building elements and drawing icons.

// h('button', { class: 'pill', onclick: fn }, 'Save') → <button class="pill">Save</button>
// A tiny stand-in for a framework: attributes starting with "on" become event
// listeners, everything else becomes an HTML attribute. Children can be
// strings, elements, arrays, or null/false (skipped).
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else if (name === 'html') el.innerHTML = value; // only ever used for our own icon SVGs
    else el.setAttribute(name, value === true ? '' : value);
  }
  append(el, children);
  return el;
}

// Replace an element's children, skipping null/false like h() does (the
// browser's own replaceChildren() would print the word "null").
export function fill(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

// Icons are drawn as inline SVG (no emoji or icon fonts), all with the same
// 24px grid and 2.5px round stroke so they look like one set.
const PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  home: '<path d="M4 10.5L12 4l8 6.5"/><path d="M6.5 9v11h11V9"/>',
  matches: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  teams: '<path d="M5 20v-8M12 20V5M19 20v-5"/>',
  plan: '<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10.5h16M9 3.5v4M15 3.5v4"/>',
  group: '<circle cx="9" cy="8.5" r="3.5"/><path d="M3 20c.8-3.3 3.1-5.3 6-5.3s5.2 2 6 5.3"/><path d="M15.5 5.2a3.5 3.5 0 0 1 0 6.6M17.5 14.9c1.6.8 2.8 2.5 3.4 5.1"/>',
  install: '<path d="M12 4v11"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M5 20h14"/>',
  more: '<path d="M12 5h.01M12 12h.01M12 19h.01"/>',
  share: '<path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M6.5 11H6v9.5h12V11h-.5"/>',
  undo: '<path d="M9 6L4.5 10.5 9 15"/><path d="M4.5 10.5H15a4.5 4.5 0 0 1 0 9h-3"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  device: '<rect x="6.5" y="3" width="11" height="18" rx="2.5"/><path d="M10.5 17.5h3"/>',
  settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
  sortUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  sortDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  announce: '<path d="M4 10v4h3l6 4V6l-6 4H4z"/><path d="M16.5 9.5a3.5 3.5 0 0 1 0 5"/>',
  pause: '<path d="M9 6v12M15 6v12"/>',
  play: '<path d="M8 5.5v13l10-6.5z"/>',
  picture: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.5"/><path d="M4.5 17l5-4 3 2.5 3.5-3.5 3.5 3.5"/>',
  camera: '<path d="M4 8h3l2-2.5h6L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
  account: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c1.4-3.6 4.2-5.5 7.5-5.5s6.1 1.9 7.5 5.5"/>',
};

// Icon sizes come from a fixed scale (inline with text, in buttons, in the top
// bar, on big tiles), so every screen's icons line up in rhythm.
export const ICON_SIZES = [18, 22, 24, 28];
const snap = (size) => ICON_SIZES.reduce((best, s) => (Math.abs(s - size) < Math.abs(best - size) ? s : best));

export function icon(name, size = 24) {
  size = snap(size);
  const span = document.createElement('span');
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`;
  return span.firstElementChild;
}

// A team number set the way it is on a robot's bumper: heavy white digits on
// the alliance colour. alliance = 'red' | 'blue' | null (unknown: neutral).
// mine = this phone's Scout scouts it here: a ring plus the words "you scout"
// (hidden visually, read by screen readers), so it never relies on colour.
const hidden = (text) => h('span', { class: 'visually-hidden' }, text);
const cap = (word) => `${word[0].toUpperCase()}${word.slice(1)}`;

export function bumper(team, alliance = null, { mine = false, size = '' } = {}) {
  return h('span', { class: ['bumper', alliance, mine && 'mine', size].filter(Boolean).join(' ') },
    alliance && team ? hidden(`${cap(alliance)} `) : null,
    team ?? '—',
    mine ? hidden(', you scout') : null);
}

// The match line-up the way the field display reads it: red teams, "vs",
// blue teams, each in its own alliance colour. The team(s) you scout are
// filled white.
//
// onPick (optional) makes every team a 56px button: tapping one calls
// onPick(team, 'red2'). The match screen uses it on Setup, so a scout can
// pick their team from the line-up instead of typing it.
export function lineup(match, watched, onPick = null) {
  if (!match) return null;
  const plate = (color, t, i) => {
    if (!t) return h('span', { class: `lineup-team num ${color}` }, '—'); // that station isn't known yet
    const cls = `lineup-team num ${color}${watched.includes(t) ? ' mine' : ''}`;
    if (!onPick) return h('span', { class: cls }, t, watched.includes(t) ? hidden(' (you scout)') : null);
    const position = `${color}${i + 1}`;
    // aria-pressed: the team picked now (tapping another one changes it).
    return h('button', { type: 'button', class: `${cls} pick`, onclick: () => onPick(t, position),
      'aria-pressed': String(watched.includes(t)), 'aria-label': `Scout ${t}, ${cap(color)} ${i + 1}` }, t);
  };
  const side = (color) => h('span', { class: 'lineup-side' }, onPick ? null : hidden(`${cap(color)}: `),
    match[color].map((t, i) => plate(color, t, i)));
  // Buttons can't sit inside a <p>, so the tappable version is a group.
  return onPick
    ? h('div', { class: 'lineup pick', role: 'group', 'aria-label': 'Match line-up' }, side('red'), h('span', { class: 'lineup-vs', 'aria-hidden': 'true' }, 'vs'), side('blue'))
    : h('p', { class: 'lineup' }, side('red'), h('span', { class: 'lineup-vs' }, 'vs'), side('blue'));
}

// One note for "this phone has no signal right now", the same on every
// screen: what's still there, and what waits. Never says scouting needs it.
export function offlineNote(text) {
  return h('p', { class: 'offline-note', role: 'note' }, icon('device', 18), h('span', {}, text));
}

// ---------- The shared pieces every screen is built from ----------
// There are two kinds of header, one kind of list row and one kind of empty
// state. Screens use these so edges, columns and spacing match everywhere.

// Title bar: Back (to where you came from) and the screen's name. On a tab's
// own screen the app removes Back (js/app.js), leaving a big title.
// `end` is an optional control on the right (Home's account icon).
export function topbar(title, backTo, end = null) {
  return h('header', { class: 'topbar' },
    backTo ? h('a', { class: 'icon-btn', href: backTo, 'aria-label': 'Back' }, icon('back')) : null,
    h('h1', { tabindex: '-1' }, title),
    end);
}

// Cover: the big block at the top of a screen that is about one thing (the
// next match, a Team, the Group). `top` is the row above the big number:
// Back + a small title, or the wordmark + an icon. Everything after goes in.
export function cover({ alliance = null, cls = '', top = null, title = null, back = null, end = null }, ...body) {
  const topRow = top ?? h('div', { class: 'now-top' },
    back ? h('a', { class: 'icon-btn', href: back, 'aria-label': 'Back' }, icon('back')) : null,
    title ? h('span', { class: 'now-top-title', 'aria-hidden': 'true' }, title) : null,
    end);
  return h('section', { class: `now ${cls}`.trim(), 'data-alliance': alliance ?? 'none' }, topRow, ...body);
}

// A list row: 64px, a divider under it. Columns are fixed so rows line up:
//   lead   – what sits in the first column (a match code, a plate, nothing)
//   title  – the main text (a string or elements)
//   sub    – one quieter line under it
//   end    – the right-hand side: a number, a word, buttons, or (href) a chevron
//   href / onclick – the whole row opens something
// Pass `leadKind: 'code' | 'plate'` so the first column has a fixed width.
export function row({ lead = null, leadKind = null, title, sub = null, end = null, href = null, onclick = null, cls = '', attrs = {} } = {}) {
  const inner = [
    lead != null ? h('span', { class: `row-lead${leadKind ? ` row-lead-${leadKind}` : ''}` }, lead) : null,
    h('span', { class: 'row-main' }, h('span', { class: 'title' }, title), sub ? h('span', { class: 'sub' }, sub) : null),
    href && end == null ? icon('next', 20) : end != null ? h('span', { class: 'row-end' }, end) : null,
  ];
  const classes = `row${lead != null ? ' has-lead' : ''}${cls ? ` ${cls}` : ''}`;
  if (href) return h('a', { class: classes, href, ...attrs }, ...inner);
  if (onclick) return h('button', { class: classes, type: 'button', onclick, ...attrs }, ...inner);
  return h('div', { class: classes, ...attrs }, ...inner);
}

// A list of rows (the <ul> every list uses).
export const rows = (...items) => h('ul', { class: 'rows' }, items.flat().filter(Boolean).map((r) => h('li', {}, r)));

// Nothing here yet: a heading, one short line, and maybe one thing to do.
export function emptyState(title, text = null, action = null) {
  return h('div', { class: 'empty-state' },
    h('h2', {}, title),
    text ? h('p', {}, text) : null,
    action);
}

// An alliance station sign: "Red 1" on the alliance colour, square-cornered
// like the plates over the driver stations.
export function station(label, alliance) {
  return h('span', { class: `station ${alliance ?? ''}` }, label);
}

// The "Saved on this device" line. Never mentions the internet, because the
// app never needs it.
export function savedStatus(text = 'Saved on this phone') {
  // The usual line, set on two lines on purpose ("Saved" / "on this phone"),
  // so it fits next to the Next button without being cut off.
  const words = text === 'Saved on this phone'
    ? h('span', { class: 'status-two' }, h('strong', {}, 'Saved'), h('span', {}, ' on this phone'))
    : h('span', {}, text);
  return h('p', { class: 'status', role: 'status' }, icon('device', 18), words);
}

// A short buzz on Android phones when a button is tapped. iPhones ignore it.
export function buzz(pattern = 8) {
  navigator.vibrate?.(pattern);
}

// Keep the screen on (Scouts waiting in line to be scanned, a Lead scanning).
// Returns release(). Phones without it just follow their own sleep setting.
export function keepScreenOn() {
  let lock = null;
  const ask = () => navigator.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => {});
  const again = () => { if (document.visibilityState === 'visible') ask(); }; // locks drop when the app is hidden
  ask();
  document.addEventListener('visibilitychange', again);
  return () => {
    document.removeEventListener('visibilitychange', again);
    lock?.release().catch(() => {});
  };
}

// Asks a yes/no question in a native <dialog>. Resolves true if confirmed.
export function confirmDialog({ title, body, confirmLabel, danger = true }) {
  return new Promise((resolve) => {
    const dialog = h('dialog', { 'aria-labelledby': 'dlg-title', 'aria-describedby': 'dlg-body' },
      h('h2', { id: 'dlg-title' }, title),
      h('p', { id: 'dlg-body' }, body),
      h('div', { class: 'actions' },
        h('button', { class: `pill${danger ? ' danger' : ''} block`, onclick: () => close(true) }, confirmLabel),
        h('button', { class: 'pill secondary block', autofocus: true, onclick: () => close(false) }, 'Cancel'),
      ),
    );
    function close(result) {
      dialog.close();
      dialog.remove();
      resolve(result);
    }
    dialog.addEventListener('cancel', () => close(false)); // Escape / back gesture
    document.body.append(dialog);
    dialog.showModal();
  });
}

// The tab bar along the bottom of every screen except a match being scouted:
// one tap to anywhere, where the thumb already is. The chosen tab is filled
// (the Selected Rule). Teams shows only to people who may see everyone's
// data; Plan only to Leads.
export function tabBar(active, { lead = false, teams = false } = {}) {
  const tabs = [
    ['home', '#home', 'Home'],
    ['matches', '#saved', 'Matches'],
    teams ? ['teams', '#teams', 'Teams'] : null,
    lead ? ['plan', '#assign', 'Plan'] : null,
    ['group', '#group', 'Group'],
  ].filter(Boolean);
  return h('nav', { class: 'tabbar', 'aria-label': 'Main' }, tabs.map(([id, href, label]) =>
    h('a', { class: 'tab', href, ...(id === active ? { 'aria-current': 'page' } : {}) },
      h('span', { class: 'tab-mark' }, icon(id, 24)), h('span', { class: 'tab-label' }, label))));
}

// 'smooth', or 'auto' when the phone asks for less motion.
export const scrollBehavior = () => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

// A short explanation in the same sheet, with one button to close it.
export function infoDialog({ title, body }) {
  const dialog = h('dialog', { 'aria-labelledby': 'dlg-title', 'aria-describedby': 'dlg-body' },
    h('h2', { id: 'dlg-title' }, title),
    h('p', { id: 'dlg-body' }, body),
    h('div', { class: 'actions' },
      h('button', { class: 'pill secondary block', autofocus: true, onclick: () => close() }, 'Got it')));
  const close = () => { dialog.close(); dialog.remove(); };
  dialog.addEventListener('cancel', close);
  document.body.append(dialog);
  dialog.showModal();
}

// The colour of the phone's status bar (Android, installed iOS app).
// null = the page background colour.
export function setThemeColor(color) {
  const meta = document.querySelector('meta[name="theme-color"]');
  const fallback = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  meta?.setAttribute('content', color || fallback);
}

// "system" follows the phone's light/dark setting; "light"/"dark" force one.
export function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  setThemeColor(null);
}

// ---------- forms (sign in, create group, invite) ----------

let formUid = 0;

// A labelled input with room for an error message. Returns { el, input, setError }.
// attrs go on the <input> (type, autocomplete, inputmode...).
export function formField(label, attrs = {}, hint = null) {
  const id = `ff${++formUid}`;
  const errorId = `${id}-err`;
  const input = h('input', { id, class: 'input', 'aria-describedby': errorId, ...attrs });
  const error = h('p', { id: errorId, class: 'error-text', hidden: true });
  const el = h('div', { class: 'field' },
    h('label', { class: 'field-label', for: id }, label),
    hint && h('p', { class: 'field-hint' }, hint),
    input, error);
  function setError(message) {
    // The first field with a problem gets focus, so it's easy to fix.
    if (message && !document.querySelector('.field.invalid')) queueMicrotask(() => input.focus());
    el.classList.toggle('invalid', Boolean(message));
    input.setAttribute('aria-invalid', String(Boolean(message)));
    error.textContent = message ?? '';
    error.hidden = !message;
  }
  input.addEventListener('input', () => setError(null));
  return { el, input, setError };
}

// A password field with a Show/Hide button (easier to type right on a phone).
export function passwordField(label, autocomplete, hint) {
  const f = formField(label, { type: 'password', autocomplete, minlength: 8, autocapitalize: 'off', spellcheck: 'false' }, hint);
  const toggle = h('button', { type: 'button', class: 'reveal', 'aria-pressed': 'false' }, 'Show');
  toggle.addEventListener('click', () => {
    const show = f.input.type === 'password';
    f.input.type = show ? 'text' : 'password';
    toggle.textContent = show ? 'Hide' : 'Show';
    toggle.setAttribute('aria-pressed', String(show));
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
  toggle.setAttribute('aria-label', 'Show password');
  const wrap = h('div', { class: 'input-wrap' });
  f.input.replaceWith(wrap);
  wrap.append(f.input, toggle);
  return f;
}

// A message box for a whole form ("Check your email", "No connection").
// kind: 'error' (announced right away) or 'info'.
export function formMessage() {
  // A live region that is always in the page (screen readers can miss one
  // that appears at the same moment as its text).
  const el = h('p', { class: 'form-message', role: 'status', 'aria-live': 'polite', hidden: true });
  function show(text, kind = 'info') {
    el.textContent = text ?? '';
    el.hidden = !text;
    el.dataset.kind = kind;
    el.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
  }
  return { el, show };
}

// Disables a button and swaps its text while something is saving.
export async function busy(button, text, task) {
  const before = button.textContent;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = text;
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.textContent = before;
  }
}

// Listen for a window event; returns a function that stops listening
// (screens call it when you leave them).
export function listenFor(name, handler) {
  window.addEventListener(name, handler);
  return () => window.removeEventListener(name, handler);
}
