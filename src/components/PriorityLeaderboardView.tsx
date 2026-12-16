import { useState } from 'react';
import {
  ArrowDownToLine,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  KeyRound,
  Loader2,
  Trophy,
} from 'lucide-react';
import type {
  JobRow,
  JobStatus,
  PriorityRankingResult,
  PriorityTier,
  ServerModelConfig,
} from '../types/jobs';
import {
  getUnfamiliarToolsList,
  isSubmittedFunnelStatus,
  sanitizeExternalUrl,
} from '../utils/jobLogic';

interface PriorityLeaderboardViewProps {
  jobs: JobRow[];
  ranking: PriorityRankingResult | null;
  modelConfig: ServerModelConfig;
  onGenerateRanking: () => void;
  isRankingLoading: boolean;
  rankingError: string | null;
  onOpenInspector: (jobId: string) => void;
  onUpdateJobStatus: (jobId: string, status: JobStatus) => void;
  onExportExcel: () => void;
  onOpenBackupKeys: () => void;
  failoverNotice: string | null;
}

function tierBadgeStyle(tier: PriorityTier): string {
  switch (tier) {
    case 'P1 — APPLY FIRST (Must Bid)':
      return 'text-emerald-300 bg-emerald-950/80 border-emerald-700/80';
    case 'P2 — STRONG BACKUP':
      return 'text-cyan-300 bg-cyan-950/70 border-cyan-700/80';
    case 'P3 — OPTIONAL (Only if Extra Connects)':
      return 'text-amber-300 bg-amber-950/70 border-amber-700/80';
    case 'DO NOT APPLY (Save Connects)':
      return 'text-rose-300 bg-rose-950/70 border-rose-800/80';
  }
}

