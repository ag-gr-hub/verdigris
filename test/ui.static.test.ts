import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const ui = resolve(import.meta.dirname, '../src/web/ui');
const read = (f: string) => readFileSync(join(ui, f), 'utf8');
const html = read('index.html');
const scripts = readdirSync(ui).filter(f => f.endsWith('.js')).map(f => [f, read(f)] as const);

test('page markup stays within the content security policy', () => {
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, 'no inline script blocks');
  assert.doesNotMatch(html, /\s(?:style|on[a-z]+)\s*=/i, 'no inline style or event attributes');
  assert.doesNotMatch(html, /<style[\s>]/i, 'no style blocks');
  assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org\/)/i, 'no external resources');
  for (const [, src] of scripts) assert.doesNotMatch(src, /https?:\/\/(?!www\.w3\.org\/)/i);
  assert.doesNotMatch(read('style.css'), /@import|url\(\s*['"]?https?:/i);
});

test('scripts never write markup from strings', () => {
  for (const [name, src] of scripts) {
    assert.doesNotMatch(src, /\.(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write/, name);
    assert.doesNotMatch(src, /setAttribute\(\s*['"]style['"]/, name);
    assert.doesNotMatch(src, /\beval\(|new Function\(/, name);
  }
});

test('every element the app looks up exists in the page', () => {
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
  const used = new Set<string>();
  const created = new Set<string>();
  for (const [, src] of scripts) {
    for (const m of src.matchAll(/\$\('([^']+)'\)/g)) used.add(m[1]!);
    for (const m of src.matchAll(/\bid: '([^']+)'/g)) created.add(m[1]!);
  }
  for (const id of used) {
    if (id.startsWith('view-') || created.has(id)) continue;
    assert.ok(ids.has(id), `#${id} is used by the app but missing from index.html`);
  }
  for (const view of ['projects', 'findings', 'tasks', 'graph']) assert.ok(ids.has('view-' + view));
});

test('icons referenced by the app are defined in the sprite', () => {
  const symbols = new Set([...html.matchAll(/<symbol id="i-([^"]+)"/g)].map(m => m[1]));
  const used = new Set<string>();
  for (const [, src] of scripts) for (const m of src.matchAll(/icon\('([a-z-]+)'/g)) used.add(m[1]!);
  for (const m of html.matchAll(/href="#i-([a-z-]+)"/g)) used.add(m[1]!);
  for (const m of read('app.js').matchAll(/emptyState\('([a-z-]+)'/g)) used.add(m[1]!);
  for (const name of used) assert.ok(symbols.has(name), `icon ${name} missing`);
});

test('controls carry accessible names', () => {
  for (const m of html.matchAll(/<(input|select|textarea)\b[^>]*>/g)) {
    const tag = m[0];
    if (/type="checkbox"/.test(tag) && /role="switch"/.test(tag)) continue; // labelled by the wrapping label text
    const before = html.slice(0, m.index);
    const insideLabel = before.lastIndexOf('<label') > before.lastIndexOf('</label>');
    assert.ok(insideLabel || /aria-label=/.test(tag), `unlabelled control: ${tag}`);
  }
  for (const m of html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)) {
    const text = m[1]!.replace(/<[^>]+>/g, '').trim();
    assert.ok(text || /aria-label=/.test(m[0]), `button without a name: ${m[0].slice(0, 80)}`);
  }
});

test('type colours are defined once and shared by badges and the graph', () => {
  const css = read('style.css');
  for (const t of ['decision', 'pitfall', 'pattern', 'bug', 'workaround', 'context']) {
    assert.equal(css.match(new RegExp(`--t-${t}:`, 'g'))?.length, 2, `${t}: one light and one dark value`);
  }
  assert.match(read('graph.js'), /getPropertyValue/);
  assert.doesNotMatch(read('graph.js'), /#[0-9a-f]{6}\b/i, 'graph takes its colours from the stylesheet');
});
