import crypto from 'node:crypto';
import type {
  KeyFailureCode,
  KeyFailureSummary,
  KeyUsedMeta,
} from '../src/types/jobs.ts';

export const ENV_PRIMARY_KEY_ID = 'env-primary';
export const DEFAULT_COOLDOWN_MS = 60_000;
const MAX_BACKUP_KEYS = 25;
const MAX_KEY_LENGTH = 256;
const MAX_LABEL_LENGTH = 60;

export interface PoolKeyCandidate {
  id: string;
  label: string;
  key: string;
  keyHash: string;
  masked: string;
  source: 'env' | 'backup';
}

export interface ClassifiedKeyError {
  code: KeyFailureCode;
  reason: string;
  shouldFailover: boolean;
  triggerCooldown: boolean;
  httpStatus: number;
}

export class AllKeysExhaustedError extends Error {
  statusCode: number;
  allKeysExhausted = true;
  failures: KeyFailureSummary[];

  constructor(message: string, statusCode: number, failures: KeyFailureSummary[]) {
    super(message);
    this.name = 'AllKeysExhaustedError';
    this.statusCode = statusCode;
    this.failures = failures;
  }
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function maskApiKeySuffix(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return '•••';
  if (trimmed.length <= 4) return `•••${trimmed}`;
  return `•••${trimmed.slice(-4)}`;
}

export function sanitizeSecretFromText(text: string): string {
  return text
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, 'AIza••••[redacted]')
    .replace(/AQ\.[0-9A-Za-z._-]{10,}/g, 'AQ.••••[redacted]')
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[redacted]');
}

const MAX_ERROR_DETAIL_LENGTH = 160;

/**
 * Extracts a concise, human-readable Google API error detail (stripping API keys and
 * unwrapping JSON-encoded SDK error envelopes when present).
 */
export function extractReadableGoogleErrorDetail(
  rawMessage: string,
  maxLength = MAX_ERROR_DETAIL_LENGTH
): string {
  const sanitized = sanitizeSecretFromText(rawMessage || '').trim();
  if (!sanitized) return '';

  let extracted = sanitized;

  // @google/genai ApiError often embeds JSON like `{"error":{"code":404,"message":"models/... is not found..."}}`
  const jsonStart = sanitized.indexOf('{');
  if (jsonStart >= 0) {
    const candidateJson = sanitized.slice(jsonStart);
    try {
      const parsed = JSON.parse(candidateJson) as {
        error?: { message?: unknown };
        message?: unknown;
      };
      const innerMsg =
        typeof parsed?.error?.message === 'string'
          ? parsed.error.message
          : typeof parsed?.message === 'string'
            ? parsed.message
            : '';
      if (innerMsg.trim()) {
        extracted = sanitizeSecretFromText(innerMsg.trim());
      }
    } catch {
      // Fall back to regex extraction for truncated JSON payloads
      const msgMatch = candidateJson.match(/"message"\s*:\s*"([^"]+)"/);
      if (msgMatch?.[1]) {
        extracted = sanitizeSecretFromText(msgMatch[1].replace(/\\n/g, ' ').replace(/\\"/g, '"'));
      }
    }
  }

  const collapsed = extracted.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLength) return collapsed;
  return `${collapsed.slice(0, maxLength - 1).trimEnd()}…`;
}

export function normalizeBackupKeyInputs(
  input: unknown
): Array<{ id?: string; label?: string; key: string }> {
  if (!Array.isArray(input)) return [];
  const results: Array<{ id?: string; label?: string; key: string }> = [];

  for (const entry of input) {
    if (results.length >= MAX_BACKUP_KEYS) break;

    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (trimmed && trimmed.length <= MAX_KEY_LENGTH) {
        results.push({ key: trimmed });
      }
      continue;
    }

    if (entry && typeof entry === 'object') {
      const rec = entry as { id?: unknown; label?: unknown; key?: unknown };
      if (typeof rec.key !== 'string') continue;
      const trimmedKey = rec.key.trim();
      if (!trimmedKey || trimmedKey.length > MAX_KEY_LENGTH) continue;

      const label =
        typeof rec.label === 'string' && rec.label.trim()
          ? rec.label.trim().slice(0, MAX_LABEL_LENGTH)
          : undefined;
      const id =
        typeof rec.id === 'string' && rec.id.trim()
          ? rec.id.trim().slice(0, 80)
          : undefined;

      results.push({ id, label, key: trimmedKey });
    }
  }

  return results;
}

