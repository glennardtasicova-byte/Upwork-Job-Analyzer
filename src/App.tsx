import { useEffect, useMemo, useRef, useState } from 'react';
import { TopBar, type ActiveTab } from './components/TopBar';
import { KpiStrip } from './components/KpiStrip';
import { SpreadsheetView } from './components/SpreadsheetView';
import { PriorityLeaderboardView } from './components/PriorityLeaderboardView';
import { ProfileRubricView } from './components/ProfileRubricView';
import { QuickAddModal, type NewJobPayload } from './components/QuickAddModal';
import { DeepAnalysisDrawer } from './components/DeepAnalysisDrawer';
import { BackupApiKeysModal } from './components/BackupApiKeysModal';
import type { PendingImportState } from './components/WorkspaceModals';
import {
  DEFAULT_PROFILE,
  INITIAL_SEED_JOBS,
  INITIAL_SEED_RANKING,
} from './data/defaultProfile';
import type {
  BackupApiKeyItem,
  CandidateProfile,
  JobRow,
  JobStatus,
  KeyFailureSummary,
  KeySessionStatus,
  KeyUsedMeta,
  PriorityRankingResult,
  ServerModelConfig,
} from './types/jobs';
import {
  computeKpiStats,
  deduplicateImportedJobs,
  generateJobId,
  pruneRankingForDeletedJobs,
  resolveStoredProfile,
} from './utils/jobLogic';
import { exportJobsToXlsx, parseImportedWorkbook } from './utils/excelEngine';
import {
  ApiRequestError,
  fetchServerHealth,
  fetchServerModelConfig,
  requestJobAnalysis,
  requestPriorityRanking,
} from './services/api';
import {
  loadBackupApiKeys,
  saveBackupApiKeys,
  toEnabledBackupPayloads,
} from './services/backupKeysStorage';

