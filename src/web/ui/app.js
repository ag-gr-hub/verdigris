import { storeClient, reconnectMessage } from './client.js';
import { createGraph } from './graph.js';

const $ = id => document.getElementById(id);
const types = ['decision','pitfall','pattern','bug','workaround','context'];
const token = new URLSearchParams(location.hash.slice(1)).get('t');
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
let locked = false;
const stream = new AbortController();
const api = storeClient(token, () => {
  locked = true;
  stream.abort();
  message(reconnectMessage);
  for (const section of document.querySelectorAll('main section, nav')) section.hidden = true;
});
let view = 'Projects';
let revision = 0;
let projectNames = [];
let editing = false;
let pendingAction;
let graphData;
let focusFinding;
let timer;

function message(text = '') {
  $('error').textContent = text;
  $('error').hidden = !text;
}
function safe(fn) {
  return async event => {
    try { await fn(event); } catch (err) { message(err.message); }
  };
}
function element(tag, text, name) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (name) node.className = name;
  return node;
}
function button(text, run) {
  const b = element('button', text);
  b.type = 'button';
  b.onclick = safe(run);
  return b;
}
function options(select, pairs, first) {
  const old = select.value;
  const items = first === undefined ? pairs : [['', first], ...pairs];
  select.replaceChildren(...items.map(([value, text]) => new Option(text, value)));
  if (items.some(([value]) => old === value)) select.value = old;
}
const pairs = values => values.map(value => [value, value]);
const field = (form, key) => form.elements.namedItem(key);
const endpoint = (row, kind) => kind + '/' + encodeURIComponent(row.project) + '/' + encodeURIComponent(row.id);
const query = params => new URLSearchParams(Object.entries(params).filter(([,value]) => value)).toString();

