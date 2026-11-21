export type NativeCaseRuntime = {
  caseId: string;
  evidenceId: string;
  directory: string;
  state: 'not-created' | 'unloaded' | 'loaded' | 'error';
  generation?: number;
  nativeCaseId?: string;
  locked: boolean | null;
  createdAt?: string;
  updatedAt?: string;
  record?: Record<string, unknown>;
  error?: string;
};
export type CaseRuntime = {
  caseId: string;
  state: 'open' | 'closing' | 'closed' | 'close-failed';
  generation: number;
  taskId?: string;
  resources: { resource: string; released: boolean; error?: string }[];
  native: NativeCaseRuntime[];
};
