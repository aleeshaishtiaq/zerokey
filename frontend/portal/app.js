import { getPortalUser, signOutPortal } from '../auth.js';
import { api, clearReadCache, onUnauthorized, prefetch } from './api.js';
import { applyPermissions, loadLookups, roleLabel, state } from './state.js';
import { openConnectionRequestForm, openJobForm, openTicketForm } from './forms.js';
import { $, $$, closeDialog, esc, fmt, icon, openDialog, setCustomerSearch, toast } from './ui.js';

const pages = {};
const NAV = [
  { group: 'Overview', items: [['dashboard', 'Dashboard', 'dashboard']] },
  { group: 'Subscribers', items: [['customers', 'Customers', 'customers', 'customer-nav-count'], ['connections', 'New connections', 'wifi', 'connection-nav-count'], ['packages', 'Packages', 'packages']] },
  { group: 'Money', items: [['billing', 'Billing', 'billing'], ['resellers', 'Resellers', 'resellers']] },
  { group: 'Service', items: [['tickets', 'Complaints', 'tickets', 'ticket-nav-count'], ['jobs', 'Technician jobs', 'jobs']] },
  { group: 'Network', items: [['network', 'Network (NOC)', 'network', 'alert-nav-count']] },
  { group: 'Outreach', items: [['notifications', 'Notifications', 'notifications'], ['reports', 'Reports', 'reports']] },
  { group: 'Admin', items: [['settings', 'Settings', 'settings']], perm: 'settings' },
];
const ALIASES = { overview: 'dashboard', customer: 'customers' };

export function registerPage(name, page) {
  pages[name] = page;
}

export function go(path) {
  const target = `#/${path.replace(/^#?\/?/, '')}`;
  if (window.location.hash === target) route();
  else window.location.hash = target;
}

function buildNav() {
  $('#side-nav').innerHTML = NAV.map((group) => `
    <div class="nav-group"${group.perm ? ` data-perm="${group.perm}"` : ''}><p class="nav-group-label">${esc(group.group)}</p>
    ${group.items.map(([name, label, iconName, countId]) => `<a class="nav-link" href="#/${name}" data-section="${name}">${icon(iconName)}<span>${esc(label)}</span>${countId ? `<span class="nav-count is-hidden" id="${countId}"></span>` : ''}</a>`).join('')}
    </div>`).join('');
}

function parseHash() {
  const raw = window.location.hash.replace(/^#\/?/, '') || 'dashboard';
  const [path, queryString] = raw.split('?');
  const [name, ...rest] = path.split('/');
  return { name: ALIASES[name] && !rest.length ? ALIASES[name] : name, param: rest.join('/'), query: new URLSearchParams(queryString || '') };
}

let currentRender = 0;
export async function route() {
  if (!state.me) return;
  const { name, param, query } = parseHash();
  const page = pages[name === 'customers' && param ? 'customer' : name];
  const sectionId = page?.section;
  const section = sectionId && document.getElementById(sectionId);
  if (!section) {
    go('dashboard');
    return;
  }
  closeDialog({ force: false });
  $$('.view-section').forEach((el) => el.classList.toggle('active', el === section));
  $$('.nav-link[data-section]').forEach((link) => {
    const active = link.dataset.section === name;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  $('#current-page-title').textContent = section.dataset.title;
  document.title = `${section.dataset.title} | TCL Portal`;
  closeMobileNav();
  $('#profile-menu').classList.add('is-hidden');
  window.scrollTo({ top: 0 });
  if (page) {
    const ticket = ++currentRender;
    try {
      await page.render({ param, query, isCurrent: () => ticket === currentRender });
    } catch (error) {
      console.error(error);
      toast(error instanceof Error ? error.message : 'This page could not load.', 'error');
    }
    applyPermissions(section);
  }
}

function closeMobileNav() {
  $('#sidebar').classList.remove('mobile-open');
  $('#sidebar-backdrop').classList.remove('visible');
  $('#mobile-menu').setAttribute('aria-expanded', 'false');
}

export function setNavCount(id, value) {
  const element = document.getElementById(id);
  if (!element) return;
  element.textContent = value > 999 ? '999+' : String(value);
  element.classList.toggle('is-hidden', !value);
}

/* Global search -------------------------------------------------------- */

const SEARCH_GROUPS = [
  ['customers', 'Customers', (item) => `customers/${item.id}`],
  ['invoices', 'Invoices', (item) => `billing?invoice=${item.id}`],
  ['payments', 'Payments', (item) => `billing?payment=${item.id}`],
  ['tickets', 'Complaints', (item) => `tickets?open=${item.id}`],
  ['jobs', 'Jobs', (item) => `jobs?open=${item.id}`],
  ['devices', 'Devices', () => 'network'],
  ['resellers', 'Resellers', () => 'resellers'],
];

export function searchResultsHtml(results, limit) {
  const groups = SEARCH_GROUPS.filter(([key]) => results[key]?.length);
  if (!groups.length) return '';
  return groups.map(([key, label, link]) => `
    <div class="search-group"><p>${esc(label)}</p>${results[key].slice(0, limit).map((item) => `
      <a class="search-hit" role="option" href="#/${link(item)}"><span><strong>${esc(item.title)}</strong><small>${esc(item.meta || '')}</small></span>${item.status ? `<em>${esc(fmt.label(item.status))}</em>` : ''}</a>`).join('')}</div>`).join('');
}

function bindGlobalSearch() {
  const input = $('#global-search');
  const popover = $('#search-popover');
  let timer;
  let ticket = 0;
  const hide = () => {
    popover.classList.add('is-hidden');
    input.setAttribute('aria-expanded', 'false');
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) {
      hide();
      return;
    }
    timer = setTimeout(async () => {
      const mine = ++ticket;
      try {
        const results = await api.get('/search', { q });
        if (mine !== ticket) return;
        const html = searchResultsHtml(results, 3);
        popover.innerHTML = html
          ? `${html}<a class="search-all" href="#/search?q=${encodeURIComponent(q)}">See all results for “${esc(q)}”</a>`
          : `<p class="search-none">Nothing found for “${esc(q)}”.</p>`;
        popover.classList.remove('is-hidden');
        input.setAttribute('aria-expanded', 'true');
      } catch {
        hide();
      }
    }, 250);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && input.value.trim().length >= 2) {
      hide();
      go(`search?q=${encodeURIComponent(input.value.trim())}`);
    } else if (event.key === 'Escape') {
      hide();
      input.blur();
    } else if (event.key === 'ArrowDown') {
      const first = popover.querySelector('a');
      if (first) {
        event.preventDefault();
        first.focus();
      }
    }
  });
  popover.addEventListener('keydown', (event) => {
    const links = $$('a', popover);
    const index = links.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = links[index + (event.key === 'ArrowDown' ? 1 : -1)];
      (next || input).focus();
    } else if (event.key === 'Escape') {
      hide();
      input.focus();
    }
  });
  popover.addEventListener('click', (event) => {
    if (event.target.closest('a')) {
      hide();
      input.value = '';
    }
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.global-search-wrap')) hide();
  });
}

