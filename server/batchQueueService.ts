import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BatchActiveJobMeta,
  BatchQueueStatus,
  CandidateProfile,
  JobAnalysis,
  JobRow,
  JobStatus,
  KeyFailureSummary,
  KeyUsedMeta,
  PriorityRankingResult,
} from '../src/types/jobs.ts';
import {
  analyzeSingleJob,
  formatGeminiError,
  isAbortLikeError,
  type AnalysisKeyAttemptInfo,
  type AnalysisStreamProgress,
} from './geminiService.ts';
import { syncJobsToGlennBot } from './glennbotSyncService.ts';
import { sanitizeSecretFromText } from './keyPool.ts';

const PRESERVED_FUNNEL_STATUSES: ReadonlySet<JobStatus> = new Set<JobStatus>([
  'Applied',
  'Viewed',
  'Interviewing',
  'Won',
  'Skipped',
  'Ghosted',
]);

export const DEFAULT_BATCH_CONCURRENCY = 1;
export const DEFAULT_BATCH_COOLDOWN_MS = 2_000;
export const DEFAULT_BATCH_STAGGER_MS = 0;
export const MAX_BATCH_JOB_IDS = 200;
export const MAX_BATCH_JOBS = 500;

export type BatchAnalyzeJobFn = (params: {
  job: Pick<JobRow, 'title' | 'description' | 'url' | 'budget' | 'clientNotes'>;
  profile: CandidateProfile;
  backupApiKeys?: unknown;
  abortSignal?: AbortSignal;
  onProgress?: (info: AnalysisStreamProgress) => void;
  onKeyAttempt?: (info: AnalysisKeyAttemptInfo) => void;
}) => Promise<{
  analysis: JobAnalysis;
  keyUsed: KeyUsedMeta;
  keyFailures: KeyFailureSummary[];
}>;

export type BatchSyncJobsFn = (params: {
  jobs: JobRow[];
  ranking: PriorityRankingResult | null;
}) => Promise<{ ok: boolean; syncedAt?: string; jobCount?: number; message?: string }>;

export interface BatchQueueManagerOptions {
  queueFilePath?: string;
  concurrency?: number;
  cooldownMs?: number;
  staggerMs?: number;
  syncEveryNCompleted?: number;
  analyzeJob?: BatchAnalyzeJobFn;
  syncJobs?: BatchSyncJobsFn;
}

export interface StartBatchRequest {
  jobIds: string[];
  jobs: JobRow[];
  ranking?: PriorityRankingResult | null;
  profile: CandidateProfile;
  backupApiKeys?: unknown;
}

export type StartBatchResult =
  | { ok: true; batchId: string; status: BatchQueueStatus }
  | { ok: false; statusCode: number; error: string; status?: BatchQueueStatus };

function createEmptyBatchStatus(): BatchQueueStatus {
  return {
    active: false,
    batchId: null,
    total: 0,
    completed: 0,
    failed: 0,
    currentJobId: null,
    currentJobTitle: null,
    currentJobStartedAt: null,
    currentPhase: null,
    chunksReceived: 0,
    charsReceived: 0,
    lastHeartbeatAt: null,
    currentKeyLabel: null,
    currentKeyIsFailover: false,
    failoverCount: 0,
    startedAt: null,
    completedJobsMap: {},
    errorsMap: {},
    finishedAt: null,
    cancelled: false,
    activeJobs: [],
    queuedJobIds: [],
    lastSyncedAt: null,
  };
}

function cloneStatus(status: BatchQueueStatus): BatchQueueStatus {
  return {
    ...status,
    completedJobsMap: { ...status.completedJobsMap },
    errorsMap: { ...status.errorsMap },
    activeJobs: status.activeJobs ? status.activeJobs.map((item) => ({ ...item })) : [],
    queuedJobIds: status.queuedJobIds ? [...status.queuedJobIds] : [],
  };
}

function sanitizeJobForStorage(raw: JobRow): JobRow {
  return {
    id: String(raw.id).slice(0, 120),
    title: String(raw.title ?? '').slice(0, 300),
    description: String(raw.description ?? '').slice(0, 20000),
    url: typeof raw.url === 'string' ? raw.url.slice(0, 1000) : '',
    budget: typeof raw.budget === 'string' ? raw.budget.slice(0, 200) : '',
    clientNotes: typeof raw.clientNotes === 'string' ? raw.clientNotes.slice(0, 1000) : '',
    status: raw.status || 'Pending',
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    ...(raw.analysis ? { analysis: raw.analysis } : {}),
    ...(typeof raw.errorMessage === 'string' && raw.errorMessage ? { errorMessage: raw.errorMessage.slice(0, 500) } : {}),
  };
}

