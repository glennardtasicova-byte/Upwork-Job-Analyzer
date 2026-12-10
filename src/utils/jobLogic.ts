import type {
  CandidateProfile,
  EasyToLearnTool,
  GeminiModelId,
  JobAnalysis,
  JobRow,
  JobStatus,
  JobVerdict,
  KpiStats,
  PlainEnglishJobGuide,
  PriorityRankedItem,
  PriorityRankingResult,
  PriorityTier,
  SteepOrRiskyUnknownTool,
  ToolFamiliarityAudit,
  UnfamiliarToolGlossaryItem,
} from '../types/jobs';

export const ALLOWED_MODELS: GeminiModelId[] = ['gemini-2.5-pro', 'gemini-2.5-flash'];

export const VALID_VERDICTS: JobVerdict[] = [
  'STRONG FIT — APPLY',
  'BORDERLINE — CONSIDER',
  'SKIP — DO NOT APPLY',
];

export const VALID_TIERS: PriorityTier[] = [
  'P1 — APPLY FIRST (Must Bid)',
  'P2 — STRONG BACKUP',
  'P3 — OPTIONAL (Only if Extra Connects)',
  'DO NOT APPLY (Save Connects)',
];

/**
 * Validates external URLs to strictly permit http/https protocols and block javascript:/data: XSS schemes.
 */
export function sanitizeExternalUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function clampScore(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function countWords(text: string | undefined | null): number {
  if (!text) return 0;
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}

export interface UpworkComplianceResult {
  isCompliant: boolean;
  warnings: string[];
}

/**
 * Checks a generated Upwork proposal for prohibited off-platform contact details
 * (personal email addresses, phone numbers, WhatsApp/Telegram/Skype handles).
 */
export function checkUpworkCompliance(proposal: string): UpworkComplianceResult {
  const warnings: string[] = [];
  if (!proposal) {
    return { isCompliant: true, warnings };
  }

  // Email check
  if (/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(proposal)) {
    warnings.push('Contains an email address (violates Upwork ToS before contract)');
  }

  // Phone number check (7+ digits separated by spaces/dashes/parens)
  if (/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}/.test(proposal)) {
    warnings.push('Contains a phone number (violates Upwork ToS before contract)');
  }

  // Off-platform messaging apps
  if (/\b(whatsapp|telegram|viber|skype|signal|calendly\.com|zoom\.us)\b/i.test(proposal)) {
    warnings.push('References off-platform messaging/scheduling contact');
  }

  return {
    isCompliant: warnings.length === 0,
    warnings,
  };
}

export function normalizeVerdict(raw: unknown): JobVerdict {
  if (typeof raw === 'string') {
    const upper = raw.toUpperCase();
    if (upper.includes('STRONG')) return 'STRONG FIT — APPLY';
    if (upper.includes('BORDERLINE') || upper.includes('CONSIDER')) return 'BORDERLINE — CONSIDER';
    if (upper.includes('SKIP') || upper.includes('DO NOT')) return 'SKIP — DO NOT APPLY';
  }
  return 'BORDERLINE — CONSIDER';
}

export function normalizePriorityTier(raw: unknown): PriorityTier {
  if (typeof raw === 'string') {
    const upper = raw.toUpperCase();
    if (upper.includes('P1') || upper.includes('APPLY FIRST') || upper.includes('MUST BID')) {
      return 'P1 — APPLY FIRST (Must Bid)';
    }
    if (upper.includes('P2') || upper.includes('BACKUP')) {
      return 'P2 — STRONG BACKUP';
    }
    if (upper.includes('P3') || upper.includes('OPTIONAL')) {
      return 'P3 — OPTIONAL (Only if Extra Connects)';
    }
    if (upper.includes('DO NOT') || upper.includes('SKIP') || upper.includes('SAVE CONNECTS')) {
      return 'DO NOT APPLY (Save Connects)';
    }
  }
  return 'P3 — OPTIONAL (Only if Extra Connects)';
}

function toStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) {
    if (typeof val === 'string' && val.trim()) return [val.trim()];
    return [];
  }
  return val
    .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
    .filter(Boolean);
}

function toTrimmedString(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val).trim();
  return '';
}

function normalizeToolFamiliarity(raw: unknown): ToolFamiliarityAudit | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;

  const knownTools = toStringArray(obj.knownTools);

  const easyToLearnTools: EasyToLearnTool[] = Array.isArray(obj.easyToLearnTools)
    ? obj.easyToLearnTools
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          tool: toTrimmedString(item.tool),
          analogy: toTrimmedString(item.analogy),
          prepHours: toTrimmedString(item.prepHours) || '1–2 hrs',
          howItConnects: toTrimmedString(item.howItConnects),
        }))
        .filter((item) => Boolean(item.tool))
    : [];

  const steepOrRiskyUnknowns: SteepOrRiskyUnknownTool[] = Array.isArray(obj.steepOrRiskyUnknowns)
    ? obj.steepOrRiskyUnknowns
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          tool: toTrimmedString(item.tool),
          whyHard: toTrimmedString(item.whyHard),
          prepHours: toTrimmedString(item.prepHours) || '6+ hrs',
        }))
        .filter((item) => Boolean(item.tool))
    : [];

  if (
    knownTools.length === 0 &&
    easyToLearnTools.length === 0 &&
    steepOrRiskyUnknowns.length === 0
  ) {
    return undefined;
  }

  return {
    knownTools,
    easyToLearnTools,
    steepOrRiskyUnknowns,
  };
}

function normalizePlainEnglishGuide(raw: unknown): PlainEnglishJobGuide | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;

  const whatClientActuallyWants = toTrimmedString(obj.whatClientActuallyWants);
  const unfamiliarToolGlossary: UnfamiliarToolGlossaryItem[] = Array.isArray(
    obj.unfamiliarToolGlossary
  )
    ? obj.unfamiliarToolGlossary
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          term: toTrimmedString(item.term),
          simpleMeaning: toTrimmedString(item.simpleMeaning),
        }))
        .filter((item) => Boolean(item.term && item.simpleMeaning))
    : [];

  const preInterviewPrepChecklist = toStringArray(obj.preInterviewPrepChecklist);

  if (
    !whatClientActuallyWants &&
    unfamiliarToolGlossary.length === 0 &&
    preInterviewPrepChecklist.length === 0
  ) {
    return undefined;
  }

  return {
    whatClientActuallyWants,
    unfamiliarToolGlossary,
    preInterviewPrepChecklist,
  };
}

export function getUnfamiliarToolsList(analysis?: JobAnalysis | null): {
  easyTools: string[];
  steepTools: string[];
  allNewTools: string[];
} {
  const easyTools = (analysis?.toolFamiliarity?.easyToLearnTools ?? [])
    .map((item) => item.tool.trim())
    .filter(Boolean);
  const steepTools = (analysis?.toolFamiliarity?.steepOrRiskyUnknowns ?? [])
    .map((item) => item.tool.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const allNewTools: string[] = [];
  for (const name of [...steepTools, ...easyTools]) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    allNewTools.push(name);
  }

  return { easyTools, steepTools, allNewTools };
}

export function formatUnfamiliarToolsCell(analysis?: JobAnalysis | null): string {
  const { easyTools, steepTools } = getUnfamiliarToolsList(analysis);
  const parts: string[] = [];
  if (steepTools.length > 0) {
    parts.push(`Risky: ${steepTools.join(', ')}`);
  }
  if (easyTools.length > 0) {
    parts.push(`Easy: ${easyTools.join(', ')}`);
  }
  return parts.join(' | ');
}

