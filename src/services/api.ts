import type {
  AuthStatusResponse,
  BackupApiKeyPayload,
  BatchQueueStatus,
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

export const SINGLE_JOB_ANALYSIS_TIMEOUT_MS = 190_000;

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

export async function fetchAuthStatus(): Promise<AuthStatusResponse> {
  const response = await fetch('/api/auth/status');
  if (!response.ok) {
    throw new ApiRequestError(`Failed to check auth status (${response.status})`, response.status);
  }
  return (await response.json()) as AuthStatusResponse;
}

export async function loginWithPasscode(password: string): Promise<{
  ok: boolean;
  authRequired: boolean;
  authenticated: boolean;
  error?: string;
}> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    authRequired?: boolean;
    authenticated?: boolean;
    error?: string;
  };
  if (!response.ok || !data.ok) {
    return {
      ok: false,
      authRequired: true,
      authenticated: false,
      error: data.error || `Login failed (HTTP ${response.status})`,
    };
  }
  return {
    ok: true,
    authRequired: Boolean(data.authRequired),
    authenticated: Boolean(data.authenticated),
  };
}

export async function logoutSession(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST' });
}

export async function fetchServerModelConfig(): Promise<ServerModelConfig> {
  const response = await fetch('/api/config');
  if (!response.ok) {
    throw new ApiRequestError(`Failed to fetch model config (${response.status})`, response.status);
  }
  return (await response.json()) as ServerModelConfig;
}

export async function fetchServerHealth(): Promise<ServerHealthResponse> {
  const response = await fetch('/api/health');
  if (!response.ok) {
    throw new ApiRequestError(`Failed to fetch server health (${response.status})`, response.status);
  }
  return (await response.json()) as ServerHealthResponse;
}

export async function fetchServerProfile(): Promise<{
  exists: boolean;
  profile: CandidateProfile | null;
  updatedAt: string | null;
}> {
  const response = await fetch('/api/profile');
  if (response.status === 401) {
    throw new ApiRequestError('Authentication required.', 401);
  }
  if (!response.ok) {
    throw new ApiRequestError(`Failed to load server profile (${response.status})`, response.status);
  }
  const data = (await response.json()) as {
    exists?: boolean;
    profile?: CandidateProfile | null;
    updatedAt?: string | null;
  };
  return {
    exists: Boolean(data.exists && data.profile),
    profile: data.profile ?? null,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
  };
}

export async function saveServerProfile(profile: CandidateProfile): Promise<{
  ok: true;
  profile: CandidateProfile;
  updatedAt: string;
}> {
  const response = await fetch('/api/profile', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profile }),
  });
  if (response.status === 401) {
    throw new ApiRequestError('Authentication required.', 401);
  }
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    profile?: CandidateProfile;
    updatedAt?: string;
    error?: string;
  };
  if (!response.ok || !data.ok || !data.profile) {
    throw new ApiRequestError(
      data.error || `Failed to save profile to server (${response.status})`,
      response.status
    );
  }
  return {
    ok: true,
    profile: data.profile,
    updatedAt: data.updatedAt ?? new Date().toISOString(),
  };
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
  if (response.status === 401) {
    throw new ApiRequestError('Authentication required.', 401);
  }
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
  if (response.status === 401) {
    throw new ApiRequestError('Authentication required.', 401);
  }
  const data = (await response.json().catch(() => ({}))) as Partial<GlennBotSyncResponse>;
  if (!response.ok || !data.ok) {
    throw new ApiRequestError(
      data.message || `GlennBot cloud sync failed (${response.status})`,
      response.status
    );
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
  timeoutMs?: number;
}): Promise<{
  analysis: JobAnalysis;
  keyUsed?: KeyUsedMeta;
  keyFailures: KeyFailureSummary[];
}> {
  const timeoutMs = params.timeoutMs ?? SINGLE_JOB_ANALYSIS_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  let response: Response;
  try {
    response = await fetch('/api/analyze-job', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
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
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      const secs = Math.max(1, Math.round(timeoutMs / 1000));
      throw new ApiRequestError(
        `Job analysis timed out after ${secs}s. Please try again.`,
        504
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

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

export async function startServerBatchAnalysis(params: {
  jobIds: string[];
  jobs: JobRow[];
  ranking: PriorityRankingResult | null;
  profile: CandidateProfile;
  backupApiKeys?: BackupApiKeyPayload[];
}): Promise<{ ok: true; batchId: string; status: BatchQueueStatus }> {
  const response = await fetch('/api/batch-analyze/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jobIds: params.jobIds,
      jobs: params.jobs,
      ranking: params.ranking,
      profile: params.profile,
      backupApiKeys: params.backupApiKeys ?? [],
    }),
  });

  if (response.status === 401) {
    throw new ApiRequestError('Authentication required.', 401);
  }

  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    batchId?: string;
    status?: BatchQueueStatus;
    error?: string;
  };

  if (!response.ok || !data.ok || !data.batchId || !data.status) {
    throw new ApiRequestError(
      data.error || `Failed to start batch analysis (${response.status})`,
      response.status
    );
  }

  return {
    ok: true,
    batchId: data.batchId,
    status: data.status,
  };
}

export async function fetchServerBatchStatus(): Promise<BatchQueueStatus> {
  const response = await fetch('/api/batch-analyze/status');
  if (response.status === 401) {
    throw new ApiRequestError('Authentication required.', 401);
  }
  if (!response.ok) {
    throw new ApiRequestError(
      `Failed to fetch batch queue status (${response.status})`,
      response.status
    );
  }
  return (await response.json()) as BatchQueueStatus;
}

export async function cancelServerBatchAnalysis(): Promise<{
  ok: true;
  status: BatchQueueStatus;
}> {
  const response = await fetch('/api/batch-analyze/cancel', {
    method: 'POST',
  });
  if (response.status === 401) {
    throw new ApiRequestError('Authentication required.', 401);
  }
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    status?: BatchQueueStatus;
    error?: string;
  };
  if (!response.ok || !data.ok || !data.status) {
    throw new ApiRequestError(
      data.error || `Failed to cancel batch analysis (${response.status})`,
      response.status
    );
  }
  return {
    ok: true,
    status: data.status,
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