export class BatchQueueManager {
  private readonly queueFilePath: string;
  private readonly concurrency: number;
  private readonly cooldownMs: number;
  private readonly staggerMs: number;
  private readonly syncEveryNCompleted: number;
  private readonly analyzeJob: BatchAnalyzeJobFn;
  private readonly syncJobs: BatchSyncJobsFn;

  private state: BatchQueueStatus;
  private cancelRequested = false;
  private activeRunPromise: Promise<void> | null = null;
  private syncChain: Promise<void> = Promise.resolve();
  private cancelWakeups = new Set<() => void>();
  private activeAbortControllers = new Set<AbortController>();

  constructor(options?: BatchQueueManagerOptions) {
    this.queueFilePath =
      options?.queueFilePath ?? path.resolve(process.cwd(), 'data', 'batch-queue.json');
    this.concurrency = Math.max(1, Math.min(4, options?.concurrency ?? DEFAULT_BATCH_CONCURRENCY));
    this.cooldownMs = Math.max(0, options?.cooldownMs ?? DEFAULT_BATCH_COOLDOWN_MS);
    this.staggerMs = Math.max(0, options?.staggerMs ?? DEFAULT_BATCH_STAGGER_MS);
    this.syncEveryNCompleted = Math.max(1, options?.syncEveryNCompleted ?? 2);
    this.analyzeJob = options?.analyzeJob ?? analyzeSingleJob;
    this.syncJobs = options?.syncJobs ?? syncJobsToGlennBot;

    this.state = this.loadPersistedState();
  }

