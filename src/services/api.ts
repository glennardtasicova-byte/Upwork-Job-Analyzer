import type {
  BackupApiKeyPayload,
  CandidateProfile,
  GlennBotJobsLoadResponse,
  GlennBotSyncResponse,
  JobAnalysis,
  JobRow,
  KeyFailureSummary,
  KeyUsedMeta,
  PriorityRankingResult,
  ServerHealthResponse,
  ServerModelConfig,
  TestBackupKeyResult,
} from '../types/jobs';

export class ApiRequestError extends Error {
  status: number;
  allKeysExhausted: boolean;
  keyFailures: KeyFailureSummary[];

  constructor(
    message: string,
    status: number,
    options?: { allKeysExhausted?: boolean; keyFailures?: KeyFailureSummary[] }
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.allKeysExhausted = Boolean(options?.allKeysExhausted);
    this.keyFailures = options?.keyFailures ?? [];
  }
}

export async function fetchServerModelConfig(): Promise<ServerModelConfig> {
  const response = await fetch('/api/config');
  if (!response.ok) {
    throw new Error(`Failed to fetch model config (${response.status})`);
  }
  return (await response.json()) as ServerModelConfig;
}

export async function fetchServerHealth(): Promise<ServerHealthResponse> {
  const response = await fetch('/api/health');
  if (!response.ok) {
    throw new Error(`Failed to fetch server health (${response.status})`);
  }
  return (await response.json()) as ServerHealthResponse;
}

export async function testBackupApiKey(params: {
  apiKey?: string;
  useEnvPrimary?: boolean;
}): Promise<TestBackupKeyResult> {
  const response = await fetch('/api/test-backup-key', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const data = (await response.json().catch(() => ({}))) as Partial<TestBackupKeyResult>;
  if (response.ok && data.ok) {
    return {
      ok: true,
      latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : undefined,
      model: typeof data.model === 'string' ? data.model : undefined,
    };
  }

  return {
    ok: false,
    status: typeof data.status === 'number' ? data.status : response.status,
    code: data.code ?? 'unknown',
    reason: data.reason || `Key test failed (HTTP ${response.status})`,
    model: typeof data.model === 'string' ? data.model : undefined,
  };
}

export async function fetchGlennBotJobs(syncGdrive = true): Promise<GlennBotJobsLoadResponse> {
  const response = await fetch(
    `/api/glennbot-jobs?sync_gdrive=${syncGdrive ? 'true' : 'false'}`
  );
  const data = (await response.json().catch(() => ({}))) as Partial<GlennBotJobsLoadResponse>;
  if (!response.ok) {
    return {
      connected: false,
      jobs: [],
      ranking: null,
      message: data.message || `GlennBot sync failed (${response.status})`,
    };
  }
  return {
    connected: Boolean(data.connected),
    workbookTitle: data.workbookTitle,
    fileId: data.fileId,
    jobs: Array.isArray(data.jobs) ? data.jobs : [],
    ranking: data.ranking ?? null,
    syncedAt: data.syncedAt,
    message: data.message,
  };
}

export async function syncGlennBotJobs(params: {
  jobs: JobRow[];
  ranking: PriorityRankingResult | null;
}): Promise<GlennBotSyncResponse> {
  const response = await fetch('/api/glennbot-jobs/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jobs: params.jobs,
      ranking: params.ranking,
    }),
  });
  const data = (await response.json().catch(() => ({}))) as Partial<GlennBotSyncResponse>;
  if (!response.ok || !data.ok) {
    throw new Error(data.message || `GlennBot cloud sync failed (${response.status})`);
  }
  return {
    ok: true,
    syncedAt: data.syncedAt,
    jobCount: data.jobCount,
  };
}

export async function requestJobAnalysis(params: {
  job: JobRow;
  profile: CandidateProfile;
  backupApiKeys?: BackupApiKeyPayload[];
}): Promise<{
  analysis: JobAnalysis;
  keyUsed?: KeyUsedMeta;
  keyFailures: KeyFailureSummary[];
}> {
  const response = await fetch('/api/analyze-job', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      job: {
        title: params.job.title,
        description: params.job.description,
        url: params.job.url,
        budget: params.job.budget,
        clientNotes: params.job.clientNotes,
      },
      profile: params.profile,
      backupApiKeys: params.backupApiKeys ?? [],
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    analysis?: JobAnalysis;
    keyUsed?: KeyUsedMeta;
    keyFailures?: KeyFailureSummary[];
    allKeysExhausted?: boolean;
    error?: string;
  };

  if (!response.ok || !data.analysis) {
    throw new ApiRequestError(
      data.error || `Analysis failed with status ${response.status}`,
      response.status,
      {
        allKeysExhausted: data.allKeysExhausted,
        keyFailures: data.keyFailures,
      }
    );
  }

  return {
    analysis: data.analysis,
    keyUsed: data.keyUsed,
    keyFailures: data.keyFailures ?? [],
  };
}

export async function requestPriorityRanking(params: {
  jobs: JobRow[];
  profile: CandidateProfile;
  backupApiKeys?: BackupApiKeyPayload[];
}): Promise<{
  ranking: PriorityRankingResult;
  keyUsed?: KeyUsedMeta;
  keyFailures: KeyFailureSummary[];
}> {
  const response = await fetch('/api/rank-jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jobs: params.jobs,
      profile: params.profile,
      backupApiKeys: params.backupApiKeys ?? [],
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    ranking?: PriorityRankingResult;
    keyUsed?: KeyUsedMeta;
    keyFailures?: KeyFailureSummary[];
    allKeysExhausted?: boolean;
    error?: string;
  };

  if (!response.ok || !data.ranking) {
    throw new ApiRequestError(
      data.error || `Priority ranking failed with status ${response.status}`,
      response.status,
      {
        allKeysExhausted: data.allKeysExhausted,
        keyFailures: data.keyFailures,
      }
    );
  }

  return {
    ranking: data.ranking,
    keyUsed: data.keyUsed,
    keyFailures: data.keyFailures ?? [],
  };
}
