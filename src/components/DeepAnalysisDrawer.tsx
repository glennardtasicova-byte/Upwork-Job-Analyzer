import { useState, useEffect } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Video,
  X,
} from 'lucide-react';
import type { GeminiModelId, JobRow, JobStatus, JobVerdict } from '../types/jobs';
import {
  checkUpworkCompliance,
  countWords,
  findDuplicateJobByUrl,
  getUnfamiliarToolsList,
  sanitizeExternalUrl,
} from '../utils/jobLogic';
import { ToolFamiliaritySection } from './ToolFamiliaritySection';

interface DeepAnalysisDrawerProps {
  job: JobRow | null;
  existingJobs: JobRow[];
  selectedModel: GeminiModelId;
  onClose: () => void;
  onUpdateJob: (id: string, patch: Partial<JobRow>) => void;
  onAnalyzeJob: (jobId: string) => void;
}

function getVerdictStyle(verdict: JobVerdict): string {
  switch (verdict) {
    case 'STRONG FIT — APPLY':
      return 'text-emerald-300 bg-emerald-950/70 border-emerald-700/70';
    case 'BORDERLINE — CONSIDER':
      return 'text-amber-300 bg-amber-950/70 border-amber-700/70';
    case 'SKIP — DO NOT APPLY':
      return 'text-rose-300 bg-rose-950/70 border-rose-700/70';
  }
}

function getScoreColor(score: number): string {
  if (score >= 80) return 'text-emerald-400';
  if (score >= 55) return 'text-amber-400';
  return 'text-rose-400';
}

function getBarColor(score: number): string {
  if (score >= 80) return 'bg-emerald-400';
  if (score >= 55) return 'bg-amber-400';
  return 'bg-rose-400';
}