export function normalizeJobAnalysis(
  raw: Record<string, unknown>,
  modelUsed: GeminiModelId
): JobAnalysis {
  const rawSub = (raw.subScores as Record<string, unknown>) || {};
  const rawBid = (raw.bidStrategy as Record<string, unknown>) || {};
  const hasFamiliarity =
    raw.familiarityScore !== undefined &&
    raw.familiarityScore !== null &&
    raw.familiarityScore !== '';
  const familiarityScore = hasFamiliarity ? clampScore(raw.familiarityScore) : undefined;
  const toolFamiliarity = normalizeToolFamiliarity(raw.toolFamiliarity);
  const plainEnglishGuide = normalizePlainEnglishGuide(raw.plainEnglishGuide);

  return {
    verdict: normalizeVerdict(raw.verdict),
    overallScore: clampScore(raw.overallScore),
    subScores: {
      technicalFit: clampScore(rawSub.technicalFit ?? raw.technicalFit),
      winProbability: clampScore(rawSub.winProbability ?? raw.winProbability),
      connectsROI: clampScore(rawSub.connectsROI ?? raw.connectsROI),
      scopeClarity: clampScore(rawSub.scopeClarity ?? raw.scopeClarity),
    },
    ...(familiarityScore !== undefined ? { familiarityScore } : {}),
    ...(toolFamiliarity ? { toolFamiliarity } : {}),
    ...(plainEnglishGuide ? { plainEnglishGuide } : {}),
    executiveSummary:
      typeof raw.executiveSummary === 'string' && raw.executiveSummary.trim()
        ? raw.executiveSummary.trim()
        : 'No executive summary returned.',
    matchedProof: toStringArray(raw.matchedProof),
    gapsAndTraps: toStringArray(raw.gapsAndTraps),
    redFlags: toStringArray(raw.redFlags),
    implementationBlueprint: toStringArray(raw.implementationBlueprint),
    bidStrategy: {
      suggestedRateOrPrice:
        typeof rawBid.suggestedRateOrPrice === 'string' && rawBid.suggestedRateOrPrice.trim()
          ? rawBid.suggestedRateOrPrice.trim()
          : 'Confirm scope before finalizing rate',
      connectsRecommendation:
        typeof rawBid.connectsRecommendation === 'string' && rawBid.connectsRecommendation.trim()
          ? rawBid.connectsRecommendation.trim()
          : 'Evaluate carefully before spending Connects',
      clarifyingQuestions: toStringArray(rawBid.clarifyingQuestions),
    },
    tailoredProposal:
      typeof raw.tailoredProposal === 'string' ? raw.tailoredProposal.trim() : '',
    analyzedAt: new Date().toISOString(),
    modelUsed,
  };
}

