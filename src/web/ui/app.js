import { storeClient, reconnectMessage } from './client.js';
import { createGraph, ageStage, stageName, ageText, dayNumber, todayNumber, dayLabel } from './graph.js';

const $ = id => document.getElementById(id);
const TYPES = ['decision', 'pitfall', 'pattern', 'bug', 'workaround', 'context'];
const STATUSES = [['', 'All'], ['active', 'Active'], ['contradicted', 'Contradicted'], ['superseded', 'Superseded'], ['retracted', 'Retracted']];
const TITLES = { projects: 'Projects', findings: 'Findings', tasks: 'Tasks', graph: 'Graph' };

// The token arrives in the fragment once; keep it out of the address bar and history.
const token = new URLSearchParams(location.hash.slice(1)).get('t');
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

const stream = new AbortController();
let locked = false;
const api = storeClient(token, () => {
  if (locked) return;
  locked = true;
  stream.abort();
  showLocked();
});

const state = {
  view: 'projects',
  projects: [],
  loaded: { projects: false, findings: false, tasks: false, graph: false },
  filters: { project: '', type: '', status: '', q: '', history: false },
  editing: null,
  focus: null,
  newType: '',
  graph: null,
  revision: 0,
};

// ---------- small DOM helpers ----------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && typeof value !== 'string') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) if (child !== undefined && child !== null && child !== false) node.append(child);
  return node;
}

function glyph(type, extra = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', ('glyph ' + extra).trim());
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#g-' + (type || 'none'));
  svg.append(use);
  return svg;
}

function icon(name, extra = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', ('icon ' + extra).trim());
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

const enc = encodeURIComponent;
const query = params => new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
const plural = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many);

function setOptions(select, pairs, first) {
  const old = select.value;
  const items = first === undefined ? pairs : [['', first], ...pairs];
  select.replaceChildren(...items.map(([value, text]) => new Option(text, value)));
  if (items.some(([value]) => value === old)) select.value = old;
}

// ---------- dates ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseDay(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}

function relative(day) {
  const date = parseDay(day);
  if (!date) return '';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((today - date) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return days + 'd ago';
  if (days < 35) return Math.floor(days / 7) + 'w ago';
  const label = MONTHS[date.getMonth()] + ' ' + date.getDate();
  return date.getFullYear() === today.getFullYear() ? label : label + ', ' + date.getFullYear();
}

function fullDate(day) {
  const date = parseDay(day);
  return date ? date.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) : '';
}

function timeEl(day) {
  return el('time', { datetime: day, title: fullDate(day), text: relative(day) });
}

const daysOld = day => { const d = dayNumber(day); return d === null ? 0 : Math.max(0, todayNumber() - d); };

// Copper when new, verdigris once settled; the stage is also written out beside the dot.
function ageEl(day) {
  const days = daysOld(day);
  const stage = ageStage(days);
  const words = stageName(stage) + ', ' + ageText(days);
  return el('span', { class: 'age age-' + stage, title: words },
    el('span', { class: 'age-dot', 'aria-hidden': 'true' }),
    el('span', { class: 'age-label', text: stageName(stage) }),
    el('span', { class: 'sr-only', text: ageText(days) }));
}

// ---------- feedback ----------

function toast(text, kind = 'ok') {
  const node = el('div', { class: 'toast' + (kind === 'error' ? ' error' : ''), role: kind === 'error' ? 'alert' : 'status' },
    icon(kind === 'error' ? 'alert' : 'check'), el('span', { text }));
  $('toasts').append(node);
  setTimeout(() => {
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 220);
  }, kind === 'error' ? 5000 : 2600);
}

function banner(text) {
  $('banner-text').textContent = text || '';
  $('banner').hidden = !text;
}

// Wraps an async handler: errors become a toast instead of an unhandled rejection.
function guard(fn, { quiet = false } = {}) {
  return async (...args) => {
    try { return await fn(...args); }
    catch (err) { if (!locked && !quiet) toast(err.message, 'error'); }
  };
}

function emptyState(iconName, title, text, action) {
  return el('div', { class: 'empty' },
    iconName === 'mark' ? el('div', { class: 'empty-art' }, icon('mark')) : el('div', { class: 'empty-icon' }, icon(iconName)),
    el('p', { class: 'empty-title', text: title }),
    text && el('p', { class: 'empty-text', text }),
    action);
}

function showLocked() {
  for (const section of document.querySelectorAll('.view')) section.hidden = true;
  for (const id of ['banner', 'new-finding', 'fit']) $(id).hidden = true;
  for (const c of document.querySelectorAll('.count')) c.textContent = '';
  for (const b of document.querySelectorAll('.nav-item')) b.hidden = true;
  $('live').classList.remove('on');
  $('title').textContent = 'Not connected';
  $('subtitle').textContent = '';
  document.body.classList.add('ready');
  const box = el('div', { class: 'content', id: 'locked' },
    Object.assign(emptyState('lock', 'This page is not connected to a store', reconnectMessage), { className: 'empty locked' }));
  $('locked')?.remove();
  document.querySelector('.main').append(box);
}

// ---------- skeletons ----------

