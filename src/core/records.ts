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

export interface ImportResult {
  project: string; findings: number; tasks: number; skipped: number;
  duplicates: { id: string; existing: string }[];   // left out: the same text is already there
  similar: { id: string; existing: string }[];      // imported, but close to a finding already there
}

// A finding close to one being added, with the share of content words they have in common.
export interface SimilarFinding { id: string; text: string; score: number }

export interface ReviewItem {
  finding: Finding;
  reasons: ('suggested' | 'low-confidence' | 'flagged' | 'contradicted' | 'stale')[];
  conflicts: Finding[];
  stale?: { commit: string; changed: string[]; deleted: string[] };   // linked files changed since its commit
}

// A finding an agent proposes, usually at the end of a session. It waits in the review
// queue as a suggestion until someone approves or rejects it.
export interface Suggestion { text: string; type?: FindingType; project?: string }
export interface SuggestionResult {
  suggested: Finding[];
  skipped: { project: string; text: string; reason: 'duplicate'; id: string }[];
}
export interface SessionEnd extends SuggestionResult { id: string }

export interface FindingHistory { finding: Finding; history: Finding[]; contradicts: Finding[] }

export interface StoreStats {
  projects: number;
  archived: number;
  findings: {
    total: number;
    byStatus: Record<FindingStatus, number>;
    byType: Record<FindingType | 'untyped', number>;
    pinned: number;
    review: number;     // items in the review queue, the same count as reviewQueue()
    byAge: { fresh: number; recent: number; weathering: number; settled: number };
    oldest?: string;
    newest?: string;
  };
  tasks: { open: number; done: number };
  sessions: { total: number; open: number };
  trash: number;
}