export function normalizePriorityRanking(
  raw: Record<string, unknown>,
  analyzedJobs: JobRow[],
  modelUsed: GeminiModelId
): PriorityRankingResult {
  const validIds = new Set(analyzedJobs.map((j) => j.id));
  const rawList = Array.isArray(raw.rankedJobs) ? (raw.rankedJobs as Record<string, unknown>[]) : [];

  const seen = new Set<string>();
  const normalizedItems: PriorityRankedItem[] = [];

  for (const item of rawList) {
    const jobId = typeof item.jobId === 'string' ? item.jobId : '';
    if (!jobId || !validIds.has(jobId) || seen.has(jobId)) continue;
    seen.add(jobId);
    normalizedItems.push({
      jobId,
      rank: normalizedItems.length + 1,
      tier: normalizePriorityTier(item.tier),
      headToHeadRationale:
        typeof item.headToHeadRationale === 'string' && item.headToHeadRationale.trim()
          ? item.headToHeadRationale.trim()
          : 'Ranked based on overall score, win probability, and portfolio alignment.',
      connectsAction:
        typeof item.connectsAction === 'string' && item.connectsAction.trim()
          ? item.connectsAction.trim()
          : 'Review before spending Connects',
      keyLeveragePoint:
        typeof item.keyLeveragePoint === 'string' && item.keyLeveragePoint.trim()
          ? item.keyLeveragePoint.trim()
          : 'Portfolio alignment',
    });
  }

  // Ensure any analyzed job omitted by the model is appended cleanly in descending score order
  const missing = analyzedJobs
    .filter((j) => !seen.has(j.id))
    .sort((a, b) => (b.analysis?.overallScore ?? 0) - (a.analysis?.overallScore ?? 0));

  for (const job of missing) {
    const verdict = job.analysis?.verdict;
    const fallbackTier: PriorityTier =
      verdict === 'SKIP — DO NOT APPLY'
        ? 'DO NOT APPLY (Save Connects)'
        : (job.analysis?.overallScore ?? 0) >= 80
          ? 'P2 — STRONG BACKUP'
          : 'P3 — OPTIONAL (Only if Extra Connects)';

    normalizedItems.push({
      jobId: job.id,
      rank: normalizedItems.length + 1,
      tier: fallbackTier,
      headToHeadRationale:
        job.analysis?.executiveSummary ?? 'Appended from analyzed jobs based on overall score.',
      connectsAction: job.analysis?.bidStrategy.connectsRecommendation ?? 'Review Connects ROI',
      keyLeveragePoint: job.analysis?.matchedProof[0] ?? 'General technical match',
    });
  }

  const rawPlan = (raw.connectsAllocationPlan as Record<string, unknown>) || {};
  const recommendedCount =
    typeof rawPlan.recommendedApplyCount === 'number' && Number.isFinite(rawPlan.recommendedApplyCount)
      ? Math.max(0, Math.min(normalizedItems.length, Math.round(rawPlan.recommendedApplyCount)))
      : normalizedItems.filter(
          (i) => i.tier === 'P1 — APPLY FIRST (Must Bid)' || i.tier === 'P2 — STRONG BACKUP'
        ).length;

  return {
    generatedAt: new Date().toISOString(),
    modelUsed,
    connectsAllocationPlan: {
      recommendedApplyCount: recommendedCount,
      totalEvaluated: normalizedItems.length,
      estimatedConnectsStrategy:
        typeof rawPlan.estimatedConnectsStrategy === 'string' &&
        rawPlan.estimatedConnectsStrategy.trim()
          ? rawPlan.estimatedConnectsStrategy.trim()
          : `Prioritize the top ${recommendedCount} job(s) and conserve Connects on low-fit listings.`,
      executiveOverview:
        typeof rawPlan.executiveOverview === 'string' && rawPlan.executiveOverview.trim()
          ? rawPlan.executiveOverview.trim()
          : 'Head-to-head ranking completed across all analyzed opportunities.',
    },
    rankedJobs: normalizedItems,
  };
}

export function computeKpiStats(
  jobs: JobRow[],
  ranking: PriorityRankingResult | null
): KpiStats {
  const total = jobs.length;
  const analyzed = jobs.filter((j) => Boolean(j.analysis)).length;
  const applied = jobs.filter((j) => j.status === 'Applied').length;
  const pending = jobs.filter((j) => j.status === 'Pending').length;

  const jobMap = new Map(jobs.map((j) => [j.id, j]));
  const rankedP1Ids = new Set(
    (ranking?.rankedJobs ?? [])
      .filter((r) => r.tier === 'P1 — APPLY FIRST (Must Bid)' && jobMap.has(r.jobId))
      .map((r) => r.jobId)
  );

  // If ranking covers jobs, use P1 tier count; otherwise count STRONG FIT analyzed jobs
  const p1MustApply =
    rankedP1Ids.size > 0
      ? rankedP1Ids.size
      : jobs.filter((j) => j.analysis?.verdict === 'STRONG FIT — APPLY').length;

  const skipSaved = jobs.filter(
    (j) => j.status === 'Skipped' || j.analysis?.verdict === 'SKIP — DO NOT APPLY'
  ).length;

  return {
    total,
    analyzed,
    p1MustApply,
    skipSaved,
    applied,
    pending,
  };
}

