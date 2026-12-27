// App start-up: theme, service worker, sign-in check, and a tiny router.
//
// Routing uses the part of the URL after "#":
//   #home  #match  #match/<id>  #saved  #settings
//   #auth/...  #groups  #groups/new  #group
// Hash routing needs no server setup, so it works on GitHub Pages and offline.

import { getSetting, setSetting, requestPersistentStorage } from './db.js';
import { setThemeColor, applyTheme, h, topbar, tabBar } from './ui.js';
import { isLead } from './group-rules.js';
import { sb } from './supabase.js';
import { currentUser, currentGroup, refreshAccount } from './account.js';
import { startAutoSync } from './sync.js';
import { renderHome } from './screens/home.js';
import { renderMatch } from './screens/match.js';
import { renderSaved } from './screens/saved.js';
import { renderSettings } from './screens/settings.js';
import { renderAuth } from './screens/auth.js';
import { renderGroups } from './screens/groups.js';
import { renderGroup } from './screens/group.js';
import { renderEvent } from './screens/event.js';
import { renderAssign } from './screens/assign.js';
import { renderTeams, renderTeam } from './screens/teams.js';
import { renderQuestions } from './screens/questions.js';
import { renderChecks } from './screens/checks.js';
import { renderAnnouncements } from './screens/announce.js';
import { renderExport } from './screens/export.js';
import { renderPreview, renderCompare } from './screens/preview.js';
import { renderPit } from './screens/pit.js';
import { renderPicks } from './screens/picks.js';
import { renderShowQr, renderScan } from './screens/qr.js';
import { noteVisit, backHref, backLinksUseHistory, replaceWith } from './nav.js';
import { listenForInstall } from './install.js';

const root = document.getElementById('app');

const routes = {
  home: renderHome,
  match: renderMatch,
  saved: renderSaved,
  settings: renderSettings,
  auth: renderAuth,
  groups: renderGroups,
  group: renderGroup,
  event: renderEvent,
  assign: renderAssign,
  teams: renderTeams,
  team: renderTeam,
  questions: renderQuestions,
  checks: renderChecks,
  announcements: renderAnnouncements,
  qr: renderShowQr,
  scan: renderScan,
  export: renderExport,
  preview: renderPreview,
  compare: renderCompare,
  pit: renderPit,
  picks: renderPicks,
};

// Screens you can use without a Scouting group.
const NO_GROUP_NEEDED = ['auth', 'groups', 'group', 'settings'];

let cleanup = null;

