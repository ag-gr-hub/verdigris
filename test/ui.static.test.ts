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

const TYPES = ['decision', 'pitfall', 'pattern', 'bug', 'workaround', 'context'];

test('type and age colours are defined once per theme and the graph reads them', () => {
  const css = read('style.css');
  for (const name of [...TYPES.map(t => 't-' + t), 'age-0', 'age-1', 'age-2', 'age-3', 'age-4']) {
    assert.equal(css.match(new RegExp(`--${name}:`, 'g'))?.length, 2, `${name}: one light and one dark value`);
  }
  const graph = read('graph.js');
  assert.match(graph, /getPropertyValue/);
  assert.match(graph, /'--age-' \+ i/);
  assert.doesNotMatch(graph, /#[0-9a-f]{6}\b/i, 'graph takes its colours from the stylesheet');
});

test('brand assets come from assets/brand and stay in step with it', () => {
  const brand = resolve(import.meta.dirname, '../assets/brand');
  const icon = read('icon.svg');
  assert.equal(icon, readFileSync(join(brand, 'favicon.svg'), 'utf8'), 'favicon is the brand file');
  assert.doesNotMatch(icon, /<script|<image|<foreignObject|\bon[a-z]+=|href=/i, 'no scripts, images or links');
  assert.deepEqual(readFileSync(join(ui, 'apple-touch-icon.png')), readFileSync(join(brand, 'favicon-180.png')));
  assert.match(html, /<link rel="icon" href="\.\/icon\.svg" type="image\/svg\+xml">/);
  assert.match(html, /<link rel="apple-touch-icon" href="\.\/apple-touch-icon\.png">/);
  // The inline mark uses the brand paths; theme colours replace the fixed fills.
  const mark = readFileSync(join(brand, 'mark-light.svg'), 'utf8');
  for (const [, d] of mark.matchAll(/ d="([^"]+)"/g)) assert.ok(html.includes(`d="${d}"`), 'mark path ' + d);
  for (const t of [...TYPES, 'none']) assert.match(html, new RegExp(`<symbol id="g-${t}"`), `glyph for ${t}`);

  const tokens = JSON.parse(readFileSync(join(brand, 'tokens.json'), 'utf8'));
  const { light, dark } = themes();
  const same = (theme: Map<string, string>, v: string, hex: string) => assert.equal(theme.get(v)!.toLowerCase(), hex.toLowerCase(), v);
  for (const [theme, t] of [[light, tokens.light], [dark, tokens.dark]] as const) {
    same(theme, '--bg', t.paper); same(theme, '--surface', t.surface); same(theme, '--text', t.ink); same(theme, '--text-2', t.muted);
    same(theme, '--accent', t.accent); same(theme, '--copper', t.copper); same(theme, '--danger', t.danger); same(theme, '--warn', t.warning);
  }
  const ramp = Object.values(tokens.ramp) as string[];
  ramp.forEach((hex, i) => same(light, '--age-' + i, hex));
  assert.equal(light.get('--serif'), tokens.font.display, 'wordmark face is the brand display face');
});

test('theme loads before the stylesheet and printing is plain', () => {
  assert.ok(html.indexOf('<script src="./theme.js"></script>') < html.indexOf('style.css'), 'theme applies before first paint');
  const css = read('style.css');
  assert.match(css, /@media print \{/);
  assert.match(read('theme.js'), /beforeprint/);
});

test('patina textures are local and switch off for high contrast and reduced transparency', () => {
  const css = read('style.css');
  for (const m of css.matchAll(/url\(("|')?([^"')]+)/g)) {
    if (m[2]!.startsWith('%23')) continue; // a filter reference inside the inline SVG
    assert.match(m[2]!, /^data:image\/svg\+xml,/, 'only inline SVG data');
  }
  assert.match(css, /@media \(prefers-contrast: more\), \(prefers-reduced-transparency: reduce\) \{\s*:root \{ --page-texture: none; --rail-texture: none; --empty-texture: none; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

// ---------- contrast ----------

type RGBA = [number, number, number, number];

function themes(): { light: Map<string, string>; dark: Map<string, string> } {
  const css = read('style.css');
  const block = (from: number) => {
    const open = css.indexOf('{', from);
    let depth = 0;
    for (let i = open; i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
    }
    throw new Error('unbalanced');
  };
  const vars = (text: string) => new Map([...text.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map(m => [m[1]!, m[2]!.trim()]));
  const light = vars(block(css.indexOf(':root {')));
  const dark = new Map([...light, ...vars(block(css.indexOf(':root[data-theme="dark"] {')))]);
  return { light, dark };
}

function parse(value: string, theme: Map<string, string>): RGBA {
  const v = value.trim();
  const ref = /^var\((--[a-z0-9-]+)\)$/.exec(v);
  if (ref) return parse(theme.get(ref[1]!)!, theme);
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1]!.slice(i, i + 2), 16)).concat(1) as RGBA;
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(v);
  if (rgb) return [+rgb[1]!, +rgb[2]!, +rgb[3]!, rgb[4] ? +rgb[4] : 1];
  throw new Error('cannot parse colour ' + v);
}

const over = (top: RGBA, bottom: RGBA): RGBA =>
  [0, 1, 2].map(i => top[i]! * top[3] + bottom[i]! * (1 - top[3])).concat(1) as RGBA;
// color-mix(in srgb, a p%, b): straight interpolation of the encoded channels.
const mix = (a: RGBA, b: RGBA, p: number): RGBA => [0, 1, 2].map(i => a[i]! * p + b[i]! * (1 - p)).concat(1) as RGBA;
const fade = (a: RGBA, p: number): RGBA => [a[0], a[1], a[2], a[3] * p];

function luminance([r, g, b]: RGBA): number {
  const lin = (c: number) => { const s = c / 255; return s <= .03928 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; };
  return .2126 * lin(r) + .7152 * lin(g) + .0722 * lin(b);
}
function ratio(a: RGBA, b: RGBA): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + .05) / (y! + .05);
}

for (const name of ['light', 'dark'] as const) {
  test(`text and badge colours meet WCAG AA in the ${name} theme`, () => {
    const theme = themes()[name];
    const c = (v: string) => parse(`var(${v})`, theme);
    const surfaces = ['--bg', '--surface', '--surface-2', '--surface-3'];
    const failures: string[] = [];
    const check = (label: string, fg: RGBA, bg: RGBA, min = 4.5) => {
      const r = ratio(over(fg, bg), bg);
      if (r < min) failures.push(`${label}: ${r.toFixed(2)}`);
    };
    for (const text of ['--text', '--text-2', '--text-3']) for (const bg of surfaces) check(`${text} on ${bg}`, c(text), c(bg));
    for (const bg of ['--surface', '--bg', '--surface-2']) {
      check(`--accent-text on ${bg}`, c('--accent-text'), c(bg));
      check(`--copper-text on ${bg}`, c('--copper-text'), c(bg));
      check(`--danger on ${bg}`, c('--danger'), c(bg));
    }
    check('--accent-text on --accent-soft', c('--accent-text'), over(c('--accent-soft'), c('--surface')));
    check('--copper-text on --copper-soft', c('--copper-text'), over(c('--copper-soft'), c('--surface')));
    check('--on-copper on --copper', c('--on-copper'), c('--copper'));
    check('--on-copper on --copper-hover', c('--on-copper'), c('--copper-hover'));
    check('--on-accent on --accent', c('--on-accent'), c('--accent'));
    check('--on-copper on --danger', c('--on-copper'), c('--danger'));
    check('--text on --danger-soft', c('--text'), over(c('--danger-soft'), c('--surface')));
    check('toast', c('--bg'), c('--text'));
    // Canvas labels: names on the graph background and term chips.
    check('graph label', c('--text'), c('--graph-bg'));
    check('graph secondary label', c('--text-2'), c('--graph-bg'));
    check('term chip label', c('--text-2'), c('--graph-term'));
    check('timeline date', c('--text'), c('--surface'));
    // Badges: the tint over a row, plain or hovered; text is the colour mixed toward --text.
    const badgeColours = [...TYPES.map(t => '--t-' + t), '--t-none', '--warn', '--text-3', '--copper'];
    for (const v of badgeColours) {
      for (const bg of ['--surface', '--surface-2']) {
        const tint = over(fade(c(v), .12), c(bg));
        check(`badge ${v} on ${bg}`, mix(c(v), c('--text'), .72), tint);
      }
    }
    // Non-text marks need 3:1: glyphs, age dots and the focus ring against the page.
    for (const v of [...TYPES.map(t => '--t-' + t), '--focus', '--accent', '--copper']) check(`mark ${v} on --surface`, c(v), c('--surface'), 3);
    for (const v of ['--age-0', '--age-4']) check(`age ${v} on --surface`, c(v), c('--surface'), 3);
    assert.deepEqual(failures, []);
  });
}
