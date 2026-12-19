import { useEffect, useMemo, useRef, useState } from 'react';
import { TopBar, type ActiveTab } from './components/TopBar';
import { GlobalBatchProgressBanner } from './components/GlobalBatchProgressBanner';
import { KpiStrip } from './components/KpiStrip';
import { SpreadsheetView } from './components/SpreadsheetView';
import { PriorityLeaderboardView } from './components/PriorityLeaderboardView';
import { ProfileRubricView } from './components/ProfileRubricView';
import { QuickAddModal, type NewJobPayload } from './components/QuickAddModal';
import { DeepAnalysisDrawer } from './components/DeepAnalysisDrawer';
import { BackupApiKeysModal } from './components/BackupApiKeysModal';
import { PasscodeGate } from './components/PasscodeGate';
import type { PendingImportState } from './components/WorkspaceModals';
import { DEFAULT_PROFILE } from './data/defaultProfile';
import type {
  BackupApiKeyItem,
  BatchQueueStatus,
  CandidateProfile,
  CloudSyncStatus,
  JobRow,
  JobStatus,
  KeyFailureSummary,
  KeySessionStatus,
  KeyUsedMeta,
  PriorityRankingResult,
  ServerModelConfig,
  TestBackupKeyResult,
} from './types/jobs';
import {
  computeKpiStats,
  deduplicateImportedJobs,
  findDuplicateJobByUrl,
  findDuplicateUrlGroups,
  generateJobId,
  mergeBatchStatusIntoJobs,
  migrateProfileIfStale,
  planPendingBatchWithDuplicateGuard,
  pruneRankingForDeletedJobs,
  resolveStoredProfile,
} from './utils/jobLogic';
import { exportJobsToXlsx, parseImportedWorkbook } from './utils/excelEngine';
import {
  ApiRequestError,
  cancelServerBatchAnalysis,
  fetchAuthStatus,
  fetchGlennBotJobs,
  fetchServerBatchStatus,
  fetchServerHealth,
  fetchServerModelConfig,
  fetchServerProfile,
  logoutSession,
  requestJobAnalysis,
  requestPriorityRanking,
  saveServerProfile,
  startServerBatchAnalysis,
  syncGlennBotJobs,
} from './services/api';
import {
  loadBackupApiKeys,
  mapFailureCodeToSessionStatus,
  saveBackupApiKeys,
  toEnabledBackupPayloads,
} from './services/backupKeysStorage';

const STORAGE_KEYS = {
  JOBS: 'upwork_fit_engine_jobs_v1',
  PROFILE_V1_LEGACY: 'upwork_fit_engine_profile_v1',
  PROFILE_V2_LEGACY: 'upwork_fit_engine_profile_v2',
  PROFILE_V3_LEGACY: 'upwork_fit_engine_profile_v3',
  PROFILE_V4_LEGACY: 'upwork_fit_engine_profile_v4',
  PROFILE_V5_LEGACY: 'upwork_fit_engine_profile_v5',
  PROFILE_V6_LEGACY: 'upwork_fit_engine_profile_v6',
  PROFILE: 'upwork_fit_engine_profile_v7',
  RANKING: 'upwork_fit_engine_ranking_v1',
};

const PRESERVED_FUNNEL_STATUSES: ReadonlySet<JobStatus> = new Set<JobStatus>([
  'Applied',
  'Viewed',
  'Interviewing',
  'Won',
  'Skipped',
  'Ghosted',
]);

const DEFAULT_MODEL_CONFIG: ServerModelConfig = {
  analysisModel: 'gemini-2.5-pro',
  rankingModel: 'gemini-2.5-pro',
  source: 'default',
  thinkingLabel: 'Max Thinking (24576 budget)',
};

