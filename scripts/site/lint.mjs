// Checks documentation prose for repeated words.
//
//   node scripts/site/lint.mjs [FILE.md ...]

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { docFiles } from './samples.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Pairs that are correct English when doubled.
const DOUBLE_OK = new Set(['that that', 'had had', 'is is']);

// The prose of a Markdown file: code, comments, link targets and HTML tags removed, with
// line numbers kept.
export function prose(text) {
  const lines = text.split('\n');
  let fence = null;
  return lines.map(line => {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null; return ''; }
    if (f) { fence = f[1]; return ''; }
    if (/^ {4,}\S/.test(line) && !/^\s*([-*+]|\d+\.)\s/.test(line)) return '';
    return line
      .replace(/`[^`]*`/g, ' § ')
      .replace(/<!--.*?-->/g, ' ')
      .replace(/\]\([^)]*\)/g, ']')
      .replace(/<[^>]+>/g, ' ')
      .replace(/https?:\/\/\S+/g, ' ');
  });
}

export function lintText(file, text) {
  const problems = [];
  const lines = prose(text);
  lines.forEach((line, i) => {
    // Join with the next line so a word repeated across a line break is caught too.
    const both = line + ' ' + (lines[i + 1] ?? '').split(/\s+/).find(Boolean);
    for (const m of both.matchAll(/\b([A-Za-z]+)\s+\1\b/gi)) {
      if (m.index >= line.length) continue;
      const pair = m[0].toLowerCase().replace(/\s+/g, ' ');
      if (DOUBLE_OK.has(pair) || !/\s/.test(m[0])) continue;
      problems.push(`${file}:${i + 1}: repeated word: "${m[0].replace(/\s+/g, ' ')}"`);
    }
  });
  return problems;
}

export function lintDocs(files = [...docFiles(), 'CHANGELOG.md', 'SECURITY.md']) {
  return files.flatMap(f => lintText(f, readFileSync(join(ROOT, f), 'utf8')));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = lintDocs(process.argv.length > 2 ? process.argv.slice(2) : undefined);
  console.log(problems.length ? problems.join('\n') : 'No problems found.');
  process.exitCode = problems.length ? 1 : 0;
}
