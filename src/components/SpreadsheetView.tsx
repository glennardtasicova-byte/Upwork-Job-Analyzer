import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Cloud,
  CloudOff,
  ExternalLink,
  Eye,
  KeyRound,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import type {
  CloudSyncStatus,
  JobRow,
  JobStatus,
  JobVerdict,
  PriorityRankingResult,
  ServerModelConfig,
} from '../types/jobs';
import {
  filterJobs,
  findDuplicateJobByUrl,
  findDuplicateUrlGroups,
  getUnfamiliarToolsList,
  sanitizeExternalUrl,
} from '../utils/jobLogic';
import type { NewJobPayload } from './QuickAddModal';
import {
  DeleteConfirmModal,
  ImportOptionsModal,
  type PendingImportState,
} from './WorkspaceModals';

interface BatchProgress {
  active: boolean;
  currentIndex: number;
  total: number;
  currentTitle: string;
}

interface SpreadsheetViewProps {
  jobs: JobRow[];
  ranking: PriorityRankingResult | null;
  modelConfig: ServerModelConfig;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: (ids: string[]) => void;
  onOpenInspector: (jobId: string) => void;
  onAddInlineJob: (payload: NewJobPayload) => void;
  onUpdateJob: (id: string, patch: Partial<JobRow>) => void;
  onDeleteJob: (id: string) => void;
  onDeleteSelected: (ids: string[]) => void;
  onClearAllJobs: () => void;
  onRemoveDuplicates: () => void;
  onAnalyzeSingle: (jobId: string) => void;
  onAnalyzeBatch: (jobIds: string[]) => void;
  onAnalyzeAllPending: () => void;
  onCancelBatch: () => void;
  batchProgress: BatchProgress;
  onImportExcel: (file: File) => void;
  pendingImport: PendingImportState | null;
  onCancelImport: () => void;
  onConfirmImportAppend: () => void;
  onConfirmImportReplace: () => void;
  onExportExcel: () => void;
  onGenerateRanking: () => void;
  isRankingLoading: boolean;
  onOpenQuickAdd: () => void;
  onOpenBackupKeys: () => void;
  importNotice: string | null;
  failoverNotice: string | null;
  cloudStatus: CloudSyncStatus;
  cloudWorkbookTitle: string;
  cloudSyncMessage: string | null;
  lastSyncedAt: string | null;
  onReloadFromGlennBot: () => void;
}

type FilterTab = 'All' | JobStatus | 'STRONG FIT' | 'SKIP' | 'APPLIED_FUNNEL';

const FILTER_TABS: { id: FilterTab; label: string }[] = [
  { id: 'All', label: 'All' },
  { id: 'Pending', label: 'Pending' },
  { id: 'Analyzed', label: 'Analyzed' },
  { id: 'STRONG FIT', label: 'Strong Fit' },
  { id: 'APPLIED_FUNNEL', label: 'Applied' },
  { id: 'Interviewing', label: 'Interviewing' },
  { id: 'Won', label: 'Won' },
  { id: 'SKIP', label: 'Skip' },
];

function verdictShortLabel(verdict: JobVerdict): { text: string; className: string } {
  switch (verdict) {
    case 'STRONG FIT — APPLY':
      return {
        text: 'STRONG FIT',
        className: 'text-emerald-300 bg-emerald-950/70 border-emerald-800/80',
      };
    case 'BORDERLINE — CONSIDER':
      return {
        text: 'BORDERLINE',
        className: 'text-amber-300 bg-amber-950/70 border-amber-800/80',
      };
    case 'SKIP — DO NOT APPLY':
      return {
        text: 'SKIP',
        className: 'text-rose-300 bg-rose-950/70 border-rose-800/80',
      };
  }
}

function statusClass(status: JobStatus): string {
  switch (status) {
    case 'Pending':
      return 'text-slate-300 bg-slate-800/80 border-slate-700';
    case 'Analyzing...':
      return 'text-cyan-300 bg-cyan-950/70 border-cyan-800/80';
    case 'Analyzed':
      return 'text-emerald-300 bg-emerald-950/60 border-emerald-800/70';
    case 'Applied':
      return 'text-cyan-200 bg-cyan-900/50 border-cyan-700/80';
    case 'Viewed':
      return 'text-indigo-200 bg-indigo-950/70 border-indigo-700/80';
    case 'Interviewing':
      return 'text-amber-200 bg-amber-950/70 border-amber-600/80';
    case 'Won':
      return 'text-emerald-100 bg-emerald-800/70 border-emerald-500/80';
    case 'Skipped':
      return 'text-rose-300 bg-rose-950/60 border-rose-800/70';
    case 'Ghosted':
      return 'text-slate-400 bg-slate-900/90 border-slate-700/80';
  }
}

