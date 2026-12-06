#!/usr/bin/env -S node --no-warnings=ExperimentalWarning
import { SurfaceError, describeError } from './errors.js';
import { parseArgs } from 'node:util';
import { findingTypes, loadStore } from './store.js';
import type { FindingType } from '../core/types.js';

const usage = `verdigris (vg)
  init [--apply] [--mcp-config FILE] [--settings FILE]
  add-project PROJECT [SUMMARY]
  add-finding PROJECT TEXT [--type TYPE]
  findings PROJECT | search QUERY [--project PROJECT]
  tasks add PROJECT TEXT | tasks done PROJECT ID | tasks list PROJECT
  session start [PROJECT] | session end ID SUMMARY
  supersede PROJECT ID BY_ID | retract PROJECT ID REASON
  contradict PROJECT ID OTHER_ID REASON
  web [--port N] [--no-open]
  sync | reindex | doctor | mcp | hook prompt|session-start|stop
  Use --json for machine-readable output.`;

async function main() {
  const { positionals: [command, ...args], values } = parseArgs({ allowPositionals: true, options: {
    help: { type: 'boolean', short: 'h' }, json: { type: 'boolean' }, apply: { type: 'boolean' },
    port: { type: 'string' }, 'no-open': { type: 'boolean' },
    type: { type: 'string' }, project: { type: 'string' }, settings: { type: 'string' }, 'mcp-config': { type: 'string' }
  }});
  if (!command && !values.help) throw new SurfaceError(usage, 2);
  if (values.help) { console.log(usage); return; }
  function count(min: number, max = min) {
    if (args.length < min || args.length > max || args.some(arg => !arg.trim())) throw new SurfaceError('Invalid arguments. See --help.', 2);
  }
  if (command === 'hook') {
    count(1);
    if (!['prompt', 'session-start', 'stop'].includes(args[0]!)) throw new SurfaceError('Unknown hook.', 2);
    return (await import('../hooks/run.js')).runHook(args[0]!);
  }
  if (command === 'web') {
    count(0);
    const port = values.port === undefined ? undefined : Number(values.port);
    if (port !== undefined && (!/^\d+$/.test(values.port!) || !Number.isInteger(port) || port > 65535)) {
      throw new SurfaceError('Port must be an integer between 0 and 65535.', 2);
    }
    const { startWeb } = await import('../web/server.js');
    const viewer = await startWeb({ port, open: !values['no-open'] });
    console.log(viewer.url);
    process.once('SIGINT', () => { viewer.close().catch(() => { process.exitCode = 1; }); });
    return;
  }
  if (command === 'mcp') { count(0); return (await import('../mcp/server.js')).serve(); }
  const store = await loadStore();
  function print(value: unknown) {
    if (values.json) console.log(JSON.stringify(value));
    else if (Array.isArray(value)) {
      for (const row of value) console.log([row.id, row.project, row.status, 'done' in row ? (row.done ? '[x]' : '[ ]') : null, row.text ?? row.snippet].filter(Boolean).join('  '));
    } else console.log(JSON.stringify(value, null, 2));
  }
  const [first = '', second = '', third = ''] = args;
  switch (command) {
    case 'init':
      count(0); return (await import('./init.js')).initialize(store, !!values.apply, values.settings, values['mcp-config']);
    case 'add-project': count(1, 2); return store.addProject(first, args[1]);
    case 'add-finding': {
      count(2);
      const type = values.type as FindingType | undefined;
      if (type !== undefined && !findingTypes.includes(type)) throw new SurfaceError('Unknown finding type.', 4);
      return print(store.addFinding(first, second, { type }));
    }
    case 'findings': count(1); return print(store.getFindings(first));
    case 'search': count(1); return print(store.search(first, { project: values.project }));
    case 'tasks':
      if (first === 'add') { count(3); return print(store.addTask(second, third)); }
      if (first === 'done') { count(3); return store.completeTask(second, third); }
      if (first === 'list') { count(2); return print(store.getTasks(second)); }
      break;
    case 'session':
      if (first === 'start') { count(1, 2); return print(store.startSession(args[1])); }
      if (first === 'end') { count(3); return store.endSession(second, third); }
      break;
    case 'supersede': count(3); return store.supersede(first, second, third);
    case 'retract': count(3); return store.retract(first, second, third);
    case 'contradict': count(4); return store.contradict(first, second, third, args[3]!);
    case 'sync': count(0); return (await import('./sync.js')).sync(store.root);
    case 'reindex': count(0); return store.reindex();
    case 'doctor': {
      count(0);
      const checks = (await import('./doctor.js')).checkStore(store.root);
      if (Object.values(checks).includes(false)) process.exitCode = 1;
      return print(checks);
    }
  }
  throw new SurfaceError('Unknown command. See --help.', 2);
}

main().catch(error => {
  const failure = describeError(error);
  console.error('verdigris: ' + failure.message);
  process.exitCode = failure.status;
});
