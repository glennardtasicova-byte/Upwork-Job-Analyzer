import { useState, type FormEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  EyeOff,
  FlaskConical,
  KeyRound,
  Loader2,
  Plus,
  Server,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BackupApiKeyItem,
  KeySessionStatus,
  TestBackupKeyResult,
} from '../types/jobs';
import {
  generateBackupKeyId,
  maskBackupKeyForDisplay,
  parseMultiLineBackupKeys,
  reorderBackupApiKeys,
} from '../services/backupKeysStorage';
import { testBackupApiKey } from '../services/api';

export const ENV_PRIMARY_STATUS_ID = 'env-primary';

interface BackupApiKeysModalProps {
  isOpen: boolean;
  onClose: () => void;
  hasEnvApiKey: boolean;
  envKeyMasked?: string;
  backupKeys: BackupApiKeyItem[];
  onChangeBackupKeys: (next: BackupApiKeyItem[]) => void;
  keyStatuses: Record<string, KeySessionStatus>;
  keyFailureReasons: Record<string, string>;
  onKeyTestResult: (keyId: string, result: TestBackupKeyResult) => void;
}

function statusBadgeStyle(status: KeySessionStatus): string {
  switch (status) {
    case 'Last Used':
      return 'text-emerald-300 bg-emerald-950/70 border-emerald-700/80';
    case 'Quota Hit':
      return 'text-amber-300 bg-amber-950/70 border-amber-700/80';
    case 'Model 404':
      return 'text-orange-300 bg-orange-950/70 border-orange-700/80';
    case 'Invalid Key':
    case 'Error':
      return 'text-rose-300 bg-rose-950/70 border-rose-700/80';
    default:
      return 'text-slate-300 bg-slate-800/80 border-slate-700';
  }
}

function failureReasonTextClass(status: KeySessionStatus): string {
  if (status === 'Quota Hit') {
    return 'text-amber-300/95';
  }
  if (status === 'Model 404') {
    return 'text-orange-300/95';
  }
  return 'text-rose-300/95';
}