/* Quick "New" menu ------------------------------------------------------ */

function bindQuickMenu() {
  const button = $('#quick-new');
  const menu = $('#quick-menu');
  const items = () => $$('[data-quick]', menu).filter((el) => !el.classList.contains('no-perm'));
  const close = (focus) => {
    menu.classList.add('is-hidden');
    button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus();
  };
  button.addEventListener('click', () => {
    const open = menu.classList.toggle('is-hidden') === false;
    button.setAttribute('aria-expanded', String(open));
    if (open) items()[0]?.focus();
  });
  menu.addEventListener('keydown', (event) => {
    const list = items();
    const index = list.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      list[(index + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
    } else if (event.key === 'Escape') {
      close(true);
    }
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.quick-wrap')) close(false);
  });
  const refresh = () => window.dispatchEvent(new CustomEvent('portal:changed'));
  menu.addEventListener('click', (event) => {
    const item = event.target.closest('[data-quick]');
    if (!item) return;
    close(false);
    const kind = item.dataset.quick;
    if (kind === 'connection') openConnectionRequestForm(refresh);
    else if (kind === 'visit') openJobForm({ onSaved: refresh });
    else openTicketForm({ kind, onSaved: refresh });
  });
}

/* Bell ----------------------------------------------------------------- */

async function refreshBell() {
  try {
    const bell = await api.get('/notifications/bell');
    const count = $('#notification-count');
    count.textContent = bell.count > 9 ? '9+' : String(bell.count);
    count.classList.toggle('is-hidden', !bell.count);
    $('#notifications-button').setAttribute('aria-label', `Notifications, ${bell.count} new`);
    $('#bell-popover').innerHTML = `<div class="bell-head"><strong>Needs attention</strong><span>${bell.count} item${bell.count === 1 ? '' : 's'}</span></div>${bell.items.length ? bell.items.map((item) => `
      <a class="bell-item tone-${item.severity}" href="#/${item.kind === 'alert' ? 'network' : `tickets?open=${item.id}`}"><i></i><span><strong>${esc(item.title)}</strong><small>${esc(item.meta)} · ${fmt.ago(item.at)}</small></span></a>`).join('') : '<p class="bell-empty">Nothing needs attention right now.</p>'}`;
  } catch {
    /* the bell stays as it was */
  }
}

function bindBell() {
  const button = $('#notifications-button');
  const popover = $('#bell-popover');
  button.addEventListener('click', () => {
    const open = popover.classList.toggle('is-hidden') === false;
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      refreshBell();
      popover.querySelector('a')?.focus();
    }
  });
  popover.addEventListener('click', (event) => {
    if (event.target.closest('a')) popover.classList.add('is-hidden');
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.bell-wrap')) {
      popover.classList.add('is-hidden');
      button.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !popover.classList.contains('is-hidden')) {
      popover.classList.add('is-hidden');
      button.focus();
    }
  });
}