function skeletonRows(n = 6) {
  return Array.from({ length: n }, (_, i) => el('div', { class: 'row', 'aria-hidden': 'true' },
    el('div', { class: 'row-type' }, el('div', { class: 'skeleton sk-badge' })),
    el('div', { class: 'row-body' },
      el('div', { class: 'skeleton sk-line ' + (i % 2 ? 'sk-mid' : '') }),
      el('div', { class: 'skeleton sk-line sk-short' })),
    el('div')));
}

function skeletonCards(n = 6) {
  return Array.from({ length: n }, () => el('div', { class: 'skeleton sk-card', 'aria-hidden': 'true' }));
}

// ---------- navigation ----------

const views = ['projects', 'findings', 'tasks', 'graph'];

function navigate(next, { refreshNow = true } = {}) {
  if (locked) return;
  closeMenu();
  state.view = next;
  state.editing = null;
  $('title').textContent = TITLES[next];
  for (const v of views) $('view-' + v).hidden = v !== next;
  for (const b of document.querySelectorAll('.nav-item')) {
    if (b.dataset.view === next) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  $('new-finding').hidden = !(next === 'projects' || next === 'findings');
  $('fit').hidden = next !== 'graph';
  updateSubtitle();
  if (refreshNow) return refresh();
}

function updateSubtitle() {
  const p = state.projects;
  let text = '';
  if (state.view === 'projects' && state.loaded.projects) text = plural(p.length, 'project');
  if (state.view === 'tasks' && state.loaded.projects) text = plural(p.reduce((n, x) => n + x.openTasks, 0), 'open task');
  $('subtitle').textContent = text;
}

function openProject(name, findingId) {
  state.filters = { project: name, type: '', status: '', q: '', history: Boolean(findingId) };
  state.focus = findingId || null;
  syncFilterControls();
  return navigate('findings');
}

// ---------- data ----------

async function loadProjects() {
  const projects = await api.json('projects');
  state.projects = projects;
  state.loaded.projects = true;
  const names = projects.map(p => p.name);
  $('count-projects').textContent = projects.length ? String(projects.length) : '';
  const findings = projects.reduce((n, p) => n + p.findings, 0);
  const open = projects.reduce((n, p) => n + p.openTasks, 0);
  $('count-findings').textContent = findings ? String(findings) : '';
  $('count-tasks').textContent = open ? String(open) : '';
  setOptions($('fp'), names.map(n => [n, n]), 'All projects');
  setOptions($('gp'), names.map(n => [n, n]), 'All projects');
  const taskProject = $('add-task').elements.namedItem('project');
  setOptions(taskProject, names.map(n => [n, n]));
  if (!taskProject.value && names.length) taskProject.value = names[0];
  $('project-list').replaceChildren(...names.map(n => el('option', { value: n })));
  updateSubtitle();
  return projects;
}

async function refresh() {
  if (locked) return;
  const ticket = ++state.revision;
  const view = state.view;
  if (!state.loaded[view]) renderLoading(view);
  try {
    await loadProjects();
    if (ticket !== state.revision) return;
    if (view === 'projects') await renderProjects(ticket);
    else if (view === 'findings') await renderFindings(ticket);
    else if (view === 'tasks') await renderTasks(ticket);
    else if (view === 'graph') await renderGraph(ticket);
    state.loaded[view] = true;
    banner('');
  } catch (err) {
    if (locked || ticket !== state.revision) return;
    banner(err.message || 'Could not load data from the store.');
  } finally {
    document.body.classList.add('ready');
  }
}

function renderLoading(view) {
  if (view === 'projects') $('projects').replaceChildren(...skeletonCards());
  if (view === 'findings') { $('findings-empty').replaceChildren(); $('findings').replaceChildren(...skeletonRows()); $('findings-meta').textContent = ''; }
  if (view === 'tasks') $('tasks').replaceChildren(el('div', { class: 'list' }, ...skeletonRows(4)));
}

// ---------- projects ----------

// Summaries created by default are just "# name"; show real prose only.
function summaryText(p) {
  const prose = (p.summary || '').split('\n').filter(line => !/^\s*#/.test(line)).join(' ').replace(/\s+/g, ' ').trim();
  if (!prose || prose.toLowerCase() === p.name.toLowerCase()) return '';
  return prose;
}

async function renderProjects(ticket) {
  const projects = state.projects;
  // Last activity: newest finding or task date per project.
  const [findings, tasks] = await Promise.all([
    projects.length ? api.json('findings?' + query({ history: '1', limit: '5000' })) : [],
    projects.length ? api.json('tasks') : [],
  ]);
  if (ticket !== state.revision) return;
  const last = new Map();
  for (const item of [...findings, ...tasks]) {
    if ((last.get(item.project) || '') < item.created) last.set(item.project, item.created);
  }
  const stages = new Map();
  for (const f of findings) {
    if (f.status === 'superseded' || f.status === 'retracted') continue;
    if (!stages.has(f.project)) stages.set(f.project, [0, 0, 0, 0, 0]);
    stages.get(f.project)[ageStage(daysOld(f.created))]++;
  }
  if (!projects.length) {
    $('projects').replaceChildren(emptyState('mark', 'Nothing has oxidised yet',
      'Projects appear here once a finding or task is recorded. New knowledge starts out copper and settles to verdigris as it ages.',
      el('button', { class: 'btn btn-primary', type: 'button', onclick: () => openNewFinding() }, icon('plus'), el('span', { text: 'New finding' }))));
    return;
  }
  $('projects').replaceChildren(...projects.map(p => projectCard(p, last.get(p.name), stages.get(p.name) || [0, 0, 0, 0, 0])));
}

// A small cross-section: one ring per age stage present, newest outermost.
function ringsMark(counts) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'card-rings');
  svg.setAttribute('viewBox', '0 0 28 28');
  svg.setAttribute('aria-hidden', 'true');
  const present = counts.map((n, i) => [n, i]).filter(([n]) => n).map(([, i]) => i);
  const rings = present.length ? present : [4];
  rings.forEach((stage, j) => {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', '14'); c.setAttribute('cy', '14');
    c.setAttribute('r', String(13 - j * (10 / rings.length)));
    c.setAttribute('class', 'ring age-' + stage);
    svg.append(c);
  });
  const core = document.createElementNS(ns, 'circle');
  core.setAttribute('cx', '14'); core.setAttribute('cy', '14'); core.setAttribute('r', '2.2');
  core.setAttribute('class', 'ring-core');
  svg.append(core);
  return svg;
}

