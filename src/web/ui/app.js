import { storeClient, reconnectMessage } from './client.js';
import { createGraph, ageStage, stageName, ageText, dayNumber, todayNumber, dayLabel, patina } from './graph.js';

const $ = id => document.getElementById(id);
const TYPES = ['decision', 'pitfall', 'pattern', 'bug', 'workaround', 'context'];
const STATUSES = [['', 'All'], ['active', 'Active'], ['contradicted', 'Contradicted'], ['superseded', 'Superseded'], ['retracted', 'Retracted']];
const TITLES = { projects: 'Projects', findings: 'Findings', tasks: 'Tasks', review: 'Review', graph: 'Graph', settings: 'Store' };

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
  loaded: { projects: false, findings: false, tasks: false, review: false, graph: false, settings: false },
  selected: new Map(),
  rows: [],
  boardProject: '',
  reviewProject: '',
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

// The last undoable change; Ctrl+Z or the toast button runs it once.
let lastUndo = null;

function toast(text, kind = 'ok', { undo } = {}) {
  const node = el('div', { class: 'toast' + (kind === 'error' ? ' error' : ''), role: kind === 'error' ? 'alert' : 'status' },
    icon(kind === 'error' ? 'alert' : 'check'), el('span', { text }));
  const leave = () => { node.classList.add('leaving'); setTimeout(() => node.remove(), 220); };
  if (undo) {
    const run = async () => {
      if (lastUndo === run) lastUndo = null;
      leave();
      try { await undo(); toast('Undone'); } catch (err) { toast(err.message, 'error'); }
      await guard(refresh, { quiet: true })();
    };
    lastUndo = run;
    node.append(el('button', { type: 'button', class: 'toast-action', onclick: run, 'aria-keyshortcuts': 'Control+Z' }, icon('undo'), el('span', { text: 'Undo' })));
  }
  $('toasts').append(node);
  setTimeout(leave, kind === 'error' ? 5000 : undo ? 9000 : 2600);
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

const views = ['projects', 'findings', 'tasks', 'review', 'graph', 'settings'];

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
  $('new-project').hidden = next !== 'projects';
  if (next !== 'findings') clearSelection();
  $('fit').hidden = next !== 'graph';
  updateSubtitle();
  if (refreshNow) return refresh();
}

