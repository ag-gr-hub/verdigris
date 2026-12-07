import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = file => readFileSync(resolve(root, file), 'utf8');
const tokens = JSON.parse(read('assets/brand/tokens.json'));
const cssTokens = read('assets/brand/tokens.css');
const issues = new Map();
function issue(key, location) {
  if (!issues.has(key)) issues.set(key, new Set());
  issues.get(key).add(location);
}
const allowed = new Set();
for (const [group, values] of Object.entries(tokens)) {
  for (const [name, value] of Object.entries(values)) {
    const role = ['light','dark'].includes(group) ? name : group + '-' + name;
    if (!cssTokens.includes('--vg-' + role + ': ' + value + ';')) issue('Token mismatch: '+role, 'tokens.css');
    if (['light','dark','ramp'].includes(group)) allowed.add(value.toLowerCase());
  }
}
const channel = hex => hex.slice(1).match(/../g).map(n=>parseInt(n,16));
const hex = values => '#' + values.map(n=>Math.round(n).toString(16).padStart(2,'0')).join('');
const cliDanger = hex(channel(tokens.light.danger).map((n,i)=>Math.floor((n+channel(tokens.dark.danger)[i])/2)));
const cli = read('src/cli/style.ts').match(/const HEX\s*=\s*\{([^}]+)\}/)?.[1];
if (!cli) issue('Cannot locate CLI palette','src/cli/style.ts');
const cliExpected = { copper:tokens.ramp.burnished, verdigris:tokens.ramp.patina, muted:tokens.light.line, danger:cliDanger };
for (const [key,value] of Object.entries(cliExpected)) {
  if (!new RegExp(key+"\\s*:\\s*['\"]"+value+"['\"]",'i').test(cli || '')) issue('Unexpected CLI tone: '+key,'src/cli/style.ts');
}
for (const [,value] of (cli || '').matchAll(/:\s*['"]([^'"]+)['"]/g)) {
  if (!allowed.has(value.toLowerCase()) && value.toLowerCase() !== cliDanger) issue(value,'src/cli/style.ts');
}

// Treat white/black as mixing endpoints. Opacity and sRGB mixes inherit the
// provenance of their inputs. Undocumented swatches are deliberately reported.
allowed.add('#000000'); allowed.add('#ffffff');
const source = read('src/web/ui/style.css').replace(/\/\*[\s\S]*?\*\//g, match=>match.replace(/[^\n]/g,' '));
const definitions = new Set([...source.matchAll(/(--[\w-]+)\s*:/g)].map(m=>m[1]));
const named = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '));
function inspect(input, line) {
  const location = 'style.css:'+line;
  for (const m of input.matchAll(/var\(\s*(--[\w-]+)/g)) {
    if (!definitions.has(m[1]) && !cssTokens.includes(m[1]+':') && !input.slice(m.index+m[0].length).trimStart().startsWith(',')) issue(m[1],location);
  }
  for (const m of input.matchAll(/#[\da-f]{3,8}\b|\brgba?\(([^()]*)\)|\b(hsla?|hwb|lab|lch|oklab|oklch|color|light-dark|device-cmyk)\(/gi)) {
    const raw=m[0].toLowerCase();
    let value=raw;
    if (raw.startsWith('#')) {
      const digits=raw.slice(1);
      value='#'+(digits.length<=4?[...digits.slice(0,3)].map(d=>d+d).join(''):digits.slice(0,6));
    } else if (m[1]) {
      const rgb=m[1].split('/')[0].trim().split(/[ ,]+/).slice(0,3);
      if (rgb.length===3 && rgb.every(n=>/^\d+(?:\.\d+)?%?$/.test(n))) value=hex(rgb.map(n=>n.endsWith('%')?parseFloat(n)*2.55:Number(n)));
    }
    if (!allowed.has(value)) issue(value,location);
  }
  const bare=input.replace(/--[\w-]+/g,'').toLowerCase();
  for (const m of bare.matchAll(/\b[a-z]+\b/g)) if(named.has(m[0]) && !['white','black'].includes(m[0])) issue(m[0],location);
}
for (const [i,line] of source.split('\n').entries()) {
  const plain=line.replace(/url\("data:image\/svg\+xml,([^"]*)"\)/g, (_,body)=>{
    const svg=decodeURIComponent(body.replace(/%(?![a-f\d]{2})/gi,'%25'));
    for (const m of svg.matchAll(/(?:fill|stroke)=['"]([^'"]+)['"]/g)) inspect(m[1],i+1);
    for (const m of svg.matchAll(/feColorMatrix\s+values=['"]([^'"]+)/g)) {
      const v=m[1].split(/\s+/).map(Number);
      if (v.length===20) inspect(hex([v[4],v[9],v[14]].map(n=>255*n)),i+1);
    }
    return '';
  });
  // Exclude selectors (including ID selectors) and property names.
  for (const part of plain.split(/[{};]/)) {
    const decl=part.match(/^\s*[\w-]+\s*:\s*(.+)$/);
    if (decl) inspect(decl[1],i+1);
    else if (/^\s*(?:radial|linear)-gradient\(/.test(part)) inspect(part,i+1);
  }
}
// The viewer's page and scripts take colours from the stylesheet only: no hex,
// functional or named colour literals in markup attributes or string literals.
for (const file of ['src/web/ui/index.html','src/web/ui/app.js','src/web/ui/graph.js','src/web/ui/theme.js','src/web/ui/client.js']) {
  const text = read(file).replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g,' '));
  for (const [i,line] of text.split('\n').entries()) {
    const at = file.split('/').pop()+':'+(i+1);
    const code = line.replace(/(^|[^:])\/\/.*$/, '$1');
    for (const m of code.matchAll(/(['"`=:]\s*)(#[\da-f]{3,8})\b|\b(?:rgba?|hsla?|hwb|oklab|oklch|lab|lch)\(\s*[\d.]/gi)) issue((m[2]||m[0]).toLowerCase(), at);
    for (const m of code.matchAll(/(['"])([a-z]+)\1/g)) if (named.has(m[2]) && !['white','black'].includes(m[2])) issue(m[2], at);
    for (const m of code.matchAll(/\b(?:fill|stroke|color|background(?:-color)?)\s*[=:]\s*["']?([a-z]+)\b/gi)) if (named.has(m[1].toLowerCase()) && !['white','black'].includes(m[1].toLowerCase())) issue(m[1].toLowerCase(), at);
  }
}
const guide='docs/brand.md';
const md=read(guide);
const links=[...md.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)].map(m=>m[1]);
for (const link of links) {
  if (/^[a-z]+:/.test(link)) continue;
  const target=resolve(root,dirname(guide),decodeURIComponent(link.split('#')[0]));
  if (!existsSync(target)) issue('Missing '+link,guide);
}
// Every filename in code spans or command examples must resolve as well.
for (const m of md.matchAll(/(?<![\w./-])(?:[\w.-]+\/)*[\w-]+\.(?:css|json|svg|png|webp|jpg|html|mjs|md|ts)\b/g)) {
  const name=m[0];
  const bases=['','docs','docs/brand','assets/brand'];
  if (!bases.some(base=>{const p=resolve(root,base,name);return existsSync(p)&&statSync(p).isFile();})) issue('Missing '+name,guide);
}
execFileSync(process.execPath,[resolve(root,'docs/brand/render.mjs'),'--check']);
for(const [key, locations] of issues) console.error(key+' — '+[...locations].join(', '));
console.log(issues.size+' distinct discrepancies; CLI palette, viewer colours, guide inventory and calculated specimens checked.');
if(issues.size) process.exitCode=1;
