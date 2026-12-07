// Refresh the marked sections of the standalone guide from the brand files.
import { readFileSync, writeFileSync } from 'node:fs';
const local = path => new URL(path, import.meta.url);
const read = path => readFileSync(local(path), 'utf8');
const asset = name => read('../../assets/brand/' + name).trim();
const tokens = JSON.parse(asset('tokens.json'));
const artwork = (kind, variant) => asset(kind + '-' + variant + '.svg');

export function contrast(a, b) {
  function luminance(hex) {
    const [r,g,b] = hex.slice(1).match(/../g).map(v => parseInt(v,16) / 255)
      .map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
    return .2126*r + .7152*g + .0722*b;
  }
  const x = luminance(a), y = luminance(b);
  return ((Math.max(x,y)+.05)/(Math.min(x,y)+.05)).toFixed(2);
}
const dot = hex => '<i class="swatch" style="background:'+hex+'"></i>';
const cell = (hex, theme) => '<td>'+dot(hex)+'<code>'+hex+'</code></td><td>'+contrast(hex,tokens[theme].paper)+':1</td>';
const swatches = Object.keys(tokens.light).map(k => '<tr><th><code>--vg-'+k+'</code></th>'+cell(tokens.light[k],'light')+cell(tokens.dark[k],'dark')+'</tr>').join('\n');
const ramp = Object.entries(tokens.ramp).map(([k,hex]) => '<div><i style="background:'+hex+'"></i><strong>'+k+'</strong><code>--vg-ramp-'+k+'</code><code>'+hex+'</code><small>'+contrast(hex,tokens.light.paper)+' / '+contrast(hex,tokens.dark.paper)+'</small></div>').join('\n');
const logos = ['light','dark','mono'].map(v => '<figure class="plate '+v+'"><div>'+artwork('mark',v)+artwork('wordmark',v)+'</div><figcaption>'+({light:'Light · paper',dark:'Dark · deep teal',mono:'Mono · one ink'})[v]+'</figcaption></figure>').join('\n');
const sizes = [16,24,32,48].map(n=>'<figure class="size"><div style="width:'+n+'px">'+asset('favicon.svg')+'</div><figcaption>'+n+' px</figcaption></figure>').join('\n');
const misuses = [
  ['stretch','Proportional','Stretched horizontally'],
  ['recolor','Approved inks','Unrelated hue'],
  ['shadow','Flat silhouette','Drop shadow'],
  ['busy','Quiet ground','Pattern through the mark'],
  ['faint','Strong contrast','Low contrast']
].map(([cls,good,bad])=>'<div class="pair"><figure><div>'+artwork('mark','light')+'</div><figcaption>Do · '+good+'</figcaption></figure><figure class="'+cls+'"><div>'+artwork('mark','light')+'</div><figcaption>Avoid · '+bad+'</figcaption></figure></div>').join('\n');
const channels = hex => hex.slice(1).match(/../g).map(s=>parseInt(s,16));
// Finding types: a token each, except untyped findings, which darken the line token
// towards ink so they still reach 3:1 on a badge. Keep in step with --t-* in the viewer.
export const TYPE_COLOURS = { decision:'accent', pitfall:'warning', pattern:'azurite', bug:'danger', workaround:'brass', context:'pewter', none:['line', 85, 'ink'] };
const mixHex = (a, p, b) => '#'+channels(a).map((v,i)=>Math.round(v*p/100+channels(b)[i]*(1-p/100)).toString(16).padStart(2,'0')).join('').toUpperCase();
const typeHex = (spec, theme) => Array.isArray(spec) ? mixHex(tokens[theme][spec[0]], spec[1], tokens[theme][spec[2]]) : tokens[theme][spec];
const typeName = spec => Array.isArray(spec) ? spec[0]+' '+spec[1]+'% with '+spec[2] : spec;
const types = Object.entries(TYPE_COLOURS).map(([t,spec]) => '<tr><th>'+t+'</th><td><code>'+typeName(spec)+'</code></td>'+cell(typeHex(spec,'light'),'light')+cell(typeHex(spec,'dark'),'dark')+'</tr>').join('\n');
const danger = '#'+channels(tokens.light.danger).map((v,i)=>Math.floor((v+channels(tokens.dark.danger)[i])/2).toString(16).padStart(2,'0')).join('').toUpperCase();
const terminal = Object.entries({copper:tokens.ramp.burnished,verdigris:tokens.ramp.patina,muted:tokens.light.line,danger}).map(([k,v])=>'<li>'+dot(v)+'<span>'+k+'</span><code>'+v+'</code></li>').join('\n');
let page = read('index.html');
for (const [name, content] of Object.entries({tokens:asset('tokens.css'),logos,sizes,swatches,ramp,types,misuses,terminal,cover:artwork('mark','dark')})) {
  const style = name === 'tokens';
  const before = style ? '/* tokens */' : '<!-- '+name+' -->';
  const after = style ? '/* /tokens */' : '<!-- /'+name+' -->';
  const start = page.indexOf(before), end = page.indexOf(after);
  if (start < 0 || end < start) throw Error('Missing section '+name);
  page = page.slice(0,start+before.length)+'\n'+content+'\n'+page.slice(end);
}
const guide = read('../brand.md');
const roles = ['ink','muted','accent','copper','success','warning','danger','line'];
const table = roles.map(role => {
  const light = tokens.light[role], dark = tokens.dark[role];
  return '| '+[role,light,contrast(light,tokens.light.paper),dark,contrast(dark,tokens.dark.paper)].join(' | ')+' |';
}).join('\n');
let revisedGuide = guide.replace(/(\| Role \| Light \| Ratio \| Dark \| Ratio \|\n[^\n]+\n)(?:\|[^\n]*\n)+/, (_, head) => head+table+'\n');
if (!revisedGuide.includes(table)) throw Error('Missing Markdown contrast table');
const typeTable = Object.entries(TYPE_COLOURS).map(([t,spec]) => {
  const light = typeHex(spec,'light'), dark = typeHex(spec,'dark');
  return '| '+[t,typeName(spec),light,contrast(light,tokens.light.paper),dark,contrast(dark,tokens.dark.paper)].join(' | ')+' |';
}).join('\n');
revisedGuide = revisedGuide.replace(/(\| Type \| Token \| Light \| Ratio \| Dark \| Ratio \|\n[^\n]+\n)(?:\|[^\n]*\n)+/, (_, head) => head+typeTable+'\n');
if (!revisedGuide.includes(typeTable)) throw Error('Missing Markdown finding type table');
for (const [file, output] of [['index.html',page],['../brand.md',revisedGuide]]) {
  if (output === read(file)) continue;
  if (process.argv.includes('--check')) throw Error('Stale '+file+'. Run node docs/brand/render.mjs');
  writeFileSync(local(file),output);
}