function updateSubtitle() {
  const p = state.projects;
  let text = '';
  if (state.view === 'projects' && state.loaded.projects) text = plural(p.length, 'project');
  if (state.view === 'tasks' && state.loaded.projects) text = plural(p.reduce((n, x) => n + x.openTasks, 0), 'open task');
  if (state.view === 'review' && state.loaded.projects) text = plural(p.reduce((n, x) => n + x.review, 0), 'item');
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
  const review = projects.reduce((n, p) => n + (p.review || 0), 0);
  $('count-review').textContent = review ? String(review) : '';
  setOptions($('fp'), names.map(n => [n, n]), 'All projects');
  setOptions($('tp'), names.map(n => [n, n]), 'All projects');
  setOptions($('rp'), names.map(n => [n, n]), 'All projects');
  $('tp').value = names.includes(state.boardProject) ? state.boardProject : '';
  $('rp').value = names.includes(state.reviewProject) ? state.reviewProject : '';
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
    else if (view === 'review') await renderReview(ticket);
    else if (view === 'settings') await renderSettings(ticket);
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
  if (view === 'projects') { $('projects').replaceChildren(...skeletonCards()); delete $('projects').dataset.rendered; }
  if (view === 'findings') { $('findings-empty').replaceChildren(); $('findings').replaceChildren(...skeletonRows()); $('findings-meta').textContent = ''; }
  if (view === 'tasks') $('tasks').replaceChildren(el('div', { class: 'list' }, ...skeletonRows(4)));
  if (view === 'review') $('review').replaceChildren(el('div', { class: 'list' }, ...skeletonRows(3)));
  if (view === 'settings') $('store-stats').replaceChildren(...skeletonCards(3));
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
  // A live refresh that changes nothing keeps the cards, so a click or focus on one survives.
  const grid = $('projects');
  const key = JSON.stringify([projects, [...last], [...stages]]);
  if (grid.dataset.rendered === key) return;
  grid.dataset.rendered = key;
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
  const settings = el('button', { type: 'button', class: 'icon-btn card-settings', 'aria-label': 'Settings for ' + p.name,
    title: 'Project settings', onclick: () => openProjectSettings(p.name) }, icon('settings'));
  const review = p.review ? el('button', { type: 'button', class: 'pill pill-copper', text: plural(p.review, 'to review', 'to review'),
    onclick: () => { state.reviewProject = p.name; navigate('review'); } }) : null;
  const pinned = p.pinned ? el('span', { class: 'pill', title: 'Pinned truths never decay' }, icon('pin'), el('span', { text: String(p.pinned) })) : null;
  return el('article', { class: 'card' },
    el('div', { class: 'card-head' },
      ringsMark(counts),
      el('h2', { class: 'card-title' }, link),
      settings),
    summary && el('p', { class: 'card-summary', text: summary }),
    (review || pinned) && el('div', { class: 'card-pills' }, review, pinned),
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
    state.rows = [];
    clearSelection();
    $('findings').replaceChildren();
    $('findings-empty').replaceChildren(filtered || any
      ? emptyState('search', 'No findings match', 'Try a different search, or clear the filters.',
        el('button', { class: 'btn', type: 'button', onclick: () => { state.filters = { project: '', type: '', status: '', q: '', history: false }; syncFilterControls(); guard(refresh)(); } }, el('span', { text: 'Clear filters' })))
      : emptyState('mark', 'No findings yet', 'Findings are the decisions, pitfalls and patterns worth remembering. Each starts out copper and settles to verdigris over a year.',
        el('button', { class: 'btn btn-primary', type: 'button', onclick: () => openNewFinding() }, icon('plus'), el('span', { text: 'New finding' }))));
    return;
  }
  $('findings-empty').replaceChildren();
  state.rows = rows;
  const keys = new Set(rows.map(keyOf));
  for (const k of [...state.selected.keys()]) if (!keys.has(k)) state.selected.delete(k);
  $('findings').replaceChildren(...rows.map(findingRow));
  syncSelection();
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

// "changed since abc1234: a.ts; deleted since abc1234: b.ts"
function staleText(s) {
  const at = ' since ' + s.commit.slice(0, 7) + ': ';
  return [s.changed.length ? 'changed' + at + s.changed.join(', ') : '', s.deleted.length ? 'deleted' + at + s.deleted.join(', ') : ''].filter(Boolean).join('; ');
}

function flagBadges(f) {
  return [
    f.stale ? el('span', { class: 'badge plain stale', title: 'May be out of date: linked files ' + staleText(f.stale), text: 'files changed' }) : null,
    f.pinned ? el('span', { class: 'badge pinned', title: 'Pinned: a truth that never decays' }, icon('pin'), el('span', { text: 'pinned' })) : null,
    f.suggested ? el('span', { class: 'badge plain review', title: 'Suggested by an agent: not searchable until approved in Review', text: 'suggested' })
      : f.review ? el('span', { class: 'badge plain review', title: f.confidence !== undefined ? 'Recorded with confidence ' + f.confidence : 'Flagged for review', text: 'review' }) : null,
  ];
}

const keyOf = f => f.project + '\u0000' + f.id;

function findingRow(f) {
  const dim = f.status === 'superseded' || f.status === 'retracted';
  const row = el('div', { class: 'row' + (dim ? ' dim' : '') + (f.status === 'retracted' ? ' retracted' : ''), role: 'listitem', 'data-id': f.id });
  const note = f.status === 'superseded' && f.supersededBy
    ? el('p', { class: 'row-note' }, el('b', { text: 'Superseded by ' }), idButton(f.supersededBy))
    : f.reason ? el('p', { class: 'row-note' }, el('b', { text: f.status === 'contradicted' ? 'Conflict: ' : 'Reason: ' }), el('span', { text: f.reason })) : null;
  const more = el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Actions for this finding', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
    onclick: e => openMenu(e.currentTarget, f, row) }, icon('more'));
  const pick = el('input', { type: 'checkbox', class: 'row-pick', checked: state.selected.has(keyOf(f)), 'aria-label': 'Select: ' + f.text.slice(0, 80),
    onchange: e => { if (e.target.checked) state.selected.set(keyOf(f), f); else state.selected.delete(keyOf(f)); syncSelection(); } });
  const open = el('button', { type: 'button', class: 'row-text', text: f.text, title: 'Details and history', onclick: () => openDrawer(f.project, f.id) });
  row.append(
    el('div', { class: 'row-type' }, pick, typeBadge(f.type)),
    el('div', { class: 'row-body' },
      open,
      note,
      el('div', { class: 'row-meta' },
        el('button', { type: 'button', class: 'tag', text: f.project, title: 'Show only ' + f.project, onclick: () => setFilter('project', f.project) }),
        ageEl(f.created),
        timeEl(f.created),
        statusBadge(f.status),
        ...flagBadges(f),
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
  const active = f.status === 'active' || f.status === 'contradicted';
  menu.replaceChildren(
    item('Details and history', () => openDrawer(f.project, f.id)),
    item('Edit', () => startEdit(row, f)),
    item(f.pinned ? 'Unpin' : 'Pin as truth', () => guard(() => setPinned([f], !f.pinned))()),
    item('Copy id', () => copy(f.id)),
    el('hr'),
    active ? item('Supersede…', () => lifecycle('Supersede', f)) : null,
    active ? item('Mark contradiction…', () => lifecycle('Contradict', f)) : null,
    f.status !== 'active' ? item('Reinstate', () => guard(() => reinstate(f))()) : null,
    f.status !== 'retracted' ? item('Retract…', () => lifecycle('Retract', f), 'danger') : null,
    item('Remove', () => guard(() => removeFindings([f]))(), 'danger'));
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
  Reject: { title: 'Reject finding', related: null, reason: true, optional: true, button: 'Reject', done: 'Finding rejected' },
  BulkRetract: { title: 'Retract findings', related: null, reason: true, button: 'Retract', done: 'Findings retracted' },
};

async function lifecycle(action, f, opts = {}) {
  const spec = ACTIONS[action];
  if (spec.related) {
    const others = await api.json('findings?' + query({ project: f.project, history: '1', limit: '2000' }));
    setOptions($('related'), others.filter(o => o.id !== f.id).map(o => [o.id, o.text.slice(0, 90) + (o.text.length > 90 ? '…' : '') + '  ·  ' + o.id]), 'Choose a finding');
  }
  $('related-label').hidden = !spec.related;
  $('related-caption').textContent = spec.related || '';
  $('related').required = Boolean(spec.related);
  $('reason-label').hidden = !spec.reason;
  $('reason').required = spec.reason && !spec.optional;
  $('reason').placeholder = spec.optional ? 'Optional' : '';
  $('reason').value = '';
  $('action-error').hidden = true;
  $('action-title').textContent = spec.title;
  $('action-text').textContent = Array.isArray(f) ? plural(f.length, 'finding') + ' selected' : f.text;
  $('apply-action').textContent = spec.button;
  $('apply-action').className = 'btn ' + (action === 'Retract' || action === 'BulkRetract' || action === 'Reject' ? 'btn-danger' : 'btn-primary');
  pending = { action, f, ...opts };
  $('action').showModal();
  (spec.related ? $('related') : $('reason')).focus();
}

$('action-form').addEventListener('submit', guard(async e => {
  e.preventDefault();
  const { action, f } = pending;
  const id = $('related').value;
  if (pending.closeDrawer && $('drawer').open) $('drawer').close();
  const reason = $('reason').value.trim();
  const body = action === 'Supersede' ? { byId: id } : action === 'Retract' ? { reason } : { otherId: id, reason };
  const targets = action === 'BulkRetract' ? f : [f];
  const done = [];
  try {
    for (const t of targets) {
      if (action === 'Reject') await api.json('review/' + enc(t.project) + '/' + enc(t.id), 'POST', { decision: 'reject', reason: reason || undefined });
      else if (action === 'BulkRetract') await api.json('findings/' + enc(t.project) + '/' + enc(t.id) + '/retract', 'POST', { reason });
      else await api.json('findings/' + enc(t.project) + '/' + enc(t.id) + '/' + action.toLowerCase(), 'POST', body);
      done.push(t);
    }
  } catch (err) {
    $('action-error').textContent = err.message;
    $('action-error').hidden = false;
    if (!done.length) return;
  }
  $('action').close();
  const undoable = action === 'Retract' || action === 'BulkRetract' || action === 'Reject';
  toast(action === 'BulkRetract' ? 'Retracted ' + plural(done.length, 'finding') : ACTIONS[action].done,
    'ok', undoable ? { undo: () => Promise.all(done.map(t => api.json('findings/' + enc(t.project) + '/' + enc(t.id) + '/reinstate', 'POST', {}))) } : {});
  if (action === 'BulkRetract') clearSelection();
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
  clearSimilar();
  $('finding-dialog').showModal();
  (form.elements.namedItem('project').value ? form.elements.namedItem('text') : form.elements.namedItem('project')).focus();
}

$('add-finding').elements.namedItem('text').addEventListener('input', e => {
  $('new-count').textContent = e.target.value.length + ' / 8000';
  clearSimilar();
});

function clearSimilar() {
  const note = $('new-similar');
  note.hidden = true;
  note.replaceChildren();
}

// The store refused the finding as reading the same as one already there: show those, and
// let the user add it anyway or record it as the replacement.
function showSimilar(similar, send) {
  const note = $('new-similar');
  note.replaceChildren(
    el('p', { class: 'similar-title', text: similar.length === 1 ? 'A finding that reads the same is already there:' : 'Findings that read the same are already there:' }),
    el('ul', { class: 'similar-list' }, ...similar.map(s => el('li', {}, el('code', { text: s.id }), ' ', el('span', { text: s.text })))),
    el('div', { class: 'similar-actions' },
      el('button', { type: 'button', class: 'btn', text: 'Add anyway', onclick: () => send({ force: true }) }),
      el('button', { type: 'button', class: 'btn', text: 'Replace ' + similar[0].id, title: 'Add this finding and mark ' + similar[0].id + ' as superseded by it', onclick: () => send({ supersedes: similar[0].id }) })));
  note.hidden = false;
  note.querySelector('button').focus();
}
$('add-finding').addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('add-finding').requestSubmit(); }
});
$('add-finding').addEventListener('submit', e => { e.preventDefault(); addNewFinding({}); });

const addNewFinding = guard(async extra => {
  const form = $('add-finding');
  const project = form.elements.namedItem('project').value.trim();
  const text = form.elements.namedItem('text').value.trim();
  if (!project || !text) return;
  const body = { project, text, ...extra };
  if (state.newType) body.type = state.newType;
  $('finding-submit').disabled = true;
  try {
    await api.json('findings', 'POST', body);
  } catch (err) {
    if (err.status === 409 && Array.isArray(err.body?.similar) && err.body.similar.length) return showSimilar(err.body.similar, addNewFinding);
    throw err;
  } finally {
    $('finding-submit').disabled = false;
  }
  $('finding-dialog').close();
  toast(extra.supersedes ? 'Finding added to ' + project + '; ' + extra.supersedes + ' is superseded' : 'Finding added to ' + project);
  if (state.view === 'projects') await refresh();
  else { state.filters.project = state.filters.project && state.filters.project !== project ? project : state.filters.project; syncFilterControls(); await refresh(); }
});
for (const id of ['finding-cancel', 'finding-close']) $(id).addEventListener('click', () => $('finding-dialog').close());
$('new-finding').addEventListener('click', openNewFinding);

// ---------- finding operations ----------

// The finding still holds: link it at the repository's current commit.
async function markChecked(f) {
  await api.json(findingPath(f), 'PATCH', { commit: 'HEAD' });
  toast('Marked as checked at the current commit');
  await refresh();
}

const findingPath = f => 'findings/' + enc(f.project) + '/' + enc(f.id);

async function setPinned(list, pinned) {
  for (const f of list) await api.json(findingPath(f) + '/pin', 'POST', { pinned });
  toast((pinned ? 'Pinned ' : 'Unpinned ') + plural(list.length, 'finding'), 'ok',
    { undo: () => Promise.all(list.map(f => api.json(findingPath(f) + '/pin', 'POST', { pinned: !pinned }))) });
  await refresh();
}

async function reinstate(f) {
  await api.json(findingPath(f) + '/reinstate', 'POST', {});
  toast('Finding is active again');
  await refresh();
}

// Removed findings go to the store's trash; undo restores them with their ids.
async function removeFindings(list) {
  const trash = [];
  for (const f of list) trash.push(await api.json(findingPath(f), 'DELETE', {}));
  for (const f of list) state.selected.delete(keyOf(f));
  if ($('drawer').open) $('drawer').close();
  toast('Removed ' + plural(list.length, 'finding'), 'ok',
    { undo: async () => { for (const t of trash) await api.json('trash/' + enc(t.id) + '/restore', 'POST', {}); } });
  await refresh();
}

async function setTypes(list, type) {
  const before = list.map(f => [f, f.type || null]);
  for (const f of list) await api.json(findingPath(f), 'PATCH', { type: type || null });
  toast('Set ' + plural(list.length, 'finding') + ' to ' + (type || 'untyped'), 'ok',
    { undo: () => Promise.all(before.map(([f, t]) => api.json(findingPath(f), 'PATCH', { type: t }))) });
  await refresh();
}

// ---------- selection and bulk actions ----------

function syncSelection() {
  const n = state.selected.size;
  $('bulk-bar').hidden = n === 0;
  $('bulk-count').textContent = plural(n, 'finding') + ' selected';
  const all = $('select-all');
  all.checked = n > 0 && n === state.rows.length;
  all.indeterminate = n > 0 && n < state.rows.length;
  all.disabled = !state.rows.length;
  for (const row of $('findings').querySelectorAll('.row')) row.classList.toggle('picked', row.querySelector('.row-pick')?.checked === true);
}

function clearSelection() {
  state.selected.clear();
  for (const box of $('findings').querySelectorAll('.row-pick')) box.checked = false;
  syncSelection();
}

$('select-all').addEventListener('change', e => {
  state.selected.clear();
  if (e.target.checked) for (const f of state.rows) state.selected.set(keyOf(f), f);
  for (const box of $('findings').querySelectorAll('.row-pick')) box.checked = e.target.checked;
  syncSelection();
});
const picked = () => [...state.selected.values()];
$('bulk-pin').addEventListener('click', guard(() => setPinned(picked(), true)));
$('bulk-unpin').addEventListener('click', guard(() => setPinned(picked(), false)));
$('bulk-remove').addEventListener('click', guard(() => removeFindings(picked())));
$('bulk-retract').addEventListener('click', () => lifecycle('BulkRetract', picked().filter(f => f.status !== 'retracted')));
$('bulk-clear').addEventListener('click', clearSelection);
$('bulk-type').addEventListener('change', guard(async e => {
  const value = e.target.value;
  e.target.value = '-';
  if (value === '-') return;
  await setTypes(picked(), value);
}));

// ---------- finding drawer ----------

async function openDrawer(project, id) {
  closeMenu();
  const body = $('drawer-body');
  if (!$('drawer').open) {
    body.replaceChildren(...skeletonRows(2));
    $('drawer').showModal();
  }
  let data;
  try { data = await api.json('findings/' + enc(project) + '/' + enc(id)); }
  catch (err) { body.replaceChildren(emptyState('alert', 'Could not load this finding', err.message)); return; }
  const f = data.finding;
  const active = f.status === 'active' || f.status === 'contradicted';
  const action = (label, iconName, run, cls = 'btn') =>
    el('button', { type: 'button', class: cls, onclick: guard(run) }, iconName && icon(iconName), el('span', { text: label }));
  const facts = [
    ['Project', f.project], ['Recorded', fullDate(f.created) + ' · ' + ageText(daysOld(f.created))],
    f.source && ['Source', f.source], f.confidence !== undefined && ['Confidence', String(f.confidence)],
    f.paths && ['Files', f.paths.join(', ') + (f.commit ? ' at ' + f.commit.slice(0, 7) : '')], ['Id', f.id],
  ].filter(Boolean);
  if (data.stale) f.stale = data.stale;
  const historyItem = h => el('li', { class: 'chain-item' + (h.id === f.id ? ' current' : '') + (h.status !== 'active' ? ' dim' : '') },
    el('span', { class: 'chain-dot age-' + ageStage(daysOld(h.created)), 'aria-hidden': 'true' }),
    el('div', { class: 'chain-body' },
      h.id === f.id ? el('p', { class: 'chain-text', text: h.text }) : el('button', { type: 'button', class: 'chain-text link', text: h.text, onclick: () => openDrawer(h.project, h.id) }),
      el('p', { class: 'chain-meta' }, timeEl(h.created), el('span', { text: ' · ' + (h.id === f.id ? 'this finding' : h.status) }))));
  $('drawer-title').textContent = (f.type ? f.type[0].toUpperCase() + f.type.slice(1) : 'Untyped') + ' finding';
  body.replaceChildren(...[
    el('div', { class: 'row-meta' }, typeBadge(f.type), statusBadge(f.status), ...flagBadges(f), ageEl(f.created)),
    el('p', { class: 'drawer-text', text: f.text }),
    f.reason ? el('p', { class: 'row-note' }, el('b', { text: f.status === 'contradicted' ? 'Conflict: ' : 'Reason: ' }), el('span', { text: f.reason })) : null,
    data.stale ? el('p', { class: 'row-note stale-note' }, el('b', { text: 'May be out of date: ' }), el('span', { text: 'linked files ' + staleText(data.stale) + '.' })) : null,
    el('dl', { class: 'facts' }, ...facts.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])),
    el('div', { class: 'button-row' },
      action(f.pinned ? 'Unpin' : 'Pin as truth', 'pin', () => setPinned([f], !f.pinned).then(() => openDrawer(project, id))),
      data.stale ? action('Mark checked', 'check', () => markChecked(f).then(() => openDrawer(project, id))) : null,
      action('Edit in list', 'edit', async () => { $('drawer').close(); await openProject(f.project, f.id); const row = $('findings').querySelector('[data-id="' + CSS.escape(f.id) + '"]'); if (row) startEdit(row, f); }),
      active ? action('Supersede…', null, () => lifecycle('Supersede', f, { closeDrawer: true })) : null,
      f.status !== 'active' ? action('Reinstate', null, () => reinstate(f).then(() => openDrawer(project, id))) : null,
      f.status !== 'retracted' ? action('Retract…', null, () => lifecycle('Retract', f, { closeDrawer: true }), 'btn btn-danger-ghost') : null,
      action('Remove', 'trash', () => removeFindings([f]), 'btn btn-danger-ghost')),
    el('section', { class: 'drawer-section', 'aria-label': 'History' },
      el('h3', { class: 'panel-title' }, icon('history'), el('span', { text: 'History' })),
      data.history.length > 1
        ? el('ol', { class: 'chain' }, ...data.history.map(historyItem))
        : el('p', { class: 'panel-note', text: 'No earlier or later versions. Superseding links findings into a chain shown here.' })),
    data.contradicts.length ? el('section', { class: 'drawer-section', 'aria-label': 'Conflicts' },
      el('h3', { class: 'panel-title', text: 'In conflict with' }),
      el('ol', { class: 'chain' }, ...data.contradicts.map(historyItem)),
      el('div', { class: 'button-row' },
        el('button', { type: 'button', class: 'btn btn-primary', onclick: guard(async () => { await resolveReview(f, 'approve'); await openDrawer(project, id); }) }, el('span', { text: 'Keep this one' })))) : null,
  ].filter(Boolean));
  $('drawer-close').focus();
}
$('drawer-close').addEventListener('click', () => $('drawer').close());
$('drawer').addEventListener('click', e => { if (e.target === $('drawer')) $('drawer').close(); });