function navigate(next) {
  view = next;
  editing = false;
  $('title').textContent = next;
  for (const section of document.querySelectorAll('main section')) section.hidden = section.id !== next;
  for (const b of document.querySelectorAll('nav button')) {
    if (b.dataset.view === next) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  return refresh();
}
function showProject(name, id) {
  $('fp').value = name;
  $('query').value = '';
  $('ft').value = $('fs').value = '';
  $('history').checked = Boolean(id);
  focusFinding = id;
  return navigate('Findings');
}
function updateProjects(projects) {
  projectNames = projects.map(p => p.name);
  for (const id of ['fp', 'tp', 'gp']) options($(id), pairs(projectNames), 'All projects');
  for (const [form, filter] of [['add-finding','fp'], ['add-task','tp']]) {
    const select = field($(form), 'project');
    const previous = select.value;
    options(select, pairs(projectNames), 'Choose project');
    if (!previous) select.value = $(filter).value;
  }
  const cards = projects.map(p => {
    const card = element('article', undefined, 'card');
    const title = element('h2');
    title.append(button(p.name, () => showProject(p.name)));
    card.append(title, element('p', p.summary), element('p', p.findings + ' findings · ' + p.openTasks + ' open tasks · ' + p.doneTasks + ' done', 'meta'));
    return card;
  });
  $('projects').replaceChildren(...(cards.length ? cards : [element('p', 'No projects in this store.')]));
}
function findingRow(f) {
  const row = element('article');
  const meta = element('div', [f.project, f.type, f.status, f.created, f.id].filter(Boolean).join(' · '), 'meta');
  const text = element('p', f.text);
  const actions = element('div', undefined, 'actions');
  actions.append(button('Edit', () => edit(row, f)));
  for (const action of ['Supersede','Retract','Contradict']) actions.append(button(action, () => lifecycle(action, f)));
  row.append(meta, text);
  if (f.reason) row.append(element('p', f.reason, 'muted'));
  row.append(actions);
  if (f.id === focusFinding) {
    row.classList.add('focused');
    row.tabIndex = -1;
    requestAnimationFrame(() => row.focus());
  }
  return row;
}
function labeled(name, control) {
  const label = element('label', name);
  label.append(control);
  return label;
}
function edit(row, f) {
  if (editing) return;
  editing = true;
  revision++;
  const form = element('form');
  const text = element('textarea');
  text.required = true;
  text.maxLength = 8000;
  text.value = f.text;
  const type = element('select');
  options(type, pairs(types), 'Untyped');
  type.value = f.type || '';
  const textLabel = labeled('Finding', text);
  textLabel.className = 'wide';
  form.append(textLabel, labeled('Type', type), element('button', 'Save'), button('Cancel', () => { editing = false; return refresh(); }));
  form.onsubmit = safe(async e => {
    e.preventDefault();
    await api.json(endpoint(f,'findings'), 'PATCH', { text: text.value, type: type.value || null });
    editing = false;
    await refresh();
  });
  row.replaceChildren(form);
  text.focus();
}
async function lifecycle(action, f) {
  const related = action !== 'Retract';
  const reason = action !== 'Supersede';
  if (related) {
    const others = await api.json('findings?' + query({ project: f.project, history: '1', limit: '2000' }));
    options($('related'), others.filter(other => other.id !== f.id).map(other => [other.id, other.id + ' · ' + other.text.slice(0,100)]), 'Choose finding');
  }
  $('related-label').hidden = !related;
  $('related').required = related;
  $('reason-label').hidden = !reason;
  $('reason').required = reason;
  $('reason').value = '';
  $('action-title').textContent = action + ' finding';
  $('action-text').textContent = f.text;
  $('apply-action').textContent = action;
  pendingAction = { action, f };
  $('action').showModal();
}
$('action-form').onsubmit = safe(async e => {
  e.preventDefault();
  const { action, f } = pendingAction;
  const id = $('related').value;
  const reason = $('reason').value;
  const body = action === 'Supersede' ? { byId: id } : action === 'Retract' ? { reason } : { otherId: id, reason };
  try {
    await api.json(endpoint(f,'findings') + '/' + action.toLowerCase(), 'POST', body);
  } catch (err) {
    $('action-text').textContent = f.text + '\n' + err.message;
    throw err;
  }
  $('action').close();
  await refresh();
});
$('cancel-action').onclick = () => $('action').close();

function taskRow(task) {
  const row = element('article');
  row.append(element('div', task.project + ' · ' + (task.done ? 'Done' : 'Open'), 'meta'), element('p', task.text, task.done ? 'done' : ''));
  if (!task.done) row.append(button('Mark done', async () => {
    await api.json(endpoint(task,'tasks') + '/done', 'POST', {});
    await refresh();
  }));
  return row;
}
let selectedNode;
const graph = createGraph($('canvas'), $('tip'), inspectNode);
for (const type of types) $('swatches').append(element('li', type, type));

function inspectNode(node) {
  selectedNode = node;
  $('nodes').value = node?.id || '';
  $('node-open').hidden = !node || node.kind === 'term';
  if (!node) {
    $('node-detail').textContent = 'Select a node to inspect it.';
    return;
  }
  const fields = [node.kind, node.type, node.status].filter(Boolean);
  const detail = [element('p', fields.join(' · '), 'meta'), element('p', node.label)];
  if (node.kind === 'finding') detail.push(element('p', node.project + ' · ' + node.id, 'meta'));
  if (node.kind === 'project') detail.push(element('p', (node.weight ?? 0) + ' findings', 'muted'));
  $('node-detail').replaceChildren(...detail);
  $('node-open').textContent = 'Open ' + node.kind;
}
$('node-open').onclick = safe(() => {
  if (selectedNode?.kind === 'project') return showProject(selectedNode.project || selectedNode.label);
  if (selectedNode?.kind === 'finding') return showProject(selectedNode.project, selectedNode.id);
});
function drawGraph() {
  if (!graphData) return;
  const nodes = graph.update(graphData, $('gp').value, $('terms').checked);
  options($('nodes'), nodes.map(n => [n.id, n.label]), 'Choose node');
  graph.select(nodes.find(n => n.id === selectedNode?.id) || nodes.find(n => n.kind === 'project'));
  $('graph-info').textContent = nodes.length + ' nodes' + (graphData.truncated ? ' · Store graph capped at 2,000 nodes' : '');
}
$('nodes').onchange = () => graph.select(graphData.nodes.find(n => n.id === $('nodes').value));
$('fit').onclick = () => graph.fit();
$('gp').onchange = $('terms').onchange = drawGraph;

async function refresh() {
  if (locked) return;
  const ticket = ++revision;
  const projects = await api.json('projects');
  if (ticket !== revision) return;
  updateProjects(projects);
  if (view === 'Findings') {
    const rows = await api.json('findings?' + query({ project: $('fp').value, type: $('ft').value, status: $('fs').value,
      q: $('query').value.trim(), history: $('history').checked ? '1' : '', limit: '2000' }));
    if (ticket !== revision || editing) return;
    $('findings').replaceChildren(...(rows.length ? rows.map(findingRow) : [element('p','No matching findings.')]));
    focusFinding = undefined;
  } else if (view === 'Tasks') {
    const rows = await api.json('tasks?' + query({ project: $('tp').value }));
    if (ticket !== revision) return;
    $('tasks').replaceChildren(...(rows.length ? rows.map(taskRow) : [element('p','No matching tasks.')]));
  } else if (view === 'Graph') {
    const data = await api.json('graph');
    if (ticket !== revision) return;
    graphData = data;
    drawGraph();
  }
  message();
}
for (const b of document.querySelectorAll('nav button')) b.onclick = safe(() => navigate(b.dataset.view));
for (const id of ['fp','ft','fs','tp','history']) $(id).onchange = safe(() => {
  editing = false;
  if (id === 'fp' || id === 'tp') field($(id === 'fp' ? 'add-finding' : 'add-task'),'project').value = $(id).value;
  return refresh();
});
$('query').oninput = () => {
  clearTimeout(timer);
  editing = false;
  revision++;
  timer = setTimeout(safe(refresh), 130);
};
document.addEventListener('keydown', safe(async e => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || $('action').open || e.target.closest('input,select,textarea,[contenteditable]') || locked) return;
  e.preventDefault();
  if (view !== 'Findings') await navigate('Findings');
  $('query').focus();
}));
options($('ft'), pairs(types), 'All types');
options($('fs'), pairs(['active','contradicted','superseded','retracted']), 'All statuses');
options(field($('add-finding'),'type'), pairs(types), 'Untyped');
for (const [id, route] of [['add-finding','findings'],['add-task','tasks']]) {
  const form = $(id);
  form.onsubmit = safe(async e => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    if (!body.type) delete body.type;
    await api.json(route, 'POST', body);
    field(form,'text').value = '';
    $(id === 'add-finding' ? 'fp' : 'tp').value = body.project;
    await refresh();
  });
}

async function watch() {
  while (!stream.signal.aborted) {
    try { await api.events(stream.signal, safe(refresh)); }
    catch (err) { if (stream.signal.aborted) return; message(err.message); }
    await new Promise(done => setTimeout(done, 1500));
    if (!stream.signal.aborted) await safe(refresh)();
  }
}
safe(async () => { await refresh(); await watch(); })();
