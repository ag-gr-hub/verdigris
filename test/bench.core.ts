// Search and index timings on a synthetic store. Not part of npm test.
// Run: node --no-warnings --experimental-strip-types test/bench.core.ts [findings] [projects]

import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { execFileSync } from 'node:child_process';
import { openStore, FINDING_TYPES } from '../src/core/store.ts';

const total = Number(process.argv[2] ?? 10_000);
const projectCount = Number(process.argv[3] ?? 20);

const vocab = ('cache redis postgres migration index query timeout retry webhook queue worker deploy docker ' +
  'kubernetes ingress tls certificate auth token session cookie cors proxy nginx build webpack vite eslint ' +
  'typescript schema graphql rest pagination cursor batch stream buffer memory leak profile latency ' +
  'throughput lock deadlock transaction isolation replica backup restore logging metrics tracing alert ' +
  'flaky test fixture mock snapshot ci pipeline artifact release version semver changelog config env secret')
  .split(' ');

let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
const sentence = () => Array.from({ length: 8 + Math.floor(rand() * 14) }, () => pick(vocab)).join(' ');

const root = mkdtempSync(join(tmpdir(), 'vg-bench-'));
const ms = (t0: number) => `${(performance.now() - t0).toFixed(1)} ms`;

try {
  const perProject = Math.ceil(total / projectCount);
  for (let p = 0; p < projectCount; p++) {
    const name = `project-${p}`;
    mkdirSync(join(root, name), { recursive: true });
    const lines = [`# ${name} findings`, ''];
    for (let i = 0; i < perProject; i++) {
      if (i % 25 === 0) {
        const d = new Date(Date.UTC(2024, 0, 1) + (p * perProject + i) * 3_600_000 * 2);
        lines.push(`## ${d.toISOString().slice(0, 10)}`, '');
      }
      const id = `f${(p * perProject + i).toString(16).padStart(8, '0')}`;
      lines.push(`- [${pick(FINDING_TYPES)}] ${sentence()} <!-- id:${id} status:active -->`);
      if (i % 25 === 24) lines.push('');
    }
    writeFileSync(join(root, name, 'FINDINGS.md'), `${lines.join('\n')}\n`);
    writeFileSync(join(root, name, 'summary.md'), `# ${name}\n\n${sentence()}\n`);
    writeFileSync(join(root, name, 'tasks.md'), `# ${name} tasks\n\n- [ ] ${sentence()}\n`);
  }
  console.log(`store: ${total} findings over ${projectCount} projects in ${root}`);

  const queries = ['redis cache timeout', 'postgres migration deadlock', 'flaky ci test fixture',
    'tls certificate nginx proxy', 'memory leak profile', 'webhook retry queue worker'];

  let s = openStore(root);
  let t0 = performance.now();
  s.reindex();
  console.log(`full rebuild (reindex):          ${ms(t0)}`);
  s.close();

  // Cold: a fresh process-like open against an up-to-date index, first query.
  t0 = performance.now();
  s = openStore(root);
  s.search(queries[0]!, { limit: 8 });
  console.log(`cold search (open + first query): ${ms(t0)}`);

  const times: number[] = [];
  for (let r = 0; r < 20; r++) {
    for (const q of queries) {
      const t = performance.now();
      s.search(q, { limit: 8 });
      times.push(performance.now() - t);
    }
  }
  times.sort((a, b) => a - b);
  const pct = (p: number) => times[Math.min(times.length - 1, Math.floor(p * times.length))]!.toFixed(2);
  console.log(`warm search over ${times.length} runs: p50 ${pct(0.5)} ms, p95 ${pct(0.95)} ms, max ${pct(1)} ms`);

  t0 = performance.now();
  s.addFinding('project-0', 'redis cache stampede on deploy', { type: 'pitfall' });
  console.log(`addFinding:                      ${ms(t0)}`);
  t0 = performance.now();
  s.search('redis cache stampede', { limit: 8 });
  console.log(`search after a write (rebuild):  ${ms(t0)}`);
  s.close();

  // Cold in a new process: module load, open, freshness check and one query.
  const storeUrl = new URL('../src/core/store.ts', import.meta.url).href;
  const child = `const t0 = performance.now(); const { openStore } = await import(${JSON.stringify(storeUrl)});
    const t1 = performance.now(); openStore(${JSON.stringify(root)}).search('redis cache timeout', { limit: 8 });
    console.log((t1 - t0).toFixed(1), (performance.now() - t1).toFixed(1));`;
  const runs: string[] = [];
  for (let i = 0; i < 3; i++) {
    t0 = performance.now();
    const out = execFileSync(process.execPath, ['--no-warnings', '--experimental-strip-types', '--input-type=module', '-e', child], { encoding: 'utf8' }).trim();
    const [load, query] = out.split(' ');
    runs.push(`import ${load} ms + open/search ${query} ms (process wall ${ms(t0)})`);
  }
  console.log(`cold, new process:\n  ${runs.join('\n  ')}`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