// ---------- review queue ----------

const REASONS = { stale: 'Files changed', suggested: 'Suggested', 'low-confidence': 'Low confidence', flagged: 'Flagged', contradicted: 'In conflict' };

async function renderReview(ticket) {
  const items = await api.json('review?' + query({ project: state.reviewProject }));
  if (ticket !== state.revision) return;
  if (!items.length) {
    $('review').replaceChildren(emptyState('review', 'Nothing waiting for review',
      'Findings agents suggest, findings recorded with low confidence, and findings that contradict another collect here until someone keeps or rejects them.'));
    return;
  }
  $('review').replaceChildren(...items.map(reviewCard));
}

async function resolveReview(f, decision) {
  const result = await api.json('review/' + enc(f.project) + '/' + enc(f.id), 'POST', { decision });
  toast(decision === 'approve' ? 'Kept' + (f.contradicts?.length ? '; the conflicting finding is superseded' : '') : 'Rejected');
  await refresh();
  return result;
}

function reviewCard(item) {
  const f = item.finding;
  const contradicted = item.reasons.includes('contradicted');
  return el('article', { class: 'review-card', 'aria-label': 'Review: ' + f.text.slice(0, 80) },
    el('div', { class: 'row-meta' },
      ...item.reasons.map(r => el('span', { class: 'badge plain reason-' + r, text: REASONS[r] || r })),
      typeBadge(f.type), el('button', { type: 'button', class: 'tag', text: f.project, onclick: () => openProject(f.project, f.id) }),
      ageEl(f.created), f.confidence !== undefined ? el('span', { class: 'meta-note', text: 'confidence ' + f.confidence }) : null,
      f.suggested && f.source ? el('span', { class: 'meta-note', text: 'from ' + f.source.replace(/^session:/, 'session ') }) : null),
    el('button', { type: 'button', class: 'review-text', text: f.text, onclick: () => openDrawer(f.project, f.id) }),
    item.stale ? el('p', { class: 'row-note stale-note' }, el('span', { text: 'Linked files ' + staleText(item.stale) + '. Approve if it still holds; the link moves to the current commit.' })) : null,
    item.conflicts.length ? el('div', { class: 'conflicts' },
      el('p', { class: 'conflicts-label', text: 'In conflict with' }),
      ...item.conflicts.map(c => el('button', { type: 'button', class: 'conflict', onclick: () => openDrawer(c.project, c.id) },
        typeBadge(c.type), el('span', { text: c.text }))),
      f.reason ? el('p', { class: 'row-note' }, el('b', { text: 'Reason given: ' }), el('span', { text: f.reason })) : null) : null,
    el('div', { class: 'button-row' },
      el('button', { type: 'button', class: 'btn btn-accent', onclick: guard(() => resolveReview(f, 'approve')) }, icon('check'),
        el('span', { text: contradicted ? 'Keep this one' : 'Approve' })),
      el('button', { type: 'button', class: 'btn btn-danger-ghost', onclick: () => lifecycle('Reject', f) }, el('span', { text: 'Reject…' }))));
}
$('rp').addEventListener('change', () => { state.reviewProject = $('rp').value; guard(refresh)(); });

