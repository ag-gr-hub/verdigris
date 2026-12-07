import type { MaintenancePlan } from '../core/store.ts';

export function describeMaintenance(plan: MaintenancePlan): string {
  const verb = (done: string, would: string) => (plan.applied ? done : would);
  const lines: string[] = [];
  for (const a of plan.archive) lines.push(`${verb('Archived', 'Would archive')} ${a.project}: nothing new since ${a.lastActivity}.`);
  for (const e of plan.expire) lines.push(`${verb('Moved', 'Would move')} ${e.id} in ${e.project} to the trash: ${e.status} since ${e.since}.`);
  const { trash, sessions } = plan.prune;
  if (trash.length || sessions.length) {
    lines.push(`${verb('Deleted', 'Would delete')} ${trash.length} trash item${trash.length === 1 ? '' : 's'} and ${sessions.length} ended session${sessions.length === 1 ? '' : 's'} past the retention window.`);
  }
  if (!lines.length) return 'Nothing to tidy.';
  if (!plan.applied) lines.push('Run again with --apply to make these changes.');
  return lines.join('\n');
}