// quiet: a redraw of the same screen (new data from sync): keep the scroll
// position and focus where they are.
async function route(opts = {}) {
  const quiet = opts.quiet === true;
  const [name, param] = location.hash.replace(/^#\/?/, '').split('/');

  // You must be signed in to use the app (docs/adr/0002). Signing in needs
  // signal once; after that the saved session works offline.
  const user = await currentUser();
  if (!user && name !== 'auth') return redirect('#auth');
  if (user && name === 'auth' && !['password', 'welcome'].includes(param)) return redirect('#home');
  // Scouting needs a group to scout for.
  if (user && !NO_GROUP_NEEDED.includes(name) && !(await currentGroup())) return redirect('#groups');

  const render = !name ? routes.home : routes[name] ?? notFound;
  cleanup?.();
  cleanup = null;
  setThemeColor(null);

  noteVisit(location.hash || '#home');
  const scrollY = window.scrollY;
  try {
    const view = await render({ param });
    await addTabBar(view.el, name || 'home');
    // A quick cross-fade between screens where the browser can (not for a
    // quiet redraw of the same screen, and not when less motion is asked for).
    const swap = () => root.replaceChildren(view.el);
    if (!quiet && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await document.startViewTransition(swap).updateCallbackDone;
    } else swap();
    cleanup = view.cleanup ?? null;
    if (quiet) {
      window.scrollTo(0, scrollY);
    } else {
      window.scrollTo(0, 0);
      // Move focus to the new screen's heading for screen-reader users.
      root.querySelector('h1')?.focus({ preventScroll: true });
    }
  } catch (err) {
    console.error(err);
    if (err.name === 'UnknownGameError') return showNeedsUpdate();
    // Never a dead end: say what happened and offer a way out.
    root.replaceChildren(h('div', { class: 'screen' },
      topbar('Something went wrong', backHref('#home')),
      h('main', { class: 'content' },
        h('p', { class: 'plain' }, 'Your saved matches are safe on this phone. Go back, go home, or reload the app.'),
        // The technical message is for whoever fixes the app, so it's folded away.
        h('details', { class: 'plain crash-detail' }, h('summary', {}, 'Details for the app’s maker'), h('p', {}, err.message)),
        h('div', { class: 'actions crash-actions' },
          h('a', { class: 'pill block', href: '#home' }, 'Back to home'),
          h('button', { class: 'pill secondary block', type: 'button', onclick: () => location.reload() }, 'Reload')))));
    root.querySelector('h1')?.focus();
  }
}

// The group's Lead picked a game this phone's copy of the app is too old to
// have. Scouting something else instead would record wrong answers.
function showNeedsUpdate() {
  root.replaceChildren(h('div', { class: 'screen' },
    topbar('Update needed', null),
    h('main', { class: 'content' },
      h('p', { class: 'plain' }, 'Your group scouts a game this phone doesn’t have yet. Open Offline Scout once with signal, close it, and open it again. Your saved matches are safe on this phone.'),
      h('div', { class: 'actions crash-actions' },
        h('button', { class: 'pill block', type: 'button', onclick: () => location.reload() }, 'Reload'),
        h('a', { class: 'pill secondary block', href: '#groups' }, 'Switch group')))));
  root.querySelector('h1')?.focus();
}

// A link to a screen that doesn't exist (an old or mistyped address).
async function notFound() {
  return { el: h('div', { class: 'screen' },
    topbar('Page not found', backHref('#home')),
    h('main', { class: 'content' },
      h('p', { class: 'plain' }, 'That link doesn’t go anywhere in Offline Scout. Your matches are safe on this phone.'),
      h('div', { class: 'actions crash-actions' }, h('a', { class: 'pill block', href: '#home' }, 'Back to home')))) };
}

// Which tab each screen belongs to. Screens not listed (a match being
// scouted, sign-in, choosing a group) have no tab bar: a match keeps the
// whole bottom of the screen for its own footer.
const TAB_OF = {
  home: 'home', saved: 'matches', qr: 'matches',
  teams: 'teams', team: 'teams', checks: 'teams', preview: 'teams', compare: 'teams', picks: 'teams',
  assign: 'plan',
  group: 'group', event: 'group', questions: 'group', announcements: 'group', scan: 'group', export: 'group',
  pit: 'home', // everyone pit scouts, and Scouts may not have the Teams tab
  settings: 'home', // opened from Home's account icon
};

// The tab bar goes in a dock at the bottom of the screen, under the screen's
// own footer (save status, "Resume your match"), so both stay in reach.
async function addTabBar(screen, name) {
  const tab = TAB_OF[name];
  const group = tab && await currentGroup();
  if (!group || !screen.classList.contains('screen')) return;
  const lead = isLead(group);
  const dock = h('div', { class: 'dock' });
  for (const el of [...screen.children]) {
    if (el.matches('.bottombar, .now-bar')) dock.append(el);
  }
  dock.append(tabBar(tab, { lead, teams: lead || group.settings?.scoutsSeeAll === true }));
  screen.append(dock);
  // A tab's own screen has nothing to go back to: the tab bar is the way
  // around. (Screens inside a tab, like a Team page, keep their Back.)
  if (ROOTS.includes(location.hash || '#home')) {
    screen.querySelector(':is(.topbar, .now-top) > a.icon-btn[aria-label="Back"]')?.remove();
  }
}
const ROOTS = ['#home', '#saved', '#saved/everyone', '#teams', '#assign', '#group'];

function redirect(hash) {
  // Replaced, not added, so the back button doesn't bounce between screens.
  replaceWith(hash);
}

// Email links (confirm email, invite, password reset) come back to the app
// with details after the #. index.html reads what kind of link it was before
// supabase-js tidies the address; here we send the person to the right place.
async function finishEmailLink() {
  const link = window.__authLink;
  if (!link) return null;
  await sb.auth.getSession(); // waits until supabase-js has finished signing in from the link
  if (link.error) {
    await setSetting('authNote', {
      kind: 'error',
      text: /expired|invalid/i.test(link.error)
        ? 'That email link has expired or was already used. Sign in, or ask for a new link.'
        : 'That email link didn’t work. Sign in, or ask for a new link.',
    });
    return '#auth';
  }
  await refreshAccount();
  if (link.type === 'recovery') return '#auth/password';
  if (link.type === 'invite') return '#auth/welcome';
  return '#groups'; // email confirmed: join or create a group
}

// Offline Scout moved from GitHub Pages to offline-scout.vercel.app. A phone
// keeps its matches per address, so before sending someone over, this sends
// any matches still waiting. Only if something can't be sent (no signal),
// it stays here for now, and moves next time.
const NEW_HOME = 'https://offline-scout.vercel.app/';
async function movedAway() {
  if (location.hostname !== 'dhirhpatel-droid.github.io') return false;
  const { listAllSubmissions, getDraft } = await import('./db.js');
  const { hasUnsentChanges } = await import('./sync-rules.js');
  const { syncNow } = await import('./sync.js');
  // A match being scouted right now stays here until it's saved and sent.
  const waiting = async () => Boolean(await getDraft()) || (await listAllSubmissions()).some(hasUnsentChanges);
  if (await waiting()) await syncNow();
  if (await waiting()) return false;
  location.replace(NEW_HOME + location.hash);
  return true;
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    // "./sw.js" (not "/sw.js") so it also works in a sub-folder like
    // dhirhpatel-droid.github.io/offline-scout/
    await navigator.serviceWorker.register('./sw.js');
  } catch (err) {
    console.warn('Service worker not registered:', err);
  }
}

applyTheme((await getSetting('theme')) ?? 'system');
const landing = await finishEmailLink();
if (landing) history.replaceState(null, '', landing);
listenForInstall();
if (await movedAway()) await new Promise(() => {}); // on its way to the new address
window.addEventListener('hashchange', route);
document.addEventListener('click', backLinksUseHistory);
route();
registerServiceWorker();
requestPersistentStorage();
startAutoSync(); // send and receive Submissions whenever there's signal

// When a sync brings in or sends something, redraw lists that show it.
window.addEventListener('scout-sync', (e) => {
  const { sent, received, announcements } = e.detail;
  const name = location.hash.replace(/^#\/?/, '').split('/')[0] || 'home';
  const realFailure = e.detail.error && !['offline', 'signed-out'].includes(e.detail.error);
  // (Not while someone is typing a team number there.)
  const typing = ['pit', 'picks'].includes(name) && document.activeElement?.matches('input');
  if ((sent || received || realFailure) && !typing && (['home', 'saved', 'picks'].includes(name) || location.hash === '#pit')) route({ quiet: true });
  // New announcements: Home's strip and the list show them straight away.
  else if (announcements && ['home', 'announcements'].includes(name)) route({ quiet: true });
});
window.addEventListener('online', () => {
  const name = location.hash.replace(/^#\/?/, '').split('/')[0] || 'home';
  if (['home', 'saved', 'group', 'announcements'].includes(name)) route({ quiet: true });
});
