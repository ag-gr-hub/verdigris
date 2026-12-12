// Knowledge graph on a canvas. Projects are hubs, their findings sit in a neighbourhood
// around them, and terms shared between projects sit between the projects that use them.
// Colour is age, copper when new and verdigris once settled, scaled to the store's own
// history; type is the shape of a finding and the colour of its share of the hub's ring.
//
// Everything that changes is eased from the paint loop: presence (findings fade and grow
// in, hubs grow with their count), the displayed date (the slider sets a target and the
// picture follows), highlight and dimming. With reduced motion every change is a step.
// Optional ambient motion (a slow drift, breathing hubs, light travelling along the links
// of what is in focus) runs at a low frame rate, stops when the pointer has been idle,
// and never runs while the tab or the graph is hidden.

const DAY = 86400000;
const YEAR = 365;
const LUT = 128;              // colour steps from copper to verdigris: finer than the eye can tell
const MIN_SPAN = 21;          // days; a store younger than this still spans the whole ramp over three weeks
const AGE_CURVE = .72;        // < 1 spreads the young end, where most findings are
const TAU = .11;              // seconds; presence reaches 95% in about a third of a second
const CURSOR_TAU = .085;
const TERM_ZOOM = 1.15;
const FINDING_ZOOM = 2.8;
const AREA_PER_FINDING = 140;
const TAU2 = Math.PI * 2;
const TYPE_KEYS = ['decision', 'pitfall', 'pattern', 'bug', 'workaround', 'context'];
const STAGES = ['Fresh', 'Recent', 'Weathering', 'Mature', 'Settled'];

export function graphSubset(data, project, terms) {
  const members = new Set(data.nodes.filter(n => !project || n.project === project || (n.kind === 'project' && n.label === project)).map(n => n.id));
  if (project && terms) {
    for (const e of data.edges) if (e.kind === 'shares' && members.has(e.source)) members.add(e.target);
  }
  const nodes = data.nodes.filter(n => members.has(n.id) && (terms || n.kind !== 'term'));
  const ids = new Set(nodes.map(n => n.id));
  return { nodes, edges: data.edges.filter(e => ids.has(e.source) && ids.has(e.target)) };
}

// Days since the epoch for a YYYY-MM-DD string, in UTC so daylight saving never shifts it.
export function dayNumber(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day || '');
  return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY) : null;
}

export function todayNumber() {
  const d = new Date();
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
}

export function dayLabel(n, opts = { year: 'numeric', month: 'short', day: 'numeric' }) {
  return new Date(Math.round(n) * DAY).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });
}

// Five named stages over a year, shared by the row dots.
export function ageStage(days) {
  return Math.max(0, Math.min(4, Math.round(days / (YEAR / 4))));
}
export const stageName = i => STAGES[i];

export function ageText(days) {
  days = Math.round(days);
  if (days <= 0) return 'new today';
  if (days === 1) return '1 day old';
  if (days < 14) return days + ' days old';
  if (days < 60) return Math.round(days / 7) + ' weeks old';
  if (days < 548) return Math.round(days / 30.4) + ' months old';
  const years = Math.round(days / 36.5) / 10;
  return years + ' years old';
}

// Position on the copper-to-verdigris ramp (0..1) of something `age` days old, in a store
// whose history spans `span` days, and the inverse for the legend.
export const patinaSpan = (start, end) => Math.max(MIN_SPAN, end - start);
export const patina = (age, span) => Math.pow(Math.max(0, Math.min(1, age / span)), AGE_CURVE);
export const patinaAge = (u, span) => Math.pow(Math.max(0, Math.min(1, u)), 1 / AGE_CURVE) * span;

// Shortens from the middle so names that share a long prefix stay distinct:
// "flowchart-sequence-designer-angular" becomes "flowchart-seq…-angular".
export function middleTruncate(text, maxWidth, measure) {
  if (measure(text) <= maxWidth) return text;
  const cut = text.lastIndexOf('-');
  let tail = cut > 0 && text.length - cut <= 12 ? text.slice(cut) : text.slice(-Math.ceil(text.length * .35));
  if (measure('…' + tail) > maxWidth * .7) tail = tail.slice(-Math.max(3, Math.floor(tail.length / 2)));
  let lo = 1, hi = text.length - tail.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(text.slice(0, mid) + '…' + tail) <= maxWidth) lo = mid; else hi = mid - 1;
  }
  return text.slice(0, lo).replace(/[-_.\s]+$/, '') + '…' + tail;
}

// ---------- drawing primitives ----------

function glyphPath(ctx, type, x, y, r) {
  ctx.beginPath();
  switch (type) {
    case 'decision':
      ctx.moveTo(x, y - r * 1.2); ctx.lineTo(x + r * 1.2, y); ctx.lineTo(x, y + r * 1.2); ctx.lineTo(x - r * 1.2, y);
      break;
    case 'pitfall':
      ctx.moveTo(x, y - r * 1.2); ctx.lineTo(x + r * 1.15, y + r * .85); ctx.lineTo(x - r * 1.15, y + r * .85);
      break;
    case 'pattern':
      for (let i = 0; i < 6; i++) {
        const a = Math.PI / 6 + i * Math.PI / 3;
        const px = x + Math.cos(a) * r * 1.08, py = y + Math.sin(a) * r * 1.08;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      break;
    case 'bug': {
      const s = r * .9, c = r * .3;
      ctx.moveTo(x - s + c, y - s); ctx.arcTo(x + s, y - s, x + s, y + s, c); ctx.arcTo(x + s, y + s, x - s, y + s, c);
      ctx.arcTo(x - s, y + s, x - s, y - s, c); ctx.arcTo(x - s, y - s, x + s, y - s, c);
      break;
    }
    case 'workaround': {
      const a = r * 1.1, b = r * .4;
      ctx.moveTo(x - b, y - a); ctx.lineTo(x + b, y - a); ctx.lineTo(x + b, y - b); ctx.lineTo(x + a, y - b); ctx.lineTo(x + a, y + b);
      ctx.lineTo(x + b, y + b); ctx.lineTo(x + b, y + a); ctx.lineTo(x - b, y + a); ctx.lineTo(x - b, y + b); ctx.lineTo(x - a, y + b);
      ctx.lineTo(x - a, y - b); ctx.lineTo(x - b, y - b);
      break;
    }
    default:
      ctx.arc(x, y, r, 0, Math.PI * 2);
  }
  ctx.closePath();
}

function mix(a, b, t) {
  return [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * t));
}

// Colours are read from the stylesheet whenever the theme changes. Many are written as
// color-mix() over the brand tokens, so each is resolved by the browser on a hidden
// element and painted onto a one-pixel canvas to read back plain sRGB.
function readTheme(probe) {
  const css = getComputedStyle(document.documentElement);
  const v = name => css.getPropertyValue(name).trim();
  const swatch = document.createElement('span');
  swatch.hidden = true;
  document.body.append(swatch);
  const channels = name => {
    swatch.style.setProperty('color', `var(${name}, transparent)`);
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = 'transparent';
    probe.fillStyle = getComputedStyle(swatch).color;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const colour = name => {
    const [r, g, b, a] = channels(name);
    return a < 1 ? `rgba(${r},${g},${b},${a.toFixed(3)})` : `rgb(${r},${g},${b})`;
  };
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  // The ramp is interpolated between the five stops into a fine lookup table, so colour
  // drifts continuously with age instead of jumping between bands.
  const stops = [0, 1, 2, 3, 4].map(i => channels('--age-' + i));
  const rgb = Array.from({ length: LUT }, (_, i) => {
    const t = (i / (LUT - 1)) * 4;
    const lo = Math.min(3, Math.floor(t));
    return mix(stops[lo], stops[lo + 1], t - lo);
  });
  const ages = rgb.map(c => `rgb(${c[0]},${c[1]},${c[2]})`);
  const types = Object.fromEntries([...TYPE_KEYS, 'none'].map(t => [t, colour('--t-' + t)]));
  const shadow = channels('--graph-shadow');
  const theme = {
    ages, rgb, rgba, types, text: colour('--text'), text2: colour('--text-2'), text3: colour('--text-3'), bg: colour('--graph-bg'), edge: colour('--graph-edge'),
    term: colour('--graph-term'), termLine: colour('--graph-term-line'), hub: colour('--graph-hub'), danger: colour('--danger'),
    copper: colour('--copper'), copperRgb: channels('--copper'), accent: colour('--accent'), surface: colour('--surface'), focus: colour('--focus'),
    flow: colour('--graph-flow'), flowRgb: channels('--graph-flow'), coreText: colour('--graph-core-text'),
    shadow: rgba(shadow, shadow[3].toFixed(3)), shadowRgb: shadow, edgeRgb: channels('--graph-edge'),
    font: v('--font') || 'system-ui, sans-serif',
  };
  swatch.remove();
  return theme;
}

// Screen radius of a finding glyph: grows with zoom, a little slower than the layout.
const findingRadius = k => Math.max(1.3, Math.min(9, 4.2 * Math.pow(k, .92)));

const ease = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = t => 1 - Math.pow(1 - t, 3);
const clamp01 = t => (t < 0 ? 0 : t > 1 ? 1 : t);

// A stable number in 0..1 from an id, for phases and staggers.
function hash01(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 100000) / 100000;
}

// ---------- layout ----------

