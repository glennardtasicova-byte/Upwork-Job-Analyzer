import fs from 'node:fs';
import path from 'node:path';
import type { CandidateProfile, PortfolioSystem } from '../src/types/jobs.ts';
import { sanitizeExternalUrl } from '../src/utils/jobLogic.ts';

const MAX_LIVE_SYSTEMS = 30;

function readBoundedString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.slice(0, maxLen);
}

/**
 * Strictly validates and normalizes an incoming CandidateProfile payload before persisting
 * to ./data/profile.json (drops unknown keys, bounds field lengths, and blocks unsafe URLs).
 */
export function validateAndSanitizeProfilePayload(
  raw: unknown
): { ok: true; profile: CandidateProfile } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Profile payload must be a JSON object.' };
  }

  const record = raw as Record<string, unknown>;
  const name = readBoundedString(record.name, 120).trim();
  if (!name) {
    return { ok: false, error: 'Profile name is required.' };
  }

  if (!Array.isArray(record.liveSystems)) {
    return { ok: false, error: 'Profile liveSystems must be an array.' };
  }

  if (record.liveSystems.length > MAX_LIVE_SYSTEMS) {
    return { ok: false, error: `Profile supports up to ${MAX_LIVE_SYSTEMS} live systems.` };
  }

  const rawPortfolioUrl = readBoundedString(record.portfolioUrl, 500).trim();
  let safePortfolioUrl = '';
  if (rawPortfolioUrl) {
    const validatedUrl = sanitizeExternalUrl(rawPortfolioUrl);
    if (!validatedUrl) {
      return {
        ok: false,
        error: 'Portfolio URL must be a valid http:// or https:// URL.',
      };
    }
    safePortfolioUrl = validatedUrl;
  }

  const liveSystems: PortfolioSystem[] = [];
  for (let i = 0; i < record.liveSystems.length; i++) {
    const item = record.liveSystems[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `Invalid liveSystems entry at index ${i}.` };
    }
    const sys = item as Record<string, unknown>;
    const id = readBoundedString(sys.id, 80).trim() || `sys-${i + 1}`;
    const code = readBoundedString(sys.code, 40).trim() || `SYS-${i + 1}`;
    const sysName = readBoundedString(sys.name, 200).trim() || 'Untitled System';
    liveSystems.push({
      id,
      code,
      name: sysName,
      summary: readBoundedString(sys.summary, 4000),
      stack: readBoundedString(sys.stack, 2000),
      proofImpact: readBoundedString(sys.proofImpact, 1200),
    });
  }

  const profile: CandidateProfile = {
    name,
    headline: readBoundedString(record.headline, 300),
    targetRate: readBoundedString(record.targetRate, 300),
    upworkStatus: readBoundedString(record.upworkStatus, 1500),
    engineeringBackground: readBoundedString(record.engineeringBackground, 2500),
    coreTechStack: readBoundedString(record.coreTechStack, 6000),
    portfolioUrl: safePortfolioUrl,
    complianceRule: readBoundedString(record.complianceRule, 2000),
    evaluationRubricNotes: readBoundedString(record.evaluationRubricNotes, 6000),
    liveSystems,
  };

  return { ok: true, profile };
}

export function readServerProfile(filePath: string): {
  exists: boolean;
  profile: CandidateProfile | null;
  updatedAt?: string;
} {
  try {
    if (!fs.existsSync(filePath)) {
      return { exists: false, profile: null };
    }
    const rawText = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(rawText) as
      | { profile?: unknown; updatedAt?: unknown }
      | CandidateProfile;

    const candidate =
      parsed && typeof parsed === 'object' && 'profile' in parsed && parsed.profile
        ? parsed.profile
        : parsed;
    const validated = validateAndSanitizeProfilePayload(candidate);
    if (!validated.ok) {
      return { exists: false, profile: null };
    }

    const updatedAt =
      parsed &&
      typeof parsed === 'object' &&
      'updatedAt' in parsed &&
      typeof parsed.updatedAt === 'string'
        ? parsed.updatedAt
        : undefined;

    return {
      exists: true,
      profile: validated.profile,
      updatedAt,
    };
  } catch {
    return { exists: false, profile: null };
  }
}

export function writeServerProfile(
  filePath: string,
  profile: CandidateProfile
): { updatedAt: string } {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  const updatedAt = new Date().toISOString();
  const payload = JSON.stringify(
    {
      version: 1,
      updatedAt,
      profile,
    },
    null,
    2
  );

  // Atomic temp-file write + rename prevents partial JSON writes under concurrent requests
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, payload, 'utf8');
  fs.renameSync(tmpPath, filePath);

  return { updatedAt };
}
