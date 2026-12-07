// Serves the built site (site/) under its base path, as GitHub Pages will:
//
//   node scripts/build-site.mjs && node scripts/serve-site.mjs
//   open http://127.0.0.1:4800/verdigris/
//
// PORT and SITE_BASE change the port (4800) and the base path (/verdigris/). Missing
// pages get the site's 404 page. Loopback only; for previewing, not for hosting.

import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = fileURLToPath(new URL('../site/', import.meta.url));
const PORT = Number(process.env.PORT || 4800);
const BASE = (process.env.SITE_BASE || '/verdigris/').replace(/\/?$/, '/').replace(/^\/?/, '/');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.gif': 'image/gif', '.jpg': 'image/jpeg',
  '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon',
};

if (!existsSync(join(SITE, 'index.html'))) {
  console.error('No built site in site/. Run: node scripts/build-site.mjs');
  process.exit(1);
}

function send(res, status, file) {
  res.writeHead(status, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  createReadStream(file).pipe(res);
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/' || url.pathname === BASE.slice(0, -1)) {
    res.writeHead(302, { Location: BASE });
    return res.end();
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  let path;
  try { path = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }
  if (path.startsWith(BASE)) {
    let file = normalize(join(SITE, path.slice(BASE.length)));
    if (file.startsWith(SITE) || file + sep === SITE) {
      if (existsSync(file) && statSync(file).isDirectory()) {
        if (!path.endsWith('/')) { res.writeHead(301, { Location: url.pathname + '/' }); return res.end(); }
        file = join(file, 'index.html');
      }
      if (existsSync(file) && statSync(file).isFile()) return send(res, 200, file);
    }
  }
  send(res, 404, join(SITE, '404.html'));
});

server.listen(PORT, '127.0.0.1', () => console.log(`Serving site/ at http://127.0.0.1:${PORT}${BASE}`));
