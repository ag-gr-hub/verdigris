import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const repo = resolve(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));

test('package metadata is complete', () => {
  for (const key of ['description', 'keywords', 'repository', 'homepage', 'bugs', 'license', 'engines', 'files', 'bin']) assert.ok(pkg[key], key);
  assert.equal(pkg.license, 'MIT');
  assert.match(pkg.engines.node, /^>=22\.13/);
  for (const bin of Object.values(pkg.bin) as string[]) assert.ok(bin.startsWith('dist/'), bin);
  assert.equal(pkg.scripts.prepack, 'npm run build');
});

test('the package ships only the build, readme, licence and changelog', { skip: existsSync(join(repo, 'dist/cli/main.js')) ? false : 'run npm run build first' }, () => {
  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const files: string[] = JSON.parse(out)[0].files.map((f: { path: string }) => f.path);
  const stray = files.filter(f => !/^dist\/(cli|core|hooks|mcp|web)\//.test(f) && !['package.json', 'README.md', 'LICENSE', 'CHANGELOG.md'].includes(f));
  assert.deepEqual(stray, []);
  for (const needed of ['dist/cli/main.js', 'dist/mcp/server.js', 'dist/web/ui/index.html', 'dist/web/ui/app.js', 'LICENSE']) assert.ok(files.includes(needed), needed);
  assert.ok(!files.some(f => f.endsWith('.ts') || f.startsWith('test/') || f.startsWith('src/')));
});
