// Contract shared by core, CLI, MCP server and hooks. Change only via the orchestrator.

export type FindingType = 'decision' | 'pitfall' | 'pattern' | 'bug' | 'workaround' | 'context';
export type FindingStatus = 'active' | 'superseded' | 'retracted' | 'contradicted';

export interface Finding {
  id: string;            // 'f' + 8 hex, stable, stored inline in the markdown
  project: string;
  text: string;
  type?: FindingType;
  status: FindingStatus;
  created: string;       // YYYY-MM-DD
  source?: string;       // free-form tool/agent label
  supersededBy?: string; // finding id
  reason?: string;       // retract / contradict reason
  contradicts?: string[]; // ids of findings this one conflicts with
  pinned?: boolean;      // a truth: never decays
  review?: boolean;      // waiting in the review queue
  suggested?: boolean;   // proposed by an agent; kept out of search and hooks until approved
  confidence?: number;   // 0..1 as given when recorded
  paths?: string[];      // files or folders it is about, relative to the project's repository
  commit?: string;       // the commit it was true at
}

export interface Task { id: string; project: string; text: string; done: boolean; created: string; }

export interface SessionRecord {
  id: string; project?: string; started: string; ended?: string; summary?: string;
}

export interface SearchOptions { project?: string; type?: FindingType; status?: FindingStatus; limit?: number; includeHistory?: boolean; expand?: boolean; links?: boolean; }
export interface SearchHit {
  id: string; project: string; kind: 'finding' | 'doc' | 'task'; snippet: string; score: number; type?: FindingType; created?: string; pinned?: boolean;
  paths?: string[];
  stale?: { commit: string; changed: string[]; deleted: string[] };   // linked files changed since the finding's commit
}

export interface Store {                       // implemented in src/core/store.ts
  root: string;                                // default ~/.verdigris, override with VERDIGRIS_HOME
  listProjects(): string[];
  addProject(name: string, summary?: string): void;
  addFinding(project: string, text: string, opts?: { type?: FindingType; source?: string }): Finding;
  getFindings(project: string, opts?: { status?: FindingStatus }): Finding[];
  supersede(project: string, id: string, byId: string): void;
  retract(project: string, id: string, reason: string): void;
  contradict(project: string, id: string, otherId: string, reason: string): void;
  addTask(project: string, text: string): Task;
  completeTask(project: string, id: string): void;
  getTasks(project: string): Task[];
  startSession(project?: string): { session: SessionRecord; prior?: SessionRecord };
  endSession(id: string, summary: string): void;
  search(query: string, opts?: SearchOptions): SearchHit[];   // backed by SQLite FTS5 index
  reindex(): void;
  updateFinding(project: string, id: string, patch: { text?: string; type?: FindingType | null }): Finding;  // keeps id, date and lifecycle metadata
  graph(): Graph;
}

export interface GraphNode { id: string; kind: 'project' | 'finding' | 'term'; label: string; project?: string; type?: FindingType; status?: FindingStatus; weight?: number; }
export interface GraphEdge { source: string; target: string; kind: 'in' | 'supersedes' | 'contradicts' | 'shares'; }
export interface Graph { nodes: GraphNode[]; edges: GraphEdge[]; truncated?: boolean; }