function ageStrip(counts) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const parts = counts.map((n, i) => [n, i]).filter(([n]) => n);
  const label = parts.map(([n, i]) => n + ' ' + stageName(i).toLowerCase()).join(', ');
  return el('div', { class: 'age-strip', role: 'img', 'aria-label': 'Finding ages: ' + label, title: label },
    ...parts.map(([n, i]) => el('span', { class: 'age-' + i + ' w-' + Math.max(5, Math.round((n / total) * 20) * 5) })));
}

function projectCard(p, lastDay, counts) {
  const total = p.openTasks + p.doneTasks;
  const pct = total ? Math.round((p.doneTasks / total) * 20) * 5 : 0;
  const summary = summaryText(p);
  const link = el('a', { href: '#', text: p.name, onclick: e => { e.preventDefault(); guard(() => openProject(p.name))(); } });
  return el('article', { class: 'card' },
    el('div', { class: 'card-head' },
      ringsMark(counts),
      el('h2', { class: 'card-title' }, link),
      icon('chevron', 'card-chevron')),
    summary && el('p', { class: 'card-summary', text: summary }),
    el('div', { class: 'stats' },
      stat(p.findings, 'Findings'), stat(counts[0], 'Fresh', counts[0] ? 'stat-new' : ''), stat(p.openTasks, 'Open tasks')),
    ageStrip(counts),
    total ? el('div', { class: 'progress' },
      el('div', { class: 'progress-bar', role: 'progressbar', 'aria-label': 'Tasks done', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(p.doneTasks) },
        el('div', { class: 'progress-fill w-' + pct }))) : null,
    el('div', { class: 'card-foot' },
      el('span', { text: total ? p.doneTasks + ' of ' + plural(total, 'task') + ' done' : 'No tasks' }),
      lastDay ? el('span', {}, 'Updated ', timeEl(lastDay)) : el('span', { text: 'No activity' })));
}

function stat(value, label, extra = '') {
  return el('div', { class: ('stat ' + extra).trim() }, el('span', { class: 'stat-value', text: String(value) }), el('span', { class: 'stat-label', text: label }));
}

// ---------- findings ----------

function buildFilterControls() {
  const chips = $('type-chips');
  chips.replaceChildren(...[['', 'All types'], ...TYPES.map(t => [t, t])].map(([value, label]) =>
    el('button', { type: 'button', class: 'chip' + (value ? ' t-' + value : ''), role: 'radio', 'data-value': value,
      onclick: () => setFilter('type', value) }, value && glyph(value), el('span', { text: label }))));
  $('status-seg').replaceChildren(...STATUSES.map(([value, label]) =>
    el('button', { type: 'button', role: 'radio', 'data-value': value, text: label, onclick: () => setFilter('status', value) })));
  radioKeys(chips);
  radioKeys($('status-seg'));
}

// Arrow keys move between options in a radio group, like native radios.
function radioKeys(group) {
  group.addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const items = [...group.querySelectorAll('[role="radio"]')];
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const next = items[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? items.length - 1 : 1)) % items.length];
    next.focus();
    next.click();
  });
}

