// Runs the code samples the docs mark as runnable (```sh runnable), each in its own
// sandbox: a fresh store, home folder and working folder in a temporary directory, with
// `vg` and `verdigris` on the PATH running this checkout's CLI. A sample passes when bash
// runs it to the end with -euo pipefail and its output holds every piece of text the
// fence's expect="a|b" attribute lists. Nothing touches ~/.verdigris.
//
//   node scripts/site/samples.mjs [FILE.md ...]

import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseInfo } from './markdown.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export function findSamples(files) {
  const samples = [];
  for (const file of files) {
    const lines = readFileSync(join(ROOT, file), 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const open = /^(\s*)(`{3,})(.*)$/.exec(lines[i]);
      if (!open) continue;
      const info = parseInfo(open[3].trim());
      const body = [];
      let j = i + 1;
      while (j < lines.length && !new RegExp('^\\s*`{' + open[2].length + ',}\\s*$').test(lines[j])) body.push(lines[j++]);
      if (info.flags.has('runnable')) samples.push({ file, line: i + 1, lang: info.lang, code: body.join('\n'), expect: info.attrs.expect?.split('|') ?? [] });
      i = j;
    }
  }
  return samples;
}

export function runSample(sample) {
  const dir = mkdtempSync(join(tmpdir(), 'verdigris-sample-'));
  try {
    const bin = join(dir, 'bin');
    const home = join(dir, 'home');
    const work = join(dir, 'work');
    for (const d of [bin, home, work]) mkdirSync(d, { recursive: true });
    const windows = process.platform === 'win32';
    const shell = windows && process.env.ProgramFiles ? join(process.env.ProgramFiles, 'Git/bin/bash.exe') : '';
    const nativeStore = windows ? 'export VERDIGRIS_HOME="$(cygpath -aw "$VERDIGRIS_HOME")"\n' : '';
    for (const name of ['vg', 'verdigris']) {
      writeFileSync(join(bin, name), `#!/bin/sh\n${nativeStore}exec "$VG_SAMPLE_NODE" --no-warnings --experimental-strip-types "$VG_SAMPLE_ENTRY" "$@"\n`);
      if (!windows) chmodSync(join(bin, name), 0o755);
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^PATH$/i.test(k) && !/^(VERDIGRIS_|GIT_|CLAUDE_CONFIG_DIR|CODEX_HOME|COPILOT_HOME|CLINE_)/.test(k)));
    Object.assign(env, {
      PATH: [bin, process.env.PATH].join(delimiter), HOME: home, USERPROFILE: home,
      VG_SAMPLE_NODE: process.execPath, VG_SAMPLE_ENTRY: join(ROOT, 'src/cli/main.ts'), VERDIGRIS_HOME: join(dir, 'store'), NO_COLOR: '1',
      GIT_AUTHOR_NAME: 'Docs', GIT_AUTHOR_EMAIL: 'docs@example.invalid', GIT_COMMITTER_NAME: 'Docs', GIT_COMMITTER_EMAIL: 'docs@example.invalid',
      GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
    });
    writeFileSync(join(home, '.gitconfig'), '[init]\n\tdefaultBranch = main\n');
    const r = spawnSync(shell && existsSync(shell) ? shell : 'bash', ['-euo', 'pipefail', '-c', sample.code], { cwd: work, env, encoding: 'utf8', timeout: 60000 });
    const missing = (sample.expect ?? []).filter(e => !(r.stdout ?? '').includes(e));
    const stderr = r.stderr + (r.error ? String(r.error) : '') + (missing.length ? `\nexpected in the output: ${missing.join(', ')}` : '');
    return { ok: r.status === 0 && !missing.length, status: r.status, stdout: r.stdout, stderr };
  } finally {
    // On Windows a process the sample just killed can hold the folder for a moment.
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      console.warn('Could not remove the sample directory:', error.message);
    }
  }
}

export function docFiles() {
  const walk = d => readdirSync(join(ROOT, d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]);
  return ['README.md', 'CONTRIBUTING.md', ...walk('docs').filter(f => f.endsWith('.md'))].map(f => relative(ROOT, join(ROOT, f)).replaceAll('\\', '/'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2).length ? process.argv.slice(2) : docFiles();
  const samples = findSamples(files);
  let failed = 0;
  for (const s of samples) {
    const r = runSample(s);
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${s.file}:${s.line}`);
    if (!r.ok) { failed++; console.log((r.stdout + r.stderr).split('\n').slice(-15).join('\n')); }
  }
  console.log(`${samples.length - failed} of ${samples.length} samples ran`);
  process.exitCode = failed ? 1 : 0;
}
