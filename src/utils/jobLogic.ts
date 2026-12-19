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
    ...(typeof raw.loomScript === 'string' && raw.loomScript.trim()
      ? { loomScript: raw.loomScript.trim() }
      : {}),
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

export const SUBMITTED_FUNNEL_STATUSES: ReadonlySet<JobStatus> = new Set<JobStatus>([
  'Applied',
  'Viewed',
  'Interviewing',
  'Won',
]);

export function isSubmittedFunnelStatus(status: JobStatus): boolean {
  return SUBMITTED_FUNNEL_STATUSES.has(status);
}

export function computeKpiStats(
  jobs: JobRow[],
  ranking: PriorityRankingResult | null
): KpiStats {
  const total = jobs.length;
  // Invariant: rows currently in Pending or Analyzing... are NEVER counted as analyzed
  // even if they retain a cached prior analysis object before re-analysis.
  const analyzed = jobs.filter(
    (j) => Boolean(j.analysis) && j.status !== 'Pending' && j.status !== 'Analyzing...'
  ).length;
  const applied = jobs.filter((j) => isSubmittedFunnelStatus(j.status)).length;
  const viewed = jobs.filter((j) => j.status === 'Viewed').length;
  const interviewing = jobs.filter((j) => j.status === 'Interviewing').length;
  const won = jobs.filter((j) => j.status === 'Won').length;
  const pending = jobs.filter((j) => j.status === 'Pending' || j.status === 'Analyzing...').length;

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
      : jobs.filter(
          (j) =>
            j.analysis?.verdict === 'STRONG FIT — APPLY' &&
            j.status !== 'Pending' &&
            j.status !== 'Analyzing...'
        ).length;

  const skipSaved = jobs.filter(
    (j) =>
      j.status === 'Skipped' ||
      (j.analysis?.verdict === 'SKIP — DO NOT APPLY' &&
        j.status !== 'Pending' &&
        j.status !== 'Analyzing...')
  ).length;

  return {
    total,
    analyzed,
    p1MustApply,
    skipSaved,
    applied,
    viewed,
    interviewing,
    won,
    pending,
  };
}

