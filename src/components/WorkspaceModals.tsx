import { AlertTriangle, ArrowUpFromLine, Trash2, X } from 'lucide-react';
import type { JobRow } from '../types/jobs';

export interface PendingImportState {
  fileName: string;
  parsedRows: JobRow[];
  uniqueForAppend: JobRow[];
  appendDuplicateCount: number;
  uniqueForReplace: JobRow[];
  replaceDuplicateCount: number;
}

interface DeleteConfirmModalProps {
  mode: 'selected' | 'all' | null;
  count: number;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DeleteConfirmModal({
  mode,
  count,
  onCancel,
  onConfirm,
}: DeleteConfirmModalProps) {
  if (!mode || count <= 0) return null;

  const isAll = mode === 'all';
  const title = isAll
    ? `Clear all ${count} job row${count === 1 ? '' : 's'}?`
    : `Delete ${count} selected job row${count === 1 ? '' : 's'}?`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-confirm-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
    >
      <div className="w-full max-w-md bg-[#0F1520] border border-slate-700/90 rounded-lg overflow-hidden shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
            <h2 id="delete-confirm-title" className="text-sm font-semibold text-slate-100">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel deletion"
            className="p-1 text-slate-400 hover:text-slate-100 rounded hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 text-xs text-slate-300 leading-relaxed space-y-2">
          <p>
            {isAll
              ? 'This removes every job posting from your Jobs.xlsx workspace and clears the current Priority Leaderboard so you can start a fresh batch.'
              : 'The checked job rows will be permanently removed from Jobs.xlsx, and any matching entries will be pruned and re-numbered in your Priority Leaderboard.'}
          </p>
          <p className="text-slate-400">
            Your saved profile and 12-module portfolio settings in My Profile &amp; Rubric will stay
            untouched.
          </p>
        </div>

        <div className="px-5 py-3.5 bg-[#0B1019] border-t border-slate-800 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 bg-slate-800/80 hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-md transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isAll ? `Confirm Clear All (${count})` : `Confirm Delete (${count})`}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface ImportOptionsModalProps {
  pendingImport: PendingImportState | null;
  existingJobCount: number;
  onCancel: () => void;
  onConfirmAppend: () => void;
  onConfirmReplace: () => void;
}

export function ImportOptionsModal({
  pendingImport,
  existingJobCount,
  onCancel,
  onConfirmAppend,
  onConfirmReplace,
}: ImportOptionsModalProps) {
  if (!pendingImport) return null;

  const {
    fileName,
    parsedRows,
    uniqueForAppend,
    appendDuplicateCount,
    uniqueForReplace,
    replaceDuplicateCount,
  } = pendingImport;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-options-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg bg-[#0F1520] border border-slate-700/90 rounded-lg overflow-hidden shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-800">
          <div className="min-w-0">
            <h2 id="import-options-title" className="text-sm font-semibold text-slate-100">
              Import Spreadsheet Options
            </h2>
            <p className="text-xs font-mono text-slate-400 truncate mt-0.5">{fileName}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel spreadsheet import"
            className="p-1 text-slate-400 hover:text-slate-100 rounded hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          {/* Summary counts as clean unboxed tabular metrics */}
          <div className="grid grid-cols-3 divide-x divide-slate-800 bg-[#090D14] border border-slate-800 rounded-md py-3">
            <div className="px-3">
              <div className="text-[11px] text-slate-400">Rows in File</div>
              <div className="font-mono text-lg font-semibold tabular-nums text-slate-100 mt-0.5">
                {parsedRows.length}
              </div>
            </div>
            <div className="px-3">
              <div className="text-[11px] text-slate-400">New Unique</div>
              <div className="font-mono text-lg font-semibold tabular-nums text-emerald-400 mt-0.5">
                {uniqueForAppend.length}
              </div>
            </div>
            <div className="px-3">
              <div className="text-[11px] text-slate-400">Duplicates Found</div>
              <div className="font-mono text-lg font-semibold tabular-nums text-amber-400 mt-0.5">
                {appendDuplicateCount}
              </div>
            </div>
          </div>

          <div className="space-y-2 text-xs text-slate-300 leading-relaxed">
            <p>
              Choose how to load <span className="font-mono text-slate-100">{fileName}</span> into
              your workspace ({existingJobCount} existing row{existingJobCount === 1 ? '' : 's'}):
            </p>
            <ul className="space-y-1.5 text-slate-400">
              <li>
                <span className="text-slate-200 font-medium">Append New (Skip Duplicates):</span>{' '}
                Adds {uniqueForAppend.length} new job{uniqueForAppend.length === 1 ? '' : 's'} and
                skips {appendDuplicateCount} duplicate{appendDuplicateCount === 1 ? '' : 's'} by URL
                or title.
              </li>
              <li>
                <span className="text-slate-200 font-medium">Replace Current Jobs:</span> Clears
                current rows &amp; rankings and loads {uniqueForReplace.length} unique row
                {uniqueForReplace.length === 1 ? '' : 's'} from this file
                {replaceDuplicateCount > 0
                  ? ` (${replaceDuplicateCount} internal duplicate${replaceDuplicateCount === 1 ? '' : 's'} skipped)`
                  : ''}
                .
              </li>
            </ul>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-[#0B1019] border-t border-slate-800 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 bg-slate-800/80 hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirmReplace}
            className="px-3 py-2 text-xs font-semibold text-rose-200 bg-rose-950/70 hover:bg-rose-900/80 border border-rose-800/80 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            Replace Current Jobs
          </button>
          <button
            type="button"
            onClick={onConfirmAppend}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <ArrowUpFromLine className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Append New (Skip Duplicates)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