export function buildKeyPool(
  envApiKey: string | undefined,
  backupInput: unknown
): PoolKeyCandidate[] {
  const pool: PoolKeyCandidate[] = [];
  const seenHashes = new Set<string>();

  const primaryTrimmed = envApiKey?.trim();
  if (primaryTrimmed && primaryTrimmed !== 'MY_GEMINI_API_KEY') {
    const keyHash = hashApiKey(primaryTrimmed);
    seenHashes.add(keyHash);
    pool.push({
      id: ENV_PRIMARY_KEY_ID,
      label: 'Server .env Key',
      key: primaryTrimmed,
      keyHash,
      masked: maskApiKeySuffix(primaryTrimmed),
      source: 'env',
    });
  }

  const normalizedBackups = normalizeBackupKeyInputs(backupInput);
  let backupOrdinal = 0;

  for (const item of normalizedBackups) {
    backupOrdinal += 1;
    const keyHash = hashApiKey(item.key);
    if (seenHashes.has(keyHash)) continue;
    seenHashes.add(keyHash);

    pool.push({
      id: item.id || `backup-${backupOrdinal}`,
      label: item.label || `Backup Key #${backupOrdinal}`,
      key: item.key,
      keyHash,
      masked: maskApiKeySuffix(item.key),
      source: 'backup',
    });
  }

  return pool;
}

export class KeyCooldownStore {
  private readonly cooldowns = new Map<string, number>();
  private readonly ttlMs: number;

  constructor(ttlMs = DEFAULT_COOLDOWN_MS) {
    this.ttlMs = ttlMs;
  }

  markCooldown(keyHash: string, now = Date.now()): void {
    this.clearExpired(now);
    this.cooldowns.set(keyHash, now + this.ttlMs);
  }

  isInCooldown(keyHash: string, now = Date.now()): boolean {
    const expiresAt = this.cooldowns.get(keyHash);
    if (expiresAt === undefined) return false;
    if (expiresAt <= now) {
      this.cooldowns.delete(keyHash);
      return false;
    }
    return true;
  }

  clearCooldown(keyHash: string): void {
    this.cooldowns.delete(keyHash);
  }

  clearExpired(now = Date.now()): void {
    for (const [hash, expiresAt] of this.cooldowns.entries()) {
      if (expiresAt <= now) {
        this.cooldowns.delete(hash);
      }
    }
  }

  orderCandidates(pool: PoolKeyCandidate[], now = Date.now()): PoolKeyCandidate[] {
    this.clearExpired(now);
    const ready: PoolKeyCandidate[] = [];
    const cooling: PoolKeyCandidate[] = [];

    for (const candidate of pool) {
      if (this.isInCooldown(candidate.keyHash, now)) {
        cooling.push(candidate);
      } else {
        ready.push(candidate);
      }
    }

    // Try non-cooled-down keys first; keep cooled-down keys as a final fallback pass
    return [...ready, ...cooling];
  }
}

