import type {
  BackupApiKeyItem,
  BackupApiKeyPayload,
  KeyFailureCode,
  KeySessionStatus,
} from '../types/jobs';

export function mapFailureCodeToSessionStatus(code: KeyFailureCode | undefined): KeySessionStatus {
  switch (code) {
    case 'quota':
      return 'Quota Hit';
    case 'auth':
      return 'Invalid Key';
    case 'not_found':
      return 'Model 404';
    case 'transient':
    case 'unknown':
    default:
      return 'Error';
  }
}

export const BACKUP_KEYS_STORAGE_KEY = 'upwork_analyzer_backup_gemini_keys_v1';

export function maskBackupKeyForDisplay(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return '••••';
  if (trimmed.length <= 8) {
    return `••••${trimmed.slice(-3)}`;
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function generateBackupKeyId(): string {
  return `bkey-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function loadBackupApiKeys(): BackupApiKeyItem[] {
  try {
    const raw = window.localStorage.getItem(BACKUP_KEYS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is BackupApiKeyItem =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          typeof item.key === 'string' &&
          item.key.trim().length > 0
      )
      .map((item, idx) => ({
        id: item.id,
        label:
          typeof item.label === 'string' && item.label.trim()
            ? item.label.trim()
            : `Backup Key #${idx + 1}`,
        key: item.key.trim(),
        enabled: item.enabled !== false,
      }));
  } catch {
    return [];
  }
}

export function saveBackupApiKeys(keys: BackupApiKeyItem[]): void {
  try {
    window.localStorage.setItem(BACKUP_KEYS_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // Ignore browser storage quota errors
  }
}

export function toEnabledBackupPayloads(keys: BackupApiKeyItem[]): BackupApiKeyPayload[] {
  return keys
    .filter((item) => item.enabled && item.key.trim().length > 0)
    .map((item) => ({
      id: item.id,
      label: item.label,
      key: item.key.trim(),
    }));
}

export function parseMultiLineBackupKeys(
  rawText: string,
  existingKeys: BackupApiKeyItem[]
): { added: BackupApiKeyItem[]; skippedDuplicates: number } {
  const existingSet = new Set(existingKeys.map((k) => k.key.trim()));
  const added: BackupApiKeyItem[] = [];
  let skippedDuplicates = 0;

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let nextNumber = existingKeys.length;

  for (const line of lines) {
    let label = '';
    let key = line;

    // Support optional "Label: key" or "Label | key" or "Label, key"
    const colonMatch = line.match(/^([^:=|,]{1,50})[:|,]\s*(\S+)$/);
    if (colonMatch) {
      label = colonMatch[1].trim();
      key = colonMatch[2].trim();
    } else {
      key = line.trim();
    }

    if (!key) continue;

    if (existingSet.has(key)) {
      skippedDuplicates += 1;
      continue;
    }

    existingSet.add(key);
    nextNumber += 1;
    added.push({
      id: generateBackupKeyId(),
      label: label || `Backup Key #${nextNumber}`,
      key,
      enabled: true,
    });
  }

  return { added, skippedDuplicates };
}

export function reorderBackupApiKeys(
  keys: BackupApiKeyItem[],
  index: number,
  direction: 'up' | 'down'
): BackupApiKeyItem[] {
  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || index >= keys.length || targetIndex < 0 || targetIndex >= keys.length) {
    return keys;
  }
  const next = [...keys];
  const [moved] = next.splice(index, 1);
  next.splice(targetIndex, 0, moved);
  return next;
}
