// Shapes returned by store operations.

import type { Finding, FindingStatus, FindingType, Task } from './types.ts';

export interface MaintenancePlan {
  applied: boolean;
  archive: { project: string; lastActivity: string }[];
  expire: { project: string; id: string; status: FindingStatus; since: string; text: string }[];
  prune: { trash: string[]; sessions: string[] };
}

export interface TrashEntry { id: string; kind: 'finding' | 'task' | 'project'; project: string; label: string; removed: string }

export interface TrashRecord extends TrashEntry {
  finding?: Finding; meta?: [string, string][];
  task?: Task; position?: number;
}

export interface ProjectExport {
  format: 'verdigris-project';
  version: 1;
  project: string;
  exported: string;
  summary: string;
  findings: Finding[];
  tasks: Task[];
}

export interface ImportResult { project: string; findings: number; tasks: number; skipped: number }

export interface ReviewItem { finding: Finding; reasons: ('low-confidence' | 'flagged' | 'contradicted')[]; conflicts: Finding[] }

export interface FindingHistory { finding: Finding; history: Finding[]; contradicts: Finding[] }

export interface StoreStats {
  projects: number;
  archived: number;
  findings: {
    total: number;
    byStatus: Record<FindingStatus, number>;
    byType: Record<FindingType | 'untyped', number>;
    pinned: number;
    review: number;
    byAge: { fresh: number; recent: number; weathering: number; settled: number };
    oldest?: string;
    newest?: string;
  };
  tasks: { open: number; done: number };
  sessions: { total: number; open: number };
  trash: number;
}