// Hubs settle where projects that share many terms sit close and unrelated ones drift
// apart, inside an ellipse shaped like the canvas so a wide screen is used across its
// width and a phone down its height. Findings fill each neighbourhood oldest first like
// growth rings; terms sit between the projects that use them, pulled towards the one that
// uses them most. All of it runs once, deterministically, when the data or filter
// changes, never while the timeline moves, so nothing jumps while scrubbing.
function layout(nodes, edges, byId, aspect) {
  const hubs = nodes.filter(n => n.kind === 'project');
  const hubOf = new Map(hubs.map(h => [h.project || h.label, h]));
  const terms = nodes.filter(n => n.kind === 'term');
  for (const h of hubs) h.members = [];
  const loose = [];
  for (const n of nodes) {
    if (n.kind !== 'finding') continue;
    const h = hubOf.get(n.project);
    if (h) h.members.push(n); else loose.push(n);
  }
  for (const h of hubs) {
    h.members.sort((a, b) => (a.created ?? 0) - (b.created ?? 0) || (a.id < b.id ? -1 : 1));
    const count = h.members.length;
    h.inner = 10 + 2.6 * Math.sqrt(Math.max(count, 1)) + 10;
    h.disc = Math.sqrt(h.inner * h.inner + count * AREA_PER_FINDING / Math.PI) + 8;
  }

  // Which projects each term touches, and how strongly projects are related through terms.
  for (const t of terms) t.links = new Map();
  const linked = new Map(terms.map(t => [t, []]));
  for (const e of edges) {
    if (e.kind !== 'shares') continue;
    const a = byId.get(e.source), b = byId.get(e.target);
    const term = a?.kind === 'term' ? a : b?.kind === 'term' ? b : null;
    const finding = term === a ? b : a;
    if (!term || !finding) continue;
    term.links.set(finding.project, (term.links.get(finding.project) || 0) + 1);
    linked.get(term).push(finding);
  }
  const affinity = new Map();
  const key = (a, b) => (a < b ? a + '\n' + b : b + '\n' + a);
  for (const t of terms) {
    const ps = [...t.links.keys()];
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const k = key(ps[i], ps[j]);
      affinity.set(k, (affinity.get(k) || 0) + Math.min(t.links.get(ps[i]), t.links.get(ps[j])));
    }
  }
  const maxAffinity = Math.max(1, ...affinity.values());
  const name = h => h.project || h.label;

  // Start on a golden-angle spiral, biggest projects in the middle, then relax: related
  // pairs attract, every pair keeps its neighbourhoods apart, and an elliptical pull
  // keeps the whole picture the shape of the canvas.
  const gap = terms.length ? 34 : 22;
  const order = [...hubs].sort((a, b) => b.disc - a.disc || (name(a) < name(b) ? -1 : 1));
  const mean = order.reduce((s, h) => s + h.disc, 0) / Math.max(1, order.length);
  order.forEach((h, i) => {
    const a = i * 2.39996323, r = Math.sqrt(i) * mean * 1.9;
    h.x = Math.cos(a) * r * Math.sqrt(aspect);
    h.y = Math.sin(a) * r / Math.sqrt(aspect);
  });
  const sx = Math.sqrt(aspect), sy = 1 / sx;
  const pairs = [];
  for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) {
    pairs.push([order[i], order[j], (affinity.get(key(name(order[i]), name(order[j]))) || 0) / maxAffinity]);
  }
  for (let iter = 0; iter < 360 && order.length > 1; iter++) {
    const cool = 1 - iter / 400;
    for (const [a, b, w] of pairs) {
      let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
      if (d < .01) { dx = Math.cos(a.disc + b.disc); dy = Math.sin(a.disc + b.disc); d = 1; }
      const min = a.disc + b.disc + gap;
      let f = 0;
      if (d < min) f = (min - d) * .5;
      else if (w > 0) f = -(d - min) * .035 * w * cool;
      else f = Math.min(6, 1800 / d) * .02 * cool;     // unrelated projects give each other room
      const share = b.disc / (a.disc + b.disc);
      a.x -= dx / d * f * share; a.y -= dy / d * f * share;
      b.x += dx / d * f * (1 - share); b.y += dy / d * f * (1 - share);
    }
    for (const h of order) {
      h.x -= h.x * .012 * cool / sx;
      h.y -= h.y * .012 * cool / sy;
    }
  }
  // Centre the result, then turn it so its long axis lies along the canvas's long side.
  // Turning keeps every distance, so nothing that was apart can overlap.
  if (order.length) {
    const wsum = order.reduce((s, h) => s + h.disc, 0);
    const cx = order.reduce((s, h) => s + h.x * h.disc, 0) / wsum, cy = order.reduce((s, h) => s + h.y * h.disc, 0) / wsum;
    for (const h of order) { h.x -= cx; h.y -= cy; }
    if (order.length > 2) {
      let xx = 0, yy = 0, xy = 0;
      for (const h of order) { xx += h.x * h.x * h.disc; yy += h.y * h.y * h.disc; xy += h.x * h.y * h.disc; }
      const axis = .5 * Math.atan2(2 * xy, xx - yy);           // direction of greatest spread
      const turn = (aspect >= 1 ? 0 : Math.PI / 2) - axis;
      const c = Math.cos(turn), sn = Math.sin(turn);
      for (const h of order) { const x = h.x * c - h.y * sn; h.y = h.x * sn + h.y * c; h.x = x; }
    }
  }

  for (const h of hubs) {
    const count = h.members.length;
    const turn = hash01(name(h)) * Math.PI * 2;
    // A sunflower spiral out from the hub, leaving the space just below it for the label.
    let j = 0;
    h.members.forEach((f, i) => {
      let r, a;
      for (;;) {
        r = Math.sqrt(h.inner * h.inner + (j + .5) * AREA_PER_FINDING / Math.PI);
        a = j * 2.39996323 + turn;
        j++;
        const below = Math.abs(((a % TAU2) + TAU2) % TAU2 - Math.PI / 2) < .62;
        if (!(below && r < h.inner + 34)) break;
      }
      f.x = h.x + Math.cos(a) * r;
      f.y = h.y + Math.sin(a) * r;
      f.rank = count > 1 ? i / (count - 1) : 0;
      f.hub = h;
    });
    h.created = count ? h.members[0].created : null;
  }
  loose.forEach((f, i) => {
    const a = i * 2.39996323, r = 30 + Math.sqrt(i) * 12;
    f.x = Math.cos(a) * r; f.y = Math.sin(a) * r; f.rank = 0;
  });

  // Terms: the weighted middle of the hubs that use them, leaning towards the main user,
  // then kept apart from each other and outside every neighbourhood.
  for (const t of terms) {
    let wx = 0, wy = 0, ws = 0, top = null, topW = 0;
    for (const [p, n] of t.links) {
      const h = hubOf.get(p);
      if (!h) continue;
      wx += h.x * n; wy += h.y * n; ws += n;
      if (n > topW) { topW = n; top = h; }
    }
    if (!ws) { t.x = 0; t.y = 0; }
    else {
      t.x = wx / ws; t.y = wy / ws;
      if (top) { t.x += (top.x - t.x) * .25; t.y += (top.y - t.y) * .25; }
    }
    t.x += (hash01(t.id) - .5) * 8; t.y += (hash01(t.id + '.') - .5) * 8;
    t.tx = t.x; t.ty = t.y;
  }
  for (let iter = 0; iter < 160; iter++) {
    for (const t of terms) { t.x += (t.tx - t.x) * .03; t.y += (t.ty - t.y) * .03; }
    for (let i = 0; i < terms.length; i++) {
      for (let j = i + 1; j < terms.length; j++) {
        const a = terms[i], b = terms[j];
        let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        if (d < .01) { dx = Math.cos(i * 7 + j); dy = Math.sin(i * 7 + j); d = 1; }
        if (d < 34) {
          const p = (34 - d) / 2;
          a.x -= dx / d * p; a.y -= dy / d * p; b.x += dx / d * p; b.y += dy / d * p;
        }
      }
    }
    for (const t of terms) {
      for (const h of hubs) {
        let dx = t.x - h.x, dy = t.y - h.y, d = Math.hypot(dx, dy);
        const edge = h.disc + 14;
        if (d < edge) {
          if (d < .01) { dx = 1; dy = 0; d = 1; }
          t.x = h.x + dx / d * edge; t.y = h.y + dy / d * edge;
        }
      }
    }
  }
  for (const t of terms) {
    t.bundles = new Map();
    for (const f of linked.get(t)) {
      const hub = hubOf.get(f.project);
      if (!hub) continue;
      if (!t.bundles.has(hub)) t.bundles.set(hub, []);
      t.bundles.get(hub).push(f);
    }
    const fs = linked.get(t).map(f => f.created).filter(d => d !== null).sort((a, b) => a - b);
    t.created = fs.length > 1 ? fs[1] : fs[0] ?? null;
    t.linked = linked.get(t);
  }
}

// ---------- the graph ----------

