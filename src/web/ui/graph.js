// Knowledge graph on a canvas. Projects are hubs with growth rings, their findings sit in
// a neighbourhood around them, and shared terms are small chips between projects. Colour
// is age, copper when new and verdigris once settled; type is the shape of the node.

const DAY = 86400000;
const YEAR = 365;
const AGE_STEPS = 40;
const TERM_ZOOM = 1.15;
const FINDING_ZOOM = 2.8;
const AREA_PER_FINDING = 150;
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
  return new Date(n * DAY).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });
}

// Five named stages over a year, shared by the row dots and the graph legend.
export function ageStage(days) {
  return Math.max(0, Math.min(4, Math.round(days / (YEAR / 4))));
}
export const stageName = i => STAGES[i];

export function ageText(days) {
  if (days <= 0) return 'new today';
  if (days === 1) return '1 day old';
  if (days < 14) return days + ' days old';
  if (days < 60) return Math.round(days / 7) + ' weeks old';
  if (days < 548) return Math.round(days / 30.4) + ' months old';
  const years = Math.round(days / 36.5) / 10;
  return years + ' years old';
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
  const stops = [0, 1, 2, 3, 4].map(i => channels('--age-' + i));
  const ages = Array.from({ length: AGE_STEPS }, (_, i) => {
    const t = (i / (AGE_STEPS - 1)) * 4;
    const lo = Math.min(3, Math.floor(t));
    const c = mix(stops[lo], stops[lo + 1], t - lo);
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  });
  const theme = {
    ages, text: colour('--text'), text2: colour('--text-2'), text3: colour('--text-3'), bg: colour('--graph-bg'), edge: colour('--graph-edge'),
    term: colour('--graph-term'), termLine: colour('--graph-term-line'), hub: colour('--graph-hub'), danger: colour('--danger'),
    copper: colour('--copper'), surface: colour('--surface'), focus: colour('--focus'), font: v('--font') || 'system-ui, sans-serif',
  };
  swatch.remove();
  return theme;
}

// Screen radius of a finding glyph: grows with zoom, a little slower than the layout.
const findingRadius = k => Math.max(1.3, Math.min(9, 4.2 * Math.pow(k, .92)));

const ease = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// ---------- layout ----------

