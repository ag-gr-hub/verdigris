// Checks a built site: every internal link, image and anchor resolves, links into the
// repository on GitHub name files that exist, and every page keeps to the content
// security policy and the accessibility basics. Returns a list of problems.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';

const REPO = /^https:\/\/github\.com\/ag-gr-hub\/verdigris\/(?:blob|tree|edit)\/main\/([^#?]+)/;

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = join(dir, e.name);
    return e.isDirectory() ? htmlFiles(p) : e.name.endsWith('.html') ? [p] : [];
  });
}

const idCache = new Map();
function idsOf(file) {
  if (!idCache.has(file)) idCache.set(file, new Set([...readFileSync(file, 'utf8').matchAll(/\s(?:id|name)="([^"]+)"/g)].map(m => m[1])));
  return idCache.get(file);
}

export function checkSite(out, { base = '/', root } = {}) {
  idCache.clear();
  const problems = [];
  const files = htmlFiles(out);
  for (const file of files) {
    const name = relative(out, file).split(sep).join('/');
    const html = readFileSync(file, 'utf8');
    const own = name.startsWith('files/');   // copied as they are, such as the visual brand guide
    const say = msg => problems.push(`${name}: ${msg}`);

    if (!own) {
      if (!/<meta http-equiv="Content-Security-Policy"/.test(html)) say('no content security policy');
      if (/<script(?![^>]*\ssrc=)[^>]*>/.test(html)) say('inline script');
      if (/<style[\s>]/.test(html) || /\sstyle="/.test(html)) say('inline style');
      if (/\son[a-z]+="/.test(html)) say('inline event handler');
      if (!/<html lang="/.test(html)) say('no lang attribute');
      if (!/<main\b/.test(html)) say('no main landmark');
      if (!/<a class="skip" href="#_main">/.test(html)) say('no skip link');
      const h1 = html.match(/<h1[\s>]/g)?.length ?? 0;
      if (h1 !== 1) say(`${h1} h1 headings`);
      for (const img of html.match(/<img\b[^>]*>/g) ?? []) if (!/\salt="/.test(img)) say(`image without alt text: ${img.slice(0, 80)}`);
      const prose = html.replace(/<pre[\s\S]*?<\/pre>|<code>[\s\S]*?<\/code>/g, '');
      if (/&lt;!--|-->/.test(prose.replace(/<!--[\s\S]*?-->/g, ''))) say('comment markup shown as text');
      const seen = new Set();
      for (const m of html.matchAll(/\sid="([^"]+)"/g)) {
        if (seen.has(m[1])) say(`id used twice: ${m[1]}`);
        seen.add(m[1]);
      }
    }

    const refs = [...html.matchAll(/\s(href|src)="([^"]*)"/g)].map(m => m[2])
      .concat([...html.matchAll(/\ssrcset="([^"]*)"/g)].flatMap(m => m[1].split(',').map(x => x.trim().split(/\s+/)[0])));
    for (const raw of refs) {
      const ref = raw.replace(/&amp;/g, '&');
      if (!ref) { say('empty link'); continue; }
      const repo = REPO.exec(ref);
      if (repo) {
        if (root && !existsSync(join(root, decodeURIComponent(repo[1])))) say(`GitHub link to a file the repository does not have: ${ref}`);
        continue;
      }
      if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(ref)) continue;
      const [path, hash] = ref.split('#');
      let target;
      if (!path) target = file;
      else {
        let p = decodeURIComponent(path);
        if (p.startsWith('/')) {
          if (!p.startsWith(base)) { say(`link outside the base path ${base}: ${ref}`); continue; }
          p = posix.join(out.split(sep).join('/'), p.slice(base.length));
        } else p = posix.join(posix.dirname(file.split(sep).join('/')), p);
        target = p.endsWith('/') || (existsSync(p) && statSync(p).isDirectory()) ? posix.join(p, 'index.html') : p;
      }
      if (!existsSync(target)) { say(`broken link: ${ref}`); continue; }
      if (hash && target.endsWith('.html') && !idsOf(target).has(decodeURIComponent(hash))) say(`broken anchor: ${ref}`);
    }
  }
  return problems;
}