function syncFilterControls() {
  const f = state.filters;
  $('fp').value = f.project;
  $('query').value = f.q;
  $('history').checked = f.history;
  for (const group of [$('type-chips'), $('status-seg')]) {
    const current = group === $('status-seg') ? f.status : f.type;
    for (const b of group.querySelectorAll('[role="radio"]')) {
      const on = b.dataset.value === current;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
  }
  $('filters-dot').hidden = !(f.type || f.status || f.history);
}

function setFilter(key, value) {
  state.filters[key] = value;
  state.editing = null;
  syncFilterControls();
  return guard(refresh)();
}

async function renderFindings(ticket) {
  const f = state.filters;
  const rows = await api.json('findings?' + query({
    project: f.project, type: f.type, status: f.status, q: f.q.trim(), history: f.history ? '1' : '', limit: '2000',
  }));
  if (ticket !== state.revision || state.editing) return;
  const filtered = f.project || f.type || f.status || f.q.trim();
  $('findings-meta').textContent = rows.length
    ? (f.q.trim() ? plural(rows.length, 'result') + ' for “' + f.q.trim() + '”' : plural(rows.length, 'finding'))
    : '';
  if (!rows.length) {
    const any = state.projects.some(p => p.findings > 0);
    $('findings').replaceChildren();
    $('findings-empty').replaceChildren(filtered || any
      ? emptyState('search', 'No findings match', 'Try a different search, or clear the filters.',
        el('button', { class: 'btn', type: 'button', onclick: () => { state.filters = { project: '', type: '', status: '', q: '', history: false }; syncFilterControls(); guard(refresh)(); } }, el('span', { text: 'Clear filters' })))
      : emptyState('mark', 'No findings yet', 'Findings are the decisions, pitfalls and patterns worth remembering. Each starts out copper and settles to verdigris over a year.',
        el('button', { class: 'btn btn-primary', type: 'button', onclick: () => openNewFinding() }, icon('plus'), el('span', { text: 'New finding' }))));
    return;
  }
  $('findings-empty').replaceChildren();
  $('findings').replaceChildren(...rows.map(findingRow));
  if (state.focus) {
    const row = $('findings').querySelector('[data-id="' + CSS.escape(state.focus) + '"]');
    if (row) { row.classList.add('focused'); row.tabIndex = -1; row.focus(); row.scrollIntoView({ block: 'center' }); }
    state.focus = null;
  }
}

function typeBadge(type) {
  return el('span', { class: 'badge t-' + (type || 'none') }, glyph(type), el('span', { text: type || 'untyped' }));
}

function statusBadge(status) {
  return status && status !== 'active' ? el('span', { class: 'badge plain s-' + status, text: status }) : null;
}

function findingRow(f) {
  const dim = f.status === 'superseded' || f.status === 'retracted';
  const row = el('div', { class: 'row' + (dim ? ' dim' : '') + (f.status === 'retracted' ? ' retracted' : ''), role: 'listitem', 'data-id': f.id });
  const note = f.status === 'superseded' && f.supersededBy
    ? el('p', { class: 'row-note' }, el('b', { text: 'Superseded by ' }), idButton(f.supersededBy))
    : f.reason ? el('p', { class: 'row-note' }, el('b', { text: f.status === 'contradicted' ? 'Conflict: ' : 'Reason: ' }), el('span', { text: f.reason })) : null;
  const more = el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Actions for this finding', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
    onclick: e => openMenu(e.currentTarget, f, row) }, icon('more'));
  row.append(
    el('div', { class: 'row-type' }, typeBadge(f.type)),
    el('div', { class: 'row-body' },
      el('p', { class: 'row-text', text: f.text }),
      note,
      el('div', { class: 'row-meta' },
        el('button', { type: 'button', class: 'tag', text: f.project, title: 'Show only ' + f.project, onclick: () => setFilter('project', f.project) }),
        ageEl(f.created),
        timeEl(f.created),
        statusBadge(f.status),
        idButton(f.id))),
    el('div', { class: 'row-actions' }, more));
  return row;
}

function idButton(id) {
  return el('button', { type: 'button', class: 'id', text: id, title: 'Copy id', 'aria-label': 'Copy id ' + id, onclick: () => copy(id) });
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied ' + text);
  } catch {
    toast('Copy failed: select the id and copy it by hand', 'error');
  }
}

function startEdit(row, f) {
  closeMenu();
  state.editing = f.id;
  const text = el('textarea', { class: 'input', rows: 3, maxLength: 8000, required: true, 'aria-label': 'Finding text' });
  text.value = f.text;
  const type = el('select', { class: 'select', 'aria-label': 'Type' });
  setOptions(type, TYPES.map(t => [t, t]), 'Untyped');
  type.value = f.type || '';
  const cancel = () => { state.editing = null; guard(refresh)(); };
  const save = guard(async () => {
    const value = text.value.trim();
    if (!value) { text.focus(); return; }
    await api.json('findings/' + enc(f.project) + '/' + enc(f.id), 'PATCH', { text: value, type: type.value || null });
    state.editing = null;
    toast('Finding updated');
    await refresh();
  });
  const form = el('form', { class: 'edit', onsubmit: e => { e.preventDefault(); save(); } },
    text,
    el('div', { class: 'edit-bar' }, type, el('span', { class: 'spacer' }),
      el('button', { type: 'button', class: 'btn', text: 'Cancel', onclick: cancel }),
      el('button', { class: 'btn btn-primary', text: 'Save' })));
  form.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
  });
  row.replaceChildren(el('div', { class: 'row-type' }, typeBadge(f.type)), form);
  text.focus();
  text.setSelectionRange(text.value.length, text.value.length);
}

// ---------- action menu ----------

let menuOwner = null;