export function createGraph(canvas, { tip, onSelect, onOpen, onHover, still = false } = {}) {
  const screen = canvas.getContext('2d');
  let ctx = screen;                     // swapped for an offscreen layer while the ambient cache is drawn
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const probe = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  let theme = readTheme(probe);
  let nodes = [], edges = [], byId = new Map(), adj = new Map();
  let hubs = [], findings = [], terms = [], ghosts = [];
  let width = 0, height = 0, dpr = 1;
  const view = { x: 0, y: 0, k: 1 };
  let hover = null, selected = null;
  let matches = null, matchList = [], matchIndex = -1;
  let today = todayNumber(), start = today, span = MIN_SPAN;
  let cursor = today, shown = today, applied = NaN;   // target date, displayed date, date last applied
  let frame = 0, frameKind = '', flight = null, settle = null, lastPaint = 0, cache = null;
  let sprites = new Map();
  let measures = 0, bundleCount = 0;
  let focusMix = 0, litKey = '', lit = null;
  let ripples = [];
  let ambientWanted = true, pageVisible = !document.hidden, onScreen = true, lastInput = performance.now(), ambientTimer = 0;
  const born = performance.now();

  // ----- helpers -----

  const screenX = x => (x - view.x) * view.k + width / 2;
  const screenY = y => (y - view.y) * view.k + height / 2;
  const worldX = sx => (sx - width / 2) / view.k + view.x;
  const worldY = sy => (sy - height / 2) / view.k + view.y;
  const motion = () => !reduceMotion.matches;
  const ambient = () => ambientWanted && !still && motion() && pageVisible && onScreen && width > 0;

  // Something changed: drop the ambient cache and draw a full frame.
  function invalidate() {
    cache = null;
    if (frame && frameKind === 'ambient') { cancelAnimationFrame(frame); frame = 0; }
    if (!frame) { frameKind = 'paint'; frame = requestAnimationFrame(paint); }
  }

  // While the view moves or the hover highlight changes on a high density screen the canvas drops to one pixel per CSS
  // pixel: a quarter of the pixels to fill each frame. Full resolution returns once it
  // has been still for a moment.
  let moving = false, stillTimer = 0;
  const targetRatio = () => (moving ? Math.min(1, devicePixelRatio || 1) : devicePixelRatio || 1);

  function applyBacking() {
    const ratio = targetRatio();
    const w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (ratio === dpr && canvas.width === w && canvas.height === h) return;
    dpr = ratio;
    canvas.width = w;
    canvas.height = h;
    invalidate();
  }

  function interacting(ms = 160) {
    if ((devicePixelRatio || 1) <= 1) return;
    clearTimeout(stillTimer);
    if (!moving) { moving = true; applyBacking(); }
    stillTimer = setTimeout(() => { moving = false; applyBacking(); }, ms);
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (w === width && h === height && targetRatio() === dpr) return;
    const first = !width;
    width = w; height = h;
    applyBacking();
    if (first) {
      if (nodes.length && Math.abs(Math.log((w / h) / layoutAspect)) > .35) relayout();
      fit(false);
    }
  }

  // One sprite per type, colour step and state, drawn at the largest size a finding ever
  // reaches and scaled down by drawImage, so zooming never redraws the cache.
  const SPRITE_R = 9;
  function sprite(type, colour, hollow) {
    const k = type + '|' + colour + '|' + (hollow ? 1 : 0) + '|' + dpr;
    let c = sprites.get(k);
    if (c) return c;
    const size = SPRITE_R;
    const px = Math.ceil((size * 1.3 + 3) * 2 * dpr);
    c = document.createElement('canvas');
    c.width = c.height = px;
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    const mid = px / dpr / 2;
    glyphPath(g, type, mid, mid, size);
    if (hollow) {
      g.lineWidth = size * .3;
      g.strokeStyle = theme.ages[colour];
      g.stroke();
    } else {
      g.lineJoin = 'round';
      g.lineWidth = size * .34;
      g.strokeStyle = theme.bg;
      g.stroke();
      g.fillStyle = theme.ages[colour];
      g.fill();
      if (type === 'none') {
        g.beginPath(); g.arc(mid, mid, size * .38, 0, Math.PI * 2); g.fillStyle = theme.bg; g.fill();
      }
    }
    c.half = px / dpr / 2;
    sprites.set(k, c);
    return c;
  }

  // Ramp position for something created on `created`, as of the displayed date.
  const colourFor = created => {
    if (created === null || created === undefined) return LUT - 1;
    return Math.round(patina(shown - created, span) * (LUT - 1));
  };

  // ----- time -----

  // What exists as of the target date: what the node list, search and keyboard see.
  function applyLogical() {
    for (const f of findings) f.visible = f.created === null || f.created <= cursor;
    for (const h of hubs) {
      h.count = h.members.filter(f => f.visible).length;
      h.visible = h.members.length === 0 || h.count > 0;
    }
    for (const t of terms) t.visible = t.linked.filter(f => f.visible).length >= Math.min(2, t.linked.length);
    if (selected && !selected.visible) select(null);
    if (hover && !hover.visible) hover = null;
    if (matches) recomputeMatches();
  }

  // What is drawn as of the displayed date: presence targets and colours. Runs when the
  // displayed date moves, which during a scrub is every frame for a moment: linear work.
  function applyShown(now, arriving) {
    for (const f of findings) {
      const on = f.created === null || f.created <= shown;
      if (on && f.pt === 0 && arriving && motion()) f.pulse = now;
      f.pt = on ? 1 : 0;
      f.colour = colourFor(f.created);
    }
    for (const h of hubs) {
      let newest = null;
      for (const f of h.members) if (f.pt) newest = f;
      h.pt = newest || h.members.length === 0 ? 1 : 0;
      h.colour = newest ? newest.colour : LUT - 1;
    }
    for (const t of terms) {
      let seen = 0;
      for (const f of t.linked) if (f.pt) seen++;
      t.pt = seen >= Math.min(2, t.linked.length) ? 1 : 0;
      t.colour = colourFor(t.created);
      t.live = [];
      for (const [hub, fs] of t.bundles) {
        let n = 0;
        for (const f of fs) if (f.pt) n++;
        if (n) t.live.push([hub, n]);
      }
    }
    applied = shown;
  }

  // One easing step for everything that moves. Returns whether anything is still moving.
  function step(now, dt) {
    const snap = !motion();
    let busy = false;
    if (shown !== cursor) {
      const k = snap ? 1 : 1 - Math.exp(-dt / CURSOR_TAU);
      const before = shown;
      shown += (cursor - shown) * k;
      if (Math.abs(cursor - shown) < .02) shown = cursor;
      if (shown !== cursor) busy = true;
      applyShown(now, shown > before);
    } else if (applied !== shown) applyShown(now, false);

    const k = snap ? 1 : 1 - Math.exp(-dt / TAU);
    const ease1 = n => {
      if (n.wait && now < n.wait) { busy = true; return; }
      const d = n.pt - n.p;
      if (d === 0) return;
      if (Math.abs(d) < .004) n.p = n.pt; else { n.p += d * k; busy = true; }
    };
    for (const f of findings) ease1(f);
    for (const t of terms) ease1(t);
    for (const h of hubs) {
      ease1(h);
      // Hubs grow with the findings they hold: count and type shares follow presence.
      let cnt = 0;
      const shares = h.shares || (h.shares = Object.fromEntries([...TYPE_KEYS, 'none'].map(t => [t, 0])));
      for (const t in shares) shares[t] = 0;
      let tint = 0;
      for (const f of h.members) { cnt += f.p; tint += f.colour * f.p; shares[TYPE_KEYS.includes(f.type) ? f.type : 'none'] += f.p; }
      h.cnt = cnt;
      // The core takes the project's average age, so an old project with one new finding
      // still reads as settled.
      if (cnt > .05) h.colour = Math.round(tint / cnt);
      h.r = 7 + 2.5 * Math.sqrt(Math.max(cnt, .6));
    }

    // Highlight: the focus and its neighbours lift while everything else dims, eased.
    const target = lit ? 1 : 0;
    if (focusMix !== target) {
      focusMix += (target - focusMix) * (snap ? 1 : 1 - Math.exp(-dt / .09));
      if (Math.abs(focusMix - target) < .004) focusMix = target; else busy = true;
    }
    if (lit || focusMix > 0) {
      const kh = snap ? 1 : 1 - Math.exp(-dt / .09);
      for (const n of nodes) {
        const want = lit && lit.has(n) ? 1 : 0;
        const d = want - (n.hl || 0);
        if (!d) continue;
        if (Math.abs(d) < .004) n.hl = want; else { n.hl = (n.hl || 0) + d * kh; busy = true; }
      }
    }
    for (const g of ghosts) { g.p -= dt / .3; if (g.p > 0) busy = true; }
    if (ghosts.length && ghosts.every(g => g.p <= 0)) ghosts = [];
    ripples = ripples.filter(r => now - r.t0 < r.ms);
    if (ripples.length) busy = true;
    return busy;
  }

  // ----- painting -----

  function updateLit() {
    const focus = selected || hover;
    const key = (focus ? focus.id : '') + '|' + (matches ? matches.length + ':' + recomputeMatches.q : '');
    if (key === litKey) return;
    litKey = key;
    if (matches) {
      lit = new Set(matches);
      if (focus) { lit.add(focus); for (const n of neighbours(focus)) lit.add(n); }
    } else lit = focus ? new Set([focus, ...neighbours(focus)]) : null;
    // Projects and terms relate through bundles: a project lights the terms it uses, a
    // term the projects that use it.
    if (focus?.kind === 'project') for (const t of terms) { if (t.visible && t.bundles.has(focus)) lit.add(t); }
    if (focus?.kind === 'term') for (const h of t_bundleHubs(focus)) lit.add(h);
  }
  const t_bundleHubs = t => [...(t.bundles?.keys() || [])].filter(h => h.visible);

  // Ambient drift moves each project together with its neighbourhood, a pixel or less,
  // slowly and out of phase with the others. Terms and labels stay where they are, so
  // text never shifts under the eye.
  function driftOf(h, at, amount) {
    const ph = h.ph || 0;
    return [
      (Math.sin(at * .41 + ph) + .6 * Math.sin(at * .17 + ph * 2.3)) * amount,
      (Math.cos(at * .37 + ph * 1.7) + .6 * Math.cos(at * .13 + ph)) * amount,
    ];
  }
  const driftAmount = () => Math.min(1, .55 + view.k * .25);

  // Screen positions: blending in after a layout change, plus the drift when it is on.
  function place(t0, at) {
    const amount = at === null ? 0 : driftAmount();
    for (const h of hubs) { if (amount) [h.dx, h.dy] = driftOf(h, at, amount); else h.dx = h.dy = 0; }
    for (const n of nodes) {
      let x = n.x, y = n.y;
      if (settle && n.ox !== undefined) {
        const b = easeOut(clamp01((t0 - (n.wait || settle.t0)) / settle.ms));
        x = n.ox + (n.x - n.ox) * b; y = n.oy + (n.y - n.oy) * b;
      }
      n.sx = screenX(x); n.sy = screenY(y);
      const h = n.kind === 'project' ? n : n.kind === 'finding' ? n.hub : null;
      if (amount && h) { n.sx += h.dx; n.sy += h.dy; }
    }
  }

  // What a render draws. A full frame draws everything; the ambient cache draws the parts
  // that never move into layers once and composites them, so a frame at rest costs a few
  // image copies instead of every glyph and gradient.
  const FULL = { washes: true, links: true, findings: true, hubs: true, labels: true, glow: true, live: true };
  const UNDER = { links: true };                                   // links and term seeds
  const OVER = { labels: true };                                   // labels, matches, the selection
  const FLAT_UNDER = { washes: true, links: true, findings: true, hubs: true };
  const tileOf = h => ({ washes: true, findings: true, hubs: true, only: h });

  function paint() {
    frame = 0; frameKind = '';
    if (!width || !height) return;
    cache = null;
    const t0 = performance.now();
    // Never negative (a clock that jumps back would push the easing the wrong way) and at
    // most a tenth of a second, so a frame after a pause does not leap.
    const dt = Math.max(0, Math.min(.1, lastPaint ? (t0 - lastPaint) / 1000 : .016));
    lastPaint = t0;
    updateLit();
    let again = step(t0, dt);
    if (flight) {
      const p = Math.min(1, (t0 - flight.t0) / flight.ms);
      const e = ease(p);
      view.x = flight.from.x + (flight.to.x - flight.from.x) * e;
      view.y = flight.from.y + (flight.to.y - flight.from.y) * e;
      view.k = Math.exp(Math.log(flight.from.k) + (Math.log(flight.to.k) - Math.log(flight.from.k)) * e);
      if (p >= 1) flight = null; else again = true;
    }
    if (settle) {
      // Over once the last staggered node has arrived; or at once if the clock went back
      // (a test's page clock), so nothing waits on a time that will not come.
      if (t0 - settle.end >= 0 || t0 < settle.t0) {
        settle = null;
        for (const n of nodes) { n.wait = 0; n.ox = n.oy = undefined; }
      } else again = true;
    }
    const amb = ambient();
    const at = (t0 - born) / 1000;
    place(t0, amb ? at : null);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (render(FULL, t0, at, amb).pulsing) again = true;
    if (++measures > 4000) { performance.clearMeasures('graph-paint'); measures = 0; }
    performance.measure('graph-paint', { start: t0, end: performance.now() });
    if (again) invalidate();
    else scheduleAmbient();
  }

  function render(L, t0, at, amb) {
    const k = view.k;
    let pulsing = false;
    const travelling = [];
    const focus = selected || hover;
    const fm = focusMix;
    const dimOf = (n, floor) => 1 - fm * (1 - (n.hl || 0)) * (1 - floor);
    const matchSet = matches ? new Set(matches) : null;
    const inView = (n, m) => n.sx > -m && n.sy > -m && n.sx < width + m && n.sy < height + m;

    // Neighbourhoods: a soft wash of the project's current colour, no hard edge.
    if (L.washes) for (const h of hubs) {
      if (h.p <= 0 || !h.cnt || (L.only && h !== L.only)) continue;
      const r = h.disc * k;
      if (!inView(h, r)) continue;
      const c = theme.rgb[h.colour];
      const g = ctx.createRadialGradient(h.sx, h.sy, h.r * .5, h.sx, h.sy, r);
      const a = .075 * h.p * dimOf(h, .4);
      g.addColorStop(0, theme.rgba(c, a));
      g.addColorStop(.75, theme.rgba(c, a * .55));
      g.addColorStop(1, theme.rgba(c, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(h.sx, h.sy, r, 0, Math.PI * 2); ctx.fill();
    }

    // Terms reach projects through one curve per project, thicker the more findings use
    // it. At rest they are a faint weave; whatever touches the focus lights up.
    const restAlpha = .085 * Math.max(.35, Math.min(1, 90 / Math.max(1, bundleCount)));
    const litBundles = [];
    if (L.links) for (const t of terms) {
      if (!t.live || !t.live.length || t.p <= 0) continue;
      for (const [hub, n] of t.live) {
        const on = focus === t || focus === hub || (matchSet && matchSet.has(t)) || (focus?.kind === 'finding' && focus.hub === hub && t.hl > .5);
        const pres = Math.min(t.p, hub.p);
        if (on) { litBundles.push([hub, t, n, pres]); continue; }
        if (n < 2 && bundleCount > 120) continue;
        const a = restAlpha * pres * (1 - fm * .8);
        if (a < .004) continue;
        ctx.globalAlpha = a;
        ctx.strokeStyle = theme.edge;
        ctx.lineWidth = Math.min(5, .7 + Math.log2(1 + n) * .9);
        bundlePath(hub, t);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    // Lit bundles: brighter, in the flow colour, with light travelling from project to term.
    for (const [hub, t, n, pres] of litBundles) {
      if (L.live && amb) travelling.push([hub, t, n, pres]);
      const w = Math.min(6, 1 + Math.log2(1 + n) * 1.1);
      ctx.strokeStyle = theme.flow;
      ctx.lineWidth = w;
      ctx.globalAlpha = (.18 + .32 * fm) * pres;
      bundlePath(hub, t);
      ctx.stroke();
    }
    drawTravelling(travelling, at);
    ctx.globalAlpha = 1;

    // Other edges, batched by look; finding-to-term links only around the focus.
    const many = findings.length > 160;
    const batches = new Map();
    if (L.links) for (const e of edges) {
      const pres = Math.min(e.s.p, e.t.p);
      if (pres <= .02) continue;
      const strong = lit ? lit.has(e.s) && lit.has(e.t) && (e.s === focus || e.t === focus || matches) : false;
      if (e.kind === 'shares' && !strong) continue;
      if (e.kind === 'in' && !strong && (many || k < .35)) continue;
      if (!inView(e.s, width) && !inView(e.t, width)) continue;
      const kindKey = e.kind + (strong ? '+' : lit ? '-' : '');
      let list = batches.get(kindKey);
      if (!list) batches.set(kindKey, (list = []));
      list.push(e);
    }
    for (const [kindKey, list] of batches) {
      const kind = kindKey.replace(/[+-]$/, '');
      const strong = kindKey.endsWith('+'), faded = kindKey.endsWith('-');
      ctx.beginPath();
      for (const e of list) {
        const ax = e.s.sx, ay = e.s.sy, bx = e.t.sx, by = e.t.sy;
        ctx.moveTo(ax, ay);
        if (kind === 'in') { ctx.lineTo(bx, by); continue; }
        const dx = bx - ax, dy = by - ay;
        const bend = kind === 'shares' ? .18 : .32;
        ctx.quadraticCurveTo((ax + bx) / 2 - dy * bend, (ay + by) / 2 + dx * bend, bx, by);
      }
      ctx.setLineDash(kind === 'contradicts' ? [5, 4] : []);
      ctx.strokeStyle = kind === 'contradicts' ? theme.danger : kind === 'supersedes' ? theme.text3 : strong ? theme.flow : theme.edge;
      const base = kind === 'in' ? .1 : kind === 'shares' ? .16 : .55;
      ctx.globalAlpha = (strong ? Math.min(.85, base * 3 + .25) * Math.max(.3, fm) : faded ? base * .3 : base);
      ctx.lineWidth = strong ? 1.4 : kind === 'shares' || kind === 'in' ? 1 : 1.3;
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // Terms: small seeds at rest; the strongest and anything in focus carry their name.
    const labels = [];
    if (L.links || L.labels) for (const t of terms) {
      if (t.p <= 0 || !inView(t, 60)) continue;
      const dim = dimOf(t, .2);
      const named = (k >= TERM_ZOOM || t.top) && dim > .6 || t === focus || (lit && lit.has(t));
      if (named) { if (L.labels) labels.push({ n: t, prio: t === focus ? 0 : matchSet?.has(t) ? 1 : lit?.has(t) ? 2 : t.top ? 3 : 5, chip: true, alpha: t.p * dim }); continue; }
      if (L.links) seed(t, t.p * dim);
    }
    ctx.globalAlpha = 1;

    // Ghosts of what a filter just took away fade out where they were.
    if (L.live) for (const g of ghosts) {
      if (g.p <= 0) continue;
      ctx.globalAlpha = g.p * .8;
      ctx.fillStyle = theme.ages[g.colour ?? LUT - 1];
      ctx.beginPath(); ctx.arc(g.sx, g.sy, g.r * (.6 + .4 * g.p), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Findings from cached glyph sprites, growing in as they arrive.
    const fr = findingRadius(k);
    const newest = [];
    if (L.findings || L.labels) for (const f of findings) {
      if (f.p <= .01 || !inView(f, 20) || (L.only && f.hub !== L.only)) continue;
      const dim = dimOf(f, .14);
      if (L.labels && (dim > .6 && (f === focus || (lit && lit.has(f) && (matches || k >= FINDING_ZOOM * .7)) || k >= FINDING_ZOOM))) {
        labels.push({ n: f, prio: f === focus ? 0 : matchSet?.has(f) ? 1 : lit?.has(f) ? 2 : 4 });
      }
      if (!L.findings) continue;
      const hollow = f.status === 'superseded' || f.status === 'retracted';
      const img = sprite(f.type || 'none', f.colour, hollow);
      const lift = 1 + .2 * fm * (f.hl || 0) * (f === focus ? 0 : 1);
      const scale = (.35 + .65 * easeOut(f.p)) * lift;
      const half = img.half * fr / SPRITE_R * scale;
      ctx.globalAlpha = f.p * dim * (hollow ? .7 : 1);
      ctx.drawImage(img, f.sx - half, f.sy - half, half * 2, half * 2);
      if (f.pinned && f.p > .5) {
        ctx.strokeStyle = theme.accent; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(f.sx, f.sy, fr * 1.6 * scale, 0, Math.PI * 2); ctx.stroke();
      }
      if (L.live && amb && f.created !== null && shown - f.created < 5 && f.p > .9) newest.push(f);
    }
    ctx.globalAlpha = 1;
    // Patina cue: the newest findings keep a faint copper shimmer that settles with age.
    drawShimmer(newest, at, fr, dimOf);

    // Arrivals during a replay: a soft ring that spreads and fades.
    if (L.live) for (const f of findings) {
      if (!f.pulse) continue;
      const q = (t0 - f.pulse) / 800;
      if (q >= 1) { f.pulse = 0; continue; }
      pulsing = true;
      ctx.globalAlpha = .45 * (1 - q) * (1 - q);
      ctx.strokeStyle = theme.copper;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(f.sx, f.sy, fr * (1.2 + 2.6 * easeOut(q)), 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Project hubs: a ring of type shares around a core in the project's current colour.
    if (L.hubs) for (const h of hubs) {
      if (h.p <= .01 || !inView(h, 90) || (L.only && h !== L.only)) continue;
      drawHub(h, k, dimOf(h, .35), at, amb && L.glow, L.glow);
    }
    ctx.globalAlpha = 1;

    if (!L.labels) return { pulsing };
    drawLabels(labels, fr, matchSet, dimOf);

    // Search matches and the selection.
    if (matches) {
      ctx.strokeStyle = theme.copper; ctx.lineWidth = 2;
      for (const m of matches) {
        if (!m.visible || m.p < .5 || !inView(m, 20)) continue;
        ctx.globalAlpha = m.p;
        ctx.beginPath(); ctx.arc(m.sx, m.sy, hitRadius(m, fr) + 4, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    if (L.live) for (const r of ripples) {
      const q = (t0 - r.t0) / r.ms;
      if (!r.n.sx) continue;
      ctx.globalAlpha = r.a * (1 - q) * (1 - q);
      ctx.strokeStyle = r.colour || theme.copper;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(r.n.sx, r.n.sy, hitRadius(r.n, fr) + 4 + easeOut(q) * r.grow, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (const n of [hover, selected]) {
      if (!n || !n.visible || n.p < .3) continue;
      // Drawn again above the labels so a pill never hides what is selected.
      if (n.kind === 'finding') {
        const img = sprite(n.type || 'none', n.colour, n.status === 'superseded' || n.status === 'retracted');
        const half = img.half * fr / SPRITE_R;
        ctx.globalAlpha = 1;
        ctx.drawImage(img, n.sx - half, n.sy - half, half * 2, half * 2);
      }
      const r = hitRadius(n, fr) + 5;
      ctx.beginPath(); ctx.arc(n.sx, n.sy, r, 0, Math.PI * 2);
      if (n === selected) {
        ctx.strokeStyle = theme.copper; ctx.globalAlpha = .28; ctx.lineWidth = 7; ctx.stroke();
        ctx.globalAlpha = 1; ctx.strokeStyle = theme.text; ctx.lineWidth = 2; ctx.stroke();
      } else {
        ctx.strokeStyle = theme.text; ctx.globalAlpha = .45; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    return { pulsing };
  }

  // ----- ambient frames -----

  function layerCanvas(old, w, h) {
    const c = old || document.createElement('canvas');
    const pw = Math.max(1, Math.round(w * dpr)), ph = Math.max(1, Math.round(h * dpr));
    if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; } else c.getContext('2d').clearRect(0, 0, pw, ph);
    return c;
  }
  function into(c, ox, oy, fn) {
    const keep = ctx;
    ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, -ox * dpr, -oy * dpr);
    try { fn(); } finally { ctx = keep; }
  }
  let pool = { under: null, over: null, tiles: [] };

  // Draws the still parts once: the links and seeds under everything, a tile per project
  // with its neighbourhood, findings and hub, and the labels above. When the tiles would
  // be too large (zoomed far in) everything goes into the lower layer and nothing drifts.
  function buildCache(t0, at) {
    place(t0, null);
    const k = view.k;
    const shown_ = hubs.filter(h => h.p > .01 && h.sx > -h.disc * k && h.sy > -h.disc * k && h.sx < width + h.disc * k && h.sy < height + h.disc * k);
    const sizes = shown_.map(h => Math.ceil(Math.max(h.disc * k, (h.R || h.r || 8) * 2.1) + 14));
    const area = sizes.reduce((s, r) => s + 4 * r * r, 0) * dpr * dpr;
    const tiles = area < 9e6 ? [] : null;
    if (tiles) {
      shown_.forEach((h, i) => {
        const r = sizes[i];
        const c = layerCanvas(pool.tiles[i], r * 2, r * 2);
        pool.tiles[i] = c;
        into(c, h.sx - r, h.sy - r, () => render(tileOf(h), t0, at, false));
        tiles.push({ c, h, x: h.sx - r, y: h.sy - r, w: r * 2 });
      });
    }
    pool.under = layerCanvas(pool.under, width, height);
    into(pool.under, 0, 0, () => render(tiles ? UNDER : FLAT_UNDER, t0, at, false));
    pool.over = layerCanvas(pool.over, width, height);
    into(pool.over, 0, 0, () => render(OVER, t0, at, false));
    const focus = selected || hover;
    cache = {
      tiles, hubs: shown_,
      newest: findings.filter(f => f.p > .9 && f.created !== null && shown - f.created < 5),
      lit: focus || matches ? terms.flatMap(t => (t.live || []).filter(([hub]) => focus === t || focus === hub || (matches && matches.includes(t))).map(([hub, n]) => [hub, t, n, Math.min(t.p, hub.p)])) : [],
    };
  }

  function ambientFrame() {
    frame = 0; frameKind = '';
    if (!ambient()) return;
    const t0 = performance.now();
    const at = (t0 - born) / 1000;
    if (!cache) buildCache(t0, at);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const amount = cache.tiles ? driftAmount() : 0;
    const dimOf = (n, floor) => 1 - focusMix * (1 - (n.hl || 0)) * (1 - floor);
    for (const h of cache.hubs) {
      [h.dx, h.dy] = amount ? driftOf(h, at, amount) : [0, 0];
      drawGlow(h, h.sx + h.dx, h.sy + h.dy, at, true, dimOf(h, .35));
    }
    ctx.drawImage(pool.under, 0, 0, width, height);
    if (cache.tiles) for (const t of cache.tiles) ctx.drawImage(t.c, t.x + t.h.dx, t.y + t.h.dy, t.w, t.w);
    drawTravelling(cache.lit, at);
    drawShimmer(cache.newest, at, findingRadius(view.k), dimOf);
    ctx.drawImage(pool.over, 0, 0, width, height);
    if (++measures > 4000) { performance.clearMeasures('graph-paint'); measures = 0; }
    performance.measure('graph-paint', { start: t0, end: performance.now() });
    scheduleAmbient();
  }

  // Light travelling along the links of what is in focus, from project to term.
  function drawTravelling(list, at) {
    if (!list.length) return;
    ctx.setLineDash([2, 22]);
    ctx.lineDashOffset = -at * 28;
    ctx.lineCap = 'round';
    ctx.strokeStyle = theme.flow;
    for (const [hub, t, n, pres] of list) {
      ctx.lineWidth = Math.min(6, 1 + Math.log2(1 + n) * 1.1) + 1.5;
      ctx.globalAlpha = .55 * focusMix * pres;
      bundlePath(hub, t, hub.dx || 0, hub.dy || 0);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.lineCap = 'butt';
    ctx.globalAlpha = 1;
  }

  // Patina cue: the newest findings keep a faint copper shimmer that settles with age.
  function drawShimmer(list, at, fr, dimOf) {
    if (!list.length || list.length > 400) return;
    for (const f of list) {
      const fresh = 1 - (shown - f.created) / 5;
      const a = .22 * fresh * (.5 + .5 * Math.sin(at * 1.6 + (f.ph || 0))) * dimOf(f, .1);
      if (a < .01) continue;
      const x = f.sx + (f.hub?.dx || 0) * (cache ? 1 : 0), y = f.sy + (f.hub?.dy || 0) * (cache ? 1 : 0);
      const g = ctx.createRadialGradient(x, y, fr * .6, x, y, fr * 3.2);
      g.addColorStop(0, theme.rgba(theme.copperRgb, a));
      g.addColorStop(1, theme.rgba(theme.copperRgb, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x - fr * 3.2, y - fr * 3.2, fr * 6.4, fr * 6.4);
    }
    ctx.globalAlpha = 1;
  }

  // From the edge of the project's neighbourhood to the term, bowed a little.
  function bundlePath(hub, t, ox = 0, oy = 0) {
    const bx = t.sx, by = t.sy, hx = hub.sx + ox, hy = hub.sy + oy;
    let dx = bx - hx, dy = by - hy;
    const d = Math.hypot(dx, dy) || 1;
    const out = Math.min(d * .7, hub.disc * view.k * .92);
    const ax = hx + dx / d * out, ay = hy + dy / d * out;
    dx = bx - ax; dy = by - ay;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo((ax + bx) / 2 - dy * .14, (ay + by) / 2 + dx * .14, bx, by);
  }

  function seed(t, alpha) {
    ctx.globalAlpha = alpha;
    const r = (2 + Math.min(2, Math.log2(1 + (t.weight || 1)) * .25)) * Math.max(.6, Math.min(1.2, Math.sqrt(view.k)));
    ctx.beginPath(); ctx.arc(t.sx, t.sy, r, 0, Math.PI * 2);
    ctx.fillStyle = theme.term; ctx.fill();
    ctx.strokeStyle = theme.termLine; ctx.lineWidth = 1; ctx.stroke();
  }

  // A glow of the project's colour around its hub, larger the more it holds, breathing
  // slowly when ambient motion is on.
  function drawGlow(h, x, y, at, amb, dim) {
    const R = h.R || h.r || 8;
    const c = theme.rgb[h.colour];
    const breathe = amb ? .5 + .5 * Math.sin(at * (.7 + (h.ph || 0) * .05) + (h.ph || 0)) : .5;
    const glowR = R * (1.9 + .12 * breathe + Math.min(.6, Math.log2(1 + (h.cnt || 0)) * .06));
    const g = ctx.createRadialGradient(x, y, R * .7, x, y, glowR);
    g.addColorStop(0, theme.rgba(c, .2 + .06 * breathe));
    g.addColorStop(1, theme.rgba(c, 0));
    ctx.globalAlpha = dim * h.p;
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, glowR, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawHub(h, k, dim, at, amb, glow) {
    const grow = easeOut(h.p);
    const lift = 1 + .06 * focusMix * (h.hl || 0) + (h === hover ? .04 : 0);
    const R = Math.max(6, h.r * Math.max(.6, Math.min(1.6, Math.sqrt(k)))) * (.4 + .6 * grow) * lift;
    h.R = R;
    if (glow) drawGlow(h, h.sx, h.sy, at, amb, dim);
    ctx.globalAlpha = dim * h.p;
    // Depth: a soft shadow below.
    let g = ctx.createRadialGradient(h.sx, h.sy + R * .18, R * .8, h.sx, h.sy + R * .18, R * 1.25);
    g.addColorStop(0, theme.shadow);
    g.addColorStop(1, theme.rgba(theme.shadowRgb, 0));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(h.sx, h.sy + R * .18, R * 1.25, 0, Math.PI * 2); ctx.fill();
    // Body.
    ctx.beginPath(); ctx.arc(h.sx, h.sy, R, 0, Math.PI * 2);
    ctx.fillStyle = theme.surface; ctx.fill();
    // Ring: each finding type's share, clockwise from the top, gaps between segments.
    const ringW = Math.max(2.2, R * .26);
    const ringR = R - ringW / 2 - Math.max(.8, R * .06);
    const total = h.cnt || 0;
    if (total > .05) {
      let a0 = -Math.PI / 2;
      const gapA = Math.min(.12, 1.6 / Math.max(4, ringR));
      const parts = [...TYPE_KEYS, 'none'].filter(t => h.shares[t] > .02);
      for (const t of parts) {
        const sweep = (h.shares[t] / total) * Math.PI * 2;
        const pad = parts.length > 1 ? gapA / 2 : 0;
        if (sweep - pad * 2 > .01) {
          ctx.beginPath(); ctx.arc(h.sx, h.sy, ringR, a0 + pad, a0 + sweep - pad);
          ctx.strokeStyle = theme.types[t]; ctx.lineWidth = ringW; ctx.stroke();
        }
        a0 += sweep;
      }
    } else {
      ctx.beginPath(); ctx.arc(h.sx, h.sy, ringR, 0, Math.PI * 2);
      ctx.strokeStyle = theme.termLine; ctx.lineWidth = ringW * .5; ctx.stroke();
    }
    // Core in the colour of the project's average age, with the count when there is room.
    const coreR = Math.max(2, ringR - ringW / 2 - Math.max(1, R * .07));
    ctx.beginPath(); ctx.arc(h.sx, h.sy, coreR, 0, Math.PI * 2);
    ctx.fillStyle = total > .05 ? theme.ages[h.colour] : theme.term; ctx.fill();
    const shown_ = Math.round(total);
    if (coreR >= 8.5 && shown_ > 0) {
      ctx.font = `700 ${Math.round(Math.min(15, coreR * .82))}px ${theme.font}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = theme.coreText;
      ctx.fillText(String(shown_), h.sx, h.sy + .5);
      ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
    }
    // Outline and markers: findings waiting in review as a copper dot at the top right.
    ctx.beginPath(); ctx.arc(h.sx, h.sy, R, 0, Math.PI * 2);
    ctx.strokeStyle = h === selected ? theme.copper : theme.termLine;
    ctx.lineWidth = h === selected ? 2 : 1; ctx.stroke();
    if (h.review && R >= 9) {
      const mx = h.sx + R * .72, my = h.sy - R * .72;
      ctx.beginPath(); ctx.arc(mx, my, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = theme.copper; ctx.fill();
      ctx.strokeStyle = theme.surface; ctx.lineWidth = 1.5; ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function hitRadius(n, fr) {
    if (n.kind === 'project') return n.R || n.r || 8;
    if (n.kind === 'term') return n.chipW ? Math.max(n.chipW / 2, 6) : 6;
    return fr * 1.15;
  }

  // Labels are placed by priority and skipped when they would overlap. Project names
  // come first and try below, above and beside their hub; a long name is shortened from
  // the middle so names that share a prefix stay distinct.
  function drawLabels(list, fr, matchSet, dimOf) {
    const boxes = [];
    // Node centres on screen, bucketed, so a label never covers another node.
    const CELL = 32, grid = new Map();
    // Findings count whether or not the replay has reached them yet, so a project's label
    // picks one place and keeps it as its findings arrive around it.
    for (const group of [findings, terms, hubs]) for (const n of group) {
      if ((n.p < .3 && n.kind !== 'finding') || n.sx < -20 || n.sy < -20 || n.sx > width + 20 || n.sy > height + 20) continue;
      const key = Math.floor(n.sx / CELL) + ',' + Math.floor(n.sy / CELL);
      let cell = grid.get(key);
      if (!cell) grid.set(key, (cell = []));
      cell.push(n);
    }
    const clear = (l, t, r, b, self, findingsToo = true, termsToo = true) => {
      for (let cx = Math.floor((l - fr) / CELL); cx <= Math.floor((r + fr) / CELL); cx++) {
        for (let cy = Math.floor((t - fr) / CELL); cy <= Math.floor((b + fr) / CELL); cy++) {
          const cell = grid.get(cx + ',' + cy);
          if (!cell) continue;
          for (const n of cell) {
            if (n === self || (!findingsToo && n.kind === 'finding') || (!termsToo && n.kind === 'term')) continue;
            if (n.kind === 'finding' && n.p < .3 && self?.kind !== 'project') continue;
            const pad = n.kind === 'project' ? (n.R || n.r) : fr;
            if (n.sx + pad > l && n.sx - pad < r && n.sy + pad > t && n.sy - pad < b) return false;
          }
        }
      }
      return true;
    };
    const clearOfHubs = (b, self) => hubs.every(o => o === self || o.p < .3 ||
      !(o.sx + (o.R || o.r) > b.l && o.sx - (o.R || o.r) < b.r && o.sy + (o.R || o.r) > b.t && o.sy - (o.R || o.r) < b.b));
    const bottomBar = 62;
    const inside = (l, t, r, b) => l > 2 && t > 2 && r < width - 2 && b < height - bottomBar;
    const free = (l, t, r, b) => !boxes.some(x => l < x.r && r > x.l && t < x.b && b > x.t);
    const fits = (l, t, r, b, self) => inside(l, t, r, b) && free(l, t, r, b) && (!self || clear(l, t, r, b, self));
    ctx.lineJoin = 'round';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '650 12px ' + theme.font;
    const measure = s => ctx.measureText(s).width;
    const maxW = width < 520 ? 118 : 168;
    const order = [...hubs].filter(h => h.p > .05 && h.sx > -100 && h.sx < width + 100 && h.sy > -60 && h.sy < height + 60)
      .sort((a, b) => (b === selected) - (a === selected) || (b === hover) - (a === hover) || b.members.length - a.members.length);
    for (const h of order) {
      const dim = dimOf(h, .45);
      const important = h === selected || h === hover || (h.hl || 0) > .5;
      const text = h.labelText && h.labelFor === maxW ? h.labelText : (h.labelFor = maxW, h.labelText = middleTruncate(h.label, maxW, measure));
      // Spots are measured from the hub at its full size, not as it grows in the replay.
      const full = (7 + 2.5 * Math.sqrt(Math.max(h.members.length, .6))) * Math.max(.6, Math.min(1.6, Math.sqrt(view.k)));
      const w = measure(text), R = Math.max(h.R || h.r, full);
      const spots = [[h.sx - w / 2, h.sy + R + 18], [h.sx - w / 2, h.sy - R - 9], [h.sx + R + 10, h.sy + 4], [h.sx - R - 10 - w, h.sy + 4]];
      // Best a spot that covers nothing; then one that covers only findings, as it must
      // round a large project ringed by them.
      let placed = null;
      for (const strict of [true, false]) {
        for (const [x, y] of spots) {
          const box = { l: x - 9, t: y - 14, r: x + w + 9, b: y + 6 };
          if (inside(box.l, box.t, box.r, box.b) && free(box.l, box.t, box.r, box.b) && clearOfHubs(box, h) &&
            (!strict || clear(box.l, box.t, box.r, box.b, h, true, false))) { placed = [x, y, box]; break; }
        }
        if (placed) break;
      }
      if (!placed && important) placed = [spots[0][0], spots[0][1], { l: spots[0][0] - 9, t: spots[0][1] - 14, r: spots[0][0] + w + 9, b: spots[0][1] + 6 }];
      if (!placed) continue;
      const [x, y, box] = placed;
      boxes.push(box);
      ctx.globalAlpha = dim * Math.min(1, h.p * 1.5);
      ctx.shadowColor = theme.shadow; ctx.shadowBlur = 6; ctx.shadowOffsetY = 1;
      roundRect(x - 8, y - 14, w + 16, 20, 10);
      ctx.fillStyle = theme.surface; ctx.fill();
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
      ctx.strokeStyle = h === selected ? theme.copper : theme.termLine; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = theme.text; ctx.fillText(text, x, y);
      h.labelBox = box;
    }
    ctx.globalAlpha = 1;
    list.sort((a, b) => a.prio - b.prio);
    let drawn = 0;
    for (const item of list) {
      if (drawn > 140) break;
      const n = item.n;
      if (item.chip) {
        ctx.font = '550 11px ' + theme.font;
        const text = n.label.length > 22 ? n.label.slice(0, 21) + '…' : n.label;
        const w = ctx.measureText(text).width + 14, h = 18;
        const l = n.sx - w / 2, t = n.sy - h / 2;
        const ok = fits(l, t, l + w, t + h, item.prio > 1 ? n : null);
        if (!ok && item.prio > 1) { seed(n, item.alpha); continue; }
        boxes.push({ l: l - 2, t: t - 2, r: l + w + 2, b: t + h + 2 });
        ctx.globalAlpha = item.alpha;
        roundRect(l, t, w, h, 9);
        ctx.fillStyle = theme.term; ctx.fill();
        ctx.strokeStyle = n === selected || matchSet?.has(n) ? theme.copper : (n.hl || 0) > .5 && focusMix > .5 ? theme.flow : theme.termLine;
        ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = theme.text2; ctx.fillText(text, l + 7, n.sy + 4);
        n.chipW = w;
        drawn++;
        continue;
      }
      ctx.globalAlpha = 1;
      ctx.font = (item.prio === 0 ? '600 ' : '450 ') + '11.5px ' + theme.font;
      const text = n.label.length > 42 ? n.label.slice(0, 41).trimEnd() + '…' : n.label;
      const w = ctx.measureText(text).width;
      const gap = fr + 5;
      const spots = [[n.sx + gap, n.sy + 4], [n.sx - gap - w, n.sy + 4], [n.sx - w / 2, n.sy - gap - 2], [n.sx - w / 2, n.sy + gap + 11]];
      for (const [x, y] of spots) {
        const l = x - 2, t = y - 12, r = x + w + 2, b = y + 4;
        if (!fits(l, t, r, b, item.prio > 0 ? n : null)) continue;
        boxes.push({ l, t, r, b });
        ctx.lineWidth = 3.5; ctx.strokeStyle = theme.bg; ctx.strokeText(text, x, y);
        ctx.fillStyle = item.prio <= 1 ? theme.text : theme.text2; ctx.fillText(text, x, y);
        drawn++;
        break;
      }
    }
    ctx.globalAlpha = 1;
  }

  // ----- ambient scheduling -----

  // Ambient frames run at 15 a second while someone is using the page, drop to 6 after
  // 10 s without input and stop after a minute. Any input wakes them.
  function scheduleAmbient() {
    if (ambientTimer || frame || !ambient()) return;
    const idle = performance.now() - lastInput;
    if (idle > 60000) return;
    ambientTimer = setTimeout(() => {
      ambientTimer = 0;
      if (!frame) { frameKind = 'ambient'; frame = requestAnimationFrame(ambientFrame); }
    }, idle > 10000 ? 166 : 66);
  }
  const wake = () => {
    lastInput = performance.now();
    if (!ambientTimer && !frame && ambient()) { frameKind = 'ambient'; frame = requestAnimationFrame(ambientFrame); }
  };
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(type, wake, { passive: true });
  document.addEventListener('visibilitychange', () => { pageVisible = !document.hidden; if (pageVisible) wake(); });
  if ('IntersectionObserver' in globalThis) {
    new IntersectionObserver(entries => { onScreen = entries[entries.length - 1].isIntersecting; if (onScreen) wake(); }).observe(canvas);
  }
  reduceMotion.addEventListener?.('change', () => invalidate());

  // ----- data -----

  let layoutAspect = 1.6, lastData = null;
  function relayout() {
    layoutAspect = width && height ? Math.max(.45, Math.min(2.6, width / height)) : 1.6;
    layout(nodes, edges, byId, layoutAspect);
    for (const n of nodes) { delete n.ox; delete n.oy; }
  }

  function update(data, { project = '', terms: withTerms = true, created = new Map(), meta = new Map() } = {}) {
    const sub = graphSubset(data, project, withTerms);
    const old = new Map(nodes.map(n => [n.id, n]));
    const sameShape = lastData === data && old.size && project === update.lastProject && withTerms === update.lastTerms;
    nodes = sub.nodes.map(n => ({ ...n, created: n.kind === 'finding' ? dayNumber(created.get(n.id)) : null }));
    byId = new Map(nodes.map(n => [n.id, n]));
    edges = sub.edges.map(e => ({ ...e, s: byId.get(e.source), t: byId.get(e.target) })).filter(e => e.s && e.t);
    adj = new Map(nodes.map(n => [n.id, new Set()]));
    for (const e of edges) { adj.get(e.s.id).add(e.t); adj.get(e.t.id).add(e.s); }
    hubs = nodes.filter(n => n.kind === 'project');
    findings = nodes.filter(n => n.kind === 'finding');
    terms = nodes.filter(n => n.kind === 'term');
    for (const f of findings) { const m = meta.get(f.id); if (m) { f.pinned = Boolean(m.pinned); f.review = Boolean(m.review); } }
    layoutAspect = width && height ? Math.max(.45, Math.min(2.6, width / height)) : 1.6;
    layout(nodes, edges, byId, layoutAspect);
    for (const h of hubs) h.review = h.members.filter(f => f.review).length;
    [...terms].sort((a, b) => (b.weight || 0) - (a.weight || 0)).forEach((t, i) => { t.top = i < 12; });
    bundleCount = terms.reduce((s, t) => s + t.bundles.size, 0);

    const days = findings.map(f => f.created).filter(d => d !== null);
    const now = todayNumber();
    start = days.length ? Math.min(...days) : now;
    const end = Math.max(now, days.length ? Math.max(...days) : now);
    if (cursor > end || cursor < start || cursor === today) cursor = end;
    today = end;
    span = patinaSpan(start, end);
    shown = cursor;
    applyLogical();

    // Presence: known nodes keep theirs; new ones start empty and bloom outwards from
    // their hub in a short stagger. Nodes a filter removed linger as fading ghosts.
    const t0 = performance.now();
    const animate = motion() && !still;
    for (const n of nodes) {
      const prev = old.get(n.id);
      n.ph = hash01(n.id) * 6.283;
      if (prev) { n.p = prev.p ?? 1; n.hl = prev.hl || 0; n.pt = prev.pt ?? n.p; }
      else { n.p = animate ? 0 : 1; n.pt = n.p; }
    }
    applyShown(t0, false);
    if (!animate) for (const n of nodes) n.p = n.pt;
    if (animate) {
      for (const n of nodes) {
        const prev = old.get(n.id);
        if (prev && prev.x !== undefined && !sameShape) { n.ox = prev.x; n.oy = prev.y; }
        else if (!prev && n.kind === 'finding' && n.hub) {
          n.ox = n.hub.x; n.oy = n.hub.y;
          const count = n.hub.members.length;
          n.wait = t0 + (old.size ? 60 : 120) + n.rank * Math.min(520, count * 14) + hash01(n.id) * 60;
        } else if (!prev && n.kind === 'term') n.wait = t0 + (old.size ? 200 : 420) + hash01(n.id) * 200;
        else if (!prev && n.kind === 'project') n.wait = t0 + hash01(n.id) * 120;
      }
      const ms = old.size ? 480 : 620;
      settle = { t0, ms, end: nodes.reduce((m, n) => Math.max(m, (n.wait || t0) + ms), t0 + ms) };
      ghosts = [];
      for (const [id, n] of old) {
        if (byId.has(id) || n.kind === 'term' || n.p < .05 || n.sx === undefined) continue;
        ghosts.push({ sx: n.sx, sy: n.sy, p: n.p, colour: n.colour, r: n.kind === 'project' ? (n.R || 8) : 3 });
      }
    }
    hover = null;
    litKey = '';
    if (selected) selected = byId.get(selected.id) || null;
    if (matches) recomputeMatches();
    if (!sameShape && (!old.size || project !== update.lastProject || withTerms !== update.lastTerms)) fit(false);
    update.lastProject = project; update.lastTerms = withTerms;
    lastData = data;
    invalidate();
    return nodes;
  }

  // ----- camera -----

  function bounds(list) {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const n of list) {
      // A project's soft neighbourhood may run off the edge; its hub and label may not.
      const pad = n.kind === 'project' ? Math.min(n.disc || 20, (n.r || 10) + 26) : 14;
      l = Math.min(l, n.x - pad); r = Math.max(r, n.x + pad);
      t = Math.min(t, n.y - pad); b = Math.max(b, n.y + pad + (n.kind === 'project' ? 22 : 0));
    }
    return { l, t, r, b };
  }

  function frameFor(list, maxK = 4) {
    if (!list.length || !width) return { x: 0, y: 0, k: 1 };
    const { l, t, r, b } = bounds(list);
    const bottom = 70, top = 14, side = width < 500 ? 10 : 48;
    const k = Math.min(maxK, (width - side * 2) / Math.max(1, r - l), (height - top - bottom) / Math.max(1, b - t));
    return { x: (l + r) / 2, y: (t + b) / 2 + (bottom - top) / 2 / k, k: Math.max(.04, k) };
  }

  function flyTo(target, ms = 480) {
    target.k = Math.max(.04, Math.min(14, target.k));
    if (!motion() || !width) { Object.assign(view, target); flight = null; invalidate(); return; }
    flight = { from: { ...view }, to: target, t0: performance.now(), ms };
    interacting(ms + 120);
    invalidate();
  }

  function fit(animate = true) {
    const list = nodes.filter(n => n.visible !== false);
    // A small store fills the canvas, short of the zoom where every finding gets a label.
    const target = frameFor(list.length ? list : nodes, FINDING_ZOOM * .85);
    if (animate) flyTo(target); else { Object.assign(view, target); invalidate(); }
  }

  function zoomBy(f, sx = width / 2, sy = height / 2) {
    const wx = worldX(sx), wy = worldY(sy);
    const k = Math.max(.04, Math.min(14, view.k * f));
    flight = null;
    view.k = k;
    view.x = wx - (sx - width / 2) / k;
    view.y = wy - (sy - height / 2) / k;
    invalidate();
  }

  function reveal(n, zoomIn) {
    if (!n) return;
    const k = zoomIn ? Math.max(view.k, n.kind === 'project' ? Math.min(1.4, 120 / (n.disc || 60)) : 2.6) : view.k;
    const sx = screenX(n.x), sy = screenY(n.y);
    const margin = 70;
    if (!zoomIn && sx > margin && sy > margin && sx < width - margin && sy < height - margin - 50) return;
    flyTo({ x: n.x, y: n.y + 20 / k, k });
  }

  // ----- selection, neighbours, search -----

  function neighbours(n) {
    const set = adj.get(n.id);
    return set ? [...set].filter(m => m.visible) : [];
  }

  function ripple(n, grow = 14, a = .6, ms = 650) {
    if (!n || !motion() || still) return;
    ripples.push({ n, t0: performance.now(), grow, a, ms });
    if (ripples.length > 60) ripples.shift();
  }

  function select(n, { fly = false, zoom = false, quiet = false } = {}) {
    if (typeof n === 'string') n = byId.get(n) || null;
    if (n && !n.visible) n = null;
    if (n && n !== selected) ripple(n, 16, .7);
    selected = n;
    if (n && fly) reveal(n, zoom);
    if (!quiet) onSelect?.(n);
    invalidate();
    return n;
  }

  function recomputeMatches() {
    const q = recomputeMatches.q;
    if (!q) { matches = null; matchList = []; return; }
    matchList = nodes.filter(n => n.visible && n.label.toLowerCase().includes(q));
    matchList.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'project' ? -1 : b.kind === 'project' ? 1 : a.kind === 'term' ? -1 : 1));
    matches = matchList;
  }

  function search(q) {
    const before = recomputeMatches.q;
    recomputeMatches.q = (q || '').trim().toLowerCase();
    matchIndex = -1;
    recomputeMatches();
    if (matches && matches.length) {
      // Matches pulse once, then rest.
      if (recomputeMatches.q !== before) for (const m of matches.slice(0, 40)) ripple(m, 12, .55, 900);
      const target = frameFor(matches, 3);
      if (matches.length === 1) { select(matches[0], { fly: true, zoom: true }); matchIndex = 0; }
      else flyTo(target);
    }
    invalidate();
    return { count: matches ? matches.length : 0, active: Boolean(matches) };
  }

  function stepMatch(dir = 1) {
    if (!matchList.length) return null;
    matchIndex = (matchIndex + dir + matchList.length) % matchList.length;
    select(matchList[matchIndex], { fly: true, zoom: true });
    return { node: matchList[matchIndex], index: matchIndex, count: matchList.length };
  }

  // Arrow keys move to the neighbour that lies most nearly in that direction; when no
  // neighbour does, to the nearest visible node that way.
  function move(vx, vy) {
    const from = selected;
    if (!from) { select(hubs.find(h => h.visible) || nodes.find(n => n.visible), { fly: true }); return; }
    const pick = (list, minCos) => {
      let best = null, score = Infinity;
      for (const c of list) {
        if (c === from || !c.visible) continue;
        const dx = c.x - from.x, dy = c.y - from.y, d = Math.hypot(dx, dy) || 1;
        const cos = (dx * vx + dy * vy) / d;
        if (cos < minCos) continue;
        const s = d * (2.2 - cos * 1.2);
        if (s < score) { score = s; best = c; }
      }
      return best;
    };
    const next = pick(neighbours(from), .3) || pick(nodes, .55);
    if (next) select(next, { fly: true });
  }

  // ----- pointer and keyboard -----

  function nodeAt(sx, sy) {
    const fr = findingRadius(view.k);
    let best = null, bestD = Infinity;
    for (const list of [hubs, terms, findings]) {
      for (const n of list) {
        if (!n.visible || n.sx === undefined || n.p < .5) continue;
        const d = Math.hypot(n.sx - sx, n.sy - sy);
        const r = hitRadius(n, fr) + (n.kind === 'project' ? 2 : 4);
        if (d <= r && d < bestD) { best = n; bestD = d; }
      }
      if (best && list === hubs) break;
    }
    return best;
  }

  // The tip is rebuilt and measured only when the node under the pointer changes; in
  // between it just moves, which is a transform on its own layer.
  // When the pointer sweeps across many nodes the tip waits until it rests on one, so a
  // fast sweep never re-lays out text every frame.
  let tipNode = null, tipW = 0, tipH = 0, tipTimer = 0, tipAt = [0, 0];
  function placeTip() {
    const [sx, sy] = tipAt;
    const x = Math.min(width - tipW - 8, Math.max(8, sx + 14));
    const y = sy + 18 + tipH > height - 60 ? Math.max(8, sy - tipH - 14) : sy + 18;
    tip.style.setProperty('transform', `translate(${Math.round(x)}px, ${Math.round(y)}px)`);
  }
  function showTip(n, sx, sy) {
    if (!tip) return;
    tipAt = [sx, sy];
    if (n === tipNode) { if (n && !tipTimer) placeTip(); return; }
    clearTimeout(tipTimer);
    tipTimer = 0;
    const wasShowing = tipNode !== null;
    tipNode = n;
    if (!n) { tip.replaceChildren(); return; }
    if (wasShowing) tip.replaceChildren();
    tipTimer = setTimeout(() => {
      tipTimer = 0;
      if (tipNode !== n) return;
      fillTip(n);
      tipW = tip.offsetWidth; tipH = tip.offsetHeight;
      placeTip();
    }, 80);
  }

  function fillTip(n) {
    const meta = document.createElement('div');
    meta.className = 'tip-meta';
    const parts = [];
    if (n.kind === 'finding') {
      parts.push(n.type || 'untyped', n.project);
      if (n.status && n.status !== 'active') parts.push(n.status);
      if (n.pinned) parts.push('pinned');
      if (n.created !== null) parts.push(ageText(cursor - n.created));
    } else if (n.kind === 'project') {
      parts.push('project', n.count + (n.count === 1 ? ' finding' : ' findings'));
      if (n.review) parts.push(n.review + ' in review');
    } else {
      parts.push('shared term', [...n.links.keys()].length + ' projects', n.linked.length + ' findings');
    }
    meta.textContent = parts.join(' · ');
    const body = document.createElement('div');
    body.textContent = n.label.length > 220 ? n.label.slice(0, 219) + '…' : n.label;
    tip.replaceChildren(meta, body);
  }

  const pointers = new Map();
  let press = null, pinch = null, lastPointer = 0;

  canvas.addEventListener('pointerdown', e => {
    lastPointer = performance.now();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    flight = null;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: view.k };
      press = null;
      return;
    }
    press = { x: e.offsetX, y: e.offsetY, vx: view.x, vy: view.y, node: nodeAt(e.offsetX, e.offsetY), moved: false };
  });
  canvas.addEventListener('pointermove', e => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      interacting();
      zoomBy((pinch.k * d / pinch.d) / view.k, (a.x + b.x) / 2, (a.y + b.y) / 2);
      return;
    }
    if (press) {
      const dx = e.offsetX - press.x, dy = e.offsetY - press.y;
      if (!press.moved && Math.hypot(dx, dy) > 4) press.moved = true;
      if (press.moved) {
        interacting();
        view.x = press.vx - dx / view.k;
        view.y = press.vy - dy / view.k;
        showTip(null);
        invalidate();
        return;
      }
    }
    const n = nodeAt(e.offsetX, e.offsetY);
    canvas.classList.toggle('pointing', Boolean(n));
    if (n !== hover) {
      interacting();
      if (n && n !== selected) ripple(n, 8, .35, 500);
      hover = n; onHover?.(n); invalidate();
    }
    showTip(n, e.offsetX, e.offsetY);
  });
  const release = e => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (press && !press.moved && e.type === 'pointerup') select(press.node);
    press = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => {
    if (hover) { interacting(); hover = null; onHover?.(null); invalidate(); }
    canvas.classList.remove('pointing');
    showTip(null);
  });
  canvas.addEventListener('dblclick', e => {
    const n = nodeAt(e.offsetX, e.offsetY);
    if (n) onOpen?.(n); else zoomBy(1.8, e.offsetX, e.offsetY);
  });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    interacting();
    zoomBy(Math.exp(-delta * .0016), e.offsetX, e.offsetY);
  }, { passive: false });
  canvas.addEventListener('focus', () => {
    if (performance.now() - lastPointer < 400) return;
    if (!selected) select(hubs.find(h => h.visible) || null, { fly: true });
  });
  canvas.addEventListener('keydown', e => {
    const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (dirs[e.key]) { e.preventDefault(); move(...dirs[e.key]); }
    else if (e.key === 'Enter' && selected) { e.preventDefault(); onOpen?.(selected); }
    else if (e.key === 'Escape') { e.preventDefault(); select(null); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomBy(1.4); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomBy(1 / 1.4); }
    else if (e.key === '0') { e.preventDefault(); fit(); }
  });

  new ResizeObserver(resize).observe(canvas);
  const retheme = () => { theme = readTheme(probe); sprites = new Map(); invalidate(); };
  addEventListener('themechange', retheme);
  // High contrast changes some of the mixed shades as well.
  matchMedia('(prefers-contrast: more)').addEventListener('change', retheme);

  const api = {
    update,
    select,
    fit,
    zoomBy: f => zoomBy(f),
    search,
    stepMatch,
    neighbours,
    selected: () => selected,
    visibleNodes: () => nodes.filter(n => n.visible),
    ageOf: n => (n && n.created !== null ? Math.round(cursor - n.created) : null),
    timeBounds: () => ({ start, end: today, cursor }),
    // The colour scale as of the target date, for the legend: the age at a point on the ramp.
    colourScale: () => ({ span, ageAt: u => patinaAge(u, span), start, end: today, cursor }),
    // Where a node's presence is and where it is heading (0..1), for tests.
    presenceOf: id => { const n = byId.get(id); return n ? { p: n.p, target: n.pt, visible: Boolean(n.visible) } : null; },
    setTime(day) {
      cursor = Math.max(start, Math.min(today, day));
      if (!motion()) shown = cursor;
      applyLogical();
      invalidate();
      return cursor;
    },
    // Ambient motion: on unless the setting says otherwise; reduced motion and ?still win.
    setAmbient(on) { ambientWanted = Boolean(on); wake(); invalidate(); },
    ambientActive: () => ambient(),
    // Where a node is drawn, in canvas pixels, for tests and recordings.
    screenOf: id => { const n = byId.get(id); return n && n.sx !== undefined ? [n.sx, n.sy] : null; },
    largestHub: () => [...hubs].sort((a, b) => b.members.length - a.members.length)[0]?.id ?? null,
    resize,
  };
  canvas.vgGraph = api;   // tests and the docs recordings read state through the canvas
  return api;
}