export function PriorityLeaderboardView({
  jobs,
  ranking,
  modelConfig,
  onGenerateRanking,
  isRankingLoading,
  rankingError,
  onOpenInspector,
  onUpdateJobStatus,
  onExportExcel,
  onOpenBackupKeys,
  failoverNotice,
}: PriorityLeaderboardViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const analyzedJobs = jobs.filter((j) => Boolean(j.analysis));
  const jobMap = new Map(jobs.map((j) => [j.id, j]));
  const rankedItems = (ranking?.rankedJobs ?? []).filter((item) => jobMap.has(item.jobId));
  const rankedIds = new Set(rankedItems.map((i) => i.jobId));
  const unrankedAnalyzedCount = analyzedJobs.filter((j) => !rankedIds.has(j.id)).length;

  async function handleCopyProposal(jobId: string, text: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback
    }
    setCopiedId(jobId);
    setTimeout(() => setCopiedId((prev) => (prev === jobId ? null : prev)), 2000);
  }

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">
            Final Cross-Job Priority Leaderboard
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Second-pass Max-Thinking head-to-head comparison ranking which Upwork jobs deserve your
            Connects first.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="inline-flex items-center gap-1.5 text-xs text-slate-400 mr-1">
            <span>Model (.env):</span>
            <span className="font-mono font-medium text-emerald-300">
              {modelConfig.rankingModel}
            </span>
          </div>

          <button
            type="button"
            onClick={onExportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0F1520] hover:bg-slate-800 border border-slate-700/80 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <ArrowDownToLine className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            <span>Export Jobs.xlsx</span>
          </button>

          <button
            type="button"
            disabled={isRankingLoading || analyzedJobs.length === 0}
            onClick={onGenerateRanking}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            {isRankingLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Comparing {analyzedJobs.length} Jobs...</span>
              </>
            ) : (
              <>
                <Trophy className="w-4 h-4" aria-hidden="true" />
                <span>
                  {ranking ? 'Re-Run Final Priority Ranking' : 'Generate Final Priority Ranking'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>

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

      {/* Error State with 1-click Add Backup API Key shortcut */}
      {rankingError && (
        <div
          role="alert"
          className="p-4 bg-rose-950/50 border border-rose-800/80 rounded-lg text-xs text-rose-200 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex-1 min-w-[220px]">
            <span className="font-semibold">Priority Ranking Failed:</span> {rankingError}
          </div>
          <button
            type="button"
            onClick={onOpenBackupKeys}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors cursor-pointer shrink-0"
          >
            <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add Backup API Key</span>
          </button>
        </div>
      )}

      {/* Stale ranking notice if new jobs were analyzed */}
      {ranking && unrankedAnalyzedCount > 0 && (
        <div className="px-4 py-3 bg-amber-950/40 border border-amber-800/70 rounded-lg flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-amber-200">
            <span className="font-mono font-semibold">{unrankedAnalyzedCount}</span> newly analyzed
            job(s) are not yet included in this leaderboard. Re-run to compare all{' '}
            <span className="font-mono">{analyzedJobs.length}</span> analyzed jobs head-to-head.
          </span>
          <button
            type="button"
            disabled={isRankingLoading}
            onClick={onGenerateRanking}
            className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-md cursor-pointer"
          >
            Update Ranking Now
          </button>
        </div>
      )}

      {/* Empty / Ready State */}
      {!ranking || rankedItems.length === 0 ? (
        <div className="p-10 bg-[#0F1520] border border-slate-800 rounded-lg text-center space-y-3">
          <h2 className="text-base font-semibold text-slate-100">
            {analyzedJobs.length === 0
              ? 'Analyze jobs in Jobs.xlsx first'
              : `${analyzedJobs.length} analyzed job(s) ready for Head-to-Head Ranking`}
          </h2>
          <p className="text-xs text-slate-400 max-w-lg mx-auto leading-relaxed">
            The Final Priority Ranker sends all analyzed jobs together into a second Max-Thinking
            executive pass to assign P1–P3 / Do Not Apply tiers, explain why #1 outranks #2, and
            build today&apos;s Connects Allocation Plan.
          </p>
          {analyzedJobs.length > 0 && (
            <button
              type="button"
              disabled={isRankingLoading}
              onClick={onGenerateRanking}
              className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md cursor-pointer"
            >
              <Trophy className="w-4 h-4" aria-hidden="true" />
              <span>Generate Final Priority Ranking</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Connects Allocation Plan Banner */}
          <section
            aria-label="Connects allocation plan"
            className="bg-[#0F1520] border border-slate-800 rounded-lg p-5 grid grid-cols-1 lg:grid-cols-12 gap-6"
          >
            <div className="lg:col-span-3 lg:border-r lg:border-slate-800/80 lg:pr-5 flex flex-col justify-center">
              <div className="text-xs font-medium text-slate-400">
                Recommended Connects Allocation
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="font-mono text-3xl font-bold tabular-nums text-emerald-400">
                  {ranking.connectsAllocationPlan.recommendedApplyCount}
                </span>
                <span className="font-mono text-sm text-slate-400">
                  of {rankedItems.length} jobs worth bidding today
                </span>
              </div>
              <div className="mt-2 text-[11px] text-slate-500 font-mono">
                Model: {ranking.modelUsed}
              </div>
            </div>

            <div className="lg:col-span-9 space-y-2.5">
              <div>
                <div className="text-xs font-semibold text-slate-200">Connects Strategy</div>
                <p className="text-sm text-slate-200 leading-relaxed mt-0.5">
                  {ranking.connectsAllocationPlan.estimatedConnectsStrategy}
                </p>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                {ranking.connectsAllocationPlan.executiveOverview}
              </p>
            </div>
          </section>

          {/* Ranked Job Cards (#1 to #N) */}
          <div className="space-y-4">
            {rankedItems.map((item) => {
              const job = jobMap.get(item.jobId)!;
              const analysis = job.analysis;
              const safeUrl = sanitizeExternalUrl(job.url);
              const isSubmitted = isSubmittedFunnelStatus(job.status);
              const isSkipped = job.status === 'Skipped';
              const isGhosted = job.status === 'Ghosted';
              const unfamiliarTools = getUnfamiliarToolsList(analysis);

              return (
                <article
                  key={item.jobId}
                  data-testid={`ranked-card-${item.rank}`}
                  className="bg-[#0F1520] border border-slate-800/90 rounded-lg overflow-hidden"
                >
                  <div className="p-5 space-y-4">
                    {/* Top Header Row */}
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                      <div className="flex items-start gap-4 min-w-0">
                        <div className="w-12 h-12 rounded-md bg-[#090D14] border border-slate-800 flex items-center justify-center shrink-0">
                          <span className="font-mono text-lg font-bold tabular-nums text-slate-100">
                            #{item.rank}
                          </span>
                        </div>

                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span
                              className={`inline-block px-2.5 py-0.5 text-[11px] font-mono font-semibold border rounded ${tierBadgeStyle(
                                item.tier
                              )}`}
                            >
                              {item.tier}
                            </span>
                            {isSubmitted && (
                              <span
                                className={`text-xs font-medium ${
                                  job.status === 'Won'
                                    ? 'text-emerald-300'
                                    : job.status === 'Interviewing'
                                      ? 'text-amber-300'
                                      : job.status === 'Viewed'
                                        ? 'text-indigo-300'
                                        : 'text-cyan-300'
                                }`}
                              >
                                · {job.status}
                              </span>
                            )}
                            {isSkipped && (
                              <span className="text-xs font-medium text-rose-300">
                                · Marked Skipped
                              </span>
                            )}
                            {isGhosted && (
                              <span className="text-xs font-medium text-slate-400">
                                · Ghosted
                              </span>
                            )}
                          </div>

                          <h2 className="text-base font-semibold text-slate-100 leading-snug">
                            {job.title}
                          </h2>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                            {job.budget && (
                              <span className="font-mono text-slate-200">{job.budget}</span>
                            )}
                            {job.budget && job.clientNotes && <span aria-hidden="true">·</span>}
                            {job.clientNotes && <span>{job.clientNotes}</span>}
                          </div>

                          {unfamiliarTools.allNewTools.length > 0 && (
                            <div className="pt-0.5">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 text-[10px] font-mono border rounded ${
                                  unfamiliarTools.steepTools.length > 0
                                    ? 'text-rose-200 bg-rose-950/55 border-rose-800/70'
                                    : 'text-amber-200 bg-amber-950/55 border-amber-800/70'
                                }`}
                              >
                                New Tools: {unfamiliarTools.allNewTools.join(', ')}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Right Score Column */}
                      {analysis && (
                        <div className="flex md:flex-col items-baseline md:items-end justify-between gap-1 shrink-0 bg-[#090D14] md:bg-transparent px-3 py-2 md:p-0 rounded-md border md:border-0 border-slate-800">
                          <div className="flex items-baseline gap-1">
                            <span
                              className={`font-mono text-2xl font-bold tabular-nums ${
                                analysis.overallScore >= 80
                                  ? 'text-emerald-400'
                                  : analysis.overallScore >= 55
                                    ? 'text-amber-400'
                                    : 'text-rose-400'
                              }`}
                            >
                              {analysis.overallScore}
                            </span>
                            <span className="font-mono text-xs text-slate-500">/100</span>
                          </div>
                          <div className="font-mono text-[11px] tabular-nums text-slate-400">
                            Tech {analysis.subScores.technicalFit} · Win{' '}
                            {analysis.subScores.winProbability} · ROI{' '}
                            {analysis.subScores.connectsROI}
                            {typeof analysis.familiarityScore === 'number' && (
                              <>
                                {' · '}
                                <span
                                  className={
                                    analysis.familiarityScore >= 75
                                      ? 'text-emerald-400'
                                      : analysis.familiarityScore >= 50
                                        ? 'text-amber-300'
                                        : 'text-rose-400'
                                  }
                                >
                                  Fam {analysis.familiarityScore}%
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Head-to-Head Rationale & Leverage */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-3 border-t border-slate-800/80">
                      <div className="lg:col-span-8 space-y-1">
                        <div className="text-xs font-semibold text-slate-300">
                          Head-to-Head Rationale (Why #{item.rank})
                        </div>
                        <p className="text-sm text-slate-200 leading-relaxed">
                          {item.headToHeadRationale}
                        </p>
                      </div>

                      <div className="lg:col-span-4 space-y-2.5 lg:border-l lg:border-slate-800/80 lg:pl-4">
                        <div>
                          <div className="text-[11px] font-medium text-slate-400">
                            Connects Action
                          </div>
                          <div className="text-xs font-medium text-emerald-300 mt-0.5">
                            {item.connectsAction}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-medium text-slate-400">
                            Primary Leverage Point
                          </div>
                          <div className="text-xs text-slate-300 mt-0.5">
                            {item.keyLeveragePoint}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Per-Card Action Bar */}
                  <div className="px-5 py-3 bg-[#0B1019] border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Open Job URL</span>
                        </a>
                      ) : (
                        <span className="text-xs text-slate-500 px-2">No URL attached</span>
                      )}

                      {analysis?.tailoredProposal && (
                        <button
                          type="button"
                          onClick={() => handleCopyProposal(job.id, analysis.tailoredProposal)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {copiedId === job.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                              <span>Copied Proposal</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                              <span>Copy Tailored Proposal</span>
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onOpenInspector(job.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800/60 hover:bg-slate-800 border border-slate-700/80 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                        <span>View Deep Audit</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateJobStatus(job.id, isSubmitted ? 'Analyzed' : 'Applied')
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          isSubmitted
                            ? 'text-cyan-200 bg-cyan-950/70 border-cyan-700'
                            : 'text-slate-300 bg-transparent hover:bg-slate-800 border-slate-700'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isSubmitted ? job.status : 'Mark Applied'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onUpdateJobStatus(job.id, isSkipped ? 'Analyzed' : 'Skipped')
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          isSkipped
                            ? 'text-rose-200 bg-rose-950/70 border-rose-700'
                            : 'text-slate-300 bg-transparent hover:bg-slate-800 border-slate-700'
                        }`}
                      >
                        <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isSkipped ? 'Skipped' : 'Mark Skipped'}</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