function openMenu(button, f, row) {
  if (menuOwner === button) { closeMenu(); return; }
  closeMenu();
  menuOwner = button;
  button.setAttribute('aria-expanded', 'true');
  const item = (label, run, cls) => el('button', { type: 'button', role: 'menuitem', class: cls, text: label, tabindex: '-1',
    onclick: () => { closeMenu(); run(); } });
  const menu = $('menu');
  menu.replaceChildren(
    item('Edit', () => startEdit(row, f)),
    item('Copy id', () => copy(f.id)),
    el('hr'),
    item('Supersede…', () => lifecycle('Supersede', f)),
    item('Mark contradiction…', () => lifecycle('Contradict', f)),
    item('Retract…', () => lifecycle('Retract', f), 'danger'));
  menu.hidden = false;
  const r = button.getBoundingClientRect();
  const w = menu.offsetWidth, h = menu.offsetHeight;
  menu.style.setProperty('left', Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + 'px');
  menu.style.setProperty('top', (r.bottom + h + 8 > innerHeight ? r.top - h - 4 : r.bottom + 4) + 'px');
  menu.querySelector('button').focus();
}

function closeMenu() {
  if (!menuOwner) return;
  $('menu').hidden = true;
  menuOwner.setAttribute('aria-expanded', 'false');
  const owner = menuOwner;
  menuOwner = null;
  if ($('menu').contains(document.activeElement)) owner.focus();
}

$('menu').addEventListener('keydown', e => {
  const items = [...$('menu').querySelectorAll('[role="menuitem"]')];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
  else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
  else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(); }
});
document.addEventListener('pointerdown', e => {
  if (menuOwner && !$('menu').contains(e.target) && !menuOwner.contains(e.target)) closeMenu();
});
addEventListener('resize', closeMenu);
addEventListener('scroll', closeMenu, true);

// ---------- lifecycle dialog ----------

let pending = null;
const ACTIONS = {
  Supersede: { title: 'Supersede finding', related: 'Replaced by', reason: false, button: 'Supersede', done: 'Finding superseded' },
  Contradict: { title: 'Mark contradiction', related: 'Conflicts with', reason: true, button: 'Mark contradiction', done: 'Contradiction recorded' },
  Retract: { title: 'Retract finding', related: null, reason: true, button: 'Retract', done: 'Finding retracted' },
};

async function lifecycle(action, f) {
  const spec = ACTIONS[action];
  if (spec.related) {
    const others = await api.json('findings?' + query({ project: f.project, history: '1', limit: '2000' }));
    setOptions($('related'), others.filter(o => o.id !== f.id).map(o => [o.id, o.text.slice(0, 90) + (o.text.length > 90 ? '…' : '') + '  ·  ' + o.id]), 'Choose a finding');
  }
  $('related-label').hidden = !spec.related;
  $('related-caption').textContent = spec.related || '';
  $('related').required = Boolean(spec.related);
  $('reason-label').hidden = !spec.reason;
  $('reason').required = spec.reason;
  $('reason').value = '';
  $('action-error').hidden = true;
  $('action-title').textContent = spec.title;
  $('action-text').textContent = f.text;
  $('apply-action').textContent = spec.button;
  $('apply-action').className = 'btn ' + (action === 'Retract' ? 'btn-danger' : 'btn-primary');
  pending = { action, f };
  $('action').showModal();
  (spec.related ? $('related') : $('reason')).focus();
}

$('action-form').addEventListener('submit', guard(async e => {
  e.preventDefault();
  const { action, f } = pending;
  const id = $('related').value;
  const reason = $('reason').value.trim();
  const body = action === 'Supersede' ? { byId: id } : action === 'Retract' ? { reason } : { otherId: id, reason };
  try {
    await api.json('findings/' + enc(f.project) + '/' + enc(f.id) + '/' + action.toLowerCase(), 'POST', body);
  } catch (err) {
    $('action-error').textContent = err.message;
    $('action-error').hidden = false;
    return;
  }
  $('action').close();
  toast(ACTIONS[action].done);
  await refresh();
}));
for (const id of ['cancel-action', 'action-close']) $(id).addEventListener('click', () => $('action').close());

// ---------- new finding dialog ----------

function buildNewTypeChips() {
  const group = $('new-type');
  group.replaceChildren(...[['', 'Untyped'], ...TYPES.map(t => [t, t])].map(([value, label]) =>
    el('button', { type: 'button', class: 'chip' + (value ? ' t-' + value : ''), role: 'radio', 'data-value': value,
      onclick: () => { state.newType = value; syncNewType(); } }, value && glyph(value), el('span', { text: label }))));
  radioKeys(group);
}

function syncNewType() {
  for (const b of $('new-type').querySelectorAll('[role="radio"]')) {
    const on = b.dataset.value === state.newType;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  }
}

function openNewFinding() {
  if (locked) return;
  const form = $('add-finding');
  form.reset();
  state.newType = '';
  syncNewType();
  form.elements.namedItem('project').value = state.filters.project || (state.projects.length === 1 ? state.projects[0].name : '');
  $('new-count').textContent = '0 / 8000';
  $('finding-dialog').showModal();
  (form.elements.namedItem('project').value ? form.elements.namedItem('text') : form.elements.namedItem('project')).focus();
}