// ---------- tasks board ----------

let boardTasks = [];

async function renderTasks(ticket) {
  const tasks = await api.json('tasks?' + query({ project: state.boardProject }));
  if (ticket !== state.revision) return;
  boardTasks = tasks;
  if (!tasks.length) {
    $('tasks').replaceChildren(emptyState('tasks', 'Nothing to do',
      state.projects.length ? 'Add a task above. It stays on the board until you move it to done.' : 'Tasks belong to a project. Create a project first.',
      state.projects.length ? null : el('button', { class: 'btn btn-primary', type: 'button', onclick: openNewProject }, icon('plus'), el('span', { text: 'New project' }))));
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
  const focused = document.activeElement?.dataset?.taskId;
  $('tasks').replaceChildren(...names.map(name => lane(name, groups.get(name))));
  if (focused) $('tasks').querySelector('[data-task-id="' + CSS.escape(focused) + '"]')?.focus();
}

function lane(name, tasks) {
  const open = tasks.filter(t => !t.done);
  const done = tasks.filter(t => t.done);
  return el('section', { class: 'lane', 'aria-label': name },
    el('div', { class: 'group-head' },
      el('h2', { class: 'group-title', text: name }),
      el('span', { class: 'group-count', text: open.length ? plural(open.length, 'open task') : 'All done' })),
    el('div', { class: 'columns' },
      column(name, 'Open', open, false),
      column(name, 'Done', done, true)));
}

function column(project, title, tasks, done) {
  const list = el('ul', { class: 'col-list', 'aria-label': title + ' tasks in ' + project, 'data-project': project, 'data-done': String(done) });
  list.append(...tasks.map((t, i) => taskCard(t, i, tasks.length)));
  if (!tasks.length) list.append(el('li', { class: 'col-empty', text: done ? 'Drop a task here when it is done' : 'No open tasks' }));
  list.addEventListener('dragover', e => {
    if (!dragging || dragging.project !== project) return;
    e.preventDefault();
    const at = dropIndex(list, e.clientY);
    for (const c of list.querySelectorAll('.drop-before, .drop-after')) c.classList.remove('drop-before', 'drop-after');
    const cards = [...list.querySelectorAll('.task-card')];
    if (cards[at]) cards[at].classList.add('drop-before'); else cards[cards.length - 1]?.classList.add('drop-after');
    list.classList.add('drop-target');
  });
  list.addEventListener('dragleave', e => { if (!list.contains(e.relatedTarget)) clearDrop(list); });
  list.addEventListener('drop', guard(async e => {
    e.preventDefault();
    clearDrop(list);
    if (!dragging) return;
    const t = dragging;
    dragging = null;
    await placeTask(t, done, dropIndex(list, e.clientY));
  }));
  return el('div', { class: 'col' + (done ? ' col-done' : '') },
    el('h3', { class: 'col-title' }, el('span', { text: title }), el('span', { class: 'count', text: String(tasks.length) })), list);
}

function clearDrop(list) {
  list.classList.remove('drop-target');
  for (const c of list.querySelectorAll('.drop-before, .drop-after')) c.classList.remove('drop-before', 'drop-after');
}

function dropIndex(list, y) {
  const cards = [...list.querySelectorAll('.task-card:not(.dragging)')];
  const i = cards.findIndex(c => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; });
  return i < 0 ? cards.length : i;
}

