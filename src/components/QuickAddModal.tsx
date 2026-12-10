import { useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Eye, RefreshCw, X } from 'lucide-react';
import type { JobRow } from '../types/jobs';
import { findDuplicateJobByUrl, sanitizeExternalUrl } from '../utils/jobLogic';

export interface NewJobPayload {
  title: string;
  description: string;
  url: string;
  budget: string;
  clientNotes: string;
}

interface QuickAddModalProps {
  isOpen: boolean;
  existingJobs: JobRow[];
  onClose: () => void;
  onAddJob: (payload: NewJobPayload, analyzeImmediately: boolean) => void;
  onViewExistingAudit: (jobId: string) => void;
  onUpdateExistingJob: (jobId: string, payload: NewJobPayload) => void;
}

export function QuickAddModal({
  isOpen,
  existingJobs,
  onClose,
  onAddJob,
  onViewExistingAudit,
  onUpdateExistingJob,
}: QuickAddModalProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [url, setUrl] = useState('');
  const [budget, setBudget] = useState('');
  const [clientNotes, setClientNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  const duplicateJob = useMemo(
    () => findDuplicateJobByUrl(existingJobs, url),
    [existingJobs, url]
  );

  if (!isOpen) return null;

  function resetForm() {
    setTitle('');
    setDescription('');
    setUrl('');
    setBudget('');
    setClientNotes('');
    setError(null);
  }

  function handleViewExisting() {
    if (!duplicateJob) return;
    const targetId = duplicateJob.id;
    resetForm();
    onClose();
    onViewExistingAudit(targetId);
  }

  function handleUpdateExisting() {
    if (!duplicateJob) return;
    const trimmedTitle = title.trim();
    const trimmedDesc = description.trim();
    const trimmedUrl = url.trim();
    const trimmedBudget = budget.trim();
    const trimmedNotes = clientNotes.trim();

    if (!trimmedTitle && !trimmedDesc && !trimmedBudget && !trimmedNotes) {
      setError(
        'Enter updated description, budget, or client notes below to update the existing row, or click View Existing Audit.'
      );
      return;
    }

    onUpdateExistingJob(duplicateJob.id, {
      title: trimmedTitle,
      description: trimmedDesc,
      url: trimmedUrl ? sanitizeExternalUrl(trimmedUrl) || duplicateJob.url : duplicateJob.url,
      budget: trimmedBudget,
      clientNotes: trimmedNotes,
    });
    resetForm();
    onClose();
  }

  function validateAndSubmit(analyzeImmediately: boolean, e?: FormEvent) {
    if (e) e.preventDefault();
    if (duplicateJob) {
      setError(
        `Duplicate Job URL blocked — "${duplicateJob.title}" is already in your workspace. View its audit or update the existing row instead.`
      );
      return;
    }

    const trimmedTitle = title.trim();
    const trimmedDesc = description.trim();
    const trimmedUrl = url.trim();

    if (!trimmedTitle) {
      setError('Job Title is required.');
      return;
    }
    if (!trimmedDesc) {
      setError('Job Description / Requirements is required so the AI can evaluate fit.');
      return;
    }
    if (trimmedUrl && !sanitizeExternalUrl(trimmedUrl)) {
      setError('Please enter a valid http:// or https:// Upwork Job URL.');
      return;
    }

    setError(null);
    onAddJob(
      {
        title: trimmedTitle,
        description: trimmedDesc,
        url: trimmedUrl ? sanitizeExternalUrl(trimmedUrl) || '' : '',
        budget: budget.trim(),
        clientNotes: clientNotes.trim(),
      },
      analyzeImmediately
    );

    resetForm();
    onClose();
  }

  const duplicateScoreLabel = duplicateJob?.analysis
    ? `${duplicateJob.analysis.overallScore}/100`
    : 'Unscored';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-add-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl bg-[#0F1520] border border-slate-700/80 rounded-lg overflow-hidden shadow-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 shrink-0">
          <div>
            <h2 id="quick-add-modal-title" className="text-lg font-semibold text-slate-100">
              Quick Add / Paste Upwork Job
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Paste the posting details directly from Upwork into your Jobs.xlsx workspace.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick add job modal"
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded-md hover:bg-slate-800/80 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => validateAndSubmit(false, e)} className="p-6 space-y-4 overflow-y-auto">
          {error && (
            <div
              role="alert"
              className="px-3.5 py-2.5 text-xs font-medium text-rose-200 bg-rose-950/60 border border-rose-800/80 rounded-md"
            >
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="quick-job-title"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Job Title <span className="text-rose-400">*</span>
            </label>
            <input
              id="quick-job-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Build n8n + FastAPI CRM Webhook Automation with Excel Sync"
              className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div>
            <label
              htmlFor="quick-job-url"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Job URL
            </label>
            <input
              id="quick-job-url"
              type="url"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (error) setError(null);
              }}
              placeholder="https://www.upwork.com/jobs/~01..."
              aria-invalid={Boolean(duplicateJob)}
              className={`w-full px-3 py-2 text-sm font-mono text-slate-100 bg-[#090D14] border rounded-md placeholder:text-slate-500 focus:outline-none ${
                duplicateJob
                  ? 'border-amber-500/80 focus:border-amber-400'
                  : 'border-slate-700/80 focus:border-emerald-400'
              }`}
            />

            {duplicateJob && (
              <div
                role="alert"
                data-testid="quick-add-duplicate-banner"
                className="mt-2.5 p-3.5 bg-amber-950/45 border border-amber-600/70 rounded-md space-y-2.5"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className="w-4 h-4 text-amber-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="text-xs text-amber-100 leading-relaxed">
                    <span className="font-semibold text-amber-300">
                      Duplicate Job URL Detected
                    </span>{' '}
                    — Already in your workspace:{' '}
                    <span className="font-semibold text-white">
                      &ldquo;{duplicateJob.title}&rdquo;
                    </span>{' '}
                    <span className="font-mono text-amber-200/90">
                      (Status: {duplicateJob.status}, Score: {duplicateScoreLabel})
                    </span>
                    .
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pl-6">
                  <button
                    type="button"
                    onClick={handleViewExisting}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-md transition-colors cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>View Existing Audit</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleUpdateExisting}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-100 bg-amber-900/60 hover:bg-amber-900/90 border border-amber-700/80 rounded-md transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Update Existing Row</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div>
            <label
              htmlFor="quick-job-description"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Job Description / Requirements <span className="text-rose-400">*</span>
            </label>
            <textarea
              id="quick-job-description"
              rows={6}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Paste the full Upwork job description, deliverables, tech requirements, and timeline here..."
              className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 resize-y"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="quick-job-budget"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Budget / Rate (Optional)
              </label>
              <input
                id="quick-job-budget"
                type="text"
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                placeholder="e.g., $500 Fixed or $20–$35/hr"
                className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
              />
            </div>

            <div>
              <label
                htmlFor="quick-job-client-notes"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Client Notes (Optional)
              </label>
              <input
                id="quick-job-client-notes"
                type="text"
                value={clientNotes}
                onChange={(e) => setClientNotes(e.target.value)}
                placeholder="Payment Verified, 5-10 proposals, US, $12k spent"
                className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 bg-slate-800/70 hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={Boolean(duplicateJob)}
              className="px-4 py-2 text-xs font-semibold text-slate-100 bg-slate-700 hover:bg-slate-600 disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
            >
              Add to Sheet
            </button>
            <button
              type="button"
              disabled={Boolean(duplicateJob)}
              onClick={() => validateAndSubmit(true)}
              className="px-4 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
            >
              Add &amp; Analyze Now
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

