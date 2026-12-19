import { useEffect, useState } from 'react';
import { Clock, Loader2, Square } from 'lucide-react';
import type { BatchQueueStatus } from '../types/jobs';

interface GlobalBatchProgressBannerProps {
  status: BatchQueueStatus | null;
  modelName: string;
  isCancelling: boolean;
  onCancelBatch: () => void;
}

function formatElapsedSeconds(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  if (clamped < 60) return `${clamped}s`;
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function GlobalBatchProgressBanner({
  status,
  modelName,
  isCancelling,
  onCancelBatch,
}: GlobalBatchProgressBannerProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const isActive = Boolean(status?.active);

  useEffect(() => {
    if (!isActive) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [isActive]);

  if (!status || !status.active) return null;

  const total = Math.max(1, status.total);
  const finishedCount = status.completed + status.failed;
  const inFlightCount = status.activeJobs?.length || 1;
  const activeDisplayIndex = Math.min(total, finishedCount + 1);
  const progressPercent = Math.min(
    100,
    Math.max(4, Math.round(((finishedCount + inFlightCount * 0.25) / total) * 100))
  );

  const anchorIso = status.currentJobStartedAt || status.startedAt;
  const anchorMs = anchorIso ? Date.parse(anchorIso) : NaN;
  const elapsedSeconds = Number.isFinite(anchorMs)
    ? Math.max(0, Math.floor((nowMs - anchorMs) / 1000))
    : 0;

  const cancelling = isCancelling || Boolean(status.cancelled);
  const currentTitle = status.currentJobTitle || 'Preparing next job...';

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="global-batch-progress-banner"
      className="border-t border-cyan-900/70 bg-[#0B1320]/95 backdrop-blur-md"
    >
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-xs">
        {/* Left: live spinner + counter + current job title */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <Loader2
            className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0"
            aria-hidden="true"
          />
          <span className="font-mono font-semibold text-cyan-200 tabular-nums whitespace-nowrap shrink-0">
            Analyzing {activeDisplayIndex} / {status.total}
          </span>
          <span
            className="text-slate-200 truncate max-w-[220px] sm:max-w-[360px] lg:max-w-[520px]"
            title={currentTitle}
          >
            {currentTitle}
          </span>
          {inFlightCount > 1 && (
            <span className="hidden lg:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-cyan-300 bg-cyan-950/70 border border-cyan-800/60 rounded whitespace-nowrap shrink-0">
              +{inFlightCount - 1} parallel
            </span>
          )}
          <span className="hidden xl:inline text-[11px] font-mono text-slate-500 whitespace-nowrap shrink-0">
            {modelName}
          </span>
        </div>

        {/* Right: live elapsed timer + Completed / Failed counts + Cancel button */}
        <div className="flex items-center gap-3 shrink-0">
          <span
            data-testid="batch-elapsed-timer"
            className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-cyan-300 bg-cyan-950/50 border border-cyan-900/70 px-2 py-0.5 rounded whitespace-nowrap"
            title="Live elapsed time on current job (180s auto-timeout protection)"
          >
            <Clock className="w-3 h-3 text-cyan-400" aria-hidden="true" />
            <span>{formatElapsedSeconds(elapsedSeconds)}</span>
          </span>

          <div className="flex items-center gap-2.5 font-mono text-[11px] tabular-nums whitespace-nowrap">
            <span className="text-emerald-300">Completed: {status.completed}</span>
            <span className="text-slate-600" aria-hidden="true">
              /
            </span>
            <span className={status.failed > 0 ? 'text-rose-300' : 'text-slate-400'}>
              Failed: {status.failed}
            </span>
          </div>

          <button
            type="button"
            onClick={onCancelBatch}
            disabled={cancelling}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-rose-200 bg-rose-950/70 hover:bg-rose-900/80 disabled:opacity-60 border border-rose-800/80 rounded transition-colors whitespace-nowrap cursor-pointer"
          >
            <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
            <span>{cancelling ? 'Cancelling...' : 'Cancel Batch'}</span>
          </button>
        </div>
      </div>

      {/* Hairline live progress track */}
      <div className="h-[2px] w-full bg-slate-800/90 overflow-hidden">
        <div
          className="h-full bg-cyan-400 transition-all duration-500 ease-out"
          style={{ width: `${progressPercent}%` }}
        />
      </div>
    </div>
  );
}
