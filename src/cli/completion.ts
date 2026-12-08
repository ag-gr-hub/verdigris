// Shell completion scripts built from the command table. Project names come
// from `vg projects` at completion time.

const FLAGS = ['--json', '--help', '--type', '--status', '--project', '--limit', '--history', '--pinned', '--archived',
  '--confidence', '--source', '--text', '--as', '--merge', '--out', '--yes', '--port', '--no-open', '--apply', '--suggest', '--capture', '--force', '--supersedes', '--path', '--commit', '--unlink', '--clear',
  '--settings', '--mcp-config'];
const TYPES = 'decision pitfall pattern bug workaround context';

function tree(commands: [string, string, string][]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [name] of commands) {
    const [top, sub] = name.split(' ');
    if (!out.has(top!)) out.set(top!, []);
    if (sub) out.get(top!)!.push(sub);
  }
  return out;
}

// Commands whose next word (after the subcommand, if any) is a project name.
const TAKES_PROJECT = ['add-finding', 'findings', 'review', 'project', 'finding', 'tasks', 'session'];

export function completion(shell: string, commands: [string, string, string][]): string | undefined {
  const t = tree(commands);
  const tops = [...t.keys()].join(' ');
  const subs = [...t].filter(([, s]) => s.length);
  if (shell === 'bash') {
    return `# verdigris completion for bash. Add to ~/.bashrc: source <(vg completion bash)
_vg() {
  local cur prev words cword
  cur="\${COMP_WORDS[COMP_CWORD]}"; prev="\${COMP_WORDS[COMP_CWORD-1]}"
  if [[ "$prev" == "--type" ]]; then COMPREPLY=( $(compgen -W "${TYPES} none" -- "$cur") ); return; fi
  if [[ "$prev" == "--status" ]]; then COMPREPLY=( $(compgen -W "active superseded retracted contradicted" -- "$cur") ); return; fi
  if [[ "$prev" == "--project" ]]; then COMPREPLY=( $(compgen -W "$(vg projects 2>/dev/null)" -- "$cur") ); return; fi
  if [[ "$cur" == -* ]]; then COMPREPLY=( $(compgen -W "${FLAGS.join(' ')}" -- "$cur") ); return; fi
  if (( COMP_CWORD == 1 )); then COMPREPLY=( $(compgen -W "${tops} help" -- "$cur") ); return; fi
  local cmd="\${COMP_WORDS[1]}"
  case "$cmd" in
${subs.map(([top, s]) => `    ${top}) if (( COMP_CWORD == 2 )); then COMPREPLY=( $(compgen -W "${s.join(' ')}" -- "$cur") ); return; fi ;;`).join('\n')}
    completion) COMPREPLY=( $(compgen -W "bash zsh fish" -- "$cur") ); return ;;
  esac
  case "$cmd" in ${TAKES_PROJECT.join('|')})
    COMPREPLY=( $(compgen -W "$(vg projects 2>/dev/null)" -- "$cur") ) ;;
  esac
}
complete -o default -F _vg vg verdigris
`;
  }
  if (shell === 'zsh') {
    return `#compdef vg verdigris
# verdigris completion for zsh. Add to ~/.zshrc: source <(vg completion zsh)
_vg() {
  local -a tops
  tops=(${[...t.keys()].map((k) => `'${k}:${(commands.find(([n]) => n === k || n.startsWith(k + ' '))?.[2] ?? '').replace(/'/g, '')}'`).join(' ')})
  if (( CURRENT == 2 )); then _describe 'command' tops; return; fi
  case "\${words[CURRENT-1]}" in
    --type) compadd ${TYPES} none; return ;;
    --status) compadd active superseded retracted contradicted; return ;;
    --project) compadd $(vg projects 2>/dev/null); return ;;
  esac
  if [[ "\${words[CURRENT]}" == -* ]]; then compadd -- ${FLAGS.join(' ')}; return; fi
  case "\${words[2]}" in
${subs.map(([top, s]) => `    ${top}) if (( CURRENT == 3 )); then compadd ${s.join(' ')}; return; fi ;;`).join('\n')}
    completion) compadd bash zsh fish; return ;;
  esac
  case "\${words[2]}" in ${TAKES_PROJECT.join('|')}) compadd $(vg projects 2>/dev/null) ;; *) _files ;; esac
}
compdef _vg vg verdigris
`;
  }
  if (shell === 'fish') {
    const lines = ['# verdigris completion for fish. Save as ~/.config/fish/completions/vg.fish: vg completion fish > ~/.config/fish/completions/vg.fish'];
    for (const bin of ['vg', 'verdigris']) {
      lines.push(`complete -c ${bin} -f`);
      for (const [top] of t) {
        const help = (commands.find(([n]) => n === top || n.startsWith(top + ' '))?.[2] ?? '').replace(/'/g, '');
        lines.push(`complete -c ${bin} -n '__fish_use_subcommand' -a '${top}' -d '${help}'`);
      }
      for (const [top, s] of subs) lines.push(`complete -c ${bin} -n '__fish_seen_subcommand_from ${top}; and test (count (commandline -opc)) -eq 2' -a '${s.join(' ')}'`);
      lines.push(`complete -c ${bin} -n '__fish_seen_subcommand_from ${TAKES_PROJECT.join(' ')}' -a '(vg projects 2>/dev/null)'`);
      lines.push(`complete -c ${bin} -n '__fish_seen_subcommand_from completion' -a 'bash zsh fish'`);
      lines.push(`complete -c ${bin} -l type -x -a '${TYPES} none'`);
      lines.push(`complete -c ${bin} -l status -x -a 'active superseded retracted contradicted'`);
      lines.push(`complete -c ${bin} -l project -x -a '(vg projects 2>/dev/null)'`);
      for (const f of FLAGS) if (!['--type', '--status', '--project'].includes(f)) lines.push(`complete -c ${bin} -l ${f.slice(2)}`);
    }
    return lines.join('\n') + '\n';
  }
  return undefined;
}