$('add-finding').elements.namedItem('text').addEventListener('input', e => {
  $('new-count').textContent = e.target.value.length + ' / 8000';
});
$('add-finding').addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('add-finding').requestSubmit(); }
});
$('add-finding').addEventListener('submit', guard(async e => {
  e.preventDefault();
  const form = $('add-finding');
  const project = form.elements.namedItem('project').value.trim();
  const text = form.elements.namedItem('text').value.trim();
  if (!project || !text) return;
  const body = { project, text };
  if (state.newType) body.type = state.newType;
  $('finding-submit').disabled = true;
  try {
    await api.json('findings', 'POST', body);
  } finally {
    $('finding-submit').disabled = false;
  }
  $('finding-dialog').close();
  toast('Finding added to ' + project);
  if (state.view === 'projects') await refresh();
  else { state.filters.project = state.filters.project && state.filters.project !== project ? project : state.filters.project; syncFilterControls(); await refresh(); }
}));
for (const id of ['finding-cancel', 'finding-close']) $(id).addEventListener('click', () => $('finding-dialog').close());
$('new-finding').addEventListener('click', openNewFinding);

// ---------- tasks ----------

async function renderTasks(ticket) {
  const tasks = await api.json('tasks');
  if (ticket !== state.revision) return;
  if (!tasks.length) {
    $('tasks').replaceChildren(emptyState('tasks', 'Nothing to do',
      state.projects.length ? 'Add a task above. It stays here until you tick it off.' : 'Tasks belong to a project. Record a finding first to create one.'));
    return;
  }
  const groups = new Map();
  for (const t of tasks) {
    if (!groups.has(t.project)) groups.set(t.project, []);
    groups.get(t.project).push(t);
  }
  const names = [...groups.keys()].sort((a, b) => {
    const openA = groups.get(a).some(t => !t.done), openB = groups.get(b).some(t => !t.done);
    return openA === openB ? a.localeCompare(b) : openA ? -1 : 1;
  });
  $('tasks').replaceChildren(...names.map(name => taskGroup(name, groups.get(name))));
}

function taskGroup(name, tasks) {
  const open = tasks.filter(t => !t.done).sort((a, b) => b.created.localeCompare(a.created));
  const done = tasks.filter(t => t.done);
  return el('section', { class: 'group', 'aria-label': name },
    el('div', { class: 'group-head' },
      el('h2', { class: 'group-title', text: name }),
      el('span', { class: 'group-count', text: open.length ? plural(open.length, 'open task') : 'All done' })),
    open.length ? el('div', { class: 'list', role: 'list' }, ...open.map(taskRow)) : null,
    done.length ? el('details', { class: 'completed' },
      el('summary', {}, icon('chevron'), el('span', { text: 'Completed (' + done.length + ')' })),
      el('div', { class: 'list', role: 'list' }, ...done.map(taskRow))) : null);
}

function taskRow(t) {
  const box = el('input', { type: 'checkbox', checked: t.done, disabled: t.done, 'aria-label': (t.done ? 'Done: ' : 'Mark done: ') + t.text });
  box.addEventListener('change', guard(async () => {
    box.disabled = true;
    try {
      await api.json('tasks/' + enc(t.project) + '/' + enc(t.id) + '/done', 'POST', {});
    } catch (err) {
      box.checked = false;
      box.disabled = false;
      throw err;
    }
    toast('Task completed');
    await refresh();
  }));
  return el('div', { class: 'task' + (t.done ? ' done' : ''), role: 'listitem' },
    el('span', { class: 'check' }, box, icon('check')),
    el('span', { class: 'task-text', text: t.text }),
    el('span', { class: 'task-date' }, timeEl(t.created)));
}

$('add-task').addEventListener('submit', guard(async e => {
  e.preventDefault();
  const form = $('add-task');
  const text = form.elements.namedItem('text').value.trim();
  const project = form.elements.namedItem('project').value;
  if (!text || !project) return;
  await api.json('tasks', 'POST', { project, text });
  form.elements.namedItem('text').value = '';
  toast('Task added to ' + project);
  await refresh();
}));

// ---------- graph ----------

const graph = createGraph($('canvas'), { tip: $('tip'), onSelect: inspectNode, onOpen: openNode });
let createdById = new Map();
$('swatches').replaceChildren(...[...TYPES, ''].map(t => el('li', {}, glyph(t), el('span', { text: t || 'untyped' }))));

function nodeAgeClass(node) {
  const days = graph.ageOf(node);
  return days === null ? '' : 'age-' + ageStage(days);
}

function describe(node) {
  const days = graph.ageOf(node);
  if (node.kind === 'project') return 'Project ' + node.label + ', ' + plural(node.count ?? 0, 'finding') + ', ' + plural(graph.neighbours(node).length, 'connection') + '.';
  if (node.kind === 'term') return 'Shared term ' + node.label + ', used by ' + plural(graph.neighbours(node).length, 'finding') + '.';
  return (node.type || 'Untyped') + ' finding in ' + node.project + (days === null ? '' : ', ' + ageText(days)) +
    (node.status && node.status !== 'active' ? ', ' + node.status : '') + ': ' + node.label;
}