const STORAGE_KEYS = {
  JOBS: 'upwork_fit_engine_jobs_v1',
  PROFILE_V1_LEGACY: 'upwork_fit_engine_profile_v1',
  PROFILE: 'upwork_fit_engine_profile_v2',
  RANKING: 'upwork_fit_engine_ranking_v1',
};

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
  const [activeTab, setActiveTab] = useState<ActiveTab>('spreadsheet');
  const [jobs, setJobs] = useState<JobRow[]>(() =>
    loadFromStorage<JobRow[]>(STORAGE_KEYS.JOBS, INITIAL_SEED_JOBS)
  );
  const [profile, setProfile] = useState<CandidateProfile>(() => {
    try {
      return resolveStoredProfile(
        window.localStorage.getItem(STORAGE_KEYS.PROFILE),
        window.localStorage.getItem(STORAGE_KEYS.PROFILE_V1_LEGACY),
        DEFAULT_PROFILE
      );
    } catch {
      return DEFAULT_PROFILE;
    }
  });
  const [ranking, setRanking] = useState<PriorityRankingResult | null>(() =>
    loadFromStorage<PriorityRankingResult | null>(STORAGE_KEYS.RANKING, INITIAL_SEED_RANKING)
  );
  const [modelConfig, setModelConfig] = useState<ServerModelConfig>(DEFAULT_MODEL_CONFIG);
  const [hasEnvApiKey, setHasEnvApiKey] = useState<boolean>(true);
  const [envKeyMasked, setEnvKeyMasked] = useState<string | undefined>(undefined);
  const [backupKeys, setBackupKeys] = useState<BackupApiKeyItem[]>(() => loadBackupApiKeys());
  const [isBackupKeysOpen, setIsBackupKeysOpen] = useState(false);
  const [keyStatuses, setKeyStatuses] = useState<Record<string, KeySessionStatus>>({});

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [inspectedJobId, setInspectedJobId] = useState<string | null>(null);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);

  const [batchProgress, setBatchProgress] = useState({
    active: false,
    currentIndex: 0,
    total: 0,
    currentTitle: '',
  });
  const cancelBatchRef = useRef(false);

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
        if (failure.code === 'quota') {
          next[failure.id] = 'Quota Hit';
        } else if (failure.code === 'auth') {
          next[failure.id] = 'Invalid Key';
        }
      }
      if (keyUsed) {
        next[keyUsed.id] = 'Last Used';
      }
      return next;
    });

    if (keyUsed?.failedOver) {
      showFailoverNotice(`Switched automatically to ${keyUsed.label} (${keyUsed.masked})`);
    }
  }

  // Keep latest refs for async batch loops
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const backupKeysRef = useRef(backupKeys);
  backupKeysRef.current = backupKeys;

  // Load authoritative .env Gemini model config & server primary key status
  useEffect(() => {
    let cancelled = false;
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
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist backup API keys in dedicated localStorage key
  useEffect(() => {
    saveBackupApiKeys(backupKeys);
  }, [backupKeys]);

  // Persist to localStorage
  useEffect(() => {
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
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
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
    showNotice(`Deleted ${ids.length} selected job${ids.length === 1 ? '' : 's'}.`);
  }

  function handleClearAllJobs() {
    const count = jobsRef.current.length;
    setJobs([]);
    setRanking(null);
    setSelectedIds(new Set());
    setInspectedJobId(null);
    if (count > 0) {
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

    const prevStatus: JobStatus =
      targetJob.status === 'Applied' || targetJob.status === 'Skipped'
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
                status: prevStatus === 'Applied' || prevStatus === 'Skipped' ? prevStatus : 'Analyzed',
                errorMessage: undefined,
              }
            : j
        )
      );
    } catch (err: unknown) {
      if (err instanceof ApiRequestError && err.keyFailures.length > 0) {
        recordKeyOutcome(undefined, err.keyFailures);
      }
      const message = err instanceof Error ? err.message : 'Failed to analyze job.';
      setJobs((prev) =>
        prev.map((j) =>
          j.id === jobId
            ? {
                ...j,
                status: j.analysis ? 'Analyzed' : prevStatus,
                errorMessage: message,
              }
            : j
        )
      );
    }
  }

  async function runBatchAnalysis(jobIds: string[]) {
    if (jobIds.length === 0 || batchProgress.active) return;
    cancelBatchRef.current = false;

    setBatchProgress({
      active: true,
      currentIndex: 0,
      total: jobIds.length,
      currentTitle: '',
    });

    for (let i = 0; i < jobIds.length; i++) {
      if (cancelBatchRef.current) break;
      const id = jobIds[i];
      const currentJob = jobsRef.current.find((j) => j.id === id);
      if (!currentJob) continue;

      setBatchProgress({
        active: true,
        currentIndex: i + 1,
        total: jobIds.length,
        currentTitle: currentJob.title,
      });

      await runSingleAnalysis(id, currentJob);
    }

    setBatchProgress({
      active: false,
      currentIndex: 0,
      total: 0,
      currentTitle: '',
    });
    setSelectedIds(new Set());
  }

  function handleAddJob(payload: NewJobPayload, analyzeImmediately = false) {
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
    if (analyzeImmediately) {
      setInspectedJobId(newJob.id);
      void runSingleAnalysis(newJob.id, newJob);
    }
  }

  async function handleGeneratePriorityRanking() {
    const analyzedJobs = jobsRef.current.filter((j) => Boolean(j.analysis));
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
      setActiveTab('leaderboard');
    } catch (err: unknown) {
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
            onAnalyzeSingle={(id) => void runSingleAnalysis(id)}
            onAnalyzeBatch={(ids) => void runBatchAnalysis(ids)}
            onCancelBatch={() => {
              cancelBatchRef.current = true;
            }}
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
          <ProfileRubricView profile={profile} onSaveProfile={setProfile} />
        )}
      </main>

      <QuickAddModal
        isOpen={isQuickAddOpen}
        onClose={() => setIsQuickAddOpen(false)}
        onAddJob={handleAddJob}
      />

      <BackupApiKeysModal
        isOpen={isBackupKeysOpen}
        onClose={() => setIsBackupKeysOpen(false)}
        hasEnvApiKey={hasEnvApiKey}
        envKeyMasked={envKeyMasked}
        backupKeys={backupKeys}
        onChangeBackupKeys={setBackupKeys}
        keyStatuses={keyStatuses}
      />

      <DeepAnalysisDrawer
        job={inspectedJob}
        selectedModel={modelConfig.analysisModel}
        onClose={() => setInspectedJobId(null)}
        onUpdateJob={handleUpdateJob}
        onAnalyzeJob={(id) => void runSingleAnalysis(id)}
      />
    </div>
  );
}