export function filterJobs(
  jobs: JobRow[],
  searchQuery: string,
  statusFilter: 'All' | JobStatus | 'STRONG FIT' | 'SKIP'
): JobRow[] {
  const q = searchQuery.trim().toLowerCase();
  return jobs.filter((job) => {
    if (statusFilter === 'STRONG FIT') {
      if (job.analysis?.verdict !== 'STRONG FIT — APPLY') return false;
    } else if (statusFilter === 'SKIP') {
      if (job.analysis?.verdict !== 'SKIP — DO NOT APPLY' && job.status !== 'Skipped') return false;
    } else if (statusFilter !== 'All') {
      if (job.status !== statusFilter) return false;
    }

    if (!q) return true;
    return (
      job.title.toLowerCase().includes(q) ||
      job.description.toLowerCase().includes(q) ||
      job.budget.toLowerCase().includes(q) ||
      job.clientNotes.toLowerCase().includes(q) ||
      job.url.toLowerCase().includes(q) ||
      (job.analysis?.executiveSummary.toLowerCase().includes(q) ?? false)
    );
  });
}

export function generateJobId(): string {
  return `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Loads the current (v3) profile if present, or cleanly auto-upgrades a cached v2/v1 profile
 * with the latest Multilingual AI / SYS-02 and GlennBot Automations specs while preserving
 * custom user edits (e.g. targetRate, custom live systems) and leaving saved Jobs/Rankings untouched.
 */
export function resolveStoredProfile(
  currentRaw: string | null,
  legacyRaw: string | null,
  defaultProfile: CandidateProfile
): CandidateProfile {
  if (currentRaw) {
    try {
      const parsed = JSON.parse(currentRaw) as CandidateProfile;
      if (parsed && typeof parsed.name === 'string' && Array.isArray(parsed.liveSystems)) {
        return parsed;
      }
    } catch {
      // Fall through to legacy/default
    }
  }

  if (legacyRaw) {
    try {
      const prev = JSON.parse(legacyRaw) as Partial<CandidateProfile>;
      const defaultSystemIds = new Set(defaultProfile.liveSystems.map((s) => s.id));
      const customSystems = Array.isArray(prev.liveSystems)
        ? prev.liveSystems.filter((s) => s && !defaultSystemIds.has(s.id))
        : [];

      const upgradedGlennBot = defaultProfile.liveSystems.find((s) => s.id === 'glennbot');
      const upgradedSys02 = defaultProfile.liveSystems.find((s) => s.id === 'sys-02');
      const mergedDefaultSystems = defaultProfile.liveSystems.map((defSys) => {
        if (defSys.id === 'glennbot' && upgradedGlennBot) {
          return upgradedGlennBot;
        }
        if (defSys.id === 'sys-02' && upgradedSys02) {
          return upgradedSys02;
        }
        const existing = Array.isArray(prev.liveSystems)
          ? prev.liveSystems.find((s) => s.id === defSys.id)
          : undefined;
        return existing ?? defSys;
      });

      return {
        ...defaultProfile,
        name: typeof prev.name === 'string' && prev.name.trim() ? prev.name : defaultProfile.name,
        headline:
          typeof prev.headline === 'string' && prev.headline.trim()
            ? prev.headline
            : defaultProfile.headline,
        targetRate:
          typeof prev.targetRate === 'string' && prev.targetRate.trim()
            ? prev.targetRate
            : defaultProfile.targetRate,
        upworkStatus:
          typeof prev.upworkStatus === 'string' && prev.upworkStatus.trim()
            ? prev.upworkStatus
            : defaultProfile.upworkStatus,
        engineeringBackground:
          typeof prev.engineeringBackground === 'string' && prev.engineeringBackground.trim()
            ? prev.engineeringBackground
            : defaultProfile.engineeringBackground,
        portfolioUrl:
          typeof prev.portfolioUrl === 'string' && prev.portfolioUrl.trim()
            ? prev.portfolioUrl
            : defaultProfile.portfolioUrl,
        complianceRule:
          typeof prev.complianceRule === 'string' && prev.complianceRule.trim()
            ? prev.complianceRule
            : defaultProfile.complianceRule,
        coreTechStack: defaultProfile.coreTechStack,
        evaluationRubricNotes: defaultProfile.evaluationRubricNotes,
        liveSystems: [...mergedDefaultSystems, ...customSystems],
      };
    } catch {
      return defaultProfile;
    }
  }

  return defaultProfile;
}

/**
 * Removes deleted job IDs from PriorityRankingResult, re-numbers remaining ranks (1..N),
 * updates Connects Allocation Plan totals, or returns null if zero ranked jobs remain.
 */
export function pruneRankingForDeletedJobs(
  ranking: PriorityRankingResult | null,
  deletedIds: Set<string>
): PriorityRankingResult | null {
  if (!ranking || deletedIds.size === 0) return ranking;

  const remaining = ranking.rankedJobs
    .filter((item) => !deletedIds.has(item.jobId))
    .map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));

  if (remaining.length === 0) {
    return null;
  }

  return {
    ...ranking,
    connectsAllocationPlan: {
      ...ranking.connectsAllocationPlan,
      totalEvaluated: remaining.length,
      recommendedApplyCount: Math.min(
        ranking.connectsAllocationPlan.recommendedApplyCount,
        remaining.length
      ),
    },
    rankedJobs: remaining,
  };
}

export function normalizeJobIdentity(job: Pick<JobRow, 'url' | 'title'>): {
  urlKey: string | null;
  titleKey: string;
} {
  const titleKey = (job.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const safeUrl = sanitizeExternalUrl(job.url);

  if (!safeUrl) {
    return { urlKey: null, titleKey };
  }

  try {
    const parsed = new URL(safeUrl);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    const key =
      cleanPath && cleanPath !== '/'
        ? `${parsed.origin.toLowerCase()}${cleanPath.toLowerCase()}`
        : `${parsed.origin.toLowerCase()}${cleanPath.toLowerCase()}${parsed.search.toLowerCase()}`;
    return { urlKey: key, titleKey };
  } catch {
    return { urlKey: safeUrl.toLowerCase().replace(/\/+$/, ''), titleKey };
  }
}

/**
 * Deduplicates incoming imported jobs against existing jobs (and within the incoming file itself).
 * Matches by normalized URL when present, or normalized title when URL is absent.
 */
export function deduplicateImportedJobs(
  existingJobs: JobRow[],
  incomingJobs: JobRow[]
): { uniqueIncoming: JobRow[]; duplicateCount: number } {
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const seenTitlesWithoutUrl = new Set<string>();

  for (const job of existingJobs) {
    const { urlKey, titleKey } = normalizeJobIdentity(job);
    if (urlKey) {
      seenUrls.add(urlKey);
    } else if (titleKey) {
      seenTitlesWithoutUrl.add(titleKey);
    }
    if (titleKey) {
      seenTitles.add(titleKey);
    }
  }

  const uniqueIncoming: JobRow[] = [];
  let duplicateCount = 0;

  for (const job of incomingJobs) {
    const { urlKey, titleKey } = normalizeJobIdentity(job);
    const isDuplicate = urlKey
      ? seenUrls.has(urlKey) || (Boolean(titleKey) && seenTitlesWithoutUrl.has(titleKey))
      : Boolean(titleKey) && seenTitles.has(titleKey);

    if (isDuplicate) {
      duplicateCount += 1;
      continue;
    }

    if (urlKey) {
      seenUrls.add(urlKey);
    } else if (titleKey) {
      seenTitlesWithoutUrl.add(titleKey);
    }
    if (titleKey) {
      seenTitles.add(titleKey);
    }

    uniqueIncoming.push(job);
  }

  return { uniqueIncoming, duplicateCount };
}


