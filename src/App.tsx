import { useEffect, useMemo, useRef, useState } from 'react';
import { TopBar, type ActiveTab } from './components/TopBar';
import { KpiStrip } from './components/KpiStrip';
import { SpreadsheetView } from './components/SpreadsheetView';
import { PriorityLeaderboardView } from './components/PriorityLeaderboardView';
import { ProfileRubricView } from './components/ProfileRubricView';
import { QuickAddModal, type NewJobPayload } from './components/QuickAddModal';
import { DeepAnalysisDrawer } from './components/DeepAnalysisDrawer';
import {
  DEFAULT_PROFILE,
  INITIAL_SEED_JOBS,
  INITIAL_SEED_RANKING,
} from './data/defaultProfile';
import type {
  CandidateProfile,
  JobRow,
  JobStatus,
  PriorityRankingResult,
  ServerModelConfig,
} from './types/jobs';
import { computeKpiStats, generateJobId, resolveStoredProfile } from './utils/jobLogic';
import { exportJobsToXlsx, parseImportedWorkbook } from './utils/excelEngine';
import {
  fetchServerModelConfig,
  requestJobAnalysis,
  requestPriorityRanking,
} from './services/api';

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

  // Keep latest refs for async batch loops
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const profileRef = useRef(profile);
  profileRef.current = profile;

  // Load authoritative .env Gemini model config from server
  useEffect(() => {
    let cancelled = false;
    fetchServerModelConfig()
      .then((cfg) => {
        if (!cancelled) setModelConfig(cfg);
      })
      .catch(() => {
        // Retain default display fallback if health check unavailable during boot
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
    setJobs((prev) => prev.filter((j) => j.id !== id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (inspectedJobId === id) {
      setInspectedJobId(null);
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
      const analysis = await requestJobAnalysis({
        job: targetJob,
        profile: profileRef.current,
      });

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
      const result = await requestPriorityRanking({
        jobs: analyzedJobs,
        profile: profileRef.current,
      });
      setRanking(result);
      setActiveTab('leaderboard');
    } catch (err: unknown) {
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
      const importedRows = parseImportedWorkbook(buffer);
      if (importedRows.length === 0) {
        setImportNotice(
          `No valid job rows found in "${file.name}". Include columns like "Job Title" and "Job Description / Requirements".`
        );
        return;
      }
      setJobs((prev) => [...importedRows, ...prev]);
      setImportNotice(
        `Imported ${importedRows.length} job row(s) from "${file.name}". Ready to analyze.`
      );
      setTimeout(() => setImportNotice(null), 5000);
    } catch {
      setImportNotice(`Could not parse "${file.name}". Please upload a valid .xlsx or .csv file.`);
    }
  }

  function handleExportExcel() {
    exportJobsToXlsx(jobs, ranking, 'Jobs.xlsx');
  }

  return (
    <div className="min-h-screen bg-[#090D14] text-slate-100 flex flex-col">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenQuickAdd={() => setIsQuickAddOpen(true)}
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
            onAnalyzeSingle={(id) => void runSingleAnalysis(id)}
            onAnalyzeBatch={(ids) => void runBatchAnalysis(ids)}
            onCancelBatch={() => {
              cancelBatchRef.current = true;
            }}
            batchProgress={batchProgress}
            onImportExcel={(file) => void handleImportExcel(file)}
            onExportExcel={handleExportExcel}
            onGenerateRanking={() => void handleGeneratePriorityRanking()}
            isRankingLoading={isRankingLoading}
            onOpenQuickAdd={() => setIsQuickAddOpen(true)}
            importNotice={importNotice}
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