  private waitCancellable(ms: number): Promise<void> {
    if (ms <= 0 || this.cancelRequested) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.cancelWakeups.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.cancelWakeups.add(done);
    });
  }

  private loadPersistedState(): BatchQueueStatus {
    try {
      if (!fs.existsSync(this.queueFilePath)) {
        return createEmptyBatchStatus();
      }
      const rawText = fs.readFileSync(this.queueFilePath, 'utf8');
      const parsed = JSON.parse(rawText) as Partial<BatchQueueStatus>;
      if (!parsed || typeof parsed !== 'object') {
        return createEmptyBatchStatus();
      }

      const hydrated: BatchQueueStatus = {
        active: false, // Server restarted — no in-process workers survive a restart
        batchId: typeof parsed.batchId === 'string' ? parsed.batchId : null,
        total: typeof parsed.total === 'number' && Number.isFinite(parsed.total) ? parsed.total : 0,
        completed:
          typeof parsed.completed === 'number' && Number.isFinite(parsed.completed)
            ? parsed.completed
            : 0,
        failed:
          typeof parsed.failed === 'number' && Number.isFinite(parsed.failed) ? parsed.failed : 0,
        currentJobId: null,
        currentJobTitle: null,
        currentJobStartedAt: null,
        currentPhase: null,
        chunksReceived: 0,
        charsReceived: 0,
        lastHeartbeatAt: null,
        currentKeyLabel: null,
        currentKeyIsFailover: false,
        failoverCount:
          typeof parsed.failoverCount === 'number' && Number.isFinite(parsed.failoverCount)
            ? Math.max(0, parsed.failoverCount)
            : 0,
        startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : null,
        completedJobsMap:
          parsed.completedJobsMap && typeof parsed.completedJobsMap === 'object'
            ? (parsed.completedJobsMap as Record<string, JobAnalysis>)
            : {},
        errorsMap:
          parsed.errorsMap && typeof parsed.errorsMap === 'object'
            ? (parsed.errorsMap as Record<string, string>)
            : {},
        finishedAt:
          typeof parsed.finishedAt === 'string'
            ? parsed.finishedAt
            : parsed.active
              ? new Date().toISOString()
              : null,
        cancelled: Boolean(parsed.cancelled),
        activeJobs: [],
        queuedJobIds: [],
        lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
      };

      // If previous run was interrupted mid-flight by a process restart, persist clean idle status
      if (parsed.active) {
        this.persistState(hydrated);
      }

      return hydrated;
    } catch {
      return createEmptyBatchStatus();
    }
  }

  private persistState(targetState: BatchQueueStatus = this.state): void {
    try {
      const dir = path.dirname(this.queueFilePath);
      fs.mkdirSync(dir, { recursive: true });
      // Explicitly serialize ONLY non-secret status fields (never persist backupApiKeys)
      const safePayload: BatchQueueStatus = {
        active: targetState.active,
        batchId: targetState.batchId,
        total: targetState.total,
        completed: targetState.completed,
        failed: targetState.failed,
        currentJobId: targetState.currentJobId,
        currentJobTitle: targetState.currentJobTitle,
        currentJobStartedAt: targetState.currentJobStartedAt,
        currentPhase: targetState.currentPhase ?? null,
        chunksReceived: targetState.chunksReceived ?? 0,
        charsReceived: targetState.charsReceived ?? 0,
        lastHeartbeatAt: targetState.lastHeartbeatAt ?? null,
        currentKeyLabel: targetState.currentKeyLabel ?? null,
        currentKeyIsFailover: Boolean(targetState.currentKeyIsFailover),
        failoverCount: targetState.failoverCount ?? 0,
        startedAt: targetState.startedAt,
        completedJobsMap: targetState.completedJobsMap,
        errorsMap: targetState.errorsMap,
        finishedAt: targetState.finishedAt,
        cancelled: Boolean(targetState.cancelled),
        activeJobs: targetState.activeJobs ?? [],
        queuedJobIds: targetState.queuedJobIds ?? [],
        lastSyncedAt: targetState.lastSyncedAt ?? null,
      };
      const tmpPath = `${this.queueFilePath}.${process.pid}.${Date.now()}.${Math.random()
        .toString(36)
        .slice(2, 6)}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(safePayload, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.queueFilePath);
    } catch {
      // Non-fatal: keep in-memory progress running even if disk write briefly fails
    }
  }

  getStatus(): BatchQueueStatus {
    return cloneStatus(this.state);
  }

  waitForIdle(): Promise<void> {
    return this.activeRunPromise ?? Promise.resolve();
  }

  cancel(): BatchQueueStatus {
    if (this.state.active) {
      this.cancelRequested = true;
      this.state.cancelled = true;
      for (const wakeup of Array.from(this.cancelWakeups)) {
        wakeup();
      }
      for (const controller of Array.from(this.activeAbortControllers)) {
        controller.abort();
      }
      this.persistState();
    }
    return this.getStatus();
  }

  start(req: StartBatchRequest): StartBatchResult {
    if (this.state.active) {
      return {
        ok: false,
        statusCode: 409,
        error: 'A server-side batch analysis is already running.',
        status: this.getStatus(),
      };
    }

    if (!Array.isArray(req.jobIds) || req.jobIds.length === 0) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Provide at least one jobId to start batch analysis.',
      };
    }

    if (req.jobIds.length > MAX_BATCH_JOB_IDS) {
      return {
        ok: false,
        statusCode: 400,
        error: `Batch queue supports up to ${MAX_BATCH_JOB_IDS} jobs per run.`,
      };
    }

    if (!Array.isArray(req.jobs) || req.jobs.length === 0) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Workspace jobs array is required to start batch analysis.',
      };
    }

    if (req.jobs.length > MAX_BATCH_JOBS) {
      return {
        ok: false,
        statusCode: 400,
        error: `Batch workspace payload supports up to ${MAX_BATCH_JOBS} jobs.`,
      };
    }

    const workingJobs = req.jobs
      .filter((item): item is JobRow => Boolean(item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim()))
      .map(sanitizeJobForStorage);

    const jobById = new Map(workingJobs.map((j) => [j.id, j]));
    const seenIds = new Set<string>();
    const queueIds: string[] = [];

    for (const rawId of req.jobIds) {
      if (typeof rawId !== 'string') continue;
      const id = rawId.trim();
      if (!id || seenIds.has(id)) continue;
      const found = jobById.get(id);
      if (!found || !found.title.trim() || !found.description.trim()) continue;
      seenIds.add(id);
      queueIds.push(id);
    }

    if (queueIds.length === 0) {
      return {
        ok: false,
        statusCode: 400,
        error: 'No valid jobs with both title and description were found for batch analysis.',
      };
    }

    // Immediately clear any previous errorMessage on queued jobs so retries start clean
    for (const id of queueIds) {
      const queuedJob = jobById.get(id);
      if (queuedJob) {
        delete queuedJob.errorMessage;
      }
    }

    const batchId = `batch-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const startedAt = new Date().toISOString();
    const firstJob = jobById.get(queueIds[0])!;

    this.cancelRequested = false;
    this.state = {
      active: true,
      batchId,
      total: queueIds.length,
      completed: 0,
      failed: 0,
      currentJobId: firstJob.id,
      currentJobTitle: firstJob.title,
      currentJobStartedAt: startedAt,
      currentPhase: 'thinking',
      chunksReceived: 0,
      charsReceived: 0,
      lastHeartbeatAt: startedAt,
      currentKeyLabel: null,
      currentKeyIsFailover: false,
      failoverCount: 0,
      startedAt,
      completedJobsMap: {},
      errorsMap: {},
      finishedAt: null,
      cancelled: false,
      activeJobs: [],
      queuedJobIds: [...queueIds],
      lastSyncedAt: null,
    };
    this.persistState();

    const safeRanking =
      req.ranking && typeof req.ranking === 'object' && Array.isArray(req.ranking.rankedJobs)
        ? req.ranking
        : null;

    // Keep backupApiKeys strictly in RAM for this run only — never written to disk
    const ephemeralBackupKeys = req.backupApiKeys;

    this.activeRunPromise = this.runQueue({
      queueIds,
      workingJobs,
      jobById,
      ranking: safeRanking,
      profile: req.profile,
      backupApiKeys: ephemeralBackupKeys,
    }).finally(() => {
      this.activeRunPromise = null;
    });

    return {
      ok: true,
      batchId,
      status: this.getStatus(),
    };
  }

  private async runQueue(params: {
    queueIds: string[];
    workingJobs: JobRow[];
    jobById: Map<string, JobRow>;
    ranking: PriorityRankingResult | null;
    profile: CandidateProfile;
    backupApiKeys?: unknown;
  }): Promise<void> {
    const { queueIds, workingJobs, jobById, ranking, profile, backupApiKeys } = params;
    const inFlight = new Map<string, BatchActiveJobMeta>();
    let nextIndex = 0;
    let completedSinceLastSync = 0;
    const syncThreshold = queueIds.length <= 2 ? 1 : this.syncEveryNCompleted;

    const refreshCurrentPointers = () => {
      const activeList = Array.from(inFlight.values()).sort((a, b) =>
        a.startedAt.localeCompare(b.startedAt)
      );
      this.state.activeJobs = activeList;
      if (activeList.length > 0) {
        this.state.currentJobId = activeList[0].jobId;
        this.state.currentJobTitle = activeList[0].title;
        this.state.currentJobStartedAt = activeList[0].startedAt;
      } else {
        this.state.currentJobId = null;
        this.state.currentJobTitle = null;
        this.state.currentJobStartedAt = null;
      }
    };

    const triggerCloudSync = () => {
      const snapshotJobs = workingJobs.map((j) => ({ ...j }));
      this.syncChain = this.syncChain
        .then(async () => {
          const res = await this.syncJobs({
            jobs: snapshotJobs,
            ranking,
          });
          if (res?.ok) {
            this.state.lastSyncedAt = res.syncedAt ?? new Date().toISOString();
            this.persistState();
          }
        })
        .catch(() => {
          // Best-effort sync: never interrupt batch analysis if GlennBot is offline/unconfigured
        });
    };

    const workerCount = Math.min(this.concurrency, queueIds.length);

    const runWorker = async (workerIdx: number) => {
      if (workerIdx > 0 && this.staggerMs > 0) {
        await this.waitCancellable(workerIdx * this.staggerMs);
        if (this.cancelRequested) return;
      }

      while (!this.cancelRequested) {
        const idx = nextIndex;
        nextIndex += 1;
        if (idx >= queueIds.length) break;

        const jobId = queueIds[idx];
        const targetJob = jobById.get(jobId);
        if (!targetJob) continue;

        const prevStatus: JobStatus = PRESERVED_FUNNEL_STATUSES.has(targetJob.status)
          ? targetJob.status
          : 'Pending';

        const jobStartedAt = new Date().toISOString();
        const jobAbortController = new AbortController();
        this.activeAbortControllers.add(jobAbortController);

        inFlight.set(jobId, {
          jobId,
          title: targetJob.title,
          startedAt: jobStartedAt,
        });
        this.state.currentPhase = 'thinking';
        this.state.chunksReceived = 0;
        this.state.charsReceived = 0;
        this.state.lastHeartbeatAt = jobStartedAt;
        refreshCurrentPointers();
        this.persistState();

        let lastProgressPersistMs = 0;
        let lastPersistedPhase: 'thinking' | 'writing' | null = 'thinking';
        let keyAttemptCallbackFired = false;

        try {
          if (this.cancelRequested) {
            jobAbortController.abort();
          }

          const result = await this.analyzeJob({
            job: {
              title: targetJob.title,
              description: targetJob.description,
              url: targetJob.url,
              budget: targetJob.budget,
              clientNotes: targetJob.clientNotes,
            },
            profile,
            backupApiKeys,
            abortSignal: jobAbortController.signal,
            onKeyAttempt: (info) => {
              keyAttemptCallbackFired = true;
              this.state.currentKeyLabel = sanitizeSecretFromText(info.keyLabel).slice(0, 100);
              this.state.currentKeyIsFailover = info.isFailover;
              if (info.attemptIndex > 0) {
                this.state.failoverCount += 1;
                this.state.currentPhase = 'thinking';
                this.state.chunksReceived = 0;
                this.state.charsReceived = 0;
                this.state.lastHeartbeatAt = new Date().toISOString();
                lastPersistedPhase = 'thinking';
              }
              this.persistState();
            },
            onProgress: (info) => {
              this.state.currentPhase = info.phase;
              this.state.chunksReceived = info.chunksReceived;
              this.state.charsReceived = info.charsReceived;
              this.state.lastHeartbeatAt = info.lastHeartbeatAt;

              const nowMs = Date.now();
              if (
                info.chunksReceived === 1 ||
                info.phase !== lastPersistedPhase ||
                nowMs - lastProgressPersistMs >= 1_000
              ) {
                lastProgressPersistMs = nowMs;
                lastPersistedPhase = info.phase;
                this.persistState();
              }
            },
          });

          if (!keyAttemptCallbackFired && result.keyUsed) {
            const baseLabel =
              result.keyUsed.source === 'env' ? 'Server .env' : result.keyUsed.label;
            this.state.currentKeyLabel = sanitizeSecretFromText(
              `${baseLabel} (${result.keyUsed.masked})`
            ).slice(0, 100);
            this.state.currentKeyIsFailover = Boolean(result.keyUsed.failedOver);
            if (result.keyFailures && result.keyFailures.length > 0) {
              this.state.failoverCount += result.keyFailures.length;
            }
          }

          this.state.completedJobsMap[jobId] = result.analysis;
          delete this.state.errorsMap[jobId];
          this.state.completed += 1;

          // Mutate workingJobs in place for periodic GlennBot Jobs.xlsx sync
          targetJob.analysis = result.analysis;
          targetJob.status = PRESERVED_FUNNEL_STATUSES.has(prevStatus) ? prevStatus : 'Analyzed';
          delete targetJob.errorMessage;

          completedSinceLastSync += 1;
          if (completedSinceLastSync >= syncThreshold) {
            completedSinceLastSync = 0;
            triggerCloudSync();
          }
        } catch (err: unknown) {
          if (this.cancelRequested || isAbortLikeError(err, jobAbortController.signal)) {
            targetJob.status =
              targetJob.analysis && prevStatus === 'Pending' ? 'Analyzed' : prevStatus;
          } else {
            const formatted = formatGeminiError(err);
            const safeMessage = sanitizeSecretFromText(
              formatted.message || 'Failed to analyze job.'
            ).slice(0, 400);

            this.state.errorsMap[jobId] = safeMessage;
            this.state.failed += 1;

            targetJob.status =
              targetJob.analysis && prevStatus === 'Pending' ? 'Analyzed' : prevStatus;
            targetJob.errorMessage = safeMessage;
          }
        } finally {
          this.activeAbortControllers.delete(jobAbortController);
          inFlight.delete(jobId);
          refreshCurrentPointers();
          this.persistState();
        }

        // Cool down between consecutive jobs so a single GEMINI_API_KEY is never throttled
        if (!this.cancelRequested && nextIndex < queueIds.length && this.cooldownMs > 0) {
          await this.waitCancellable(this.cooldownMs);
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: workerCount }, (_, idx) => runWorker(idx)));

      // Final guaranteed sync of any completed rows not yet flushed to GlennBot Jobs.xlsx
      if (this.state.completed > 0 && (completedSinceLastSync > 0 || !this.state.lastSyncedAt)) {
        completedSinceLastSync = 0;
        triggerCloudSync();
      }
      await this.syncChain;
    } finally {
      inFlight.clear();
      this.activeAbortControllers.clear();
      this.state.active = false;
      this.state.activeJobs = [];
      this.state.queuedJobIds = [];
      this.state.currentJobId = null;
      this.state.currentJobTitle = null;
      this.state.currentJobStartedAt = null;
      this.state.currentPhase = null;
      this.state.chunksReceived = 0;
      this.state.charsReceived = 0;
      this.state.lastHeartbeatAt = null;
      this.state.currentKeyLabel = null;
      this.state.currentKeyIsFailover = false;
      this.state.cancelled = this.cancelRequested;
      this.state.finishedAt = new Date().toISOString();
      this.persistState();
    }
  }
}