function inspectNode(node) {
  $('node-open').hidden = !node;
  for (const b of $('node-list').querySelectorAll('[aria-current]')) b.removeAttribute('aria-current');
  if (!node) {
    $('node-detail').replaceChildren(el('p', { class: 'node-empty', text: 'Hover or click a node. With the graph focused, arrow keys walk between neighbours and Enter opens.' }));
    $('graph-live').textContent = '';
    return;
  }
  $('node-list').querySelector('[data-id="' + CSS.escape(node.id) + '"]')?.setAttribute('aria-current', 'true');
  const days = graph.ageOf(node);
  const meta = el('div', { class: 'row-meta' });
  if (node.kind === 'finding') {
    meta.append(typeBadge(node.type));
    const status = statusBadge(node.status);
    if (status) meta.append(status);
    meta.append(el('span', { class: 'tag', text: node.project }));
  } else {
    meta.append(el('span', { class: 'tag', text: node.kind === 'term' ? 'shared term' : 'project' }));
  }
  const detail = [meta, el('p', { class: 'node-text', text: node.label })];
  const facts = [];
  if (node.kind === 'finding' && days !== null) facts.push(stageName(ageStage(days)) + ', ' + ageText(days));
  if (node.kind === 'project') facts.push(plural(node.count ?? 0, 'finding'));
  if (node.kind === 'term') facts.push('Links ' + plural(graph.neighbours(node).length, 'finding'));
  if (node.kind !== 'term') facts.push(plural(graph.neighbours(node).length, 'connection'));
  detail.push(el('p', { class: 'node-empty', text: facts.join(' · ') }));
  $('node-detail').replaceChildren(...detail);
  $('node-open').textContent = node.kind === 'project' ? 'Open project' : node.kind === 'term' ? 'Find in graph' : 'Open finding';
  $('graph-live').textContent = describe(node);
}

function openNode(node) {
  if (!node) return;
  if (node.kind === 'project') return guard(() => openProject(node.project || node.label))();
  if (node.kind === 'finding') return guard(() => openProject(node.project, node.id))();
  $('graph-search').value = node.label;
  runGraphSearch();
}

$('node-open').addEventListener('click', () => openNode(graph.selected()));

async function renderGraph(ticket) {
  const [data, all] = await Promise.all([api.json('graph'), api.json('findings?' + query({ history: '1', limit: '5000' }))]);
  if (ticket !== state.revision) return;
  createdById = new Map(all.map(f => [f.id, f.created]));
  state.graph = data;
  drawGraph();
}

function drawGraph() {
  if (!state.graph) return;
  const nodes = graph.update(state.graph, { project: $('gp').value, terms: $('terms').checked, created: createdById });
  $('plot').querySelector('.plot-empty')?.remove();
  if (!nodes.length) {
    $('plot').append(el('div', { class: 'plot-empty' }, emptyState('mark', 'Nothing to draw yet',
      'Projects, findings and the terms they share appear here as the store grows.')));
  }
  if (!graph.selected()) inspectNode(null);
  syncTimeline();
  if ($('graph-search').value.trim()) runGraphSearch({ fly: false });
  if ($('node-list-panel').open) renderNodeList();
}

function updateGraphInfo() {
  const visible = graph.visibleNodes();
  const b = graph.timeBounds();
  const findings = visible.filter(n => n.kind === 'finding').length;
  $('graph-info').textContent = (b.cursor < b.end ? plural(findings, 'finding') + ' by this date' : plural(visible.length, 'node')) +
    (state.graph?.truncated ? ' · capped at 2,000' : '');
  $('node-list-count').textContent = String(visible.length);
}

// Text alternative: every visible node, grouped under its project.
function renderNodeList() {
  const visible = graph.visibleNodes();
  const item = (n, cls) => el('li', {}, el('button', { type: 'button', class: (cls + ' ' + nodeAgeClass(n)).trim(), 'data-id': n.id,
    onclick: () => graph.select(n.id, { fly: true, zoom: true }) },
    n.kind === 'term' ? icon('graph') : glyph(n.kind === 'project' ? 'context' : n.type),
    el('span', { text: (n.kind === 'term' ? 'Term: ' : '') + n.label })));
  const items = [];
  for (const p of visible.filter(n => n.kind === 'project')) {
    items.push(item(p, 'nl-project'));
    for (const f of visible.filter(n => n.kind === 'finding' && n.project === p.project)) items.push(item(f, ''));
  }
  for (const t of visible.filter(n => n.kind === 'term')) items.push(item(t, ''));
  $('node-list').replaceChildren(...items);
  const current = graph.selected();
  if (current) $('node-list').querySelector('[data-id="' + CSS.escape(current.id) + '"]')?.setAttribute('aria-current', 'true');
}
$('node-list-panel').addEventListener('toggle', () => { if ($('node-list-panel').open) renderNodeList(); });

// ----- search -----

let graphSearchTimer;
function runGraphSearch() {
  const q = $('graph-search').value;
  const r = graph.search(q);
  $('graph-matches').textContent = r.active ? (r.count ? plural(r.count, 'match', 'matches') : 'No match') : '';
}
$('graph-search').addEventListener('input', () => {
  clearTimeout(graphSearchTimer);
  graphSearchTimer = setTimeout(runGraphSearch, 120);
});
$('graph-search').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    clearTimeout(graphSearchTimer);
    runGraphSearch();
    const r = graph.stepMatch(e.shiftKey ? -1 : 1);
    if (r) $('graph-matches').textContent = (r.index + 1) + ' of ' + r.count;
  } else if (e.key === 'Escape' && $('graph-search').value) {
    e.preventDefault();
    $('graph-search').value = '';
    runGraphSearch();
  }
});