function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [authChecked, setAuthChecked] = useState<boolean>(false);
  const [authRequired, setAuthRequired] = useState<boolean>(false);
  const [authenticated, setAuthenticated] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('spreadsheet');
  // Never load hardcoded seed jobs — real jobs come from GlennBot Cloud (or offline localStorage cache)
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [profile, setProfile] = useState<CandidateProfile>(() => {
    try {
      return resolveStoredProfile(
        window.localStorage.getItem(STORAGE_KEYS.PROFILE),
        window.localStorage.getItem(STORAGE_KEYS.PROFILE_V6_LEGACY) ??
          window.localStorage.getItem(STORAGE_KEYS.PROFILE_V5_LEGACY) ??
          window.localStorage.getItem(STORAGE_KEYS.PROFILE_V4_LEGACY) ??
          window.localStorage.getItem(STORAGE_KEYS.PROFILE_V3_LEGACY) ??
          window.localStorage.getItem(STORAGE_KEYS.PROFILE_V2_LEGACY) ??
          window.localStorage.getItem(STORAGE_KEYS.PROFILE_V1_LEGACY),
        DEFAULT_PROFILE
      );
    } catch {
      return DEFAULT_PROFILE;
    }
  });
  const [profileLastSyncedAt, setProfileLastSyncedAt] = useState<string | null>(null);
  const [ranking, setRanking] = useState<PriorityRankingResult | null>(null);
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>('loading');
  const [cloudConnected, setCloudConnected] = useState<boolean>(false);
  const [cloudWorkbookTitle, setCloudWorkbookTitle] = useState<string>('Jobs.xlsx');
  const [cloudSyncMessage, setCloudSyncMessage] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [localMutationVersion, setLocalMutationVersion] = useState<number>(0);
  const hasHydratedWorkspaceRef = useRef<boolean>(false);

  const [modelConfig, setModelConfig] = useState<ServerModelConfig>(DEFAULT_MODEL_CONFIG);
  const [hasEnvApiKey, setHasEnvApiKey] = useState<boolean>(true);
  const [envKeyMasked, setEnvKeyMasked] = useState<string | undefined>(undefined);
  const [backupKeys, setBackupKeys] = useState<BackupApiKeyItem[]>(() => loadBackupApiKeys());
  const [isBackupKeysOpen, setIsBackupKeysOpen] = useState(false);
  const [keyStatuses, setKeyStatuses] = useState<Record<string, KeySessionStatus>>({});
  const [keyFailureReasons, setKeyFailureReasons] = useState<Record<string, string>>({});

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [inspectedJobId, setInspectedJobId] = useState<string | null>(null);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);

  const [serverBatchStatus, setServerBatchStatus] = useState<BatchQueueStatus | null>(null);
  const [isCancellingBatch, setIsCancellingBatch] = useState(false);
  const wasBatchActiveRef = useRef<boolean>(false);
  const lastBatchStatusRef = useRef<BatchQueueStatus | null>(null);

  const [isRankingLoading, setIsRankingLoading] = useState(false);
  const [rankingError, setRankingError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [failoverNotice, setFailoverNotice] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingImportState | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const failoverTimerRef = useRef<number | null>(null);

  function showNotice(message: string) {
    setImportNotice(message);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setImportNotice(null);
      noticeTimerRef.current = null;
    }, 6000);
  }

  function showFailoverNotice(message: string) {
    setFailoverNotice(message);
    if (failoverTimerRef.current !== null) {
      window.clearTimeout(failoverTimerRef.current);
    }
    failoverTimerRef.current = window.setTimeout(() => {
      setFailoverNotice(null);
      failoverTimerRef.current = null;
    }, 8000);
  }

  function recordKeyOutcome(keyUsed?: KeyUsedMeta, keyFailures: KeyFailureSummary[] = []) {
    if (!keyUsed && keyFailures.length === 0) return;

    setKeyStatuses((prev) => {
      const next: Record<string, KeySessionStatus> = { ...prev };
      if (keyUsed) {
        for (const [id, status] of Object.entries(next)) {
          if (status === 'Last Used') {
            next[id] = 'Ready';
          }
        }
      }
      for (const failure of keyFailures) {
        next[failure.id] = mapFailureCodeToSessionStatus(failure.code);
      }
      if (keyUsed) {
        next[keyUsed.id] = 'Last Used';
      }
      return next;
    });

    setKeyFailureReasons((prev) => {
      const next: Record<string, string> = { ...prev };
      for (const failure of keyFailures) {
        next[failure.id] = failure.reason;
      }
      if (keyUsed) {
        delete next[keyUsed.id];
      }
      return next;
    });

    if (keyUsed?.failedOver) {
      showFailoverNotice(`Switched automatically to ${keyUsed.label} (${keyUsed.masked})`);
    }
  }

  function handleKeyTestResult(keyId: string, result: TestBackupKeyResult) {
    if (result.ok) {
      setKeyStatuses((prev) => ({
        ...prev,
        [keyId]: prev[keyId] === 'Last Used' ? 'Last Used' : 'Ready',
      }));
      setKeyFailureReasons((prev) => {
        if (!(keyId in prev)) return prev;
        const next = { ...prev };
        delete next[keyId];
        return next;
      });
    } else {
      setKeyStatuses((prev) => ({
        ...prev,
        [keyId]: mapFailureCodeToSessionStatus(result.code),
      }));
      setKeyFailureReasons((prev) => ({
        ...prev,
        [keyId]: result.reason || 'Key test failed.',
      }));
    }
  }

  // Keep latest refs for async batch loops and debounced cloud sync
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const rankingRef = useRef(ranking);
  rankingRef.current = ranking;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const backupKeysRef = useRef(backupKeys);
  backupKeysRef.current = backupKeys;

  function markLocalMutation() {
    setLocalMutationVersion((v) => v + 1);
  }

  async function loadWorkspaceFromGlennBot(options?: { initial?: boolean; silent?: boolean }) {
    const isInitial = Boolean(options?.initial);
    setCloudStatus(isInitial ? 'loading' : 'syncing');

    try {
      const result = await fetchGlennBotJobs(true);
      if (result.connected) {
        setCloudConnected(true);
        setCloudWorkbookTitle(result.workbookTitle || 'Jobs.xlsx');
        setJobs(
          mergeBatchStatusIntoJobs(result.jobs, lastBatchStatusRef.current).jobs
        );
        setRanking(result.ranking);
        setSelectedIds(new Set());
        setCloudStatus('synced');
        setLastSyncedAt(result.syncedAt ?? new Date().toISOString());
        setCloudSyncMessage(null);
        hasHydratedWorkspaceRef.current = true;

        if (!isInitial && !options?.silent) {
          showNotice(
            `Reloaded ${result.jobs.length} job${result.jobs.length === 1 ? '' : 's'} from GlennBot Cloud (${
              result.workbookTitle || 'Jobs.xlsx'
            }).`
          );
        }
        return;
      }

      // Server reports GlennBot not configured or temporarily unreachable -> use offline localStorage cache
      setCloudConnected(false);
      setCloudStatus('offline');
      setCloudSyncMessage(result.message || 'GLENNBOT_API_KEY not configured on server.');

      if (isInitial) {
        const cachedJobs = loadFromStorage<JobRow[]>(STORAGE_KEYS.JOBS, []);
        const cachedRanking = loadFromStorage<PriorityRankingResult | null>(
          STORAGE_KEYS.RANKING,
          null
        );
        setJobs(mergeBatchStatusIntoJobs(cachedJobs, lastBatchStatusRef.current).jobs);
        setRanking(cachedRanking);
        hasHydratedWorkspaceRef.current = true;
      } else if (!options?.silent) {
        showNotice(result.message || 'GlennBot Cloud is not configured — using local browser cache.');
      }
    } catch (err: unknown) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setAuthRequired(true);
        setAuthenticated(false);
        hasHydratedWorkspaceRef.current = false;
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to reach GlennBot Cloud.';
      setCloudConnected(false);
      setCloudStatus('offline');
      setCloudSyncMessage(msg);

      if (isInitial) {
        const cachedJobs = loadFromStorage<JobRow[]>(STORAGE_KEYS.JOBS, []);
        const cachedRanking = loadFromStorage<PriorityRankingResult | null>(
          STORAGE_KEYS.RANKING,
          null
        );
        setJobs(mergeBatchStatusIntoJobs(cachedJobs, lastBatchStatusRef.current).jobs);
        setRanking(cachedRanking);
        hasHydratedWorkspaceRef.current = true;
      } else if (!options?.silent) {
        showNotice(`Could not reload from GlennBot Cloud: ${msg}`);
      }
    }
  }

  function applyServerBatchStatus(status: BatchQueueStatus) {
    lastBatchStatusRef.current = status;
    setServerBatchStatus(status);

    setJobs((prev) => mergeBatchStatusIntoJobs(prev, status).jobs);

    if (status.lastSyncedAt) {
      setLastSyncedAt(status.lastSyncedAt);
    }

    if (status.active) {
      wasBatchActiveRef.current = true;
      if (status.cancelled) {
        setIsCancellingBatch(true);
      }
    } else if (wasBatchActiveRef.current) {
      wasBatchActiveRef.current = false;
      setIsCancellingBatch(false);
      setSelectedIds(new Set());
      if (status.cancelled) {
        showNotice(
          `Batch stopped cleanly: ${status.completed} analyzed, ${status.failed} failed.`
        );
      } else {
        showNotice(
          `Batch analysis finished: ${status.completed} analyzed${
            status.failed > 0 ? `, ${status.failed} failed` : ''
          }.`
        );
      }
    }
  }

  // Step 1: Check server-side passcode auth status BEFORE loading any Jobs.xlsx data
  useEffect(() => {
    let cancelled = false;
    fetchAuthStatus()
      .then((status) => {
        if (cancelled) return;
        setAuthRequired(Boolean(status.authRequired));
        setAuthenticated(Boolean(status.authenticated));
        setAuthChecked(true);
      })
      .catch(() => {
        if (cancelled) return;
        // Fallback cleanly if local dev preview doesn't gate
        setAuthRequired(false);
        setAuthenticated(true);
        setAuthChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Step 2: Hydrate GlennBot Cloud Jobs.xlsx + authoritative .env model config once unlocked
  useEffect(() => {
    if (!authChecked) return;
    if (authRequired && !authenticated) return;

    void loadWorkspaceFromGlennBot({ initial: true, silent: true });

    let cancelled = false;

    // Hydrate cross-device profile from ./data/profile.json (with automatic stale-stack migration)
    fetchServerProfile()
      .then((res) => {
        if (cancelled) return;
        if (res.exists && res.profile) {
          const { profile: hydrated, migrated } = migrateProfileIfStale(
            res.profile,
            DEFAULT_PROFILE
          );
          setProfile(hydrated);
          setProfileLastSyncedAt(res.updatedAt);
          if (migrated) {
            void saveServerProfile(hydrated)
              .then((saved) => {
                if (!cancelled) setProfileLastSyncedAt(saved.updatedAt);
              })
              .catch(() => {
                // Keep migrated profile in state/localStorage if background sync fails
              });
          }
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiRequestError && err.status === 401) {
          setAuthRequired(true);
          setAuthenticated(false);
        }
      });

    fetchServerHealth()
      .then((health) => {
        if (cancelled) return;
        setHasEnvApiKey(Boolean(health.hasApiKey));
        setEnvKeyMasked(health.envKeyMasked);
        if (health.modelConfig) {
          setModelConfig(health.modelConfig);
        }
      })
      .catch(() => {
        fetchServerModelConfig()
          .then((cfg) => {
            if (!cancelled) setModelConfig(cfg);
          })
          .catch(() => {
            // Retain default display fallback if unavailable during boot
          });
      });

    // Hydrate any in-progress or recently completed server-side batch queue state
    fetchServerBatchStatus()
      .then((status) => {
        if (!cancelled) {
          applyServerBatchStatus(status);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiRequestError && err.status === 401) {
          setAuthRequired(true);
          setAuthenticated(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authChecked, authRequired, authenticated]);

  // Poll server-side batch queue every 2.5s while active and merge completed jobs live
  useEffect(() => {
    if (!authChecked) return;
    if (authRequired && !authenticated) return;
    if (!serverBatchStatus?.active) return;

    let cancelled = false;
    const poll = () => {
      fetchServerBatchStatus()
        .then((status) => {
          if (!cancelled) {
            applyServerBatchStatus(status);
          }
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          if (err instanceof ApiRequestError && err.status === 401) {
            setAuthRequired(true);
            setAuthenticated(false);
          }
        });
    };

    const intervalId = window.setInterval(poll, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [authChecked, authRequired, authenticated, serverBatchStatus?.active]);

  async function handleSaveProfile(updated: CandidateProfile) {
    setProfile(updated);
    try {
      window.localStorage.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(updated));
    } catch {
      // Ignore storage quota errors
    }

    try {
      const saved = await saveServerProfile(updated);
      setProfile(saved.profile);
      setProfileLastSyncedAt(saved.updatedAt);
      showNotice('Profile saved and synced to server.');
      return { syncedToServer: true, updatedAt: saved.updatedAt };
    } catch (err: unknown) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setAuthRequired(true);
        setAuthenticated(false);
        return { syncedToServer: false, error: 'Session expired' };
      }
      const message =
        err instanceof Error ? err.message : 'Unable to reach server storage.';
      return { syncedToServer: false, error: message };
    }
  }

  async function handleLogout() {
    try {
      await logoutSession();
    } catch {
      // Clear local state regardless
    }
    hasHydratedWorkspaceRef.current = false;
    setJobs([]);
    setRanking(null);
    setSelectedIds(new Set());
    setInspectedJobId(null);
    setCloudConnected(false);
    setCloudStatus('loading');
    setAuthenticated(false);
  }

  // Debounced 2-way cloud save (~1.2s) whenever local jobs or ranking mutate while connected
  useEffect(() => {
    if (!cloudConnected || localMutationVersion === 0) return;
    if (authRequired && !authenticated) return;
    if (serverBatchStatus?.active) return;

    const timer = window.setTimeout(() => {
      const currentJobs = jobsRef.current;
      // Avoid syncing transient "Analyzing..." status mid-request; final result triggers its own sync
      if (currentJobs.some((j) => j.status === 'Analyzing...')) {
        return;
      }

      setCloudStatus('syncing');
      syncGlennBotJobs({
        jobs: currentJobs,
        ranking: rankingRef.current,
      })
        .then((res) => {
          setCloudStatus('synced');
          setLastSyncedAt(res.syncedAt ?? new Date().toISOString());
          setCloudSyncMessage(null);
        })
        .catch((err: unknown) => {
          if (err instanceof ApiRequestError && err.status === 401) {
            setAuthRequired(true);
            setAuthenticated(false);
            return;
          }
          setCloudStatus('error');
          setCloudSyncMessage(
            err instanceof Error ? err.message : 'Failed to sync changes to GlennBot Cloud.'
          );
        });
    }, 1200);

    return () => {
      window.clearTimeout(timer);
    };
  }, [localMutationVersion, cloudConnected, authRequired, authenticated, serverBatchStatus?.active]);

  // Persist backup API keys in dedicated localStorage key
  useEffect(() => {
    saveBackupApiKeys(backupKeys);
  }, [backupKeys]);

  // Persist to localStorage secondary cache only after initial cloud/cache hydration completes
  useEffect(() => {
    if (!hasHydratedWorkspaceRef.current) return;
    try {
      window.localStorage.setItem(STORAGE_KEYS.JOBS, JSON.stringify(jobs));
    } catch {
      // Ignore storage quota errors
    }
  }, [jobs]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(profile));
    } catch {
      // Ignore
    }
  }, [profile]);

  useEffect(() => {
    if (!hasHydratedWorkspaceRef.current) return;
    try {
      window.localStorage.setItem(STORAGE_KEYS.RANKING, JSON.stringify(ranking));
    } catch {
      // Ignore
    }
  }, [ranking]);

  const kpiStats = useMemo(() => computeKpiStats(jobs, ranking), [jobs, ranking]);

  const inspectedJob = useMemo(
    () => jobs.find((j) => j.id === inspectedJobId) ?? null,
    [jobs, inspectedJobId]
  );

  const validRankedCount = useMemo(() => {
    if (!ranking) return 0;
    const ids = new Set(jobs.map((j) => j.id));
    return ranking.rankedJobs.filter((r) => ids.has(r.jobId)).length;
  }, [jobs, ranking]);

  function handleUpdateJob(id: string, patch: Partial<JobRow>) {
    if (patch.url && patch.url.trim()) {
      const conflict = findDuplicateJobByUrl(jobsRef.current, patch.url, id);
      if (conflict) {
        showNotice(
          `Duplicate URL blocked — already used by "${conflict.title}".`
        );
        return;
      }
    }
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
    markLocalMutation();
  }

  function handleUpdateExistingFromQuickAdd(jobId: string, payload: NewJobPayload) {
    const existing = jobsRef.current.find((j) => j.id === jobId);
    if (!existing) return;

    const patch: Partial<JobRow> = {};
    if (payload.title) patch.title = payload.title;
    if (payload.description) patch.description = payload.description;
    if (payload.budget) patch.budget = payload.budget;
    if (payload.clientNotes) patch.clientNotes = payload.clientNotes;

    setJobs((prev) => prev.map((j) => (j.id === jobId ? { ...j, ...patch } : j)));
    markLocalMutation();
    showNotice(`Updated existing row "${patch.title || existing.title}" in place.`);
  }

  function handleRemoveDuplicates() {
    const { redundantRowIds, redundantCount } = findDuplicateUrlGroups(jobsRef.current);
    if (redundantCount === 0) return;

    setJobs((prev) => prev.filter((j) => !redundantRowIds.has(j.id)));
    setRanking((prev) => pruneRankingForDeletedJobs(prev, redundantRowIds));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of redundantRowIds) next.delete(id);
      return next;
    });
    if (inspectedJobId && redundantRowIds.has(inspectedJobId)) {
      setInspectedJobId(null);
    }
    markLocalMutation();
    showNotice(
      `Removed ${redundantCount} duplicate URL row${redundantCount === 1 ? '' : 's'} (kept analyzed / most recent copies).`
    );
  }

  function handleDeleteJob(id: string) {
    const deletedSet = new Set([id]);
    setJobs((prev) => prev.filter((j) => j.id !== id));
    setRanking((prev) => pruneRankingForDeletedJobs(prev, deletedSet));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (inspectedJobId === id) {
      setInspectedJobId(null);
    }
    markLocalMutation();
  }

  function handleDeleteSelected(ids: string[]) {
    if (ids.length === 0) return;
    const deletedSet = new Set(ids);
    setJobs((prev) => prev.filter((j) => !deletedSet.has(j.id)));
    setRanking((prev) => pruneRankingForDeletedJobs(prev, deletedSet));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
    if (inspectedJobId && deletedSet.has(inspectedJobId)) {
      setInspectedJobId(null);
    }
    markLocalMutation();
    showNotice(`Deleted ${ids.length} selected job${ids.length === 1 ? '' : 's'}.`);
  }

  function handleClearAllJobs() {
    const count = jobsRef.current.length;
    setJobs([]);
    setRanking(null);
    setSelectedIds(new Set());
    setInspectedJobId(null);
    if (count > 0) {
      markLocalMutation();
      showNotice(`Cleared all ${count} job${count === 1 ? '' : 's'} from workspace.`);
    }
  }

  function handleToggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleToggleSelectAll(visibleIds: string[]) {
    setSelectedIds((prev) => {
      const allSelected = visibleIds.length > 0 && visibleIds.every((id) => prev.has(id));
      const next = new Set(prev);
      if (allSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  }

  async function runSingleAnalysis(jobId: string, overrideJob?: JobRow): Promise<void> {
    const targetJob = overrideJob ?? jobsRef.current.find((j) => j.id === jobId);
    if (!targetJob) return;

    const prevStatus: JobStatus = PRESERVED_FUNNEL_STATUSES.has(targetJob.status)
      ? targetJob.status
      : 'Pending';

    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobId ? { ...j, status: 'Analyzing...', errorMessage: undefined } : j
      )
    );

    try {
      const { analysis, keyUsed, keyFailures } = await requestJobAnalysis({
        job: targetJob,
        profile: profileRef.current,
        backupApiKeys: toEnabledBackupPayloads(backupKeysRef.current),
      });

      recordKeyOutcome(keyUsed, keyFailures);

      setJobs((prev) =>
        prev.map((j) =>
          j.id === jobId
            ? {
                ...j,
                analysis,
                status: PRESERVED_FUNNEL_STATUSES.has(prevStatus) ? prevStatus : 'Analyzed',
                errorMessage: undefined,
              }
            : j
        )
      );
      markLocalMutation();
    } catch (err: unknown) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setAuthRequired(true);
        setAuthenticated(false);
        return;
      }
      if (err instanceof ApiRequestError && err.keyFailures.length > 0) {
        recordKeyOutcome(undefined, err.keyFailures);
      }
      const message = err instanceof Error ? err.message : 'Failed to analyze job.';
      setJobs((prev) =>
        prev.map((j) =>
          j.id === jobId
            ? {
                ...j,
                status: j.analysis && prevStatus === 'Pending' ? 'Analyzed' : prevStatus,
                errorMessage: message,
              }
            : j
        )
      );
    }
  }

  const batchProgress = useMemo(() => {
    if (!serverBatchStatus || !serverBatchStatus.active) {
      return {
        active: false,
        currentIndex: 0,
        total: 0,
        currentTitle: '',
      };
    }
    const total = Math.max(1, serverBatchStatus.total);
    return {
      active: true,
      currentIndex: Math.min(total, serverBatchStatus.completed + serverBatchStatus.failed + 1),
      total: serverBatchStatus.total,
      currentTitle: serverBatchStatus.currentJobTitle || '',
    };
  }, [serverBatchStatus]);

  async function runBatchAnalysis(jobIds: string[]) {
    if (jobIds.length === 0 || serverBatchStatus?.active) return;

    const queuedIdSet = new Set(jobIds);
    const cleanedJobs = jobsRef.current.map((j) =>
      queuedIdSet.has(j.id) && j.errorMessage ? { ...j, errorMessage: undefined } : j
    );
    setJobs((prev) =>
      prev.map((j) =>
        queuedIdSet.has(j.id) && j.errorMessage ? { ...j, errorMessage: undefined } : j
      )
    );

    try {
      const result = await startServerBatchAnalysis({
        jobIds,
        jobs: cleanedJobs,
        ranking: rankingRef.current,
        profile: profileRef.current,
        backupApiKeys: toEnabledBackupPayloads(backupKeysRef.current),
      });
      setIsCancellingBatch(false);
      applyServerBatchStatus(result.status);
      setSelectedIds(new Set());
      showNotice(
        `Started server background batch for ${result.status.total} job${
          result.status.total === 1 ? '' : 's'
        } — safe to switch tabs or close this window.`
      );
    } catch (err: unknown) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setAuthRequired(true);
        setAuthenticated(false);
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Unable to start server batch analysis.';
      showNotice(message);
      fetchServerBatchStatus()
        .then((status) => applyServerBatchStatus(status))
        .catch(() => {
          // Ignore follow-up status check failure
        });
    }
  }

  async function handleCancelBatch() {
    if (!serverBatchStatus?.active || isCancellingBatch) return;
    setIsCancellingBatch(true);
    try {
      const result = await cancelServerBatchAnalysis();
      applyServerBatchStatus(result.status);
      showNotice('Cancellation requested — server worker will stop after the current job finishes.');
    } catch (err: unknown) {
      setIsCancellingBatch(false);
      if (err instanceof ApiRequestError && err.status === 401) {
        setAuthRequired(true);
        setAuthenticated(false);
        return;
      }
      showNotice(err instanceof Error ? err.message : 'Failed to cancel server batch.');
    }
  }

  async function handleAnalyzeAllPending() {
    if (serverBatchStatus?.active) return;
    const pendingIds = jobsRef.current
      .filter((j) => j.status === 'Pending')
      .map((j) => j.id);
    if (pendingIds.length === 0) return;

    const { idsToAnalyze, skippedDuplicateIds } = planPendingBatchWithDuplicateGuard(
      jobsRef.current,
      pendingIds
    );

    if (idsToAnalyze.length === 0) {
      if (skippedDuplicateIds.length > 0) {
        showNotice(
          `Skipped ${skippedDuplicateIds.length} duplicate URL(s) already analyzed — zero Gemini quota used.`
        );
      }
      return;
    }

    await runBatchAnalysis(idsToAnalyze);

    if (skippedDuplicateIds.length > 0) {
      showNotice(
        `Started batch for ${idsToAnalyze.length} job(s) and skipped ${skippedDuplicateIds.length} duplicate URL(s).`
      );
    }
  }

  function handleAddJob(payload: NewJobPayload, analyzeImmediately = false) {
    if (payload.url) {
      const existing = findDuplicateJobByUrl(jobsRef.current, payload.url);
      if (existing) {
        showNotice(
          `Duplicate Job URL blocked — already in workspace as "${existing.title}".`
        );
        return;
      }
    }

    const newJob: JobRow = {
      id: generateJobId(),
      title: payload.title,
      description: payload.description,
      url: payload.url,
      budget: payload.budget,
      clientNotes: payload.clientNotes,
      status: 'Pending',
      createdAt: new Date().toISOString(),
    };

    setJobs((prev) => [newJob, ...prev]);
    markLocalMutation();
    if (analyzeImmediately) {
      setInspectedJobId(newJob.id);
      void runSingleAnalysis(newJob.id, newJob);
    }
  }

  async function handleGeneratePriorityRanking() {
    const analyzedJobs = jobsRef.current.filter(
      (j) => Boolean(j.analysis) && j.status !== 'Pending' && j.status !== 'Analyzing...'
    );
    if (analyzedJobs.length === 0) return;

    setIsRankingLoading(true);
    setRankingError(null);

    try {
      const { ranking: result, keyUsed, keyFailures } = await requestPriorityRanking({
        jobs: analyzedJobs,
        profile: profileRef.current,
        backupApiKeys: toEnabledBackupPayloads(backupKeysRef.current),
      });
      recordKeyOutcome(keyUsed, keyFailures);
      setRanking(result);
      markLocalMutation();
      setActiveTab('leaderboard');
    } catch (err: unknown) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setAuthRequired(true);
        setAuthenticated(false);
        return;
      }
      if (err instanceof ApiRequestError && err.keyFailures.length > 0) {
        recordKeyOutcome(undefined, err.keyFailures);
      }
      const message = err instanceof Error ? err.message : 'Failed to generate priority ranking.';
      setRankingError(message);
      setActiveTab('leaderboard');
    } finally {
      setIsRankingLoading(false);
    }
  }

  async function handleImportExcel(file: File) {
    try {
      const buffer = await file.arrayBuffer();
      const parsedRows = parseImportedWorkbook(buffer);
      if (parsedRows.length === 0) {
        showNotice(
          `No valid job rows found in "${file.name}". Include columns like "Job Title" and "Job Description / Requirements".`
        );
        return;
      }

      const appendCheck = deduplicateImportedJobs(jobsRef.current, parsedRows);
      const replaceCheck = deduplicateImportedJobs([], parsedRows);

      setPendingImport({
        fileName: file.name,
        parsedRows,
        uniqueForAppend: appendCheck.uniqueIncoming,
        appendDuplicateCount: appendCheck.duplicateCount,
        uniqueForReplace: replaceCheck.uniqueIncoming,
        replaceDuplicateCount: replaceCheck.duplicateCount,
      });
    } catch {
      showNotice(`Could not parse "${file.name}". Please upload a valid .xlsx or .csv file.`);
    }
  }

  function handleConfirmImportAppend() {
    if (!pendingImport) return;
    const { uniqueForAppend, appendDuplicateCount } = pendingImport;

    if (uniqueForAppend.length > 0) {
      setJobs((prev) => [...uniqueForAppend, ...prev]);
      markLocalMutation();
    }

    const dupLabel =
      appendDuplicateCount > 0
        ? ` (${appendDuplicateCount} duplicate${appendDuplicateCount === 1 ? '' : 's'} skipped)`
        : '';

    if (uniqueForAppend.length === 0) {
      showNotice(`No new jobs imported${dupLabel}.`);
    } else {
      showNotice(
        `Imported ${uniqueForAppend.length} new job${uniqueForAppend.length === 1 ? '' : 's'}${dupLabel}.`
      );
    }
    setPendingImport(null);
  }

  function handleConfirmImportReplace() {
    if (!pendingImport) return;
    const { fileName, uniqueForReplace, replaceDuplicateCount } = pendingImport;

    setJobs(uniqueForReplace);
    setRanking(null);
    setSelectedIds(new Set());
    setInspectedJobId(null);
    markLocalMutation();

    const dupLabel =
      replaceDuplicateCount > 0
        ? ` (${replaceDuplicateCount} duplicate${replaceDuplicateCount === 1 ? '' : 's'} skipped)`
        : '';

    showNotice(
      `Replaced workspace with ${uniqueForReplace.length} job${uniqueForReplace.length === 1 ? '' : 's'} from "${fileName}"${dupLabel}.`
    );
    setPendingImport(null);
  }

  function handleExportExcel() {
    exportJobsToXlsx(jobs, ranking, 'Jobs.xlsx');
  }

  const enabledBackupKeyCount = useMemo(
    () => backupKeys.filter((k) => k.enabled).length,
    [backupKeys]
  );

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#090D14] text-slate-300 flex items-center justify-center">
        <div className="text-xs font-mono text-slate-400">Checking workspace access...</div>
      </div>
    );
  }

  if (authRequired && !authenticated) {
    return (
      <PasscodeGate
        onUnlocked={() => {
          setAuthenticated(true);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#090D14] text-slate-100 flex flex-col">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenQuickAdd={() => setIsQuickAddOpen(true)}
        onOpenBackupKeys={() => setIsBackupKeysOpen(true)}
        hasEnvApiKey={hasEnvApiKey}
        enabledBackupKeyCount={enabledBackupKeyCount}
        rankedCount={validRankedCount}
        authRequired={authRequired}
        onLogout={() => void handleLogout()}
        bottomSlot={
          <GlobalBatchProgressBanner
            status={serverBatchStatus}
            modelName={modelConfig.analysisModel}
            isCancelling={isCancellingBatch}
            onCancelBatch={() => void handleCancelBatch()}
          />
        }
      />

      <KpiStrip stats={kpiStats} />

      <main className="flex-1">
        {activeTab === 'spreadsheet' && (
          <SpreadsheetView
            jobs={jobs}
            ranking={ranking}
            modelConfig={modelConfig}
            selectedIds={selectedIds}
            onToggleSelect={handleToggleSelect}
            onToggleSelectAll={handleToggleSelectAll}
            onOpenInspector={(id) => setInspectedJobId(id)}
            onAddInlineJob={(payload) => handleAddJob(payload, false)}
            onUpdateJob={handleUpdateJob}
            onDeleteJob={handleDeleteJob}
            onDeleteSelected={handleDeleteSelected}
            onClearAllJobs={handleClearAllJobs}
            onRemoveDuplicates={handleRemoveDuplicates}
            onAnalyzeSingle={(id) => void runSingleAnalysis(id)}
            onAnalyzeBatch={(ids) => void runBatchAnalysis(ids)}
            onAnalyzeAllPending={() => void handleAnalyzeAllPending()}
            onCancelBatch={() => void handleCancelBatch()}
            batchProgress={batchProgress}
            onImportExcel={(file) => void handleImportExcel(file)}
            pendingImport={pendingImport}
            onCancelImport={() => setPendingImport(null)}
            onConfirmImportAppend={handleConfirmImportAppend}
            onConfirmImportReplace={handleConfirmImportReplace}
            onExportExcel={handleExportExcel}
            onGenerateRanking={() => void handleGeneratePriorityRanking()}
            isRankingLoading={isRankingLoading}
            onOpenQuickAdd={() => setIsQuickAddOpen(true)}
            onOpenBackupKeys={() => setIsBackupKeysOpen(true)}
            importNotice={importNotice}
            failoverNotice={failoverNotice}
            cloudStatus={cloudStatus}
            cloudWorkbookTitle={cloudWorkbookTitle}
            cloudSyncMessage={cloudSyncMessage}
            lastSyncedAt={lastSyncedAt}
            onReloadFromGlennBot={() => void loadWorkspaceFromGlennBot({ initial: false })}
          />
        )}

        {activeTab === 'leaderboard' && (
          <PriorityLeaderboardView
            jobs={jobs}
            ranking={ranking}
            modelConfig={modelConfig}
            onGenerateRanking={() => void handleGeneratePriorityRanking()}
            isRankingLoading={isRankingLoading}
            rankingError={rankingError}
            onOpenInspector={(id) => setInspectedJobId(id)}
            onUpdateJobStatus={(id, status) => handleUpdateJob(id, { status })}
            onExportExcel={handleExportExcel}
            onOpenBackupKeys={() => setIsBackupKeysOpen(true)}
            failoverNotice={failoverNotice}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileRubricView
            profile={profile}
            modelConfig={modelConfig}
            profileLastSyncedAt={profileLastSyncedAt}
            onSaveProfile={handleSaveProfile}
          />
        )}
      </main>

      <QuickAddModal
        isOpen={isQuickAddOpen}
        existingJobs={jobs}
        onClose={() => setIsQuickAddOpen(false)}
        onAddJob={handleAddJob}
        onViewExistingAudit={(jobId) => setInspectedJobId(jobId)}
        onUpdateExistingJob={handleUpdateExistingFromQuickAdd}
      />

      <BackupApiKeysModal
        isOpen={isBackupKeysOpen}
        onClose={() => setIsBackupKeysOpen(false)}
        hasEnvApiKey={hasEnvApiKey}
        envKeyMasked={envKeyMasked}
        backupKeys={backupKeys}
        onChangeBackupKeys={setBackupKeys}
        keyStatuses={keyStatuses}
        keyFailureReasons={keyFailureReasons}
        onKeyTestResult={handleKeyTestResult}
      />

      <DeepAnalysisDrawer
        job={inspectedJob}
        existingJobs={jobs}
        selectedModel={modelConfig.analysisModel}
        onClose={() => setInspectedJobId(null)}
        onUpdateJob={handleUpdateJob}
        onAnalyzeJob={(id) => void runSingleAnalysis(id)}
      />
    </div>
  );
}