let dragging = null;
const taskPath = t => 'tasks/' + enc(t.project) + '/' + enc(t.id);

// Moves a task to `index` within the open or done column of its project. Positions
// on the server count every task of the project, so translate from the column.
async function placeTask(t, done, index) {
  if (t.done !== done) await api.json(taskPath(t), 'PATCH', { done });
  const all = boardTasks.filter(x => x.project === t.project);
  const rest = all.filter(x => x.id !== t.id);
  const sameColumn = rest.filter(x => x.done === done);
  let position;
  if (index < sameColumn.length) position = rest.indexOf(sameColumn[index]);
  else position = sameColumn.length ? rest.indexOf(sameColumn[sameColumn.length - 1]) + 1 : rest.length;
  const before = all.indexOf(t);
  if (position !== before || t.done !== done) await api.json(taskPath(t) + '/move', 'POST', { position });
  $('board-live').textContent = t.text + ' moved to ' + (done ? 'done' : 'open') + ', position ' + (index + 1) + '.';
  await refresh();
}

function taskCard(t, index, count) {
  const box = el('input', { type: 'checkbox', checked: t.done, 'aria-label': (t.done ? 'Reopen: ' : 'Mark done: ') + t.text,
    onchange: guard(async () => {
      box.disabled = true;
      await api.json(taskPath(t), 'PATCH', { done: !t.done });
      toast(t.done ? 'Task reopened' : 'Task completed', 'ok', { undo: () => api.json(taskPath(t), 'PATCH', { done: t.done }) });
      await refresh();
    }) });
  const card = el('li', { class: 'task-card' + (t.done ? ' done' : ''), tabindex: '0', 'data-task-id': t.id, draggable: true,
    'aria-label': t.text + (t.done ? ', done' : '') + '. Position ' + (index + 1) + ' of ' + count + '.',
    'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight Enter Delete' },
    icon('grip', 'grip'),
    el('span', { class: 'check' }, box, icon('check')),
    el('span', { class: 'task-text', text: t.text }),
    el('span', { class: 'task-date' }, timeEl(t.created)),
    el('span', { class: 'task-actions' },
      el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Edit task', onclick: () => editTask(card, t) }, icon('edit')),
      el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Remove task', onclick: guard(() => removeTask(t)) }, icon('trash'))));
  card.addEventListener('dragstart', e => { dragging = t; card.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.id); });
  card.addEventListener('dragend', () => { dragging = null; card.classList.remove('dragging'); });
  card.addEventListener('keydown', guard(async e => {
    if (e.target !== card) return;
    if (e.altKey && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      if (e.key === 'ArrowUp' && index > 0) await placeTask(t, t.done, index - 1);
      if (e.key === 'ArrowDown' && index < count - 1) await placeTask(t, t.done, index + 1);
      if (e.key === 'ArrowRight' && !t.done) await placeTask(t, true, 0);
      if (e.key === 'ArrowLeft' && t.done) await placeTask(t, false, boardTasks.filter(x => x.project === t.project && !x.done).length);
    } else if (e.key === 'Enter') { e.preventDefault(); editTask(card, t); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); await removeTask(t); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const cards = [...$('tasks').querySelectorAll('.task-card')];
      cards[cards.indexOf(card) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
  }));
  return card;
}

async function removeTask(t) {
  const entry = await api.json(taskPath(t), 'DELETE', {});
  toast('Task removed', 'ok', { undo: () => api.json('trash/' + enc(entry.id) + '/restore', 'POST', {}) });
  await refresh();
}

function editTask(card, t) {
  const input = el('input', { class: 'input', value: t.text, maxLength: 8000, required: true, 'aria-label': 'Task text' });
  const cancel = () => guard(refresh)();
  const form = el('form', { class: 'task-edit', onsubmit: guard(async e => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || text === t.text) return cancel();
    await api.json(taskPath(t), 'PATCH', { text });
    toast('Task updated', 'ok', { undo: () => api.json(taskPath(t), 'PATCH', { text: t.text }) });
    await refresh();
  }) }, input, el('button', { class: 'btn btn-small btn-primary', text: 'Save' }), el('button', { type: 'button', class: 'btn btn-small', text: 'Cancel', onclick: cancel }));
  input.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); cancel(); } });
  card.draggable = false;
  card.replaceChildren(form);
  input.focus();
  input.select();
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
$('tp').addEventListener('change', () => {
  state.boardProject = $('tp').value;
  if (state.boardProject) $('add-task').elements.namedItem('project').value = state.boardProject;
  guard(refresh)();
});

// ---------- projects: create and settings ----------

function openNewProject() {
  $('new-project-form').reset();
  $('np-error').hidden = true;
  $('new-project-dialog').showModal();
  $('np-name').focus();
}
$('new-project').addEventListener('click', openNewProject);
for (const id of ['new-project-cancel', 'new-project-close']) $(id).addEventListener('click', () => $('new-project-dialog').close());
$('new-project-form').addEventListener('submit', guard(async e => {
  e.preventDefault();
  const name = $('np-name').value.trim();
  try { await api.json('projects', 'POST', { name, summary: $('np-summary').value.trim() || undefined }); }
  catch (err) { $('np-error').textContent = err.message; $('np-error').hidden = false; return; }
  $('new-project-dialog').close();
  toast('Created ' + name);
  await refresh();
}));

let settingsFor = '';

