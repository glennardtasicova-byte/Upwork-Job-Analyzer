import { useEffect, useState } from 'react';
import { Clock, KeyRound, Loader2, Square } from 'lucide-react';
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
  const activeDisplayIndex = Math.min(total, finishedCount + 1);
  const progressPercent = Math.min(
    100,
    Math.max(4, Math.round(((finishedCount + 0.25) / total) * 100))
  );

  const jobAnchorIso = status.currentJobStartedAt || status.startedAt;
  const jobAnchorMs = jobAnchorIso ? Date.parse(jobAnchorIso) : NaN;
  const elapsedSeconds = Number.isFinite(jobAnchorMs)
    ? Math.max(0, Math.floor((nowMs - jobAnchorMs) / 1000))
    : 0;

  const heartbeatAnchorIso = status.lastHeartbeatAt || jobAnchorIso;
  const heartbeatAnchorMs = heartbeatAnchorIso ? Date.parse(heartbeatAnchorIso) : NaN;
  const heartbeatAgoSeconds = Number.isFinite(heartbeatAnchorMs)
    ? Math.max(0, Math.floor((nowMs - heartbeatAnchorMs) / 1000))
    : 0;

  const chunksReceived =
    typeof status.chunksReceived === 'number' && Number.isFinite(status.chunksReceived)
      ? Math.max(0, status.chunksReceived)
      : 0;
  const charsReceived =
    typeof status.charsReceived === 'number' && Number.isFinite(status.charsReceived)
      ? Math.max(0, status.charsReceived)
      : 0;

  const isWritingPhase = status.currentPhase === 'writing';
  const phaseLabel = isWritingPhase ? 'Writing JSON...' : 'Thinking';
  const isCooldown = !status.currentJobId && finishedCount < status.total;
  const cancelling = isCancelling || Boolean(status.cancelled);
  const currentTitle = status.currentJobTitle || 'Preparing next job...';

  const chunkWord = chunksReceived === 1 ? 'chunk' : 'chunks';
  const heartbeatSummary = isCooldown
    ? '2s cooldown before next job'
    : chunksReceived > 0
      ? `${phaseLabel} (${chunksReceived} ${chunkWord} · ${formatElapsedSeconds(heartbeatAgoSeconds)} ago)`
      : `${phaseLabel} (awaiting stream · ${formatElapsedSeconds(heartbeatAgoSeconds)} ago)`;

  const heartbeatTooltip = isCooldown
    ? 'Brief 2-second sequential cooldown between jobs to prevent API throttling.'
    : `Live Gemini stream — ${chunksReceived} ${chunkWord}, ${charsReceived.toLocaleString()} chars received. No total-duration cap; automatic 90s zero-chunk stall failover active.`;

  const isHeartbeatFresh = heartbeatAgoSeconds <= 15;
  const activeKeyLabel = status.currentKeyLabel?.trim() || null;
  const isFailoverKey = Boolean(status.currentKeyIsFailover);
  const failoverCount =
    typeof status.failoverCount === 'number' && Number.isFinite(status.failoverCount)
      ? Math.max(0, status.failoverCount)
      : 0;

  const keyDisplayText = activeKeyLabel
    ? `Key: ${activeKeyLabel}${isFailoverKey ? ' (failover)' : ''}`
    : null;
  const keyTooltip = failoverCount > 0
    ? `Active Gemini API key (${failoverCount} automatic failover${failoverCount === 1 ? '' : 's'} in this batch — quota/90s stall protection active).`
    : 'Active Gemini API key — automatically rotates to Backup API Keys on quota limit or 90s zero-chunk stream stall.';

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="global-batch-progress-banner"
      className="border-t border-cyan-900/70 bg-[#0B1320]/95 backdrop-blur-md"
    >
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs">
        {/* Left: spinner + counter + current job title + active key + live streaming heartbeat */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 flex-1">
          <Loader2
            className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0"
            aria-hidden="true"
          />
          <span className="font-mono font-semibold text-cyan-200 tabular-nums whitespace-nowrap shrink-0">
            Analyzing {activeDisplayIndex} / {status.total}
          </span>
          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>
          <span
            className="text-slate-100 font-medium truncate max-w-[150px] sm:max-w-[180px] lg:max-w-[200px] xl:max-w-[210px]"
            title={currentTitle}
          >
            {status.currentJobTitle ? `"${currentTitle}"` : currentTitle}
          </span>

          {keyDisplayText && (
            <span
              data-testid="batch-active-key"
              title={keyTooltip}
              className={`inline-flex items-center gap-1 font-mono text-[11px] px-1.5 py-0.5 rounded border whitespace-nowrap ${
                isFailoverKey
                  ? 'text-amber-200 bg-amber-950/60 border-amber-800/80'
                  : 'text-slate-200 bg-slate-900/80 border-slate-700/80'
              }`}
            >
              <KeyRound
                className={`w-3 h-3 shrink-0 ${
                  isFailoverKey ? 'text-amber-400' : 'text-slate-400'
                }`}
                aria-hidden="true"
              />
              <span>{keyDisplayText}</span>
            </span>
          )}

          <span
            data-testid="batch-stream-heartbeat"
            title={heartbeatTooltip}
            className={`inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded border whitespace-nowrap ${
              isWritingPhase
                ? 'text-emerald-200 bg-emerald-950/60 border-emerald-800/70'
                : 'text-cyan-200 bg-cyan-950/50 border-cyan-900/70'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                isCooldown
                  ? 'bg-slate-400'
                  : isWritingPhase
                    ? 'bg-emerald-400 animate-pulse'
                    : isHeartbeatFresh
                      ? 'bg-cyan-400 animate-pulse'
                      : 'bg-amber-400 animate-pulse'
              }`}
              aria-hidden="true"
            />
            <span>{heartbeatSummary}</span>
          </span>
          <span className="hidden 2xl:inline text-[11px] font-mono text-slate-500 whitespace-nowrap shrink-0">
            {modelName}
          </span>
        </div>

        {/* Right: live elapsed timer + Completed / Failed counts + Cancel button */}
        <div className="flex items-center gap-2.5 shrink-0">
          <span
            data-testid="batch-elapsed-timer"
            className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-slate-200 bg-slate-900/80 border border-slate-700/80 px-2 py-0.5 rounded whitespace-nowrap"
            title="Live elapsed time on current job — no total-duration timeout; 90s zero-chunk stall failover active"
          >
            <Clock className="w-3 h-3 text-cyan-400" aria-hidden="true" />
            <span>{formatElapsedSeconds(elapsedSeconds)} elapsed</span>
          </span>

          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums whitespace-nowrap">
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
          className={`h-full transition-all duration-500 ease-out ${
            isWritingPhase ? 'bg-emerald-400' : 'bg-cyan-400'
          }`}
          style={{ width: `${progressPercent}%` }}
        />
      </div>
    </div>
  );
}
