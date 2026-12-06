// Colours come from the stylesheet so the canvas follows the theme and the badges.
const TYPE_NAMES = ['decision','pitfall','pattern','bug','workaround','context'];
function readTheme() {
  const css = getComputedStyle(document.documentElement);
  const v = name => css.getPropertyValue(name).trim();
  const types = {};
  for (const t of TYPE_NAMES) types[t] = v('--t-' + t);
  return { types, none: v('--t-none'), project: v('--graph-project'), term: v('--graph-term'), edge: v('--graph-edge'),
    surface: v('--surface'), label: v('--text-2'), ring: v('--text'), contradicts: v('--t-bug'), supersedes: v('--text-3'),
    font: v('--font') || 'system-ui' };
}
export function graphSubset(data, project, terms) {
  const members = new Set(data.nodes.filter(n => !project || n.project === project || (n.kind === 'project' && n.label === project)).map(n => n.id));
  if (project && terms) {
    for (const e of data.edges) if (e.kind === 'shares' && members.has(e.source)) members.add(e.target);
  }
  const nodes = data.nodes.filter(n => members.has(n.id) && (terms || n.kind !== 'term'));
  const ids = new Set(nodes.map(n => n.id));
  return { nodes, edges: data.edges.filter(e => ids.has(e.source) && ids.has(e.target)) };
}