async function openProjectSettings(name) {
  settingsFor = name;
  const p = state.projects.find(x => x.name === name);
  $('project-dialog-title').textContent = name;
  $('ps-summary').value = p?.summary ?? '';
  $('ps-name').value = name;
  $('ps-confirm').value = '';
  $('ps-confirm').placeholder = name;
  $('ps-delete').disabled = true;
  $('ps-error').hidden = true;
  $('project-dialog').showModal();
  $('ps-summary').focus();
}

const projectError = err => { $('ps-error').textContent = err.message; $('ps-error').hidden = false; };
$('project-close').addEventListener('click', () => $('project-dialog').close());
$('ps-summary-form').addEventListener('submit', guard(async e => {
  e.preventDefault();
  const before = state.projects.find(x => x.name === settingsFor)?.summary ?? '';
  const name = settingsFor;
  try { await api.json('projects/' + enc(name), 'PATCH', { summary: $('ps-summary').value }); } catch (err) { projectError(err); return; }
  $('project-dialog').close();
  toast('Summary saved', 'ok', { undo: () => api.json('projects/' + enc(name), 'PATCH', { summary: before }) });
  await refresh();
}));
$('ps-rename-form').addEventListener('submit', guard(async e => {
  e.preventDefault();
  const from = settingsFor, to = $('ps-name').value.trim();
  if (to === from) return;
  try { await api.json('projects/' + enc(from), 'PATCH', { name: to }); } catch (err) { projectError(err); return; }
  $('project-dialog').close();
  if (state.filters.project === from) state.filters.project = to;
  toast('Renamed to ' + to, 'ok', { undo: () => api.json('projects/' + enc(to), 'PATCH', { name: from }) });
  await refresh();
}));
$('ps-export').addEventListener('click', guard(async () => {
  const data = await api.json('projects/' + enc(settingsFor) + '/export');
  download(settingsFor + '.verdigris.json', JSON.stringify(data, null, 2) + '\n');
  toast('Exported ' + settingsFor);
}));
$('ps-archive').addEventListener('click', guard(async () => {
  const name = settingsFor;
  try { await api.json('projects/' + enc(name) + '/archive', 'POST', {}); } catch (err) { projectError(err); return; }
  $('project-dialog').close();
  toast('Archived ' + name, 'ok', { undo: () => api.json('projects/' + enc(name) + '/unarchive', 'POST', {}) });
  await refresh();
}));
$('ps-confirm').addEventListener('input', () => { $('ps-delete').disabled = $('ps-confirm').value !== settingsFor; });
$('ps-delete-form').addEventListener('submit', guard(async e => {
  e.preventDefault();
  const name = settingsFor;
  if ($('ps-confirm').value !== name) return;
  let entry;
  try { entry = await api.json('projects/' + enc(name), 'DELETE', { confirm: name }); } catch (err) { projectError(err); return; }
  $('project-dialog').close();
  if (state.filters.project === name) state.filters.project = '';
  toast('Deleted ' + name, 'ok', { undo: () => api.json('trash/' + enc(entry.id) + '/restore', 'POST', {}) });
  await refresh();
}));

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- store settings ----------

async function renderSettings(ticket) {
  const [stats, config, trash, archived, sessions] = await Promise.all([
    api.json('stats'), api.json('config'), api.json('trash'), api.json('projects?archived=1'), api.json('sessions?limit=8'),
  ]);
  if (ticket !== state.revision) return;
  const f = stats.findings;
  $('store-stats').replaceChildren(
    stat(stats.projects, 'Projects'), stat(f.total, 'Findings'), stat(f.byAge.fresh, 'Fresh this month', f.byAge.fresh ? 'stat-new' : ''),
    stat(f.pinned, 'Pinned'), stat(f.review, 'To review'), stat(stats.tasks.open, 'Open tasks'),
    stat(stats.sessions.total, 'Sessions'), stat(stats.trash, 'In trash'));
  renderConfig(config);
  $('archived').replaceChildren(archived.length
    ? el('ul', { class: 'plain-list' }, ...archived.map(p => el('li', {},
      el('span', { class: 'plain-list-text', text: p.name }),
      el('button', { type: 'button', class: 'btn btn-small', onclick: guard(async () => {
        await api.json('projects/' + enc(p.name) + '/unarchive', 'POST', {});
        toast('Restored ' + p.name, 'ok', { undo: () => api.json('projects/' + enc(p.name) + '/archive', 'POST', {}) });
        await refresh();
      }) }, el('span', { text: 'Unarchive' })))))
    : el('p', { class: 'panel-note', text: 'No archived projects. Archiving hides a project from search and hooks but keeps its files.' }));
  $('empty-trash').disabled = !trash.length;
  $('trash').replaceChildren(trash.length
    ? el('ul', { class: 'plain-list' }, ...trash.map(t => el('li', {},
      el('span', { class: 'badge plain', text: t.kind }),
      el('span', { class: 'plain-list-text', text: t.label }),
      el('span', { class: 'meta-note', text: t.project + ' · ' + relative(t.removed.slice(0, 10)) }),
      el('button', { type: 'button', class: 'btn btn-small', onclick: guard(async () => {
        await api.json('trash/' + enc(t.id) + '/restore', 'POST', {});
        toast('Restored ' + t.kind);
        await refresh();
      }) }, icon('undo'), el('span', { text: 'Restore' })))))
    : el('p', { class: 'panel-note', text: 'The trash is empty. Removed findings, tasks and projects wait here for ' + config.values.retentionDays + ' days.' }));
  $('sessions').replaceChildren(sessions.length
    ? el('ul', { class: 'plain-list' }, ...sessions.map(x => el('li', {},
      el('span', { class: 'tag', text: x.project || 'no project' }),
      el('span', { class: 'plain-list-text', text: x.summary || (x.ended ? 'No summary' : 'Still open') }),
      el('span', { class: 'meta-note', text: relative(x.started.slice(0, 10)) }))))
    : el('p', { class: 'panel-note', text: 'No sessions yet. Agents start and end them through the MCP tools.' }));
  syncThemeControls();
}

// A live refresh must not wipe settings someone is still editing, or replace the field
// they are typing into. Saving marks what was sent as saved, so the form redraws with the
// stored values unless something has been typed since.
const configText = (values, key) => {
  const value = key.split('.').reduce((o, k) => o?.[k], values);
  return Array.isArray(value) ? value.join(', ') : String(value);
};

function renderConfig(config) {
  const form = $('config-form');
  const inputs = [...form.querySelectorAll('input[name]')];
  if (inputs.includes(document.activeElement) || inputs.some(i => i.value !== i.dataset.saved)) return;
  const rows = Object.entries(config.keys).map(([key, help]) => {
    const words = Array.isArray(key.split('.').reduce((o, k) => o?.[k], config.values));
    const id = 'cfg-' + key.replace(/\W/g, '-');
    const input = el('input', { id, class: 'input', name: key, value: configText(config.values, key),
      inputmode: words ? undefined : 'decimal', autocomplete: 'off', 'aria-describedby': id + '-help', 'data-words': words ? '1' : undefined });
    input.dataset.saved = input.value;
    return el('div', { class: 'config-row' },
      el('label', { class: 'config-key', for: id, text: key }),
      input,
      el('p', { class: 'field-hint', id: id + '-help', text: help }),
      el('button', { type: 'button', class: 'btn btn-small btn-ghost', 'aria-label': 'Reset ' + key + ' to its default',
        onclick: guard(async () => {
          const saved = await api.json('config', 'PATCH', { [key]: null });
          input.value = input.dataset.saved = configText(saved.values, key);
          toast(key + ' reset');
          await refresh();
        }) }, el('span', { text: 'Reset' })));
  });
  form.replaceChildren(...rows,
    el('p', { class: 'form-error', id: 'config-error', role: 'alert', hidden: true }),
    el('div', {}, el('button', { type: 'submit', class: 'btn btn-primary', text: 'Save settings' })));
}