export function DeepAnalysisDrawer({
  job,
  existingJobs,
  selectedModel,
  onClose,
  onUpdateJob,
  onAnalyzeJob,
}: DeepAnalysisDrawerProps) {
  const [copied, setCopied] = useState(false);
  const [copiedLoom, setCopiedLoom] = useState(false);
  const [isEditingInput, setIsEditingInput] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editBudget, setEditBudget] = useState('');
  const [editClientNotes, setEditClientNotes] = useState('');
  const [editDescription, setEditDescription] = useState('');

  useEffect(() => {
    if (job) {
      setEditTitle(job.title);
      setEditUrl(job.url);
      setEditBudget(job.budget);
      setEditClientNotes(job.clientNotes);
      setEditDescription(job.description);
      setIsEditingInput(false);
      setCopied(false);
      setCopiedLoom(false);
    }
  }, [job?.id]);

  useEffect(() => {
    if (!job) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (isEditingInput) return;
      onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [job, isEditingInput, onClose]);

  if (!job) return null;

  const isAnalyzing = job.status === 'Analyzing...';
  const analysis = job.analysis;
  const safeHref = sanitizeExternalUrl(job.url);
  const compliance = analysis ? checkUpworkCompliance(analysis.tailoredProposal) : null;
  const proposalWords = analysis ? countWords(analysis.tailoredProposal) : 0;
  const loomScriptText =
    analysis && analysis.verdict !== 'SKIP — DO NOT APPLY'
      ? (analysis.loomScript || '').trim()
      : '';
  const loomWords = loomScriptText ? countWords(loomScriptText) : 0;
  const loomCompliance = loomScriptText ? checkUpworkCompliance(loomScriptText) : null;
  const unfamiliarTools = getUnfamiliarToolsList(analysis);
  const hasFamiliarityScore = typeof analysis?.familiarityScore === 'number';

  async function handleCopyProposal() {
    if (!analysis?.tailoredProposal) return;
    try {
      await navigator.clipboard.writeText(analysis.tailoredProposal);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback if clipboard API restricted
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    }
  }

  async function handleCopyLoomScript() {
    if (!loomScriptText) return;
    try {
      await navigator.clipboard.writeText(loomScriptText);
      setCopiedLoom(true);
      setTimeout(() => setCopiedLoom(false), 2200);
    } catch {
      setCopiedLoom(true);
      setTimeout(() => setCopiedLoom(false), 2200);
    }
  }

  const editDuplicateJob = findDuplicateJobByUrl(existingJobs, editUrl, job.id);

  function handleSaveJobEdits() {
    if (!editTitle.trim() || !editDescription.trim()) return;
    if (editDuplicateJob) return;
    onUpdateJob(job!.id, {
      title: editTitle.trim(),
      url: editUrl.trim() ? sanitizeExternalUrl(editUrl.trim()) || '' : '',
      budget: editBudget.trim(),
      clientNotes: editClientNotes.trim(),
      description: editDescription.trim(),
    });
    setIsEditingInput(false);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-job-title"
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
    >
      {/* Backdrop click to close */}
      <button
        type="button"
        aria-label="Close inspector backdrop"
        onClick={onClose}
        className="flex-1 cursor-default"
      />

      <aside className="w-full max-w-3xl h-full bg-[#0C111B] border-l border-slate-800 flex flex-col shadow-2xl">
        {/* Sticky Drawer Header */}
        <div className="px-6 py-4 bg-[#0F1520] border-b border-slate-800 space-y-3 shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h2
                id="drawer-job-title"
                className="text-lg font-semibold text-slate-100 leading-snug"
              >
                {job.title}
              </h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
                {job.budget && <span className="font-mono text-slate-200">{job.budget}</span>}
                {job.budget && job.clientNotes && <span aria-hidden="true">·</span>}
                {job.clientNotes && <span>{job.clientNotes}</span>}
                {safeHref && (
                  <>
                    {(job.budget || job.clientNotes) && <span aria-hidden="true">·</span>}
                    <a
                      href={safeHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300 font-medium"
                    >
                      <span>Open on Upwork</span>
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  </>
                )}
              </div>
              {unfamiliarTools.allNewTools.length > 0 && (
                <div className="mt-2">
                  <span
                    data-testid="drawer-new-tools-badge"
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-mono border rounded ${
                      unfamiliarTools.steepTools.length > 0
                        ? 'text-rose-200 bg-rose-950/60 border-rose-800/70'
                        : 'text-amber-200 bg-amber-950/60 border-amber-800/70'
                    }`}
                  >
                    <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>New Tools: {unfamiliarTools.allNewTools.join(', ')}</span>
                  </span>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close deep analysis inspector"
              className="p-1.5 text-slate-400 hover:text-slate-100 rounded-md hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
            <div className="flex items-center gap-2">
              <label htmlFor="drawer-status-select" className="text-xs text-slate-400">
                Status:
              </label>
              <select
                id="drawer-status-select"
                value={job.status}
                disabled={isAnalyzing}
                onChange={(e) => onUpdateJob(job.id, { status: e.target.value as JobStatus })}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-100 bg-[#090D14] border border-slate-700 rounded-md focus:outline-none focus:border-emerald-400 cursor-pointer"
              >
                <option value="Pending">Pending</option>
                <option value="Analyzed">Analyzed</option>
                <option value="Applied">Applied</option>
                <option value="Viewed">Viewed</option>
                <option value="Interviewing">Interviewing</option>
                <option value="Won">Won</option>
                <option value="Skipped">Skipped</option>
                <option value="Ghosted">Ghosted</option>
              </select>

              <button
                type="button"
                onClick={() => setIsEditingInput((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 bg-slate-800/70 hover:bg-slate-800 border border-slate-700/80 rounded-md transition-colors cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isEditingInput ? 'Hide Inputs' : 'Edit Posting'}</span>
              </button>
            </div>

            <button
              type="button"
              disabled={isAnalyzing}
              onClick={() => onAnalyzeJob(job.id)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Thinking ({selectedModel})...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{analysis ? 'Re-Analyze' : 'Run Deep Audit'} ({selectedModel})</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Scrollable Drawer Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Editable raw posting inputs */}
          {isEditingInput && (
            <section className="p-4 bg-[#0F1520] border border-slate-700/80 rounded-lg space-y-3">
              <div className="text-xs font-semibold text-slate-200">Edit Job Posting Details</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">Job Title</label>
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm text-slate-100 bg-[#090D14] border border-slate-700 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Job URL</label>
                  <input
                    type="url"
                    aria-label="Edit Job URL"
                    value={editUrl}
                    onChange={(e) => setEditUrl(e.target.value)}
                    aria-invalid={Boolean(editDuplicateJob)}
                    className={`w-full px-3 py-1.5 text-xs font-mono text-slate-100 bg-[#090D14] border rounded-md focus:outline-none ${
                      editDuplicateJob
                        ? 'border-amber-500/80 focus:border-amber-400'
                        : 'border-slate-700 focus:border-emerald-400'
                    }`}
                  />
                  {editDuplicateJob && (
                    <div
                      role="alert"
                      data-testid="drawer-edit-duplicate-warning"
                      className="mt-1.5 flex items-center gap-1.5 text-[11px] text-amber-300"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        Duplicate URL — already used by &ldquo;{editDuplicateJob.title}&rdquo;.
                      </span>
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Budget / Rate</label>
                  <input
                    type="text"
                    value={editBudget}
                    onChange={(e) => setEditBudget(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#090D14] border border-slate-700 rounded-md"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">Client Notes</label>
                  <input
                    type="text"
                    value={editClientNotes}
                    onChange={(e) => setEditClientNotes(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#090D14] border border-slate-700 rounded-md"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">
                    Job Description / Requirements
                  </label>
                  <textarea
                    rows={5}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs text-slate-100 bg-[#090D14] border border-slate-700 rounded-md"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditingInput(false)}
                  className="px-3 py-1.5 text-xs text-slate-300 bg-slate-800 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={Boolean(editDuplicateJob)}
                  onClick={handleSaveJobEdits}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-40 disabled:cursor-not-allowed rounded-md cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </section>
          )}

          {/* Error banner */}
          {job.errorMessage && (
            <div
              role="alert"
              className="p-4 bg-rose-950/50 border border-rose-800/80 rounded-lg flex items-start justify-between gap-3"
            >
              <div className="space-y-1">
                <div className="text-xs font-semibold text-rose-200">Analysis Error</div>
                <p className="text-xs text-rose-200/90 leading-relaxed">{job.errorMessage}</p>
              </div>
              <button
                type="button"
                onClick={() => onAnalyzeJob(job.id)}
                className="px-3 py-1.5 text-xs font-medium text-rose-100 bg-rose-900/70 hover:bg-rose-800 rounded-md shrink-0 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {!analysis ? (
            <div className="space-y-5">
              <div className="p-6 bg-[#0F1520] border border-slate-800 rounded-lg text-center space-y-3">
                <p className="text-sm font-medium text-slate-200">
                  This job posting has not been audited yet.
                </p>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Run a Max-Thinking Gemini audit to score Technical Fit, Win Probability, Connects
                  ROI, Scope Clarity, red flags, architecture blueprint, and a compliant proposal.
                </p>
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={() => onAnalyzeJob(job.id)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                >
                  {isAnalyzing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Running Deep Analysis...</span>
                    </>
                  ) : (
                    <span>Run Deep Analysis ({selectedModel})</span>
                  )}
                </button>
              </div>

              <section className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-400">Original Job Description</h3>
                <div className="p-4 bg-[#0F1520] border border-slate-800 rounded-lg text-sm text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {job.description}
                </div>
              </section>
            </div>
          ) : (
            <>
              {/* 1. Verdict & Score Matrix */}
              <section className="p-5 bg-[#0F1520] border border-slate-800 rounded-lg space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <span
                      className={`inline-block px-2.5 py-1 text-xs font-mono font-semibold border rounded ${getVerdictStyle(
                        analysis.verdict
                      )}`}
                    >
                      {analysis.verdict}
                    </span>
                    <div className="text-xs text-slate-500">
                      Audited with <span className="font-mono text-slate-400">{analysis.modelUsed}</span>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-xs text-slate-400">Overall Fit Score</div>
                    <div className="flex items-baseline justify-end gap-1">
                      <span
                        className={`font-mono text-3xl font-bold tabular-nums ${getScoreColor(
                          analysis.overallScore
                        )}`}
                      >
                        {analysis.overallScore}
                      </span>
                      <span className="font-mono text-sm text-slate-500">/100</span>
                    </div>
                  </div>
                </div>

                {/* 4 Sub-Scores + Familiarity Score */}
                <div
                  className={`grid grid-cols-2 ${
                    hasFamiliarityScore ? 'sm:grid-cols-5' : 'sm:grid-cols-4'
                  } gap-4 pt-4 border-t border-slate-800/80`}
                >
                  {[
                    { label: 'Technical Fit', score: analysis.subScores.technicalFit, suffix: '' },
                    {
                      label: 'Win Probability',
                      score: analysis.subScores.winProbability,
                      suffix: '',
                    },
                    { label: 'Connects ROI', score: analysis.subScores.connectsROI, suffix: '' },
                    { label: 'Scope Clarity', score: analysis.subScores.scopeClarity, suffix: '' },
                    ...(hasFamiliarityScore
                      ? [
                          {
                            label: 'Familiarity',
                            score: analysis.familiarityScore!,
                            suffix: '%',
                          },
                        ]
                      : []),
                  ].map((item) => (
                    <div
                      key={item.label}
                      data-testid={
                        item.label === 'Familiarity' ? 'drawer-familiarity-metric' : undefined
                      }
                      className="space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-1 text-xs">
                        <span className="text-slate-400 truncate">{item.label}</span>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            item.label === 'Familiarity'
                              ? getScoreColor(item.score)
                              : 'text-slate-100'
                          }`}
                        >
                          {item.score}
                          {item.suffix}
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${getBarColor(item.score)}`}
                          style={{ width: `${item.score}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* 2. Executive Summary */}
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-100">Executive Verdict</h3>
                <p className="text-sm text-slate-200 leading-relaxed bg-[#0F1520] border border-slate-800 rounded-lg p-4">
                  {analysis.executiveSummary}
                </p>
              </section>

              {/* 2b. Tool Familiarity & Plain-English / Taglish 30-Min Crash Course */}
              <ToolFamiliaritySection jobId={job.id} analysis={analysis} />

              {/* 3. Matched Proof */}
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-emerald-300">
                  Matched Proof &amp; Live Portfolio Leverage
                </h3>
                <ul className="space-y-2 bg-[#0F1520] border border-slate-800 rounded-lg p-4">
                  {analysis.matchedProof.map((item, idx) => (
                    <li key={idx} className="text-sm text-slate-200 leading-relaxed flex gap-2.5">
                      <span className="font-mono text-xs text-emerald-400 mt-1 shrink-0">
                        0{idx + 1}.
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </section>

              {/* 4. Gaps & Traps + Red Flags */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
                <section className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold text-amber-300">Gaps &amp; Technical Traps</h3>
                  <ul className="flex-1 space-y-2 bg-[#0F1520] border border-slate-800 rounded-lg p-4">
                    {analysis.gapsAndTraps.length === 0 ? (
                      <li className="text-xs text-slate-400">No major technical traps identified.</li>
                    ) : (
                      analysis.gapsAndTraps.map((item, idx) => (
                        <li key={idx} className="text-xs text-slate-300 leading-relaxed flex gap-2">
                          <span className="text-amber-400 shrink-0">-</span>
                          <span>{item}</span>
                        </li>
                      ))
                    )}
                  </ul>
                </section>

                <section className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold text-rose-300">
                    Red Flags &amp; Connects Risk
                  </h3>
                  <ul className="flex-1 space-y-2 bg-[#0F1520] border border-slate-800 rounded-lg p-4">
                    {analysis.redFlags.length === 0 ? (
                      <li className="text-xs text-slate-400">No major client red flags detected.</li>
                    ) : (
                      analysis.redFlags.map((item, idx) => (
                        <li key={idx} className="text-xs text-slate-300 leading-relaxed flex gap-2">
                          <span className="text-rose-400 shrink-0">-</span>
                          <span>{item}</span>
                        </li>
                      ))
                    )}
                  </ul>
                </section>
              </div>

              {/* 5. Implementation Blueprint */}
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-cyan-300">
                  Implementation Blueprint (Interview-Ready)
                </h3>
                <ol className="space-y-2.5 bg-[#0F1520] border border-slate-800 rounded-lg p-4">
                  {analysis.implementationBlueprint.map((step, idx) => (
                    <li key={idx} className="text-sm text-slate-200 leading-relaxed">
                      {step}
                    </li>
                  ))}
                </ol>
              </section>

              {/* 6. Bid Strategy */}
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-100">Bid &amp; Connects Strategy</h3>
                <div className="bg-[#0F1520] border border-slate-800 rounded-lg p-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <div className="text-xs text-slate-400">Suggested Rate / Milestone</div>
                      <div className="text-sm font-medium text-slate-100 mt-1">
                        {analysis.bidStrategy.suggestedRateOrPrice}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-400">Connects Recommendation</div>
                      <div className="text-sm font-medium text-slate-100 mt-1">
                        {analysis.bidStrategy.connectsRecommendation}
                      </div>
                    </div>
                  </div>

                  {analysis.bidStrategy.clarifyingQuestions.length > 0 && (
                    <div className="pt-3 border-t border-slate-800/80">
                      <div className="text-xs text-slate-400 mb-1.5">
                        Clarifying Questions to Ask the Client
                      </div>
                      <ul className="space-y-1.5">
                        {analysis.bidStrategy.clarifyingQuestions.map((q, idx) => (
                          <li key={idx} className="text-xs text-slate-200 leading-relaxed flex gap-2">
                            <span className="font-mono text-cyan-400">Q{idx + 1}.</span>
                            <span>{q}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </section>

              {/* 7. Tailored Proposal + Upwork Compliance Check + 1-Click Copy */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <h3 className="text-sm font-semibold text-slate-100">
                      Tailored Upwork Proposal
                    </h3>
                    <span className="font-mono text-xs tabular-nums text-slate-400">
                      {proposalWords} words
                    </span>
                    {compliance?.isCompliant ? (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                        <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Upwork ToS Safe</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-amber-400">
                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Check Contact Details</span>
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleCopyProposal}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copied Proposal</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copy Proposal</span>
                      </>
                    )}
                  </button>
                </div>

                {compliance && !compliance.isCompliant && (
                  <div className="p-3 bg-amber-950/50 border border-amber-800/80 rounded-md text-xs text-amber-200">
                    Compliance Alert: {compliance.warnings.join(' · ')}
                  </div>
                )}

                <div className="p-4 bg-[#090D14] border border-slate-700/80 rounded-lg text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {analysis.tailoredProposal}
                </div>
              </section>

              {/* 8. 60-Second Loom Video Pitch Script (non-SKIP jobs only) */}
              {loomScriptText && (
                <section
                  data-testid="loom-script-section"
                  className="space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-cyan-200">
                        <Video className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                        <span>60-Second Loom Video Script</span>
                      </h3>
                      <span className="font-mono text-xs tabular-nums text-slate-400">
                        {loomWords} words · ~60s
                      </span>
                      {loomCompliance?.isCompliant ? (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Upwork ToS Safe</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-amber-400">
                          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Check Contact Details</span>
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleCopyLoomScript}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-md transition-colors cursor-pointer"
                    >
                      {copiedLoom ? (
                        <>
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Copied Loom Script</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Copy Loom Script</span>
                        </>
                      )}
                    </button>
                  </div>

                  {loomCompliance && !loomCompliance.isCompliant && (
                    <div className="p-3 bg-amber-950/50 border border-amber-800/80 rounded-md text-xs text-amber-200">
                      Compliance Alert: {loomCompliance.warnings.join(' · ')}
                    </div>
                  )}

                  <div className="p-4 bg-[#090D14] border border-cyan-900/70 rounded-lg text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {loomScriptText}
                  </div>
                </section>
              )}

              {/* Original Description Reference */}
              <details className="bg-[#0F1520] border border-slate-800 rounded-lg">
                <summary className="px-4 py-3 text-xs font-medium text-slate-400 hover:text-slate-200 cursor-pointer select-none">
                  View Original Pasted Job Description
                </summary>
                <div className="px-4 pb-4 pt-1 text-xs text-slate-300 whitespace-pre-wrap leading-relaxed border-t border-slate-800/80">
                  {job.description}
                </div>
              </details>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