/* Idle sign-out ---------------------------------------------------------- */

function startIdleTimer(minutes) {
  const limit = Math.max(5, Number(minutes) || 15) * 60_000;
  let last = Date.now();
  let warned = false;
  const mark = () => {
    last = Date.now();
    if (warned) {
      warned = false;
      closeDialog();
    }
  };
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((type) => document.addEventListener(type, mark, { passive: true }));
  setInterval(() => {
    const idle = Date.now() - last;
    if (idle >= limit) {
      toast('Signed out after inactivity.', 'warning');
      void signOutPortal();
    } else if (idle >= limit - 60_000 && !warned) {
      warned = true;
      openDialog({
        title: 'Still there?',
        body: '<p>You will be signed out in about a minute because the portal has been idle. Move the mouse or press a key to stay signed in.</p>',
        size: 'sm',
        actions: '<button class="button button-primary" type="button" data-dialog-close>Stay signed in</button>',
      });
    }
  }, 10_000);
}

/* Start -------------------------------------------------------------------- */

function initials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

export function showAdmin() {
  const me = state.me;
  $('#topbar-employee-name').textContent = me.name;
  $('#topbar-role').textContent = roleLabel(me.role);
  $('#topbar-avatar').textContent = initials(me.name);
}

export async function startPortal() {
  buildNav();
  bindGlobalSearch();
  bindBell();
  bindQuickMenu();
  setCustomerSearch(async (q) => (await api.get('/customers', { q, page_size: 8 })).items);
  onUnauthorized(() => toast('Your session has ended. Sign in again.', 'error'));

  state.me = await api.get('/me');
  const profile = await getPortalUser();
  const name = profile?.name && !String(profile.name).includes('@') ? profile.name : profile?.nickname;
  if (name && name !== state.me.name && ['Administrator', 'TCL Administrator'].includes(state.me.name)) {
    try {
      state.me = await api.put('/me', { name: String(name).slice(0, 120), email: profile.email || null });
    } catch {
      /* keep the stored name */
    }
  }
  showAdmin();
  await loadLookups();
  applyPermissions();
  prefetch([
    ['/dashboard'], ['/devices', { page_size: 100 }],
    ['/customers', { page: 1, page_size: 20, sort: '-created_at' }],
    ['/tickets', { page: 1, page_size: 20, sort: '-created_at' }],
    ...['open', 'in_progress', 'resolved', ''].map((status) => ['/tickets', { status, page_size: 1 }]),
    ['/jobs', { page: 1, page_size: 20, sort: '-scheduled_for' }],
    ['/invoices', { page: 1, page_size: 20, sort: '-issue_date' }],
    ['/packages', { page_size: 100, sort: 'price' }],
  ]);
  window.addEventListener('hashchange', route);
  window.addEventListener('portal:changed', () => {
    clearReadCache();
    route();
  });
  await route();
  refreshBell();
  setInterval(refreshBell, 60_000);
  startIdleTimer(state.lookups.settings.idle_timeout_minutes);

  document.addEventListener('keydown', (event) => {
    const typing = event.target.closest('input, textarea, select, [contenteditable="true"]');
    if (event.key === '/' && !typing && !$('#app-dialog').open) {
      event.preventDefault();
      $('#global-search').focus();
    }
  });
  $('#mobile-menu').addEventListener('click', () => {
    $('#sidebar').classList.add('mobile-open');
    $('#sidebar-backdrop').classList.add('visible');
    $('#mobile-menu').setAttribute('aria-expanded', 'true');
    $('#side-nav a')?.focus();
  });
  $('#sidebar-backdrop').addEventListener('click', closeMobileNav);
  $('#profile-menu-button').addEventListener('click', () => {
    const menu = $('#profile-menu');
    menu.classList.toggle('is-hidden');
    $('#profile-menu-button').setAttribute('aria-expanded', String(!menu.classList.contains('is-hidden')));
  });
  $$('[data-go-profile]').forEach((button) => button.addEventListener('click', () => go('profile')));
  $$('[data-go-password]').forEach((button) => button.addEventListener('click', () => {
    go('profile');
    setTimeout(() => $('#password-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
  }));
  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-dialog-close]')) closeDialog();
    if (!event.target.closest('#profile-menu') && !event.target.closest('#profile-menu-button')) {
      $('#profile-menu').classList.add('is-hidden');
      $('#profile-menu-button').setAttribute('aria-expanded', 'false');
    }
  });
  $('#app-dialog').addEventListener('click', (event) => {
    if (event.target === $('#app-dialog')) closeDialog();
  });
}