$('config-form').addEventListener('submit', guard(async e => {
  e.preventDefault();
  const inputs = [...$('config-form').querySelectorAll('input[name]')];
  const sent = inputs.map(input => [input, input.value]);
  const body = {};
  for (const input of inputs) {
    body[input.name] = input.dataset.words ? input.value.split(/[\s,]+/).filter(Boolean) : input.value.trim();
  }
  try { await api.json('config', 'PATCH', body); }
  catch (err) { $('config-error').textContent = err.message; $('config-error').hidden = false; return; }
  // What was sent is now stored; anything typed while the request ran stays unsaved.
  for (const [input, value] of sent) input.dataset.saved = value;
  toast('Settings saved');
  await refresh();
}));

$('import-form').addEventListener('submit', guard(async e => {
  e.preventDefault();
  $('import-error').hidden = true;
  const file = $('import-file').files[0];
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); }
  catch { $('import-error').textContent = 'That file is not valid JSON.'; $('import-error').hidden = false; return; }
  let r;
  try { r = await api.json('projects/import', 'POST', { data, as: $('import-as').value.trim() || undefined, merge: $('import-merge').checked }); }
  catch (err) { $('import-error').textContent = err.message; $('import-error').hidden = false; return; }
  $('import-form').reset();
  toast('Imported ' + plural(r.findings, 'finding') + ' and ' + plural(r.tasks, 'task') + ' into ' + r.project + (r.skipped ? ', skipped ' + r.skipped : ''));
  await refresh();
}));

$('empty-trash').addEventListener('click', guard(async () => {
  if (!confirmInline($('empty-trash'), 'Delete for good')) return;
  const r = await api.json('trash', 'DELETE', {});
  toast('Deleted ' + plural(r.deleted, 'item') + ' for good');
  await refresh();
}));
// Tidy up applies retention. The first press previews; the button then says how
// much would change, and a second press within a few seconds applies it.
$('prune').addEventListener('click', guard(async () => {
  const button = $('prune');
  if (!button.dataset.armed) {
    const plan = await api.json('maintain', 'POST', { apply: false });
    const count = plan.archive.length + plan.expire.length + plan.prune.trash.length + plan.prune.sessions.length;
    $('prune-note').textContent = maintenanceSummary(plan);
    $('prune-note').hidden = false;
    if (!count) { toast('Nothing to tidy'); return; }
    confirmInline(button, 'Tidy ' + plural(count, 'item'));
    return;
  }
  delete button.dataset.armed;
  const plan = await api.json('maintain', 'POST', { apply: true });
  $('prune-note').hidden = true;
  toast(maintenanceSummary(plan));
  await refresh();
}));

function maintenanceSummary(plan) {
  const [archive, move, drop] = plan.applied ? ['Archived', 'Moved', 'Deleted'] : ['Would archive', 'Would move', 'Would delete'];
  const parts = [];
  if (plan.archive.length) parts.push(archive + ' ' + plural(plan.archive.length, 'quiet project') + ': ' + plan.archive.map(a => a.project).join(', '));
  if (plan.expire.length) parts.push(move + ' ' + plural(plan.expire.length, 'long-withdrawn finding') + ' to the trash');
  const old = plan.prune.trash.length + plan.prune.sessions.length;
  if (old) parts.push(drop + ' ' + plural(old, 'item') + ' past the retention window');
  return parts.length ? parts.join('. ') + '.' : 'Nothing to tidy.';
}

// A destructive button asks once: the first press relabels it, the second within
// a few seconds goes ahead.
function confirmInline(button, label) {
  if (button.dataset.armed) { delete button.dataset.armed; return true; }
  const original = [...button.childNodes];
  button.dataset.armed = '1';
  button.replaceChildren(el('span', { text: label + '?' }));
  setTimeout(() => { if (button.dataset.armed) { delete button.dataset.armed; button.replaceChildren(...original); } }, 4000);
  return false;
}

// ---------- theme ----------

