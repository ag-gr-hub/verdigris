# Working with an agent day to day

Verdigris earns its keep when an agent reads and writes it as part of ordinary work: it brings up the decision you made last month before the agent repeats the mistake, and it leaves a note for whoever picks the work up next. This guide shows a working loop. It assumes you have [installed](../getting-started.md) Verdigris and created a project.

## Connect the agent once

From the project's folder, preview and then write the agent's configuration. `--rules` adds a short instruction that tells the agent when to use the tools.

```sh
vg install --list
vg install claude --rules
vg install claude --rules --apply
```

The [agents page](../agents.md) shows what each agent supports. Agents with hooks get context added to prompts automatically. Others rely on the instruction and call the tools themselves.

Name the Verdigris project after the folder. The hooks pick the project from the name of the working folder, so a project called `billing` matches `~/work/billing`.

## What happens in a session

**At session start**, the session-start hook answers with the project's pinned truths and the summary of the last ended session:

```json
{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"Pinned truths:\n- Never reconcile before the settlement file lands\n\nNightly job moved to 03:00; runbook next."}}
```

**On each prompt**, the prompt hook looks for findings that share the prompt's key words and adds the best few. A prompt such as "when does the settlement file arrive?" gets:

```json
{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"billing: Settlement files arrive after 02:00 UTC"}}
```

An unrelated prompt gets nothing, which is the normal result. [Search internals](../search.md#the-prompt-hook) explains how the hook chooses.

**During the work**, the agent calls the MCP tools: `search_knowledge` before starting on a topic, `add_finding` when it learns something that was not obvious, `get_tasks` and `complete_task` for open work. Every tool is in the [MCP reference](../mcp.md).

**At the end**, ask the agent to close the session with a summary, or do it yourself. The next session starts with it. The agent can pass **suggestions** with the summary: findings from the session it thinks are worth keeping. They wait in the review queue, out of search, until you approve them. With `vg install claude --capture`, a stop hook asks the agent once per session to suggest what it learned, so this does not depend on you remembering to ask.

```sh runnable
vg project add billing "Invoice reconciliation"
vg session start billing
```

`vg session start` prints the new session's ID and the last summary. End it with `vg session end ID "What was done and what is next."`.

## What to record

Good findings are single statements someone will search for later. Prefer the reason over the fact.

| Instead of | Record |
|---|---|
| "Fixed the cron bug" | `[bug] The nightly job ran twice when the host clock changed for summer time; it now runs at 03:00 UTC.` |
| "Use cents" | `[decision] Store money as integer cents: floating point lost a cent on refunds over 1,000.` |
| A pasted debugging transcript | `[pitfall] Card retries on the same day count against the issuer's daily limit.` |

Types matter for ranking. Decisions keep their weight. Bugs, context and workarounds fade within weeks, which is what you want for things that change. See [age weights](../search.md#age-weights).

```sh runnable
vg project add billing
vg add-finding billing "Store money as integer cents: floating point lost a cent on refunds over 1,000" --type decision
vg add-finding billing "Card retries on the same day count against the issuer's daily limit" --type pitfall
vg search "refund rounding" --project billing
```

## Keep it honest

Agents record with a confidence when they are unsure. Findings recorded below the review threshold, 0.5 by default, wait in the review queue, as do findings in conflict. Look at it every few days:

```sh runnable
vg project add billing
vg add-finding billing "Settlement files may arrive on Sundays" --type context --confidence 0.3
vg review billing
```

Approve what is right with `vg review approve billing ID` and reject what is not with `vg review reject billing ID "reason"`. When a decision changes, record the new one and supersede the old one, so the history shows both: `vg supersede billing OLD_ID NEW_ID`. The [retention and review guide](retention-review.md) covers this in more detail.

## Pin what must not fade

Pin a finding that should always come back, whatever its age: an invariant, a rule from a postmortem, a constraint from another team. Pinned findings appear at every session start.

```sh runnable
vg project add billing
id=$(vg add-finding billing "Never reconcile before the settlement file lands" --type decision --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
vg finding pin billing "$id"
vg findings billing --pinned
```

[Agents](../agents.md) · [Hooks](../hooks.md) · [MCP tools](../mcp.md)