// ----- time -----

let playing = 0;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function syncTimeline() {
  const b = graph.timeBounds();
  const range = $('time-range');
  range.max = String(Math.max(0, b.end - b.start));
  range.value = String(b.cursor - b.start);
  range.disabled = b.end === b.start;
  $('time-play').disabled = b.end === b.start;
  const label = b.cursor >= b.end ? 'Today' : dayLabel(b.cursor);
  $('time-label').textContent = label;
  range.setAttribute('aria-valuetext', dayLabel(b.cursor));
  updateGraphInfo();
}

function setCursor(day) {
  graph.setTime(day);
  syncTimeline();
  if ($('node-list-panel').open) renderNodeList();
}

$('time-range').addEventListener('input', () => {
  stopPlaying();
  setCursor(graph.timeBounds().start + Number($('time-range').value));
});

function setPlayIcon(on) {
  $('time-play-icon').setAttribute('href', on ? '#i-pause' : '#i-play');
  $('time-play').setAttribute('aria-label', on ? 'Pause' : 'Play growth over time');
}

function stopPlaying() {
  if (!playing) return;
  cancelAnimationFrame(playing);
  clearTimeout(playing);
  playing = 0;
  setPlayIcon(false);
}

// Replays the store from its first finding to today in about ten seconds. With reduced
// motion it steps a month at a time instead of sweeping.
$('time-play').addEventListener('click', () => {
  if (playing) { stopPlaying(); return; }
  const b = graph.timeBounds();
  if (b.end === b.start) return;
  let day = b.cursor >= b.end ? b.start : b.cursor;
  setCursor(day);
  setPlayIcon(true);
  if (reducedMotion.matches) {
    const step = () => {
      day = Math.min(b.end, day + 30);
      setCursor(day);
      if (day >= b.end) { playing = 0; setPlayIcon(false); return; }
      playing = setTimeout(step, 700);
    };
    playing = setTimeout(step, 700);
    return;
  }
  const perMs = (b.end - b.start) / 10000;
  let last = performance.now();
  const tick = now => {
    day = Math.min(b.end, day + (now - last) * perMs);
    last = now;
    setCursor(day);
    if (day >= b.end) { playing = 0; setPlayIcon(false); return; }
    playing = requestAnimationFrame(tick);
  };
  playing = requestAnimationFrame(tick);
});

$('fit').addEventListener('click', () => graph.fit());
$('zoom-fit').addEventListener('click', () => graph.fit());
$('zoom-in').addEventListener('click', () => graph.zoomBy(1.4));
$('zoom-out').addEventListener('click', () => graph.zoomBy(1 / 1.4));
$('gp').addEventListener('change', () => { graph.select(null); drawGraph(); });
$('terms').addEventListener('change', drawGraph);

// ---------- wiring ----------

for (const b of document.querySelectorAll('.nav-item')) b.addEventListener('click', () => navigate(b.dataset.view));
$('banner-retry').addEventListener('click', () => guard(refresh)());

$('fp').addEventListener('change', () => setFilter('project', $('fp').value));
$('history').addEventListener('change', () => setFilter('history', $('history').checked));
let searchTimer;
$('query').addEventListener('input', () => {
  clearTimeout(searchTimer);
  state.filters.q = $('query').value;
  searchTimer = setTimeout(guard(refresh), 140);
});
$('query').addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('query').value) { e.preventDefault(); $('query').value = ''; setFilter('q', ''); }
});
$('filters-toggle').addEventListener('click', () => {
  const open = $('filter-row').classList.toggle('open');
  $('filters-toggle').setAttribute('aria-expanded', String(open));
});

document.addEventListener('keydown', e => {
  if (locked || e.ctrlKey || e.metaKey || e.altKey) return;
  if (document.querySelector('dialog[open]') || e.target.closest('input, select, textarea, [contenteditable]')) return;
  if (e.key === '/') {
    e.preventDefault();
    const go = state.view === 'findings' ? Promise.resolve() : navigate('findings');
    go.then(() => $('query').focus());
  } else if (e.key === 'n' && (state.view === 'findings' || state.view === 'projects')) {
    e.preventDefault();
    openNewFinding();
  }
});

async function watch() {
  while (!stream.signal.aborted) {
    try {
      $('live').classList.add('on');
      await api.events(stream.signal, guard(refresh, { quiet: true }));
    } catch {
      if (stream.signal.aborted) return;
    }
    $('live').classList.remove('on');
    await new Promise(done => setTimeout(done, 1500));
    if (!stream.signal.aborted) await guard(refresh, { quiet: true })();
  }
}

buildFilterControls();
buildNewTypeChips();
syncFilterControls();
navigate('projects', { refreshNow: false });
guard(async () => { await refresh(); await watch(); }, { quiet: true })();