export function BackupApiKeysModal({
  isOpen,
  onClose,
  hasEnvApiKey,
  envKeyMasked,
  backupKeys,
  onChangeBackupKeys,
  keyStatuses,
  keyFailureReasons,
  onKeyTestResult,
}: BackupApiKeysModalProps) {
  const [addMode, setAddMode] = useState<'single' | 'bulk'>('single');
  const [labelInput, setLabelInput] = useState('');
  const [keyInput, setKeyInput] = useState('');
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [bulkInput, setBulkInput] = useState('');
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [testingIds, setTestingIds] = useState<Set<string>>(new Set());
  const [testSuccessById, setTestSuccessById] = useState<
    Record<string, { latencyMs?: number; model?: string }>
  >({});
  const [formFeedback, setFormFeedback] = useState<{
    tone: 'error' | 'success';
    text: string;
  } | null>(null);

  if (!isOpen) return null;

  const enabledCount = backupKeys.filter((k) => k.enabled).length;
  const totalActiveKeys = (hasEnvApiKey ? 1 : 0) + enabledCount;
  const envStatus: KeySessionStatus = keyStatuses[ENV_PRIMARY_STATUS_ID] ?? 'Ready';
  const envFailureReason = keyFailureReasons[ENV_PRIMARY_STATUS_ID];
  const envTestSuccess = testSuccessById[ENV_PRIMARY_STATUS_ID];
  const isTestingEnv = testingIds.has(ENV_PRIMARY_STATUS_ID);

  async function handleRunKeyTest(
    keyId: string,
    payload: { apiKey?: string; useEnvPrimary?: boolean }
  ) {
    if (testingIds.has(keyId)) return;
    setTestingIds((prev) => {
      const next = new Set(prev);
      next.add(keyId);
      return next;
    });

    try {
      const result = await testBackupApiKey(payload);
      onKeyTestResult(keyId, result);
      if (result.ok) {
        setTestSuccessById((prev) => ({
          ...prev,
          [keyId]: { latencyMs: result.latencyMs, model: result.model },
        }));
      } else {
        setTestSuccessById((prev) => {
          if (!(keyId in prev)) return prev;
          const next = { ...prev };
          delete next[keyId];
          return next;
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error while testing key.';
      onKeyTestResult(keyId, {
        ok: false,
        status: 500,
        code: 'unknown',
        reason: msg,
      });
      setTestSuccessById((prev) => {
        if (!(keyId in prev)) return prev;
        const next = { ...prev };
        delete next[keyId];
        return next;
      });
    } finally {
      setTestingIds((prev) => {
        const next = new Set(prev);
        next.delete(keyId);
        return next;
      });
    }
  }

  function toggleReveal(id: string) {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleAddSingle(e: FormEvent) {
    e.preventDefault();
    const trimmedKey = keyInput.trim();
    if (!trimmedKey) {
      setFormFeedback({ tone: 'error', text: 'Paste a Gemini API key (AIza... or AQ....).' });
      return;
    }

    if (backupKeys.some((item) => item.key.trim() === trimmedKey)) {
      setFormFeedback({ tone: 'error', text: 'That backup API key is already in your pool.' });
      return;
    }

    const nextItem: BackupApiKeyItem = {
      id: generateBackupKeyId(),
      label: labelInput.trim() || `Backup Key #${backupKeys.length + 1}`,
      key: trimmedKey,
      enabled: true,
    };

    onChangeBackupKeys([...backupKeys, nextItem]);
    setLabelInput('');
    setKeyInput('');
    setShowKeyInput(false);
    setFormFeedback({
      tone: 'success',
      text: `Added "${nextItem.label}" (${maskBackupKeyForDisplay(nextItem.key)}) to your failover pool.`,
    });
  }

  function handleAddBulk(e: FormEvent) {
    e.preventDefault();
    if (!bulkInput.trim()) {
      setFormFeedback({ tone: 'error', text: 'Paste one or more API keys (one per line).' });
      return;
    }

    const { added, skippedDuplicates } = parseMultiLineBackupKeys(bulkInput, backupKeys);
    if (added.length === 0) {
      setFormFeedback({
        tone: 'error',
        text:
          skippedDuplicates > 0
            ? `All ${skippedDuplicates} pasted key(s) are already in your pool.`
            : 'No valid API keys found in pasted text.',
      });
      return;
    }

    onChangeBackupKeys([...backupKeys, ...added]);
    setBulkInput('');
    const dupSuffix =
      skippedDuplicates > 0
        ? ` (${skippedDuplicates} duplicate${skippedDuplicates === 1 ? '' : 's'} skipped)`
        : '';
    setFormFeedback({
      tone: 'success',
      text: `Added ${added.length} backup key${added.length === 1 ? '' : 's'}${dupSuffix}.`,
    });
  }

  function handleToggleEnabled(id: string) {
    onChangeBackupKeys(
      backupKeys.map((item) => (item.id === id ? { ...item, enabled: !item.enabled } : item))
    );
  }

  function handleMove(index: number, direction: 'up' | 'down') {
    onChangeBackupKeys(reorderBackupApiKeys(backupKeys, index, direction));
  }

  function handleRemove(id: string) {
    onChangeBackupKeys(backupKeys.filter((item) => item.id !== id));
    setRevealedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-keys-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl bg-[#0F1520] border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-800 shrink-0">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 p-2 rounded-lg bg-emerald-950/70 border border-emerald-800/70 text-emerald-400">
              <KeyRound className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id="backup-keys-modal-title" className="text-base font-semibold text-slate-100">
                Backup API Keys &amp; Automatic Failover Pool
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Automatically rotates through your keys on 429 quota or auth errors using the exact
                same <span className="font-mono text-slate-300">.env</span> model &amp; thinking
                config.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Backup API Keys modal"
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded-md hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 space-y-5 overflow-y-auto">
          {/* Active Failover Order List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Failover Order ({totalActiveKeys} Active Key{totalActiveKeys === 1 ? '' : 's'})
              </h3>
              <span className="text-[11px] text-slate-500 font-mono">
                60s cooldown on quota hits
              </span>
            </div>

            {/* #1 Primary Server .env Key */}
            <div className="px-3.5 py-3 bg-[#090D14] border border-slate-800 rounded-lg space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="inline-flex items-center justify-center w-6 h-6 text-[11px] font-mono font-semibold text-emerald-300 bg-emerald-950/70 border border-emerald-800/70 rounded shrink-0">
                    #1
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Server className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                      <span className="text-xs font-semibold text-slate-100">Server .env Key</span>
                      <span className="text-[11px] font-mono text-slate-500">
                        {hasEnvApiKey ? envKeyMasked || 'Configured' : 'Not configured in .env'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {hasEnvApiKey
                        ? 'Always tried first automatically (read-only from server environment).'
                        : 'No server key detected — enabled backup keys below will be used automatically.'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    data-testid={`key-status-${ENV_PRIMARY_STATUS_ID}`}
                    className={`px-2 py-0.5 text-[11px] font-mono font-medium border rounded ${
                      hasEnvApiKey
                        ? statusBadgeStyle(envStatus)
                        : 'text-slate-500 bg-slate-900 border-slate-800'
                    }`}
                  >
                    {hasEnvApiKey ? envStatus : 'Unset'}
                  </span>
                  <button
                    type="button"
                    disabled={!hasEnvApiKey || isTestingEnv}
                    onClick={() =>
                      void handleRunKeyTest(ENV_PRIMARY_STATUS_ID, { useEnvPrimary: true })
                    }
                    aria-label="Test Server .env Key"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 rounded transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    {isTestingEnv ? (
                      <Loader2 className="w-3 h-3 animate-spin text-cyan-400" aria-hidden="true" />
                    ) : (
                      <FlaskConical className="w-3 h-3 text-cyan-400" aria-hidden="true" />
                    )}
                    <span>{isTestingEnv ? 'Testing...' : 'Test'}</span>
                  </button>
                </div>
              </div>

              {envFailureReason && (
                <div
                  data-testid={`key-failure-reason-${ENV_PRIMARY_STATUS_ID}`}
                  className={`pl-9 text-[11px] font-mono leading-snug break-words ${failureReasonTextClass(
                    envStatus
                  )}`}
                >
                  {envFailureReason}
                </div>
              )}

              {!envFailureReason && envTestSuccess && (
                <div
                  data-testid={`key-test-success-${ENV_PRIMARY_STATUS_ID}`}
                  className="pl-9 flex items-center gap-1.5 text-[11px] font-mono text-emerald-300"
                >
                  <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>
                    OK
                    {typeof envTestSuccess.latencyMs === 'number'
                      ? ` · ${envTestSuccess.latencyMs}ms`
                      : ''}
                    {envTestSuccess.model ? ` · ${envTestSuccess.model}` : ''}
                  </span>
                </div>
              )}
            </div>

            {/* User Backup Keys */}
            {backupKeys.length === 0 ? (
              <div className="px-4 py-4 bg-[#090D14]/60 border border-dashed border-slate-800 rounded-lg text-xs text-slate-400 text-center">
                No backup keys added yet. Add one or more keys below so batch runs never stall on
                rate limits.
              </div>
            ) : (
              <div className="space-y-2">
                {backupKeys.map((item, idx) => {
                  const isRevealed = revealedIds.has(item.id);
                  const sessionStatus: KeySessionStatus = keyStatuses[item.id] ?? 'Ready';
                  const failureReason = keyFailureReasons[item.id];
                  const testSuccess = testSuccessById[item.id];
                  const isTesting = testingIds.has(item.id);

                  return (
                    <div
                      key={item.id}
                      className={`px-3.5 py-2.5 bg-[#090D14] border rounded-lg transition-colors space-y-2 ${
                        item.enabled
                          ? 'border-slate-800 hover:border-slate-700'
                          : 'border-slate-800/60 opacity-60'
                      }`}
                    >
                      <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <span className="inline-flex items-center justify-center w-6 h-6 text-[11px] font-mono font-semibold text-slate-400 bg-slate-900 border border-slate-800 rounded shrink-0">
                            #{idx + 2}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-medium text-slate-100 truncate">
                                {item.label}
                              </span>
                              <span
                                data-testid={`key-status-${item.id}`}
                                className={`px-1.5 py-0.5 text-[10px] font-mono border rounded ${statusBadgeStyle(
                                  sessionStatus
                                )}`}
                              >
                                {sessionStatus}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <code className="text-[11px] font-mono text-slate-400 break-all">
                                {isRevealed ? item.key : maskBackupKeyForDisplay(item.key)}
                              </code>
                              <button
                                type="button"
                                onClick={() => toggleReveal(item.id)}
                                aria-label={
                                  isRevealed
                                    ? `Hide API key for ${item.label}`
                                    : `Show API key for ${item.label}`
                                }
                                className="p-1 text-slate-500 hover:text-slate-200 rounded transition-colors cursor-pointer"
                              >
                                {isRevealed ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Controls: Test, Enable/Disable, Move Up/Down, Remove */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isTesting}
                            onClick={() => void handleRunKeyTest(item.id, { apiKey: item.key })}
                            aria-label={`Test ${item.label}`}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 rounded transition-colors cursor-pointer disabled:cursor-not-allowed"
                          >
                            {isTesting ? (
                              <Loader2
                                className="w-3 h-3 animate-spin text-cyan-400"
                                aria-hidden="true"
                              />
                            ) : (
                              <FlaskConical className="w-3 h-3 text-cyan-400" aria-hidden="true" />
                            )}
                            <span>{isTesting ? 'Testing...' : 'Test'}</span>
                          </button>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={item.enabled}
                            aria-label={`${item.enabled ? 'Disable' : 'Enable'} ${item.label}`}
                            onClick={() => handleToggleEnabled(item.id)}
                            className={`px-2 py-1 text-[11px] font-medium border rounded transition-colors cursor-pointer ${
                              item.enabled
                                ? 'text-emerald-300 bg-emerald-950/60 border-emerald-800/70 hover:bg-emerald-900/50'
                                : 'text-slate-400 bg-slate-900 border-slate-700 hover:text-slate-200'
                            }`}
                          >
                            {item.enabled ? 'Enabled' : 'Disabled'}
                          </button>

                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMove(idx, 'up')}
                            aria-label={`Move ${item.label} up`}
                            title="Move up"
                            className="p-1.5 text-slate-400 hover:text-slate-100 disabled:opacity-30 hover:bg-slate-800 rounded transition-colors cursor-pointer disabled:cursor-not-allowed"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={idx === backupKeys.length - 1}
                            onClick={() => handleMove(idx, 'down')}
                            aria-label={`Move ${item.label} down`}
                            title="Move down"
                            className="p-1.5 text-slate-400 hover:text-slate-100 disabled:opacity-30 hover:bg-slate-800 rounded transition-colors cursor-pointer disabled:cursor-not-allowed"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleRemove(item.id)}
                            aria-label={`Remove ${item.label}`}
                            title="Remove key"
                            className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-rose-950/40 rounded transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {failureReason && (
                        <div
                          data-testid={`key-failure-reason-${item.id}`}
                          className={`pl-9 text-[11px] font-mono leading-snug break-words ${failureReasonTextClass(
                            sessionStatus
                          )}`}
                        >
                          {failureReason}
                        </div>
                      )}

                      {!failureReason && testSuccess && (
                        <div
                          data-testid={`key-test-success-${item.id}`}
                          className="pl-9 flex items-center gap-1.5 text-[11px] font-mono text-emerald-300"
                        >
                          <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>
                            OK
                            {typeof testSuccess.latencyMs === 'number'
                              ? ` · ${testSuccess.latencyMs}ms`
                              : ''}
                            {testSuccess.model ? ` · ${testSuccess.model}` : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Add New Backup Key(s) */}
          <div className="pt-4 border-t border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Add Backup Gemini API Keys
              </h3>
              <div
                role="tablist"
                aria-label="Add backup key mode"
                className="inline-flex items-center bg-[#090D14] border border-slate-800 rounded-md p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={addMode === 'single'}
                  onClick={() => {
                    setAddMode('single');
                    setFormFeedback(null);
                  }}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                    addMode === 'single'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Single Key
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={addMode === 'bulk'}
                  onClick={() => {
                    setAddMode('bulk');
                    setFormFeedback(null);
                  }}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                    addMode === 'bulk'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Bulk Paste (Multi-Line)
                </button>
              </div>
            </div>

            {formFeedback && (
              <div
                role={formFeedback.tone === 'error' ? 'alert' : 'status'}
                className={`px-3 py-2 text-xs rounded-md border ${
                  formFeedback.tone === 'error'
                    ? 'text-rose-200 bg-rose-950/60 border-rose-800/70'
                    : 'text-emerald-200 bg-emerald-950/60 border-emerald-800/70'
                }`}
              >
                {formFeedback.text}
              </div>
            )}

            {addMode === 'single' ? (
              <form onSubmit={handleAddSingle} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label
                      htmlFor="backup-key-label"
                      className="block text-[11px] font-medium text-slate-400 mb-1"
                    >
                      Nickname (Optional)
                    </label>
                    <input
                      id="backup-key-label"
                      type="text"
                      value={labelInput}
                      onChange={(e) => setLabelInput(e.target.value)}
                      placeholder={`e.g. Gmail #${backupKeys.length + 2}`}
                      className="w-full px-3 py-2 text-xs bg-[#090D14] border border-slate-700/80 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="backup-key-secret"
                      className="block text-[11px] font-medium text-slate-400 mb-1"
                    >
                      Gemini API Key (AIza... or AQ....)
                    </label>
                    <div className="relative flex items-center">
                      <input
                        id="backup-key-secret"
                        type={showKeyInput ? 'text' : 'password'}
                        value={keyInput}
                        onChange={(e) => setKeyInput(e.target.value)}
                        placeholder="AIzaSy... or AQ...."
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full pl-3 pr-9 py-2 text-xs font-mono bg-[#090D14] border border-slate-700/80 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowKeyInput((prev) => !prev)}
                        aria-label={showKeyInput ? 'Hide API key input' : 'Show API key input'}
                        className="absolute right-2.5 text-slate-500 hover:text-slate-200 cursor-pointer"
                      >
                        {showKeyInput ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Add Backup Key</span>
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleAddBulk} className="space-y-2.5">
                <label
                  htmlFor="backup-keys-bulk"
                  className="block text-[11px] font-medium text-slate-400"
                >
                  Paste one key per line (supports optional{' '}
                  <span className="font-mono text-slate-300">Label: API_KEY</span> format)
                </label>
                <textarea
                  id="backup-keys-bulk"
                  rows={4}
                  value={bulkInput}
                  onChange={(e) => setBulkInput(e.target.value)}
                  placeholder={
                    'Gmail #2: AIzaSy...\nPro Account #3: AQ....\nAIzaSy...'
                  }
                  spellCheck={false}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#090D14] border border-slate-700/80 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 resize-y"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Add Pasted Keys</span>
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="flex items-start gap-2 px-3 py-2.5 bg-slate-900/70 border border-slate-800 rounded-lg text-[11px] text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Backup keys are stored locally in this browser only and forwarded securely during
              analysis/ranking failover. Keys are never logged or written to server disk.
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-800 bg-[#0B1019] shrink-0">
          <div className="text-xs text-slate-400 font-mono">
            {hasEnvApiKey
              ? enabledCount > 0
                ? `Server .env + ${enabledCount} Backup${enabledCount === 1 ? '' : 's'}`
                : 'Server .env only'
              : `${enabledCount} Backup Key${enabledCount === 1 ? '' : 's'} active`}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