export function createGraph(canvas, tip, inspectNode) {
  const ctx = canvas.getContext('2d');
  let nodes = [], links = [];
  let zoom = 1, panX = 0, panY = 0, width = 0, height = 0;
  let drag, hover, selected, frame, remaining = 0, autoFit = true;
  let priorities = [];
  const colors = matchMedia('(prefers-color-scheme: dark)');
  let theme = readTheme();
  function radius(n) {
    if (n.kind === 'project') return 8;
    if (n.kind === 'term') return Math.min(8, 3 + Math.sqrt(n.weight || 1) * .5);
    return nodes.length > 100 ? 3 : 6;
  }
  function resize() {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * devicePixelRatio);
    canvas.height = Math.round(height * devicePixelRatio);
    autoFit = true;
    fit();
  }
  function labels(muted) {
    const boxes = [];
    ctx.font = '500 12px ' + theme.font;
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = theme.surface;
    ctx.fillStyle = theme.label;
    const candidates = new Set([hover,selected,...priorities]);
    for (const n of candidates) {
      if (!n || boxes.length >= 64) continue;
      const text = n.label.length > 33 ? n.label.slice(0,32)+'…' : n.label;
      const w = ctx.measureText(text).width;
      const gap = radius(n)+6;
      const x = n.sx, y = n.sy;
      const places = [[x+gap,y+4],[x-gap-w,y+4],[x-w/2,y-gap],[x-w/2,y+gap+9]];
      for (const [left,baseline] of places) {
        const right = left+w, top = baseline-12, bottom = baseline+3;
        if (left < 3 || top < 3 || right > width-3 || bottom > height-3) continue;
        if (boxes.some(b => left < b.right+4 && right > b.left-4 && top < b.bottom+2 && bottom > b.top-2)) continue;
        if (priorities.some(other => other !== n && other.sx >= left-5 && other.sx <= right+5 && other.sy >= top-5 && other.sy <= bottom+5)) continue;
        boxes.push({left,right,top,bottom});
        ctx.strokeText(text,left,baseline);
        ctx.fillText(text,left,baseline);
        break;
      }
    }
  }
  function paint() {
    if (!width || !height) return;
    const ratio = canvas.width / width;
    ctx.setTransform(ratio,0,0,ratio,0,0);
    ctx.clearRect(0,0,width,height);
    for (const n of nodes) {
      n.sx = width/2 + panX + zoom*n.x;
      n.sy = height/2 + panY + zoom*n.y;
    }
    const muted = theme.edge;
    for (const kind of ['shares','in','supersedes','contradicts']) {
      ctx.beginPath();
      ctx.lineWidth = kind === 'in' ? 1 : kind === 'shares' ? .8 : 1.4;
      ctx.setLineDash(kind === 'contradicts' ? [5,4] : []);
      ctx.strokeStyle = kind === 'contradicts' ? theme.contradicts : kind === 'supersedes' ? theme.supersedes : muted;
      ctx.globalAlpha = kind === 'shares' ? (nodes.length > 100 ? .08 : .3) : kind === 'in' ? .45 : .9;
      for (const link of links) if (link.kind === kind) {
        ctx.moveTo(link.a.sx,link.a.sy);
        ctx.lineTo(link.b.sx,link.b.sy);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const n of nodes) {
      const r = radius(n), x = n.sx, y = n.sy;
      ctx.globalAlpha = n.status === 'superseded' || n.status === 'retracted' ? .35 : 1;
      ctx.fillStyle = n.kind === 'project' ? theme.project : n.kind === 'term' ? theme.term : theme.types[n.type] || theme.none;
      ctx.beginPath();
      if (n.kind === 'project') ctx.rect(x-r,y-r,2*r,2*r);
      else if (n.kind === 'term') { ctx.moveTo(x,y-r);ctx.lineTo(x+r,y);ctx.lineTo(x,y+r);ctx.lineTo(x-r,y);ctx.closePath(); }
      else ctx.arc(x,y,r,0,Math.PI*2);
      ctx.fill();
      if (n.kind !== 'term') { ctx.strokeStyle = theme.surface; ctx.lineWidth = 1.5; ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
    for (const n of new Set([selected,hover])) if (n) {
      ctx.strokeStyle = theme.ring;
      ctx.lineWidth = 1.5;
      ctx.beginPath();ctx.arc(n.sx,n.sy,radius(n)+5,0,Math.PI*2);ctx.stroke();
    }
    labels(muted);
  }
  function tick() {
    frame = undefined;
    if (!canvas.clientWidth) return;
    const cells = new Map();
    for (const n of nodes) {
      n.gx = Math.floor(n.x/108); n.gy = Math.floor(n.y/108);
      const key = n.gx + ',' + n.gy;
      if (!cells.has(key)) cells.set(key,{ members:[], x:0, y:0 });
      const cell = cells.get(key);
      cell.members.push(n); cell.x += n.x; cell.y += n.y;
    }
    function repel(n,x,y,count) {
      const dx = n.x-x, dy = n.y-y, d2 = Math.max(16,dx*dx+dy*dy);
      const f = Math.min(1,1250*count/(d2*Math.sqrt(d2)));
      n.vx += dx*f; n.vy += dy*f;
    }
    for (const n of nodes) {
      for (let x = n.gx-1; x <= n.gx+1; x++) for (let y = n.gy-1; y <= n.gy+1; y++) {
        const cell = cells.get(x+','+y);
        if (!cell) continue;
        const count = cell.members.length;
        if (count > 12) repel(n,cell.x/count,cell.y/count,count);
        else for (const other of cell.members) if (other !== n) repel(n,other.x,other.y,1);
      }
    }
    for (const { a,b,kind } of links) {
      const dx = b.x-a.x, dy = b.y-a.y;
      const distance = Math.max(1,Math.hypot(dx,dy));
      const f = kind === 'shares' ? (distance-200)*.0007/distance : (distance-130)*.015/distance;
      a.vx += dx*f; a.vy += dy*f;
      b.vx -= dx*f/Math.sqrt(b.degree); b.vy -= dy*f/Math.sqrt(b.degree);
    }
    for (const n of nodes) {
      const pull = n.kind === 'project' ? .032 : n.kind === 'finding' ? .0025 : .0008;
      n.vx = (n.vx+(n.anchorX-n.x)*pull)*.76;
      n.vy = (n.vy+(n.anchorY-n.y)*pull)*.76;
      if (n !== drag?.node) { n.x += n.vx; n.y += n.vy; }
    }
    if (--remaining > 0) { paint(); frame = requestAnimationFrame(tick); }
    else if (autoFit) fit();
    else paint();
  }
  function wake() {
    remaining = 100;
    if (frame === undefined) frame = requestAnimationFrame(tick);
  }
  function fit() {
    if (!nodes.length || !width || !height) { paint(); return; }
    const xs = nodes.map(n=>n.x), ys = nodes.map(n=>n.y);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    zoom = Math.min((width-52)/Math.max(50,right-left),(height-52)/Math.max(50,bottom-top));
    panX = -zoom*(left+right)/2;
    panY = -zoom*(top+bottom)/2;
    paint();
  }
  function select(node) {
    selected = nodes.find(n => n.id === node?.id);
    inspectNode(selected);
    paint();
  }
  function mouse(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left - width/2, y: event.clientY - rect.top - height/2 };
  }
  function hit(p) {
    const x = (p.x-panX)/zoom, y = (p.y-panY)/zoom;
    return nodes.findLast(n => Math.hypot(n.x-x,n.y-y) <= (radius(n)+3)/zoom);
  }
  function highlight(node) {
    if (node === hover) return;
    hover = node;
    tip.textContent = node ? [node.kind, node.type, node.status, node.label].filter(Boolean).join(' · ') : '';
    paint();
  }
  canvas.onpointerdown = event => {
    const p = mouse(event);
    drag = { ...p, start: p, node: hit(p), moved: false };
    canvas.setPointerCapture(event.pointerId);
    highlight(drag.node);
  };
  canvas.onpointermove = event => {
    const p = mouse(event);
    if (!drag) { highlight(hit(p)); return; }
    drag.moved ||= Math.hypot(p.x-drag.start.x,p.y-drag.start.y) > 4;
    if (!drag.moved) return;
    autoFit = false;
    const dx = p.x-drag.x, dy = p.y-drag.y;
    if (drag.node) { drag.node.x += dx/zoom; drag.node.y += dy/zoom; wake(); }
    else { panX += dx; panY += dy; }
    drag.x = p.x; drag.y = p.y;
    paint();
  };
  canvas.onpointerup = () => {
    const clicked = !drag?.moved && drag?.node;
    drag = undefined;
    if (clicked) select(clicked);
  };
  canvas.onpointercancel = () => { drag = undefined; };
  canvas.onpointerleave = () => { if (!drag) highlight(); };
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    autoFit = false;
    const p = mouse(event);
    const next = Math.max(.08,Math.min(6,zoom*Math.exp(-event.deltaY*.0015)));
    panX = p.x - (p.x-panX)*next/zoom;
    panY = p.y - (p.y-panY)*next/zoom;
    zoom = next;
    paint();
  }, { passive:false });
  new ResizeObserver(resize).observe(canvas);
  colors.addEventListener('change', () => { theme = readTheme(); paint(); });
  return { fit, select, update(data, project, terms) {
    const subset = graphSubset(data,project,terms);
    const previous = new Map(nodes.map(n=>[n.id,n]));
    const projects = subset.nodes.filter(n=>n.kind === 'project');
    const anchors = new Map();
    const spread = projects.length === 1 ? 0 : Math.sqrt(subset.nodes.length)*37;
    projects.forEach((n,i) => {
      const angle = i/projects.length*Math.PI*2-.9;
      anchors.set(n.project || n.label, { x:spread*Math.cos(angle), y:.85*spread*Math.sin(angle), count:0 });
    });
    nodes = subset.nodes.map((node,i) => {
      const anchor = anchors.get(node.project) || { x:0, y:0, count:i };
      const index = node.kind === 'finding' ? ++anchor.count : i;
      const angle = index*2.399963;
      const r = node.kind === 'project' ? 0 : 24*Math.sqrt(index+1);
      const old = previous.get(node.id);
      return { ...node, anchorX:anchor.x, anchorY:anchor.y, degree:0,
        x:old?.x ?? anchor.x+r*Math.cos(angle), y:old?.y ?? anchor.y+r*Math.sin(angle), vx:0, vy:0 };
    });
    const byId = new Map(nodes.map(n=>[n.id,n]));
    links = subset.edges.map(e => {
      const a = byId.get(e.source), b = byId.get(e.target);
      a.degree++; b.degree++;
      return {kind:e.kind,a,b};
    });
    const heavy = nodes.filter(n=>n.kind !== 'project' && n.weight >= 4).sort((a,b)=>b.weight-a.weight);
    priorities = [...nodes.filter(n=>n.kind === 'project'), ...heavy.slice(0,6)].slice(0,64);
    highlight();
    resize();
    wake();
    return nodes;
  }};
}