export function filterJobs(
  jobs: JobRow[],
  searchQuery: string,
  statusFilter: 'All' | JobStatus | 'STRONG FIT' | 'SKIP' | 'APPLIED_FUNNEL'
): JobRow[] {
  const q = searchQuery.trim().toLowerCase();
  return jobs.filter((job) => {
    if (statusFilter === 'STRONG FIT') {
      if (job.analysis?.verdict !== 'STRONG FIT — APPLY') return false;
    } else if (statusFilter === 'SKIP') {
      if (job.analysis?.verdict !== 'SKIP — DO NOT APPLY' && job.status !== 'Skipped') return false;
    } else if (statusFilter === 'APPLIED_FUNNEL') {
      if (!isSubmittedFunnelStatus(job.status)) return false;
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

const LEGACY_V6_ENGINEERING_BG_PATTERN =
  /11\+ years in Operations Leadership, Kaizen, CAPA, capacity forecasting, and supplier\/Excel macro reporting at Epson Precision/i;

function profileNeedsAutoMigration(profile: Partial<CandidateProfile>): boolean {
  const stackText = typeof profile.coreTechStack === 'string' ? profile.coreTechStack : '';
  const bgText =
    typeof profile.engineeringBackground === 'string' ? profile.engineeringBackground : '';
  const rubricText =
    typeof profile.evaluationRubricNotes === 'string' ? profile.evaluationRubricNotes : '';
  const systems = Array.isArray(profile.liveSystems) ? profile.liveSystems : [];
  const systemsText = systems
    .map((s) => `${s?.name ?? ''} ${s?.summary ?? ''} ${s?.stack ?? ''} ${s?.proofImpact ?? ''}`)
    .join(' ');
  const combined = `${stackText} ${systemsText}`;
  const hasSupabase = /\bsupabase\b/i.test(combined);
  const hasCloudinary = /\bcloudinary\b/i.test(combined);
  const hasPgvector = /\bpgvector\b/i.test(stackText);
  const hasOld12ModuleGlennBot = systems.some(
    (s) =>
      s?.id === 'glennbot' &&
      (/12-module/i.test(`${s.name} ${s.summary}`) || /12 enterprise modules/i.test(s.proofImpact))
  );
  const missingFitAi = !systems.some((s) => s?.id === 'upwork-fit-engine');
  const hasLegacyV6Background = LEGACY_V6_ENGINEERING_BG_PATTERN.test(bgText);
  const missingGreenfieldOrLegacyRubric =
    !/\bgreenfield\b/i.test(rubricText) || !/legacy codebase/i.test(rubricText);

  return (
    hasSupabase ||
    hasCloudinary ||
    !hasPgvector ||
    hasOld12ModuleGlennBot ||
    missingFitAi ||
    hasLegacyV6Background ||
    missingGreenfieldOrLegacyRubric
  );
}

function upgradeProfileFromDefaults(
  prev: Partial<CandidateProfile>,
  defaultProfile: CandidateProfile,
  options?: { preserveEngineeringBackground?: boolean; preserveCustomStackAndRubric?: boolean }
): CandidateProfile {
  const defaultSystemIds = new Set(defaultProfile.liveSystems.map((s) => s.id));
  const customSystems = Array.isArray(prev.liveSystems)
    ? prev.liveSystems.filter((s) => s && !defaultSystemIds.has(s.id))
    : [];

  const refreshedBuiltInIds = new Set(['sys-01', 'sys-02', 'glennbot', 'upwork-fit-engine']);
  const mergedDefaultSystems = defaultProfile.liveSystems.map((defSys) => {
    if (refreshedBuiltInIds.has(defSys.id)) {
      return defSys;
    }
    const existing = Array.isArray(prev.liveSystems)
      ? prev.liveSystems.find((s) => s.id === defSys.id)
      : undefined;
    return existing ?? defSys;
  });

  const isLegacyDefaultBg =
    typeof prev.engineeringBackground === 'string' &&
    (prev.engineeringBackground.includes('Process Automation Lead') ||
      LEGACY_V6_ENGINEERING_BG_PATTERN.test(prev.engineeringBackground));

  const keepBg =
    Boolean(options?.preserveEngineeringBackground) &&
    typeof prev.engineeringBackground === 'string' &&
    prev.engineeringBackground.trim().length > 0 &&
    !isLegacyDefaultBg;

  const hasLegacyStackStrings =
    typeof prev.coreTechStack === 'string' &&
    (/\bsupabase\b/i.test(prev.coreTechStack) ||
      /\bcloudinary\b/i.test(prev.coreTechStack) ||
      !/\bpgvector\b/i.test(prev.coreTechStack));

  const keepStack =
    Boolean(options?.preserveCustomStackAndRubric) &&
    typeof prev.coreTechStack === 'string' &&
    prev.coreTechStack.trim().length > 0 &&
    !hasLegacyStackStrings &&
    prev.coreTechStack.includes('React');

  const keepRubric =
    Boolean(options?.preserveCustomStackAndRubric) &&
    typeof prev.evaluationRubricNotes === 'string' &&
    prev.evaluationRubricNotes.trim().length > 0 &&
    prev.evaluationRubricNotes.includes('FIT-AI') &&
    /\bgreenfield\b/i.test(prev.evaluationRubricNotes) &&
    /legacy codebase/i.test(prev.evaluationRubricNotes);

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
    engineeringBackground: keepBg
      ? prev.engineeringBackground!
      : defaultProfile.engineeringBackground,
    portfolioUrl:
      typeof prev.portfolioUrl === 'string' && prev.portfolioUrl.trim()
        ? prev.portfolioUrl
        : defaultProfile.portfolioUrl,
    complianceRule:
      typeof prev.complianceRule === 'string' && prev.complianceRule.trim()
        ? prev.complianceRule
        : defaultProfile.complianceRule,
    coreTechStack: keepStack ? prev.coreTechStack! : defaultProfile.coreTechStack,
    evaluationRubricNotes: keepRubric
      ? prev.evaluationRubricNotes!
      : defaultProfile.evaluationRubricNotes,
    liveSystems: [...mergedDefaultSystems, ...customSystems],
  };
}

/**
 * Migrates any CandidateProfile object (from server ./data/profile.json or localStorage)
 * if it still has legacy Supabase/Cloudinary references, lacks pgvector, uses 12-Module GlennBot,
 * is missing FIT-AI, or predates the v7 Industrial Engineering + Greenfield/Legacy rubric —
 * while preserving custom targetRate, upworkStatus, and user-added systems.
 */
export function migrateProfileIfStale(
  candidate: CandidateProfile,
  defaultProfile: CandidateProfile
): { profile: CandidateProfile; migrated: boolean } {
  if (!profileNeedsAutoMigration(candidate)) {
    return { profile: candidate, migrated: false };
  }
  return {
    profile: upgradeProfileFromDefaults(candidate, defaultProfile, {
      preserveEngineeringBackground: true,
      preserveCustomStackAndRubric: false,
    }),
    migrated: true,
  };
}

/**
 * Loads the current (v7) profile if present, or cleanly auto-upgrades a cached v6/v5/v4/v3/v2/v1 profile
 * with the live Hetzner + pgvector Hybrid RAG + 13-Module GlennBot + FIT-AI proof inventory and
 * v7 Industrial Engineering + Greenfield/Legacy rubric while preserving custom targetRate, upworkStatus,
 * and user-added live systems without touching saved Jobs/Rankings.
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
        if (profileNeedsAutoMigration(parsed)) {
          return upgradeProfileFromDefaults(parsed, defaultProfile, {
            preserveEngineeringBackground: true,
            preserveCustomStackAndRubric: false,
          });
        }
        return parsed;
      }
    } catch {
      // Fall through to legacy/default
    }
  }

  if (legacyRaw) {
    try {
      const prev = JSON.parse(legacyRaw) as Partial<CandidateProfile>;
      return upgradeProfileFromDefaults(prev, defaultProfile, {
        preserveEngineeringBackground: false,
        preserveCustomStackAndRubric: false,
      });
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

/**
 * Normalizes a job URL into a canonical duplicate-detection key.
 * - Upwork postings containing a `~<alphanumeric>` token (even with different title slugs or query params)
 *   normalize to `upwork:~<lowercase-id>`.
 * - Other URLs strip protocol, leading `www.`, query string, hash fragment, and trailing slashes.
 */
export function normalizeJobUrlKey(rawUrl: string | undefined | null): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim().toLowerCase();
  if (!trimmed) return '';

  // Check path/base portion before `?` or `#` first so query params like `referrer_url_path`
  // never override the actual posting's Upwork `~id`.
  const withoutQueryOrHash = trimmed.split(/[?#]/)[0] ?? '';
  const pathUpworkMatch = withoutQueryOrHash.match(/~[a-z0-9]+/i);
  if (pathUpworkMatch) {
    return `upwork:${pathUpworkMatch[0].toLowerCase()}`;
  }

  const fallbackUpworkMatch = trimmed.match(/~[a-z0-9]+/i);
  if (fallbackUpworkMatch) {
    return `upwork:${fallbackUpworkMatch[0].toLowerCase()}`;
  }

  const stripped = withoutQueryOrHash
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/+$/, '');

  return stripped;
}

function compareKeeperPriority(a: JobRow, b: JobRow): number {
  // 1. Analyzed rows beat unanalyzed rows
  const aAnalyzed = a.analysis ? 1 : 0;
  const bAnalyzed = b.analysis ? 1 : 0;
  if (aAnalyzed !== bAnalyzed) return bAnalyzed - aAnalyzed;

  // 2. Submitted pipeline rows (Applied/Viewed/Interviewing/Won) beat non-submitted rows when analysis state ties
  const aApplied = isSubmittedFunnelStatus(a.status) ? 1 : 0;
  const bApplied = isSubmittedFunnelStatus(b.status) ? 1 : 0;
  if (aApplied !== bApplied) return bApplied - aApplied;

  // 3. Most recent analysis timestamp wins
  const aAnalyzedTime = a.analysis?.analyzedAt ? Date.parse(a.analysis.analyzedAt) : 0;
  const bAnalyzedTime = b.analysis?.analyzedAt ? Date.parse(b.analysis.analyzedAt) : 0;
  if (Number.isFinite(aAnalyzedTime) && Number.isFinite(bAnalyzedTime) && aAnalyzedTime !== bAnalyzedTime) {
    return bAnalyzedTime - aAnalyzedTime;
  }

  // 4. Most recent createdAt timestamp wins
  const aCreated = a.createdAt ? Date.parse(a.createdAt) : 0;
  const bCreated = b.createdAt ? Date.parse(b.createdAt) : 0;
  if (Number.isFinite(aCreated) && Number.isFinite(bCreated) && aCreated !== bCreated) {
    return bCreated - aCreated;
  }

  return 0;
}

/**
 * Finds an existing job matching the canonical URL key (optionally excluding a specific job ID).
 * When multiple duplicates already exist, returns the highest-priority representative (analyzed/most recent).
 */
export function findDuplicateJobByUrl(
  jobs: JobRow[],
  rawUrl: string | undefined | null,
  excludeJobId?: string
): JobRow | null {
  const targetKey = normalizeJobUrlKey(rawUrl);
  if (!targetKey) return null;

  const matches = jobs.filter(
    (job) => job.id !== excludeJobId && normalizeJobUrlKey(job.url) === targetKey
  );
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];

  return [...matches].sort(compareKeeperPriority)[0];
}

export interface DuplicateUrlAnalysis {
  /** All row IDs that belong to any duplicate canonical URL group (used to render badges). */
  duplicateRowIds: Set<string>;
  /** Redundant row IDs to delete during 1-click deduplication (keeps best row per URL). */
  redundantRowIds: Set<string>;
  /** Number of redundant rows that would be removed. */
  redundantCount: number;
  /** Canonical URL key -> keeper row for each duplicate group. */
  keepByKey: Map<string, JobRow>;
}

/**
 * Identifies duplicate canonical URLs across the workspace and picks the best keeper row
 * (analyzed / Applied / most recent) for each duplicate group.
 */
export function findDuplicateUrlGroups(jobs: JobRow[]): DuplicateUrlAnalysis {
  const groups = new Map<string, JobRow[]>();
  for (const job of jobs) {
    const key = normalizeJobUrlKey(job.url);
    if (!key) continue;
    const list = groups.get(key);
    if (list) list.push(job);
    else groups.set(key, [job]);
  }

  const duplicateRowIds = new Set<string>();
  const redundantRowIds = new Set<string>();
  const keepByKey = new Map<string, JobRow>();

  for (const [key, group] of groups.entries()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort(compareKeeperPriority);
    const keeper = sorted[0];
    keepByKey.set(key, keeper);

    for (const row of group) {
      duplicateRowIds.add(row.id);
      if (row.id !== keeper.id) {
        redundantRowIds.add(row.id);
      }
    }
  }

  return {
    duplicateRowIds,
    redundantRowIds,
    redundantCount: redundantRowIds.size,
    keepByKey,
  };
}

/**
 * Filters a pending batch queue so any pending row whose canonical URL already matches an
 * already-analyzed job (or an earlier pending job in the same batch) is skipped to save Gemini quota.
 */
export function planPendingBatchWithDuplicateGuard(
  allJobs: JobRow[],
  requestedPendingIds: string[]
): { idsToAnalyze: string[]; skippedDuplicateIds: string[] } {
  const jobById = new Map(allJobs.map((j) => [j.id, j]));
  const coveredUrlKeys = new Set<string>();

  for (const job of allJobs) {
    if (!job.analysis) continue;
    const key = normalizeJobUrlKey(job.url);
    if (key) coveredUrlKeys.add(key);
  }

  const idsToAnalyze: string[] = [];
  const skippedDuplicateIds: string[] = [];

  for (const id of requestedPendingIds) {
    const job = jobById.get(id);
    if (!job) continue;
    const key = normalizeJobUrlKey(job.url);
    if (key && coveredUrlKeys.has(key)) {
      skippedDuplicateIds.push(id);
      continue;
    }
    if (key) {
      coveredUrlKeys.add(key);
    }
    idsToAnalyze.push(id);
  }

  return { idsToAnalyze, skippedDuplicateIds };
}

export function normalizeJobIdentity(job: Pick<JobRow, 'url' | 'title'>): {
  urlKey: string | null;
  titleKey: string;
} {
  const titleKey = (job.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const canonicalUrl = normalizeJobUrlKey(job.url);

  if (!canonicalUrl) {
    return { urlKey: null, titleKey };
  }

  return { urlKey: canonicalUrl, titleKey };
}

/**
 * Deduplicates incoming imported jobs against existing jobs (and within the incoming file itself).
 * Matches by normalized canonical URL when present, or normalized title when URL is absent.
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

const PRESERVED_BATCH_FUNNEL_STATUSES: ReadonlySet<JobStatus> = new Set<JobStatus>([
  'Applied',
  'Viewed',
  'Interviewing',
  'Won',
  'Skipped',
  'Ghosted',
]);

/**
 * Idempotently merges server-side batch queue progress (completed analyses, per-job errors,
 * and active in-flight rows) into the client jobs array without unnecessary array cloning.
 */
export function mergeBatchStatusIntoJobs(
  prevJobs: JobRow[],
  batchStatus: {
    active: boolean;
    batchId: string | null;
    completedJobsMap: Record<string, JobAnalysis>;
    errorsMap: Record<string, string>;
    activeJobs?: Array<{ jobId: string }>;
    queuedJobIds?: string[];
    currentJobId?: string | null;
  } | null
): { jobs: JobRow[]; changed: boolean } {
  if (!batchStatus || !batchStatus.batchId || prevJobs.length === 0) {
    return { jobs: prevJobs, changed: false };
  }

  const activeIds = new Set<string>();
  const queuedIds = new Set<string>();
  if (batchStatus.active) {
    for (const item of batchStatus.activeJobs ?? []) {
      if (item?.jobId) activeIds.add(item.jobId);
    }
    if (batchStatus.currentJobId) {
      activeIds.add(batchStatus.currentJobId);
    }
    for (const id of batchStatus.queuedJobIds ?? []) {
      if (id) queuedIds.add(id);
    }
  }

  let changed = false;
  const nextJobs = prevJobs.map((job) => {
    const completedAnalysis = batchStatus.completedJobsMap[job.id];
    if (completedAnalysis) {
      const targetStatus: JobStatus = PRESERVED_BATCH_FUNNEL_STATUSES.has(job.status)
        ? job.status
        : 'Analyzed';
      const alreadySynced =
        job.analysis?.analyzedAt === completedAnalysis.analyzedAt &&
        job.status === targetStatus &&
        !job.errorMessage;
      if (alreadySynced) return job;
      changed = true;
      return {
        ...job,
        analysis: completedAnalysis,
        status: targetStatus,
        errorMessage: undefined,
      };
    }

    const errorMessage = batchStatus.errorsMap[job.id];
    if (errorMessage) {
      const targetStatus: JobStatus =
        job.status === 'Analyzing...'
          ? job.analysis
            ? 'Analyzed'
            : 'Pending'
          : job.status;
      if (job.errorMessage === errorMessage && job.status === targetStatus) {
        return job;
      }
      changed = true;
      return {
        ...job,
        status: targetStatus,
        errorMessage,
      };
    }

    if (batchStatus.active && activeIds.has(job.id)) {
      if (job.status === 'Analyzing...' && !job.errorMessage) return job;
      changed = true;
      return {
        ...job,
        status: 'Analyzing...' as const,
        errorMessage: undefined,
      };
    }

    if (batchStatus.active && queuedIds.has(job.id) && job.errorMessage) {
      changed = true;
      return {
        ...job,
        errorMessage: undefined,
      };
    }

    if (!batchStatus.active && job.status === 'Analyzing...') {
      changed = true;
      return {
        ...job,
        status: job.analysis ? ('Analyzed' as const) : ('Pending' as const),
      };
    }

    return job;
  });

  return { jobs: changed ? nextJobs : prevJobs, changed };
}




