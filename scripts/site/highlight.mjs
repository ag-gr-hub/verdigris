// Build-time syntax highlighting for sh, json, ts/js, yaml and markdown. Each language is
// a list of [class, pattern] rules tried in order at every position; text that no rule
// matches is copied through. Classes map to brand colours in site.css.

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const JS_KEYWORDS = 'as|async|await|break|case|catch|class|const|continue|default|delete|do|else|enum|export|extends|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|of|private|protected|public|readonly|return|static|super|switch|this|throw|try|type|typeof|var|void|while|yield';

const RULES = {
  sh: [
    ['c', /#(?!!)[^\n]*/y],
    ['s', /"(?:\\.|[^"\\])*"|'[^']*'/y],
    ['v', /\$\{[^}\n]*\}|\$[A-Za-z_][\w]*|\$[@*#?$!0-9]/y],
    ['o', /(?<=\s)--?[A-Za-z][\w-]*/y],
    ['f', /(?<=^|[\n;|&(]\s*|\$\(\s*)(?:sudo\s+)?[A-Za-z_][\w.-]*(?=\s|$|;)/y],
    ['k', /\b(?:if|then|else|fi|for|do|done|case|esac|while|export|source|function|in)\b/y],
    ['n', /\b\d+\b/y],
  ],
  json: [
    ['t', /"(?:\\.|[^"\\])*"(?=\s*:)/y],
    ['s', /"(?:\\.|[^"\\])*"/y],
    ['n', /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y],
    ['k', /\b(?:true|false|null)\b/y],
  ],
  ts: [
    ['c', /\/\/[^\n]*|\/\*[\s\S]*?\*\//y],
    ['s', /`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y],
    ['k', new RegExp(`\\b(?:${JS_KEYWORDS}|true|false|null|undefined)\\b`, 'y')],
    ['n', /\b\d[\d_]*(?:\.\d+)?\b/y],
    ['f', /\b[A-Za-z_$][\w$]*(?=\s*\()/y],
    ['t', /\b[A-Z][\w$]*\b/y],
  ],
  yaml: [
    ['c', /#[^\n]*/y],
    ['t', /(?<=^|\n)\s*-?\s*[\w.-]+(?=:(\s|$))/y],
    ['s', /"(?:\\.|[^"\\])*"|'[^']*'/y],
    ['k', /\b(?:true|false|null|yes|no)\b/y],
    ['n', /\b\d+(?:\.\d+)?\b/y],
  ],
  md: [
    ['k', /(?<=^|\n)#{1,6}\s[^\n]*/y],
    ['c', /<!--[\s\S]*?-->/y],
    ['s', /`[^`\n]+`/y],
    ['t', /(?<=^|\n)\s*(?:[-*+]|\d+\.)\s(?:\[[ x]\]\s)?/y],
    ['f', /\[[^\]\n]*\]\([^)\n]*\)/y],
    ['o', /\*\*[^*\n]+\*\*/y],
  ],
  toml: [
    ['c', /#[^\n]*/y],
    ['k', /(?<=^|\n)\s*\[[^\]\n]+\]/y],
    ['t', /(?<=^|\n)\s*[\w.-]+(?=\s*=)/y],
    ['s', /"(?:\\.|[^"\\])*"|'[^']*'/y],
    ['n', /\b\d+(?:\.\d+)?\b/y],
  ],
};
RULES.js = RULES.ts;
RULES.javascript = RULES.ts;
RULES.typescript = RULES.ts;
RULES.jsonc = RULES.json;
RULES.yml = RULES.yaml;
RULES.markdown = RULES.md;

export const LANGUAGES = Object.keys(RULES);

export function highlight(text, lang) {
  const rules = RULES[lang];
  if (!rules) return esc(text);
  let out = '';
  let plain = '';
  let i = 0;
  outer: while (i < text.length) {
    for (const [cls, re] of rules) {
      re.lastIndex = i;
      const m = re.exec(text);
      if (m && m[0].length) {
        out += esc(plain);
        plain = '';
        out += `<span class="tok-${cls}">${esc(m[0])}</span>`;
        i += m[0].length;
        continue outer;
      }
    }
    // Copy a whole word at once so a rule cannot start in the middle of one.
    const w = /[A-Za-z0-9_$]+|[\s\S]/y;
    w.lastIndex = i;
    const m = w.exec(text);
    plain += m[0];
    i += m[0].length;
  }
  return out + esc(plain);
}
