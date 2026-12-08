import { chmodSync, copyFileSync, cpSync } from 'node:fs';

cpSync('src/web/ui', 'dist/web/ui', { recursive: true });
copyFileSync('assets/brand/tokens.css', 'dist/web/ui/tokens.css');
if (process.platform !== 'win32') chmodSync('dist/cli/main.js', 0o755);