// Hubs are packed so their neighbourhoods do not overlap, projects that share terms are
// drawn together, findings fill each neighbourhood oldest first like growth rings, and
// terms are relaxed into the gaps between the projects that use them. All of it runs
// once, synchronously, so the picture is stable and costs nothing once drawn.
function layout(nodes, edges, byId) {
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
    h.members.sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1));
    const count = h.members.length;
    h.inner = 7 + 2.4 * Math.sqrt(Math.max(count, 1)) + 9;
    h.disc = Math.sqrt(h.inner * h.inner + count * AREA_PER_FINDING / Math.PI) + 8;
  }

  // Which projects each term touches, and how strongly projects are related through terms.
  for (const t of terms) t.links = new Map();
  for (const e of edges) {
    if (e.kind !== 'shares') continue;
    const a = byId.get(e.source), b = byId.get(e.target);
    const term = a?.kind === 'term' ? a : b?.kind === 'term' ? b : null;
    const finding = term === a ? b : a;
    if (!term || !finding) continue;
    term.links.set(finding.project, (term.links.get(finding.project) || 0) + 1);
  }
  const affinity = new Map();
  const key = (a, b) => (a < b ? a + '\n' + b : b + '\n' + a);
  for (const t of terms) {
    const ps = [...t.links.keys()];
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const k = key(ps[i], ps[j]);
      affinity.set(k, (affinity.get(k) || 0) + 1);
    }
  }
  const maxAffinity = Math.max(1, ...affinity.values());

  // Hubs go round a ring, related projects next to each other, leaving the middle for the
  // terms they share.
  const gap = terms.length ? 44 : 26;
  const rest = [...hubs].sort((a, b) => b.disc - a.disc || (a.label < b.label ? -1 : 1));
  const order = rest.length ? [rest.shift()] : [];
  while (rest.length) {
    const last = order[order.length - 1];
    let best = 0, bestW = -1;
    rest.forEach((h, i) => {
      const w = affinity.get(key(last.project || last.label, h.project || h.label)) || 0;
      if (w > bestW) { bestW = w; best = i; }
    });
    order.push(rest.splice(best, 1)[0]);
  }
  const around = order.reduce((s, h) => s + h.disc * 2 + gap, 0);
  const ring = order.length < 2 ? 0 : Math.max(around / (Math.PI * 2), order.length === 2 ? 0 : order[0].disc + 60);
  let angle = -Math.PI / 2;
  for (const h of order) {
    const span = (h.disc * 2 + gap) / Math.max(1, around) * Math.PI * 2;
    angle += span / 2;
    h.x = Math.cos(angle) * ring;
    h.y = Math.sin(angle) * ring;
    angle += span / 2;
  }
  for (let iter = 0; iter < 240 && order.length > 1; iter++) {
    for (let i = 0; i < order.length; i++) {
      const a = order[i];
      for (let j = i + 1; j < order.length; j++) {
        const b = order[j];
        let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        if (d < .01) { dx = Math.cos(i + j); dy = Math.sin(i + j); d = 1; }
        const min = a.disc + b.disc + gap;
        if (d >= min) continue;
        const push = (min - d) * .5, share = b.disc / (a.disc + b.disc);
        a.x -= dx / d * push * share; a.y -= dy / d * push * share;
        b.x += dx / d * push * (1 - share); b.y += dy / d * push * (1 - share);
      }
      const d = Math.hypot(a.x, a.y) || 1;
      a.x += (a.x / d) * (ring - d) * .05;
      a.y += (a.y / d) * (ring - d) * .05;
    }
  }

  for (const h of hubs) {
    const count = h.members.length;
    h.members.forEach((f, i) => {
      const r = Math.sqrt(h.inner * h.inner + (i + .5) * AREA_PER_FINDING / Math.PI);
      const a = i * 2.39996323 + h.x * .01;
      f.x = h.x + Math.cos(a) * r;
      f.y = h.y + Math.sin(a) * r;
    });
    h.created = count ? h.members[0].created : null;
  }
  loose.forEach((f, i) => {
    const a = i * 2.39996323, r = 30 + Math.sqrt(i) * 12;
    f.x = Math.cos(a) * r; f.y = Math.sin(a) * r;
  });

  // Terms: start at the mean of their findings, then keep them apart and out of the hubs.
  const linked = new Map(terms.map(t => [t, []]));
  for (const e of edges) {
    if (e.kind !== 'shares') continue;
    const a = byId.get(e.source), b = byId.get(e.target);
    if (a?.kind === 'term' && b) linked.get(a)?.push(b);
    else if (b?.kind === 'term' && a) linked.get(b)?.push(a);
  }
  for (const t of terms) {
    const fs = linked.get(t);
    t.x = fs.reduce((s, f) => s + f.x, 0) / Math.max(1, fs.length);
    t.y = fs.reduce((s, f) => s + f.y, 0) / Math.max(1, fs.length);
    t.tx = t.x; t.ty = t.y;
  }
  for (let iter = 0; iter < 220; iter++) {
    for (const t of terms) {
      t.x += (t.tx - t.x) * .04;
      t.y += (t.ty - t.y) * .04;
    }
    for (let i = 0; i < terms.length; i++) {
      for (let j = i + 1; j < terms.length; j++) {
        const a = terms[i], b = terms[j];
        let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        if (d < .01) { dx = Math.cos(i * 7 + j); dy = Math.sin(i * 7 + j); d = 1; }
        if (d < 30) {
          const p = (30 - d) / 2;
          a.x -= dx / d * p; a.y -= dy / d * p; b.x += dx / d * p; b.y += dy / d * p;
        }
      }
    }
    for (const t of terms) {
      for (const h of hubs) {
        let dx = t.x - h.x, dy = t.y - h.y, d = Math.hypot(dx, dy);
        const edge = h.disc + 12;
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
    const fs = linked.get(t).map(f => f.created).sort((a, b) => a - b);
    t.created = fs.length > 1 ? fs[1] : fs[0] ?? null;
    t.linked = linked.get(t);
  }
}

// ---------- the graph ----------

export function createGraph(canvas, { tip, onSelect, onOpen, onHover } = {}) {
  const ctx = canvas.getContext('2d');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const probe = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  let theme = readTheme(probe);
  let nodes = [], edges = [], byId = new Map(), adj = new Map();
  let hubs = [], findings = [], terms = [];
  let width = 0, height = 0, dpr = 1;
  const view = { x: 0, y: 0, k: 1 };
  let hover = null, selected = null;
  let matches = null, matchList = [], matchIndex = -1;
  let cursor = todayNumber(), today = todayNumber(), start = today;
  let frame = 0, flight = null, settle = null;
  let sprites = new Map();
  let measures = 0, bundleCount = 0;

  // ----- helpers -----

  const screenX = x => (x - view.x) * view.k + width / 2;
  const screenY = y => (y - view.y) * view.k + height / 2;
  const worldX = sx => (sx - width / 2) / view.k + view.x;
  const worldY = sy => (sy - height / 2) / view.k + view.y;
  const radius = n => (n.kind === 'project' ? n.r : n.kind === 'term' ? 4 : 5);
  const motion = () => !reduceMotion.matches;

  function invalidate() {
    if (!frame) frame = requestAnimationFrame(paint);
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
    if (first) fit(false);
  }

  // One sprite per type, age colour and state, drawn at the largest size a finding ever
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

  const colourFor = created => {
    if (created === null || created === undefined) return AGE_STEPS - 1;
    const t = Math.max(0, Math.min(1, (cursor - created) / YEAR));
    return Math.round(t * (AGE_STEPS - 1));
  };

  // ----- time -----

  function applyTime() {
    for (const f of findings) {
      f.visible = f.created === null || f.created <= cursor;
      f.colour = colourFor(f.created);
    }
    for (const h of hubs) {
      let n = 0;
      while (n < h.members.length && h.members[n].visible) n++;
      h.count = n;
      h.visible = n > 0 || h.members.length === 0;
      h.r = 6 + 2.3 * Math.sqrt(Math.max(n, 1));
      const k = Math.max(1, Math.min(6, Math.ceil(n / 7)));
      h.rings = [];
      for (let j = 0; j < k; j++) {
        const lo = Math.floor(j * n / k), hi = Math.max(lo + 1, Math.floor((j + 1) * n / k));
        const mid = h.members[Math.min(n - 1, Math.floor((lo + hi - 1) / 2))];
        h.rings.push(n ? mid.colour : AGE_STEPS - 1);
      }
      h.colour = n ? h.members[n - 1].colour : AGE_STEPS - 1;
    }
    for (const t of terms) {
      const seen = t.linked.filter(f => f.visible).length;
      t.visible = seen >= Math.min(2, t.linked.length);
      t.colour = colourFor(t.created);
      t.live = [];
      for (const [hub, fs] of t.bundles) {
        const n = fs.filter(f => f.visible).length;
        if (n && hub.visible && t.visible) t.live.push([hub, n]);
      }
    }
    for (const e of edges) e.visible = e.s.visible && e.t.visible;
    if (selected && !selected.visible) select(null);
    if (hover && !hover.visible) hover = null;
    if (matches) recomputeMatches();
  }

  // ----- painting -----

  function paint() {
    frame = 0;
    if (!width || !height) return;
    const t0 = performance.now();
    let again = false;
    if (flight) {
      const p = Math.min(1, (t0 - flight.t0) / flight.ms);
      const e = ease(p);
      view.x = flight.from.x + (flight.to.x - flight.from.x) * e;
      view.y = flight.from.y + (flight.to.y - flight.from.y) * e;
      view.k = Math.exp(Math.log(flight.from.k) + (Math.log(flight.to.k) - Math.log(flight.from.k)) * e);
      if (p >= 1) flight = null; else again = true;
    }
    let blend = 1;
    if (settle) {
      const p = Math.min(1, (t0 - settle.t0) / settle.ms);
      blend = ease(p);
      if (p >= 1) settle = null; else again = true;
    }
    for (const n of nodes) {
      const x = n.ox === undefined ? n.x : n.ox + (n.x - n.ox) * blend;
      const y = n.oy === undefined ? n.y : n.oy + (n.y - n.oy) * blend;
      n.sx = screenX(x); n.sy = screenY(y);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const k = view.k;
    const focus = selected || hover;
    const lit = matches ? new Set(matches) : focus ? new Set([focus, ...neighbours(focus)]) : null;
    if (matches && focus) { lit.add(focus); for (const n of neighbours(focus)) lit.add(n); }
    const matchSet = matches ? new Set(matches) : null;
    const onScreen = (n, m) => n.sx > -m && n.sy > -m && n.sx < width + m && n.sy < height + m;

    // Neighbourhoods.
    for (const h of hubs) {
      if (!h.visible || !h.count) continue;
      const r = h.disc * k;
      if (!onScreen(h, r)) continue;
      ctx.beginPath();
      ctx.arc(h.sx, h.sy, r, 0, Math.PI * 2);
      ctx.globalAlpha = lit && !lit.has(h) ? .025 : .05;
      ctx.fillStyle = theme.ages[h.colour];
      ctx.fill();
      ctx.globalAlpha = lit && !lit.has(h) ? .06 : .14;
      ctx.strokeStyle = theme.ages[h.colour];
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Terms connect to projects through one curve per project, thicker the more findings
    // use the term; the individual finding edges appear when something is highlighted.
    ctx.strokeStyle = theme.edge;
    for (const t of terms) {
      if (!t.live || !t.live.length) continue;
      for (const [hub, n] of t.live) {
        const on = lit && (focus === t || focus === hub || (matchSet && matchSet.has(t)));
        if (!on && n < 2 && bundleCount > 160) continue;
        ctx.globalAlpha = lit ? (on ? .45 : .03) : .16 * Math.max(.4, Math.min(1, 120 / Math.max(1, bundleCount)));
        ctx.lineWidth = Math.min(6, .6 + Math.log2(1 + n) * .8) * (on ? 1.2 : 1);
        const ax = hub.sx, ay = hub.sy, bx = t.sx, by = t.sy, dx = bx - ax, dy = by - ay;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo((ax + bx) / 2 - dy * .12, (ay + by) / 2 + dx * .12, bx, by);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    // Other edges, batched by look.
    const many = findings.length > 160;
    const batches = new Map();
    for (const e of edges) {
      if (!e.visible) continue;
      const strong = lit ? lit.has(e.s) && lit.has(e.t) && (e.s === focus || e.t === focus || matches) : false;
      if (e.kind === 'shares' && !strong) continue;
      if (e.kind === 'in' && !strong && (many || k < .35)) continue;
      if (!onScreen(e.s, width) && !onScreen(e.t, width)) continue;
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
      ctx.strokeStyle = kind === 'contradicts' ? theme.danger : kind === 'supersedes' ? theme.text3 : theme.edge;
      const base = kind === 'in' ? .1 : kind === 'shares' ? .16 : .55;
      ctx.globalAlpha = strong ? Math.min(.9, base * 4 + .2) : faded ? base * .3 : base;
      ctx.lineWidth = strong ? 1.6 : kind === 'shares' || kind === 'in' ? 1 : 1.3;
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // Terms as small chips; they grow into labelled chips when zoomed in or highlighted.
    const labels = [];
    for (const t of terms) {
      if (!t.visible || !onScreen(t, 60)) continue;
      const dim = lit && !lit.has(t);
      const named = ((k >= TERM_ZOOM || t.top) && !dim) || t === focus || (lit && lit.has(t) && !dim);
      ctx.globalAlpha = dim ? .22 : 1;
      if (named) { labels.push({ n: t, prio: t === focus ? 0 : matchSet?.has(t) ? 1 : t.top ? 3 : 5, chip: true }); continue; }
      const w = 11, h = 6;
      roundRect(t.sx - w / 2, t.sy - h / 2, w, h, 3);
      ctx.fillStyle = theme.term; ctx.fill();
      ctx.strokeStyle = theme.termLine; ctx.lineWidth = 1; ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Findings from cached glyph sprites.
    const fr = findingRadius(k);
    for (const f of findings) {
      if (!f.visible || !onScreen(f, 20)) continue;
      const dim = lit && !lit.has(f);
      const hollow = f.status === 'superseded' || f.status === 'retracted';
      const img = sprite(f.type || 'none', f.colour, hollow);
      const half = img.half * fr / SPRITE_R;
      ctx.globalAlpha = dim ? .16 : hollow ? .7 : 1;
      ctx.drawImage(img, f.sx - half, f.sy - half, half * 2, half * 2);
      if (!dim && (f === focus || (lit && lit.has(f) && (matches || k >= FINDING_ZOOM * .7)) || k >= FINDING_ZOOM)) {
        labels.push({ n: f, prio: f === focus ? 0 : matchSet?.has(f) ? 1 : lit?.has(f) ? 2 : 4 });
      }
    }
    ctx.globalAlpha = 1;

    // Project hubs: concentric growth rings, outermost newest.
    for (const h of hubs) {
      if (!h.visible || !onScreen(h, 80)) continue;
      const dim = lit && !lit.has(h);
      ctx.globalAlpha = dim ? .35 : 1;
      const R = Math.max(6, h.r * Math.max(.55, Math.min(1.6, Math.sqrt(k))));
      ctx.beginPath(); ctx.arc(h.sx, h.sy, R + 2.5, 0, Math.PI * 2);
      ctx.fillStyle = theme.bg; ctx.fill();
      const rings = h.rings.length;
      for (let j = rings - 1; j >= 0; j--) {
        const rr = R * (j + 1) / rings;
        ctx.beginPath(); ctx.arc(h.sx, h.sy, rr, 0, Math.PI * 2);
        ctx.fillStyle = theme.ages[h.rings[j]]; ctx.fill();
        if (j < rings - 1 || rings === 1) { ctx.strokeStyle = theme.bg; ctx.lineWidth = Math.max(.8, R / rings * .22); ctx.stroke(); }
      }
      ctx.beginPath(); ctx.arc(h.sx, h.sy, Math.max(1.6, R * .16), 0, Math.PI * 2);
      ctx.fillStyle = theme.bg; ctx.fill();
      ctx.beginPath(); ctx.arc(h.sx, h.sy, R + .5, 0, Math.PI * 2);
      ctx.strokeStyle = theme.text; ctx.globalAlpha *= .28; ctx.lineWidth = 1; ctx.stroke();
      h.R = R;
    }
    ctx.globalAlpha = 1;

    drawLabels(labels, fr, lit, matchSet);

    // Search matches and the selection.
    if (matches) {
      ctx.strokeStyle = theme.copper; ctx.lineWidth = 2;
      for (const m of matches) {
        if (!m.visible || !onScreen(m, 20)) continue;
        ctx.beginPath(); ctx.arc(m.sx, m.sy, hitRadius(m, fr) + 4, 0, Math.PI * 2); ctx.stroke();
      }
    }
    for (const n of [hover, selected]) {
      if (!n || !n.visible) continue;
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


    if (++measures > 4000) { performance.clearMeasures('graph-paint'); measures = 0; }
    performance.measure('graph-paint', { start: t0, end: performance.now() });
    if (again) invalidate();
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function hitRadius(n, fr) {
    if (n.kind === 'project') return n.R || n.r;
    if (n.kind === 'term') return n.chipW ? Math.max(n.chipW / 2, 6) : 6;
    return fr * 1.15;
  }

  // Labels are placed by priority and skipped when they would overlap; project names
  // always show, and they are placed first.
  function drawLabels(list, fr, lit, matchSet) {
    const boxes = [];
    // Node centres on screen, bucketed, so a label never covers another node.
    const CELL = 32, grid = new Map();
    for (const group of [findings, terms, hubs]) for (const n of group) {
      if (!n.visible || n.sx < -20 || n.sy < -20 || n.sx > width + 20 || n.sy > height + 20) continue;
      const key = Math.floor(n.sx / CELL) + ',' + Math.floor(n.sy / CELL);
      let cell = grid.get(key);
      if (!cell) grid.set(key, (cell = []));
      cell.push(n);
    }
    const clear = (l, t, r, b, self) => {
      for (let cx = Math.floor((l - fr) / CELL); cx <= Math.floor((r + fr) / CELL); cx++) {
        for (let cy = Math.floor((t - fr) / CELL); cy <= Math.floor((b + fr) / CELL); cy++) {
          const cell = grid.get(cx + ',' + cy);
          if (!cell) continue;
          for (const n of cell) {
            if (n === self) continue;
            const pad = n.kind === 'project' ? (n.R || n.r) : fr;
            if (n.sx + pad > l && n.sx - pad < r && n.sy + pad > t && n.sy - pad < b) return false;
          }
        }
      }
      return true;
    };
    const fits = (l, t, r, b, self) => l > 2 && t > 2 && r < width - 2 && b < height - 62 &&
      !boxes.some(x => l < x.r && r > x.l && t < x.b && b > x.t) && (!self || clear(l, t, r, b, self));
    ctx.lineJoin = 'round';
    ctx.textBaseline = 'alphabetic';
    for (const h of hubs) {
      if (!h.visible || h.sx < -100 || h.sx > width + 100 || h.sy < -60 || h.sy > height + 60) continue;
      const dim = lit && !lit.has(h);
      ctx.font = '650 12px ' + theme.font;
      const text = h.label.length > 28 ? h.label.slice(0, 27) + '…' : h.label;
      const w = ctx.measureText(text).width;
      const x = h.sx - w / 2, y = h.sy + (h.R || h.r) + 19;
      boxes.push({ l: x - 9, t: y - 15, r: x + w + 9, b: y + 7 });
      ctx.globalAlpha = dim ? .45 : 1;
      roundRect(x - 8, y - 14, w + 16, 20, 10);
      ctx.fillStyle = theme.surface; ctx.fill();
      ctx.strokeStyle = h === selected ? theme.copper : theme.termLine; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = theme.text; ctx.fillText(text, x, y);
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
        const w = ctx.measureText(text).width + 12, h = 18;
        const l = n.sx - w / 2, t = n.sy - h / 2;
        const free = fits(l, t, l + w, t + h, item.prio > 1 ? n : null);
        if (!free && item.prio > 1) {
          roundRect(n.sx - 5.5, n.sy - 3, 11, 6, 3);
          ctx.fillStyle = theme.term; ctx.fill(); ctx.strokeStyle = theme.termLine; ctx.lineWidth = 1; ctx.stroke();
          continue;
        }
        boxes.push({ l: l - 2, t: t - 2, r: l + w + 2, b: t + h + 2 });
        roundRect(l, t, w, h, 9);
        ctx.fillStyle = theme.term; ctx.fill();
        ctx.strokeStyle = n === selected || matchSet?.has(n) ? theme.copper : theme.termLine; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = theme.text2; ctx.fillText(text, l + 6, n.sy + 4);
        n.chipW = w;
        drawn++;
        continue;
      }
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
  }

  // ----- data -----

  function update(data, { project = '', terms: withTerms = true, created = new Map() } = {}) {
    const sub = graphSubset(data, project, withTerms);
    const old = new Map(nodes.map(n => [n.id, n]));
    nodes = sub.nodes.map(n => ({ ...n, created: n.kind === 'finding' ? dayNumber(created.get(n.id)) : null }));
    byId = new Map(nodes.map(n => [n.id, n]));
    edges = sub.edges.map(e => ({ ...e, s: byId.get(e.source), t: byId.get(e.target) })).filter(e => e.s && e.t);
    adj = new Map(nodes.map(n => [n.id, new Set()]));
    for (const e of edges) { adj.get(e.s.id).add(e.t); adj.get(e.t.id).add(e.s); }
    hubs = nodes.filter(n => n.kind === 'project');
    findings = nodes.filter(n => n.kind === 'finding');
    terms = nodes.filter(n => n.kind === 'term');
    layout(nodes, edges, byId);
    [...terms].sort((a, b) => (b.weight || 0) - (a.weight || 0)).forEach((t, i) => { t.top = i < 14; });
    bundleCount = terms.reduce((s, t) => s + t.bundles.size, 0);

    const days = findings.map(f => f.created).filter(d => d !== null);
    today = todayNumber();
    start = days.length ? Math.min(...days) : today;
    const end = Math.max(today, days.length ? Math.max(...days) : today);
    if (cursor > end || cursor < start || cursor === today) cursor = end;
    today = end;
    applyTime();

    // New layouts bloom out from their hubs; known nodes glide to their new place.
    if (motion()) {
      for (const n of nodes) {
        const prev = old.get(n.id);
        const hub = n.kind === 'finding' ? byId.get('project:' + n.project) : null;
        if (prev && prev.x !== undefined) { n.ox = prev.x; n.oy = prev.y; }
        else if (hub) { n.ox = hub.x; n.oy = hub.y; }
      }
      settle = { t0: performance.now(), ms: old.size ? 450 : 650 };
    }
    hover = null;
    if (selected) selected = byId.get(selected.id) || null;
    if (matches) recomputeMatches();
    if (!old.size || project !== update.lastProject || withTerms !== update.lastTerms) fit(false);
    update.lastProject = project; update.lastTerms = withTerms;
    invalidate();
    return nodes;
  }

  // ----- camera -----

  function bounds(list) {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const n of list) {
      const pad = n.kind === 'project' ? n.disc || 20 : 14;
      l = Math.min(l, n.x - pad); r = Math.max(r, n.x + pad);
      t = Math.min(t, n.y - pad); b = Math.max(b, n.y + pad + (n.kind === 'project' && n.disc < 40 ? 20 : 0));
    }
    return { l, t, r, b };
  }

  function frameFor(list, maxK = 4) {
    if (!list.length || !width) return { x: 0, y: 0, k: 1 };
    const { l, t, r, b } = bounds(list);
    const bottom = 64, top = 16, side = width < 500 ? 12 : 56;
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
    const target = frameFor(list.length ? list : nodes, 1.7);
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

  function select(n, { fly = false, zoom = false, quiet = false } = {}) {
    if (typeof n === 'string') n = byId.get(n) || null;
    if (n && !n.visible) n = null;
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
    recomputeMatches.q = (q || '').trim().toLowerCase();
    matchIndex = -1;
    recomputeMatches();
    if (matches && matches.length) {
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
        if (!n.visible || n.sx === undefined) continue;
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
      if (n.created !== null) parts.push(ageText(cursor - n.created));
    } else if (n.kind === 'project') {
      parts.push('project', n.count + (n.count === 1 ? ' finding' : ' findings'));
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
    if (n !== hover) { interacting(); hover = n; onHover?.(n); invalidate(); }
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

  return {
    update,
    select,
    fit,
    zoomBy: f => zoomBy(f),
    search,
    stepMatch,
    neighbours,
    selected: () => selected,
    visibleNodes: () => nodes.filter(n => n.visible),
    ageOf: n => (n && n.created !== null ? cursor - n.created : null),
    timeBounds: () => ({ start, end: today, cursor }),
    setTime(day) {
      cursor = Math.max(start, Math.min(today, Math.round(day)));
      applyTime();
      invalidate();
      return cursor;
    },
    resize,
  };
}