const THEMES = [['system', 'System', 'auto'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']];

function setTheme(choice) {
  window.verdigrisTheme?.set(choice);
  syncThemeControls();
}

function syncThemeControls() {
  const choice = window.verdigrisTheme?.get() ?? 'system';
  const [, label, iconName] = THEMES.find(t => t[0] === choice);
  $('theme-icon').setAttribute('href', '#i-' + iconName);
  $('theme-toggle').setAttribute('aria-label', 'Theme: ' + label + '. Change theme');
  $('theme-toggle').title = 'Theme: ' + label;
  for (const b of $('theme-seg').querySelectorAll('[role="radio"]')) {
    const on = b.dataset.value === choice;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  }
}

$('theme-seg').replaceChildren(...THEMES.map(([value, label, iconName]) =>
  el('button', { type: 'button', role: 'radio', 'data-value': value, onclick: () => setTheme(value) }, icon(iconName), el('span', { text: label }))));
radioKeys($('theme-seg'));
$('theme-toggle').addEventListener('click', () => {
  const i = THEMES.findIndex(t => t[0] === (window.verdigrisTheme?.get() ?? 'system'));
  setTheme(THEMES[(i + 1) % THEMES.length][0]);
});
addEventListener('themechange', syncThemeControls);

// ---------- command palette ----------

let paletteItems = [];
let paletteIndex = 0;
let paletteTimer;
let paletteTicket = 0;

function commands() {
  const go = (view, label, iconName, words) => ({ label: 'Go to ' + label, icon: iconName, words, run: () => navigate(view) });
  const list = [
    go('projects', 'Projects', 'projects', 'home'), go('findings', 'Findings', 'findings', 'list'), go('tasks', 'Tasks', 'tasks', 'board todo'),
    go('review', 'Review', 'review', 'queue conflicts'), go('graph', 'Graph', 'graph', 'map'), go('settings', 'Store', 'settings', 'settings config trash import'),
    { label: 'New finding', icon: 'plus', hint: 'N', run: openNewFinding },
    { label: 'New project', icon: 'plus', run: openNewProject },
    { label: 'New task', icon: 'plus', run: () => navigate('tasks').then(() => $('add-task').elements.namedItem('text').focus()) },
    { label: 'Import a project', icon: 'upload', run: () => navigate('settings').then(() => $('import-file').focus()) },
    { label: 'Open the trash', icon: 'trash', words: 'restore undo', run: () => navigate('settings').then(() => $('st-trash').scrollIntoView()) },
    ...THEMES.map(([value, label, iconName]) => ({ label: 'Theme: ' + label, icon: iconName, words: 'appearance dark light', run: () => setTheme(value) })),
  ];
  for (const p of state.projects) {
    list.push({ label: p.name, hint: 'project', icon: 'projects', words: 'open project', run: () => openProject(p.name) });
    list.push({ label: 'Settings for ' + p.name, icon: 'settings', words: 'rename archive delete export summary', run: () => openProjectSettings(p.name) });
  }
  return list;
}

function openPalette() {
  if (locked) return;
  if ($('palette').open) { $('palette-input').select(); return; }
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  $('palette-input').value = '';
  paletteIndex = 0;
  updatePalette();
  $('palette').showModal();
  $('palette-input').focus();
}

function updatePalette(found = []) {
  const q = $('palette-input').value.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const matches = c => words.every(w => (c.label + ' ' + (c.words || '') + ' ' + (c.hint || '')).toLowerCase().includes(w));
  const cmds = commands().filter(matches).slice(0, q ? 8 : 12);
  paletteItems = [...cmds, ...found];
  if (q && !found.length) paletteItems.push({ label: 'Search findings for “' + q + '”', icon: 'search', run: () => { state.filters = { ...state.filters, q, project: '' }; syncFilterControls(); return navigate('findings'); } });
  paletteIndex = Math.min(paletteIndex, Math.max(0, paletteItems.length - 1));
  const list = $('palette-list');
  let group = null;
  const nodes = [];
  paletteItems.forEach((c, i) => {
    const g = c.group || 'Commands';
    if (g !== group) { group = g; nodes.push(el('li', { role: 'presentation', class: 'palette-group', text: g })); }
    nodes.push(el('li', { role: 'option', id: 'pal-' + i, class: 'palette-item', 'aria-selected': String(i === paletteIndex),
      onclick: () => runPalette(i), onpointermove: () => { if (paletteIndex !== i) { paletteIndex = i; syncPalette(); } } },
      c.glyph ? glyph(c.glyph) : icon(c.icon || 'chevron'),
      el('span', { class: 'palette-label', text: c.label }),
      c.hint ? el('span', { class: 'palette-hint', text: c.hint }) : null));
  });
  if (!paletteItems.length) nodes.push(el('li', { class: 'palette-none', role: 'presentation', text: 'Nothing matches' }));
  list.replaceChildren(...nodes);
  syncPalette();
}

function syncPalette() {
  for (const n of $('palette-list').querySelectorAll('[role="option"]')) n.setAttribute('aria-selected', String(n.id === 'pal-' + paletteIndex));
  const active = $('pal-' + paletteIndex);
  if (active) { $('palette-input').setAttribute('aria-activedescendant', active.id); active.scrollIntoView({ block: 'nearest' }); }
  else $('palette-input').removeAttribute('aria-activedescendant');
}

function runPalette(i) {
  const c = paletteItems[i];
  if (!c) return;
  $('palette').close();
  guard(async () => c.run())();
}

$('palette-input').addEventListener('input', () => {
  paletteIndex = 0;
  updatePalette();
  clearTimeout(paletteTimer);
  const q = $('palette-input').value.trim();
  if (q.length < 2) return;
  const ticket = ++paletteTicket;
  paletteTimer = setTimeout(guard(async () => {
    const rows = await api.json('findings?' + query({ q, limit: '8' }));
    if (ticket !== paletteTicket || !$('palette').open) return;
    updatePalette(rows.map(f => ({ group: 'Findings', label: f.text.length > 110 ? f.text.slice(0, 109) + '…' : f.text, hint: f.project, glyph: f.type || 'none',
      run: () => openDrawer(f.project, f.id) })));
  }, { quiet: true }), 120);
});
$('palette-input').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!paletteItems.length) return;
    paletteIndex = (paletteIndex + (e.key === 'ArrowDown' ? 1 : paletteItems.length - 1)) % paletteItems.length;
    syncPalette();
  } else if (e.key === 'Enter') { e.preventDefault(); runPalette(paletteIndex); }
  else if (e.key === 'Home' && !$('palette-input').value) { e.preventDefault(); paletteIndex = 0; syncPalette(); }
});
$('palette').addEventListener('click', e => { if (e.target === $('palette')) $('palette').close(); });
for (const id of ['palette-open', 'top-palette']) $(id).addEventListener('click', openPalette);
if (/Mac|iPhone|iPad/.test(navigator.platform)) $('palette-kbd').textContent = '⌘K';


// ---------- graph ----------

// ?still turns ambient motion off and keeps entrances instant, for screenshots and
// recordings that must come out the same every time.
const still = new URLSearchParams(location.search).has('still');
const graph = createGraph($('canvas'), { tip: $('tip'), onSelect: inspectNode, onOpen: openNode, still });
let createdById = new Map(), metaById = new Map();

// Ambient motion in the graph: on unless switched off here; reduced motion always wins.
const motionPref = () => { try { return localStorage.getItem('vg-motion') !== 'off'; } catch { return true; } };
graph.setAmbient(motionPref());
$('ambient-motion').checked = motionPref();
$('ambient-motion').addEventListener('change', () => {
  try { if ($('ambient-motion').checked) localStorage.removeItem('vg-motion'); else localStorage.setItem('vg-motion', 'off'); } catch { /* storage blocked */ }
  graph.setAmbient($('ambient-motion').checked);
});
$('swatches').replaceChildren(...[...TYPES, ''].map(t => el('li', {}, glyph(t), el('span', { text: t || 'untyped' }))));

// The list's dots use the graph's scale: this store's history from copper to verdigris.
function nodeAgeClass(node) {
  const days = graph.ageOf(node);
  return days === null ? '' : 'age-' + Math.round(patina(days, graph.colourScale().span) * 4);
}

// Short ages for the legend ticks.
function shortAge(days) {
  days = Math.round(days);
  if (days < 1) return 'today';
  if (days < 14) return plural(days, 'day');
  if (days < 60) return plural(Math.round(days / 7), 'week');
  if (days < 548) return plural(Math.round(days / 30.4), 'month');
  return plural(Math.round(days / 36.5) / 10, 'year');
}

// The age legend is scaled to the store: the ramp runs from new to the store's first
// finding, and the dates say which history it spans.
function syncLegend() {
  const c = graph.colourScale();
  $('legend-ticks').replaceChildren(el('span', { text: 'new' }), el('span', { text: shortAge(c.ageAt(.5)) }), el('span', { text: shortAge(c.span) }));
  $('legend-span').textContent = c.end > c.start ? 'Scaled to this store: ' + dayLabel(c.start) + ' to ' + dayLabel(c.end) : 'Scaled to this store';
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
  metaById = new Map(all.filter(f => f.pinned || f.suggested).map(f => [f.id, { pinned: f.pinned, review: f.suggested }]));
  state.graph = data;
  drawGraph();
}

function drawGraph() {
  if (!state.graph) return;
  const nodes = graph.update(state.graph, { project: $('gp').value, terms: $('terms').checked, created: createdById, meta: metaById });
  syncLegend();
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
  if (locked) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && lastUndo
    && !e.target.closest('input, textarea, [contenteditable]') && !document.querySelector('dialog[open]')) { e.preventDefault(); lastUndo(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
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
setOptions($('bulk-type'), [['', 'Untyped'], ...TYPES.map(t => [t, t])], 'Set type…');
$('bulk-type').options[0].value = '-';
syncThemeControls();
syncFilterControls();
navigate('projects', { refreshNow: false });
guard(async () => { await refresh(); await watch(); }, { quiet: true })();