export function SpreadsheetView({
  jobs,
  ranking,
  modelConfig,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onOpenInspector,
  onAddInlineJob,
  onUpdateJob,
  onDeleteJob,
  onDeleteSelected,
  onClearAllJobs,
  onRemoveDuplicates,
  onAnalyzeSingle,
  onAnalyzeBatch,
  onAnalyzeAllPending,
  onCancelBatch,
  batchProgress,
  onImportExcel,
  pendingImport,
  onCancelImport,
  onConfirmImportAppend,
  onConfirmImportReplace,
  onExportExcel,
  onGenerateRanking,
  isRankingLoading,
  onOpenQuickAdd,
  onOpenBackupKeys,
  importNotice,
  failoverNotice,
  cloudStatus,
  cloudWorkbookTitle,
  cloudSyncMessage,
  lastSyncedAt,
  onReloadFromGlennBot,
}: SpreadsheetViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<FilterTab>('All');
  const [showInlineComposer, setShowInlineComposer] = useState(false);
  const [deleteConfirmMode, setDeleteConfirmMode] = useState<'selected' | 'all' | null>(null);

  // Inline row composer fields
  const [inlineTitle, setInlineTitle] = useState('');
  const [inlineDesc, setInlineDesc] = useState('');
  const [inlineUrl, setInlineUrl] = useState('');
  const [inlineBudget, setInlineBudget] = useState('');
  const [inlineClientNotes, setInlineClientNotes] = useState('');
  const [inlineError, setInlineError] = useState<string | null>(null);

  const visibleJobs = filterJobs(jobs, searchQuery, statusFilter);
  const visibleIds = visibleJobs.map((j) => j.id);
  const allVisibleSelected =
    visibleJobs.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  const pendingJobs = jobs.filter((j) => j.status === 'Pending');
  const failedJobs = jobs.filter((j) => Boolean(j.errorMessage));
  const analyzedJobsCount = jobs.filter(
    (j) => Boolean(j.analysis) && j.status !== 'Pending' && j.status !== 'Analyzing...'
  ).length;

  const duplicateInfo = useMemo(() => findDuplicateUrlGroups(jobs), [jobs]);
  const inlineDuplicateJob = useMemo(
    () => findDuplicateJobByUrl(jobs, inlineUrl),
    [jobs, inlineUrl]
  );

  const rankByJobId = new Map(
    (ranking?.rankedJobs ?? []).map((item) => [item.jobId, item])
  );

  function handleSaveInlineRow() {
    if (inlineDuplicateJob) {
      setInlineError(
        `Duplicate Job URL blocked — already exists as "${inlineDuplicateJob.title}".`
      );
      return;
    }
    if (!inlineTitle.trim() || !inlineDesc.trim()) {
      setInlineError('Enter both Job Title and Job Description / Requirements.');
      return;
    }
    if (inlineUrl.trim() && !sanitizeExternalUrl(inlineUrl.trim())) {
      setInlineError('Invalid URL format. Use https://www.upwork.com/...');
      return;
    }
    setInlineError(null);
    onAddInlineJob({
      title: inlineTitle.trim(),
      description: inlineDesc.trim(),
      url: inlineUrl.trim() ? sanitizeExternalUrl(inlineUrl.trim()) || '' : '',
      budget: inlineBudget.trim(),
      clientNotes: inlineClientNotes.trim(),
    });
    setInlineTitle('');
    setInlineDesc('');
    setInlineUrl('');
    setInlineBudget('');
    setInlineClientNotes('');
    setShowInlineComposer(false);
  }

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-5 space-y-4">
      {/* Structured Two-Row Executive Workspace Toolbar */}
      <div className="space-y-3 pb-4 border-b border-slate-800/80">
        {/* Row 1: Engine Selector + GlennBot Cloud Sync + Excel I/O + AI Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-base font-semibold text-slate-100 whitespace-nowrap">
              Jobs.xlsx Workspace
            </h1>
            <div
              data-testid="env-model-display"
              className="inline-flex items-center gap-2 text-xs text-slate-400"
              title={`Controlled by GEMINI_MODEL in .env (${modelConfig.thinkingLabel})`}
            >
              <span aria-hidden="true">·</span>
              <span>Model (.env):</span>
              <span className="font-mono font-medium text-emerald-300">
                {modelConfig.analysisModel}
              </span>
              <span aria-hidden="true" className="hidden xl:inline">·</span>
              <span className="hidden xl:inline text-slate-500">{modelConfig.thinkingLabel}</span>
            </div>

            {/* GlennBot Cloud 2-Way Sync Status Badge + 1-Click Reload */}
            <div className="inline-flex items-center gap-1.5">
              <span
                data-testid="glennbot-sync-badge"
                title={
                  cloudSyncMessage ||
                  (lastSyncedAt
                    ? `Last synced with GlennBot Automations at ${new Date(lastSyncedAt).toLocaleTimeString()}`
                    : 'GlennBot Automations 2-way spreadsheet sync')
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono border rounded-md whitespace-nowrap ${
                  cloudStatus === 'synced'
                    ? 'text-emerald-300 bg-emerald-950/60 border-emerald-800/70'
                    : cloudStatus === 'syncing' || cloudStatus === 'loading'
                      ? 'text-cyan-300 bg-cyan-950/60 border-cyan-800/70'
                      : cloudStatus === 'error'
                        ? 'text-rose-300 bg-rose-950/60 border-rose-800/70'
                        : 'text-slate-400 bg-slate-900/80 border-slate-800'
                }`}
              >
                {cloudStatus === 'syncing' || cloudStatus === 'loading' ? (
                  <Loader2 className="w-3 h-3 animate-spin text-cyan-400" aria-hidden="true" />
                ) : cloudStatus === 'synced' ? (
                  <Cloud className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                ) : (
                  <CloudOff className="w-3 h-3 text-slate-400" aria-hidden="true" />
                )}
                <span>
                  {cloudStatus === 'synced'
                    ? `GlennBot Cloud: ${cloudWorkbookTitle} · Synced`
                    : cloudStatus === 'loading'
                      ? `GlennBot Cloud: Loading ${cloudWorkbookTitle}...`
                      : cloudStatus === 'syncing'
                        ? `GlennBot Cloud: ${cloudWorkbookTitle} · Syncing...`
                        : cloudStatus === 'error'
                          ? 'GlennBot Cloud: Sync Error'
                          : 'GlennBot Cloud: Offline Cache'}
                </span>
              </span>

              <button
                type="button"
                disabled={cloudStatus === 'loading' || cloudStatus === 'syncing' || batchProgress.active}
                onClick={onReloadFromGlennBot}
                title="Pull latest Jobs.xlsx rows from GlennBot Automations / Google Drive"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:text-white bg-[#0F1520] hover:bg-slate-800 disabled:opacity-45 border border-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3 h-3 text-emerald-400 ${
                    cloudStatus === 'loading' || cloudStatus === 'syncing' ? 'animate-spin' : ''
                  }`}
                  aria-hidden="true"
                />
                <span>Reload from GlennBot</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              aria-label="Import Excel file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onImportExcel(file);
                  e.target.value = '';
                }
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#0F1520] hover:bg-slate-800 border border-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowUpFromLine className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span>Import .xlsx</span>
            </button>

            <button
              type="button"
              onClick={onExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#0F1520] hover:bg-slate-800 border border-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowDownToLine className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span>Export Jobs.xlsx</span>
            </button>

            {duplicateInfo.redundantCount > 0 && (
              <button
                type="button"
                disabled={batchProgress.active}
                onClick={onRemoveDuplicates}
                data-testid="remove-duplicates-btn"
                title="Remove redundant duplicate URL rows while keeping the analyzed / most recent copy"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-200 bg-amber-950/70 hover:bg-amber-900/80 disabled:opacity-50 border border-amber-500/60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                <span>Remove Duplicates ({duplicateInfo.redundantCount})</span>
              </button>
            )}

            {selectedIds.size > 0 ? (
              <>
                <button
                  type="button"
                  disabled={batchProgress.active}
                  onClick={() => setDeleteConfirmMode('selected')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-200 bg-rose-950/70 hover:bg-rose-900/80 disabled:opacity-50 border border-rose-500/50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
                  <span>Delete Selected ({selectedIds.size})</span>
                </button>
                <button
                  type="button"
                  disabled={batchProgress.active}
                  onClick={() => onAnalyzeBatch(Array.from(selectedIds))}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Analyze Selected ({selectedIds.size})</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={batchProgress.active || pendingJobs.length === 0}
                onClick={onAnalyzeAllPending}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Analyze All Pending ({pendingJobs.length})</span>
              </button>
            )}

            <button
              type="button"
              disabled={isRankingLoading || analyzedJobsCount === 0}
              onClick={onGenerateRanking}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 disabled:opacity-45 border border-emerald-500/40 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isRankingLoading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" aria-hidden="true" />
                  <span>Ranking...</span>
                </>
              ) : (
                <>
                  <Trophy className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  <span>Generate Final Priority Ranking</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Row 2: Search + Segmented Status Filter + Inline Row Button */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[240px] flex-1 sm:flex-initial">
              <Search
                className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search Upwork jobs"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter jobs, stack, client..."
                className="w-full sm:w-72 pl-9 pr-3 py-2 text-xs text-slate-100 bg-[#0F1520] border border-slate-700/80 rounded-md placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div
              role="group"
              aria-label="Filter jobs by status"
              className="flex items-center p-0.5 bg-[#0F1520] border border-slate-800 rounded-md overflow-x-auto max-w-full"
            >
              {FILTER_TABS.map((tab) => {
                const active = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-slate-800 text-slate-100'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {jobs.length > 0 && (
              <button
                type="button"
                disabled={batchProgress.active}
                onClick={() => setDeleteConfirmMode('all')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-400 hover:text-rose-300 bg-transparent hover:bg-rose-950/40 disabled:opacity-40 border border-slate-800 hover:border-rose-800/70 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear All</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowInlineComposer((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#0F1520] hover:bg-slate-800 border border-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span>Inline Row</span>
            </button>
          </div>
        </div>
      </div>

      {/* Import notification */}
      {importNotice && (
        <div
          role="status"
          className="px-4 py-2.5 text-xs text-emerald-200 bg-emerald-950/60 border border-emerald-800/70 rounded-md"
        >
          {importNotice}
        </div>
      )}

      {/* Automatic API key failover notice */}
      {failoverNotice && (
        <div
          role="status"
          className="px-4 py-2.5 text-xs text-cyan-200 bg-cyan-950/60 border border-cyan-800/70 rounded-md flex items-center gap-2"
        >
          <KeyRound className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
          <span>{failoverNotice}</span>
        </div>
      )}

      {/* Sequential Batch Progress Bar */}
      {batchProgress.active && (
        <div
          role="status"
          className="p-4 bg-[#0F1520] border border-cyan-800/70 rounded-lg space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-cyan-200 font-medium">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400" aria-hidden="true" />
              <span>
                Analyzing job {batchProgress.currentIndex} of {batchProgress.total} with{' '}
                <span className="font-mono">{modelConfig.analysisModel}</span>:
              </span>
              <span className="text-slate-100 truncate max-w-md">{batchProgress.currentTitle}</span>
            </div>
            <button
              type="button"
              onClick={onCancelBatch}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-200 bg-rose-950/70 hover:bg-rose-900 border border-rose-800/80 rounded cursor-pointer"
            >
              <Square className="w-3 h-3" aria-hidden="true" />
              <span>Stop Queue</span>
            </button>
          </div>
          <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-cyan-400 transition-all duration-300"
              style={{
                width: `${Math.max(
                  6,
                  Math.round((batchProgress.currentIndex / Math.max(1, batchProgress.total)) * 100)
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Retry failed rows bar with 1-click Add Backup API Key shortcut */}
      {!batchProgress.active && failedJobs.length > 0 && (
        <div
          role="alert"
          className="px-4 py-3 bg-rose-950/40 border border-rose-800/70 rounded-lg flex flex-wrap items-center justify-between gap-3"
        >
          <div className="text-xs text-rose-200 flex-1 min-w-[220px]">
            <span className="font-semibold">{failedJobs.length} job(s) failed analysis:</span>{' '}
            {failedJobs[0].errorMessage}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenBackupKeys}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add Backup API Key</span>
            </button>
            <button
              type="button"
              onClick={() => onAnalyzeBatch(failedJobs.map((j) => j.id))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-100 bg-rose-900/70 hover:bg-rose-800 rounded-md cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retry Failed ({failedJobs.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* Inline Row-by-Row Spreadsheet Composer */}
      {showInlineComposer && (
        <div className="p-4 bg-[#0F1520] border border-emerald-700/60 rounded-lg space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-300">
              Add Row Directly to Jobs.xlsx
            </span>
            <button
              type="button"
              onClick={() => {
                setShowInlineComposer(false);
                setInlineError(null);
              }}
              aria-label="Close inline row composer"
              className="text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {inlineError && <div className="text-xs text-rose-300">{inlineError}</div>}
          {inlineDuplicateJob && (
            <div
              role="alert"
              data-testid="inline-duplicate-banner"
              className="px-3 py-2 bg-amber-950/50 border border-amber-600/70 rounded-md flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                <span>
                  <span className="font-semibold text-amber-300">Duplicate URL Detected</span> —
                  Already in workspace: &ldquo;{inlineDuplicateJob.title}&rdquo; (Status:{' '}
                  {inlineDuplicateJob.status}, Score:{' '}
                  {inlineDuplicateJob.analysis
                    ? `${inlineDuplicateJob.analysis.overallScore}/100`
                    : 'Unscored'}
                  ).
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const existingId = inlineDuplicateJob.id;
                  setShowInlineComposer(false);
                  setInlineError(null);
                  onOpenInspector(existingId);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded transition-colors cursor-pointer"
              >
                <Eye className="w-3 h-3" aria-hidden="true" />
                <span>View Existing Audit</span>
              </button>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <input
              type="text"
              aria-label="Inline Job Title"
              value={inlineTitle}
              onChange={(e) => setInlineTitle(e.target.value)}
              placeholder="Job Title *"
              className="md:col-span-3 px-2.5 py-2 text-xs text-slate-100 bg-[#090D14] border border-slate-700 rounded focus:outline-none focus:border-emerald-400"
            />
            <input
              type="url"
              aria-label="Inline Job URL"
              value={inlineUrl}
              onChange={(e) => {
                setInlineUrl(e.target.value);
                if (inlineError) setInlineError(null);
              }}
              aria-invalid={Boolean(inlineDuplicateJob)}
              placeholder="Job URL (https://www.upwork.com/...)"
              className={`md:col-span-3 px-2.5 py-2 text-xs font-mono text-slate-100 bg-[#090D14] border rounded focus:outline-none ${
                inlineDuplicateJob
                  ? 'border-amber-500/80 focus:border-amber-400'
                  : 'border-slate-700 focus:border-emerald-400'
              }`}
            />
            <input
              type="text"
              aria-label="Inline Budget or Rate"
              value={inlineBudget}
              onChange={(e) => setInlineBudget(e.target.value)}
              placeholder="Budget / Rate (optional)"
              className="md:col-span-2 px-2.5 py-2 text-xs text-slate-100 bg-[#090D14] border border-slate-700 rounded focus:outline-none focus:border-emerald-400"
            />
            <input
              type="text"
              aria-label="Inline Client Notes"
              value={inlineClientNotes}
              onChange={(e) => setInlineClientNotes(e.target.value)}
              placeholder="Client Notes (Verified, proposals...)"
              className="md:col-span-4 px-2.5 py-2 text-xs text-slate-100 bg-[#090D14] border border-slate-700 rounded focus:outline-none focus:border-emerald-400"
            />
            <textarea
              rows={3}
              aria-label="Inline Job Description"
              value={inlineDesc}
              onChange={(e) => setInlineDesc(e.target.value)}
              placeholder="Paste full Job Description / Requirements here *"
              className="md:col-span-10 px-2.5 py-2 text-xs text-slate-100 bg-[#090D14] border border-slate-700 rounded focus:outline-none focus:border-emerald-400"
            />
            <div className="md:col-span-2 flex flex-col justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(inlineDuplicateJob)}
                onClick={handleSaveInlineRow}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-40 disabled:cursor-not-allowed rounded cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Save Row</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spreadsheet Grid Table (Jobs.xlsx) */}
      <div className="bg-[#0F1520] border border-slate-800/90 rounded-lg overflow-hidden">
        {cloudStatus === 'loading' && jobs.length === 0 ? (
          <div
            role="status"
            data-testid="cloud-loading-skeleton"
            className="py-14 px-6 space-y-4"
          >
            <div className="flex items-center justify-center gap-2.5 text-sm font-medium text-cyan-200">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400" aria-hidden="true" />
              <span>Loading {cloudWorkbookTitle} from GlennBot Automations...</span>
            </div>
            <div className="max-w-3xl mx-auto space-y-2.5">
              <div className="h-10 bg-slate-800/60 rounded animate-pulse" />
              <div className="h-10 bg-slate-800/45 rounded animate-pulse" />
              <div className="h-10 bg-slate-800/30 rounded animate-pulse" />
            </div>
          </div>
        ) : visibleJobs.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-3">
            <p className="text-sm font-medium text-slate-200">
              {jobs.length === 0
                ? 'Your Jobs.xlsx workspace is empty.'
                : 'No jobs match your current search or filter.'}
            </p>
            <p className="text-xs text-slate-400">
              {jobs.length === 0
                ? cloudStatus === 'offline'
                  ? 'Add GLENNBOT_API_KEY on the server for automatic cloud sync, or paste an Upwork job / import .xlsx to begin.'
                  : 'Paste an Upwork job posting, import an .xlsx spreadsheet, or add rows directly in GlennBot Files Vault.'
                : 'Clear the filter or paste a new Upwork job posting.'}
            </p>
            <div className="pt-1 flex items-center justify-center gap-2.5">
              {jobs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('All');
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md cursor-pointer"
                >
                  Clear Filters
                </button>
              )}
              <button
                type="button"
                onClick={onOpenQuickAdd}
                className="px-3.5 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md cursor-pointer"
              >
                Quick Add Job
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[1080px]">
              <thead>
                <tr className="bg-[#0B1019] border-b border-slate-800 text-[11px] font-semibold text-slate-400">
                  <th className="py-3 pl-4 pr-2 w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all visible jobs"
                      checked={allVisibleSelected}
                      onChange={() => onToggleSelectAll(visibleIds)}
                      className="obsidian-checkbox cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-2 w-10 text-right font-mono">#</th>
                  <th className="py-3 px-3 min-w-[300px]">Job Title &amp; Requirements</th>
                  <th className="py-3 px-3 w-[190px]">Budget &amp; Client Notes</th>
                  <th className="py-3 px-3 w-[135px]">Verdict</th>
                  <th className="py-3 px-3 w-[84px] text-right">Overall</th>
                  <th className="py-3 px-3 w-[170px] text-right">Tech / Win / ROI / Scope</th>
                  <th className="py-3 px-3 w-[124px]">Status</th>
                  <th className="py-3 pl-3 pr-4 w-[140px] text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-xs">
                {visibleJobs.map((job, idx) => {
                  const isSelected = selectedIds.has(job.id);
                  const safeUrl = sanitizeExternalUrl(job.url);
                  const analysis = job.analysis;
                  const rankInfo = rankByJobId.get(job.id);
                  const isAnalyzing = job.status === 'Analyzing...';
                  const unfamiliarTools = getUnfamiliarToolsList(analysis);
                  const isDuplicateUrl = duplicateInfo.duplicateRowIds.has(job.id);
                  const visibleNewTools = unfamiliarTools.allNewTools.slice(0, 3);
                  const remainingNewCount =
                    unfamiliarTools.allNewTools.length - visibleNewTools.length;

                  return (
                    <tr
                      key={job.id}
                      className={`group transition-colors ${
                        isSelected
                          ? 'bg-emerald-950/20'
                          : isDuplicateUrl
                            ? 'bg-amber-950/15 hover:bg-amber-950/25'
                            : 'hover:bg-slate-800/35'
                      }`}
                    >
                      <td className="py-3 pl-4 pr-2 align-top">
                        <input
                          type="checkbox"
                          aria-label={`Select ${job.title}`}
                          checked={isSelected}
                          onChange={() => onToggleSelect(job.id)}
                          className="obsidian-checkbox mt-0.5 cursor-pointer"
                        />
                      </td>

                      <td className="py-3 px-2 align-top text-right font-mono tabular-nums text-slate-500">
                        {rankInfo ? (
                          <span
                            title={rankInfo.tier}
                            className="text-emerald-400 font-semibold"
                          >
                            #{rankInfo.rank}
                          </span>
                        ) : (
                          idx + 1
                        )}
                      </td>

                      <td className="py-3 px-3 align-top max-w-[380px]">
                        <div className="space-y-1">
                          <div className="flex items-start gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenInspector(job.id)}
                              className="text-left text-sm font-medium text-slate-100 hover:text-emerald-300 transition-colors leading-snug cursor-pointer"
                            >
                              {job.title}
                            </button>
                            {safeUrl && (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Open Upwork link for ${job.title}`}
                                className="mt-0.5 text-slate-500 hover:text-cyan-400 shrink-0 transition-colors"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                          <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                            {job.description}
                          </p>
                          {(isDuplicateUrl || unfamiliarTools.allNewTools.length > 0) && (
                            <div className="pt-0.5 flex flex-wrap items-center gap-1.5">
                              {isDuplicateUrl && (
                                <span
                                  data-testid="duplicate-url-badge"
                                  title="Another row in your workspace shares this canonical Job URL"
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-amber-200 bg-amber-950/70 border border-amber-600/70 rounded"
                                >
                                  <AlertTriangle className="w-2.5 h-2.5 text-amber-400 shrink-0" aria-hidden="true" />
                                  <span>Duplicate URL</span>
                                </span>
                              )}
                              {unfamiliarTools.allNewTools.length > 0 && (
                                <span
                                  title={`Unfamiliar tools: ${unfamiliarTools.allNewTools.join(', ')}`}
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono border rounded ${
                                    unfamiliarTools.steepTools.length > 0
                                      ? 'text-rose-200 bg-rose-950/55 border-rose-800/70'
                                      : 'text-amber-200 bg-amber-950/55 border-amber-800/70'
                                  }`}
                                >
                                  New Tools: {visibleNewTools.join(', ')}
                                  {remainingNewCount > 0 ? ` +${remainingNewCount}` : ''}
                                </span>
                              )}
                            </div>
                          )}
                          {job.errorMessage && (
                            <p className="text-[11px] text-rose-400">{job.errorMessage}</p>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 align-top">
                        <div className="space-y-1">
                          <div className="font-mono text-xs text-slate-200">
                            {job.budget || '—'}
                          </div>
                          {job.clientNotes && (
                            <div className="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                              {job.clientNotes}
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 align-top">
                        {analysis ? (
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-mono font-semibold border rounded whitespace-nowrap ${
                              verdictShortLabel(analysis.verdict).className
                            }`}
                          >
                            {verdictShortLabel(analysis.verdict).text}
                          </span>
                        ) : (
                          <span className="text-slate-500 font-mono text-[11px]">Unscored</span>
                        )}
                      </td>

                      <td className="py-3 px-3 align-top text-right font-mono tabular-nums">
                        {analysis ? (
                          <span
                            className={`text-sm font-bold ${
                              analysis.overallScore >= 80
                                ? 'text-emerald-400'
                                : analysis.overallScore >= 55
                                  ? 'text-amber-400'
                                  : 'text-rose-400'
                            }`}
                          >
                            {analysis.overallScore}
                          </span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 align-top text-right font-mono tabular-nums text-[11px]">
                        {analysis ? (
                          <div className="space-y-1">
                            <div className="inline-flex items-center gap-1.5 text-slate-300">
                              <span title="Technical Fit">{analysis.subScores.technicalFit}</span>
                              <span className="text-slate-600">/</span>
                              <span title="Win Probability">{analysis.subScores.winProbability}</span>
                              <span className="text-slate-600">/</span>
                              <span title="Connects ROI">{analysis.subScores.connectsROI}</span>
                              <span className="text-slate-600">/</span>
                              <span title="Scope Clarity">{analysis.subScores.scopeClarity}</span>
                            </div>
                            {typeof analysis.familiarityScore === 'number' && (
                              <div
                                title="Stack Familiarity Score"
                                className={`text-[10px] font-mono tabular-nums ${
                                  analysis.familiarityScore >= 75
                                    ? 'text-emerald-400'
                                    : analysis.familiarityScore >= 50
                                      ? 'text-amber-300'
                                      : 'text-rose-400'
                                }`}
                              >
                                Fam {analysis.familiarityScore}%
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-600">— / — / — / —</span>
                        )}
                      </td>

                      <td className="py-3 px-3 align-top">
                        {isAnalyzing ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium border rounded text-cyan-300 bg-cyan-950/70 border-cyan-800/80 whitespace-nowrap">
                            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                            <span>Analyzing...</span>
                          </span>
                        ) : (
                          <select
                            aria-label={`Status for ${job.title}`}
                            value={job.status}
                            onChange={(e) =>
                              onUpdateJob(job.id, { status: e.target.value as JobStatus })
                            }
                            className={`px-2 py-1 text-[11px] font-medium border rounded focus:outline-none cursor-pointer ${statusClass(
                              job.status
                            )}`}
                          >
                            <option value="Pending" className="bg-[#0F1520] text-slate-200">
                              Pending
                            </option>
                            <option value="Analyzed" className="bg-[#0F1520] text-emerald-300">
                              Analyzed
                            </option>
                            <option value="Applied" className="bg-[#0F1520] text-cyan-200">
                              Applied
                            </option>
                            <option value="Viewed" className="bg-[#0F1520] text-indigo-200">
                              Viewed
                            </option>
                            <option value="Interviewing" className="bg-[#0F1520] text-amber-200">
                              Interviewing
                            </option>
                            <option value="Won" className="bg-[#0F1520] text-emerald-200">
                              Won
                            </option>
                            <option value="Skipped" className="bg-[#0F1520] text-rose-300">
                              Skipped
                            </option>
                            <option value="Ghosted" className="bg-[#0F1520] text-slate-400">
                              Ghosted
                            </option>
                          </select>
                        )}
                      </td>

                      <td className="py-3 pl-3 pr-4 align-top text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            disabled={isAnalyzing || batchProgress.active}
                            onClick={() => onAnalyzeSingle(job.id)}
                            aria-label={
                              job.errorMessage
                                ? `Retry analysis for ${job.title}`
                                : analysis
                                  ? `Re-analyze ${job.title}`
                                  : `Analyze ${job.title}`
                            }
                            title={
                              job.errorMessage
                                ? 'Retry analysis'
                                : analysis
                                  ? 'Re-analyze with Gemini'
                                  : 'Analyze with Gemini'
                            }
                            className="p-1.5 text-slate-400 hover:text-emerald-300 hover:bg-slate-800 rounded transition-colors disabled:opacity-40 cursor-pointer"
                          >
                            {analysis || job.errorMessage ? (
                              <RefreshCw className="w-3.5 h-3.5" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => onOpenInspector(job.id)}
                            aria-label={`Inspect deep audit for ${job.title}`}
                            title="Inspect Deep Audit"
                            className="p-1.5 text-slate-400 hover:text-cyan-300 hover:bg-slate-800 rounded transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => onDeleteJob(job.id)}
                            aria-label={`Delete ${job.title}`}
                            title="Remove row"
                            className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-slate-800 rounded transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Subtle footer helper */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 px-1">
        <span>
          Showing <span className="font-mono tabular-nums text-slate-300">{visibleJobs.length}</span>{' '}
          of <span className="font-mono tabular-nums text-slate-300">{jobs.length}</span> job rows ·
          Click any job title to open the Deep Analysis Inspector Drawer.
        </span>
        <span>Auto-saved locally in browser storage</span>
      </div>

      <DeleteConfirmModal
        mode={deleteConfirmMode}
        count={deleteConfirmMode === 'all' ? jobs.length : selectedIds.size}
        onCancel={() => setDeleteConfirmMode(null)}
        onConfirm={() => {
          if (deleteConfirmMode === 'all') {
            onClearAllJobs();
          } else if (deleteConfirmMode === 'selected') {
            onDeleteSelected(Array.from(selectedIds));
          }
          setDeleteConfirmMode(null);
        }}
      />

      <ImportOptionsModal
        pendingImport={pendingImport}
        existingJobCount={jobs.length}
        onCancel={onCancelImport}
        onConfirmAppend={onConfirmImportAppend}
        onConfirmReplace={onConfirmImportReplace}
      />
    </div>
  );
}