export function classifyGeminiKeyError(err: unknown): ClassifiedKeyError {
  const e = err as {
    name?: string;
    code?: string;
    status?: number;
    statusCode?: number;
    message?: string;
  };
  const status = e?.statusCode ?? e?.status ?? 0;
  const rawMessage = typeof e?.message === 'string' ? e.message : '';
  const lower = rawMessage.toLowerCase();
  const detail = extractReadableGoogleErrorDetail(rawMessage, MAX_ERROR_DETAIL_LENGTH);

  if (e?.name === 'StreamStallError' || e?.code === 'stream_stall') {
    const reason =
      detail && /stream stalled/i.test(detail)
        ? detail
        : 'Stream stalled (no chunks for 90s) — failing over to next API key';
    return {
      code: 'transient',
      reason,
      shouldFailover: true,
      triggerCooldown: true,
      httpStatus: 504,
    };
  }

  if (
    status === 499 ||
    e?.name === 'AbortError' ||
    e?.name === 'JobAnalysisCancelledError'
  ) {
    return {
      code: 'unknown',
      reason: 'Cancelled by user',
      shouldFailover: false,
      triggerCooldown: false,
      httpStatus: 499,
    };
  }

  if (
    status === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return {
      code: 'quota',
      reason: detail ? `Quota / Rate Limit (429): ${detail}` : 'Quota / Rate Limit (429)',
      shouldFailover: true,
      triggerCooldown: true,
      httpStatus: 429,
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthenticated') ||
    lower.includes('unauthorized')
  ) {
    const authStatus = status === 401 ? 401 : 403;
    return {
      code: 'auth',
      reason: detail
        ? `Invalid/Unauthorized (${authStatus}): ${detail}`
        : `Invalid/Unauthorized (${authStatus})`,
      shouldFailover: true,
      triggerCooldown: false,
      httpStatus: authStatus,
    };
  }

  if (status === 404 || lower.includes('not_found')) {
    return {
      code: 'not_found',
      reason: detail ? `Model Not Found (404): ${detail}` : 'Model Not Found (404)',
      shouldFailover: true,
      triggerCooldown: false,
      httpStatus: 404,
    };
  }

  if (
    (typeof status === 'number' && status >= 500) ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('internal') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset')
  ) {
    const upstreamStatus = typeof status === 'number' && status >= 500 ? status : 503;
    return {
      code: 'transient',
      reason: detail
        ? `Upstream Error (${upstreamStatus}): ${detail}`
        : `Transient Upstream Error (${upstreamStatus})`,
      shouldFailover: true,
      triggerCooldown: false,
      httpStatus: upstreamStatus,
    };
  }

  // Non-key 400 validation errors should not burn other keys in the pool
  if (status === 400) {
    return {
      code: 'unknown',
      reason: detail ? `Bad Request (400): ${detail}` : 'Bad Request (400)',
      shouldFailover: false,
      triggerCooldown: false,
      httpStatus: 400,
    };
  }

  const fallbackStatus = status >= 400 && status < 600 ? status : 500;
  return {
    code: 'unknown',
    reason: detail ? `API Error (${fallbackStatus}): ${detail}` : `Unexpected API Error (${fallbackStatus})`,
    shouldFailover: true,
    triggerCooldown: false,
    httpStatus: fallbackStatus,
  };
}

function failureCategoryLabel(code: KeyFailureCode): string {
  switch (code) {
    case 'quota':
      return 'Quota (429)';
    case 'not_found':
      return 'Model Not Found (404)';
    case 'auth':
      return 'Invalid/Auth (401/403)';
    case 'transient':
      return 'Upstream Error (5xx)';
    default:
      return 'Error';
  }
}

export function buildAllKeysFailureSummary(failures: KeyFailureSummary[]): string {
  if (failures.length === 0) {
    return 'All configured Gemini API keys failed.';
  }

  if (failures.length === 1) {
    const only = failures[0];
    return `Gemini API key (${only.label}) failed — ${only.reason}.`;
  }

  const grouped = new Map<KeyFailureCode, string[]>();
  for (const failure of failures) {
    const existing = grouped.get(failure.code);
    if (existing) existing.push(failure.label);
    else grouped.set(failure.code, [failure.label]);
  }

  const orderedCodes: KeyFailureCode[] = ['quota', 'not_found', 'auth', 'transient', 'unknown'];
  const segments: string[] = [];
  for (const code of orderedCodes) {
    const labels = grouped.get(code);
    if (!labels || labels.length === 0) continue;
    segments.push(`${failureCategoryLabel(code)}: ${labels.join(', ')}`);
  }

  return `All ${failures.length} Gemini API keys failed — ${segments.join(' | ')}. Open Backup API Keys to inspect per-key errors or test individual keys.`;
}

export function formatPoolKeyLabel(candidate: Pick<PoolKeyCandidate, 'label' | 'masked' | 'source'>): string {
  const baseLabel = candidate.source === 'env' ? 'Server .env' : candidate.label;
  return `${baseLabel} (${candidate.masked})`;
}

export async function executeWithKeyFailover<T>(params: {
  envApiKey: string | undefined;
  backupApiKeys?: unknown;
  cooldownStore: KeyCooldownStore;
  runWithKey: (apiKey: string, candidate: PoolKeyCandidate) => Promise<T>;
  onAttemptKey?: (info: {
    candidate: PoolKeyCandidate;
    keyLabel: string;
    attemptIndex: number;
    isFailover: boolean;
    priorFailureCount: number;
  }) => void;
  now?: () => number;
}): Promise<{
  data: T;
  keyUsed: KeyUsedMeta;
  failures: KeyFailureSummary[];
}> {
  const nowFn = params.now ?? (() => Date.now());
  const pool = buildKeyPool(params.envApiKey, params.backupApiKeys);

  if (pool.length === 0) {
    throw new AllKeysExhaustedError(
      'No Gemini API keys are configured. Add GEMINI_API_KEY in .env or add a Backup API Key in the Backup API Keys manager.',
      400,
      []
    );
  }

  const ordered = params.cooldownStore.orderCandidates(pool, nowFn());
  const failures: KeyFailureSummary[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const candidate = ordered[i];
    const keyLabel = formatPoolKeyLabel(candidate);
    const isFailover = failures.length > 0 || candidate.source === 'backup';
    params.onAttemptKey?.({
      candidate,
      keyLabel,
      attemptIndex: i,
      isFailover,
      priorFailureCount: failures.length,
    });

    try {
      const data = await params.runWithKey(candidate.key, candidate);
      params.cooldownStore.clearCooldown(candidate.keyHash);
      return {
        data,
        keyUsed: {
          id: candidate.id,
          label: candidate.label,
          masked: candidate.masked,
          failedOver: failures.length > 0 || candidate.source === 'backup',
          attemptedCount: i + 1,
          source: candidate.source,
        },
        failures,
      };
    } catch (err: unknown) {
      const e = err as { name?: string; status?: number; statusCode?: number };
      if (
        e?.statusCode === 499 ||
        e?.status === 499 ||
        e?.name === 'AbortError' ||
        e?.name === 'JobAnalysisCancelledError'
      ) {
        throw err;
      }

      const classified = classifyGeminiKeyError(err);

      if (classified.triggerCooldown) {
        params.cooldownStore.markCooldown(candidate.keyHash, nowFn());
      }

      failures.push({
        id: candidate.id,
        label: candidate.label,
        masked: candidate.masked,
        reason: classified.reason,
        code: classified.code,
      });

      if (!classified.shouldFailover) {
        throw err;
      }

      if (i + 1 < ordered.length) {
        const nextLabel = formatPoolKeyLabel(ordered[i + 1]);
        console.warn(
          `[Gemini KeyPool] ${keyLabel} failed (${classified.reason}) — failing over to ${nextLabel}`
        );
      }
    }
  }

  const allNotFound = failures.length > 0 && failures.every((f) => f.code === 'not_found');
  const allAuth = failures.length > 0 && failures.every((f) => f.code === 'auth');
  const anyQuota = failures.some((f) => f.code === 'quota');
  const statusCode = allNotFound
    ? 404
    : allAuth
      ? 401
      : anyQuota
        ? 429
        : failures[failures.length - 1]?.code === 'not_found'
          ? 404
          : 503;

  const summaryMessage = buildAllKeysFailureSummary(failures);

  throw new AllKeysExhaustedError(summaryMessage, statusCode, failures);
}
