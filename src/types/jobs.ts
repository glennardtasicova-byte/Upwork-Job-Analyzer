export type GeminiModelId = string;

export interface ServerModelConfig {
  analysisModel: string;
  rankingModel: string;
  source: 'env' | 'default';
  thinkingLabel: string;
}

export type JobStatus =
  | 'Pending'
  | 'Analyzing...'
  | 'Analyzed'
  | 'Applied'
  | 'Viewed'
  | 'Interviewing'
  | 'Won'
  | 'Skipped'
  | 'Ghosted';

export type JobVerdict =
  | 'STRONG FIT — APPLY'
  | 'BORDERLINE — CONSIDER'
  | 'SKIP — DO NOT APPLY';

export type PriorityTier =
  | 'P1 — APPLY FIRST (Must Bid)'
  | 'P2 — STRONG BACKUP'
  | 'P3 — OPTIONAL (Only if Extra Connects)'
  | 'DO NOT APPLY (Save Connects)';

export interface SubScores {
  technicalFit: number;
  winProbability: number;
  connectsROI: number;
  scopeClarity: number;
}

export interface EasyToLearnTool {
  tool: string;
  analogy: string;
  prepHours: string;
  howItConnects: string;
}

export interface SteepOrRiskyUnknownTool {
  tool: string;
  whyHard: string;
  prepHours: string;
}

export interface ToolFamiliarityAudit {
  knownTools: string[];
  easyToLearnTools: EasyToLearnTool[];
  steepOrRiskyUnknowns: SteepOrRiskyUnknownTool[];
}

export interface UnfamiliarToolGlossaryItem {
  term: string;
  simpleMeaning: string;
}

export interface PlainEnglishJobGuide {
  whatClientActuallyWants: string;
  unfamiliarToolGlossary: UnfamiliarToolGlossaryItem[];
  preInterviewPrepChecklist: string[];
}

export interface JobAnalysis {
  verdict: JobVerdict;
  overallScore: number;
  subScores: SubScores;
  familiarityScore?: number;
  toolFamiliarity?: ToolFamiliarityAudit;
  plainEnglishGuide?: PlainEnglishJobGuide;
  executiveSummary: string;
  matchedProof: string[];
  gapsAndTraps: string[];
  redFlags: string[];
  implementationBlueprint: string[];
  bidStrategy: {
    suggestedRateOrPrice: string;
    connectsRecommendation: string;
    clarifyingQuestions: string[];
  };
  tailoredProposal: string;
  loomScript?: string;
  analyzedAt: string;
  modelUsed: GeminiModelId;
}

export interface JobRow {
  id: string;
  title: string;
  description: string;
  url: string;
  budget: string;
  clientNotes: string;
  status: JobStatus;
  createdAt: string;
  analysis?: JobAnalysis;
  errorMessage?: string;
}

export interface PriorityRankedItem {
  jobId: string;
  rank: number;
  tier: PriorityTier;
  headToHeadRationale: string;
  connectsAction: string;
  keyLeveragePoint: string;
}

export interface PriorityRankingResult {
  generatedAt: string;
  modelUsed: GeminiModelId;
  connectsAllocationPlan: {
    recommendedApplyCount: number;
    totalEvaluated: number;
    estimatedConnectsStrategy: string;
    executiveOverview: string;
  };
  rankedJobs: PriorityRankedItem[];
}

export interface PortfolioSystem {
  id: string;
  code: string;
  name: string;
  summary: string;
  stack: string;
  proofImpact: string;
}

export interface CandidateProfile {
  name: string;
  headline: string;
  targetRate: string;
  upworkStatus: string;
  engineeringBackground: string;
  coreTechStack: string;
  portfolioUrl: string;
  complianceRule: string;
  evaluationRubricNotes: string;
  liveSystems: PortfolioSystem[];
}

export interface KpiStats {
  total: number;
  analyzed: number;
  p1MustApply: number;
  skipSaved: number;
  applied: number;
  viewed: number;
  interviewing: number;
  won: number;
  pending: number;
}

export interface BackupApiKeyItem {
  id: string;
  label: string;
  key: string;
  enabled: boolean;
}

export interface BackupApiKeyPayload {
  id?: string;
  label?: string;
  key: string;
}

export type KeyFailureCode = 'quota' | 'auth' | 'not_found' | 'transient' | 'unknown';

export interface KeyUsedMeta {
  id: string;
  label: string;
  masked: string;
  failedOver: boolean;
  attemptedCount: number;
  source: 'env' | 'backup';
}

export interface KeyFailureSummary {
  id: string;
  label: string;
  masked: string;
  reason: string;
  code: KeyFailureCode;
}

export type KeySessionStatus =
  | 'Ready'
  | 'Last Used'
  | 'Quota Hit'
  | 'Invalid Key'
  | 'Model 404'
  | 'Error';

export interface TestBackupKeyResult {
  ok: boolean;
  latencyMs?: number;
  model?: string;
  status?: number;
  code?: KeyFailureCode;
  reason?: string;
}

export interface AuthStatusResponse {
  authRequired: boolean;
  authenticated: boolean;
}

export interface ServerHealthResponse {
  ok: boolean;
  authRequired: boolean;
  authenticated: boolean;
  hasApiKey?: boolean;
  envKeyMasked?: string;
  modelConfig: ServerModelConfig;
}

export type CloudSyncStatus = 'loading' | 'synced' | 'syncing' | 'offline' | 'error';

export interface GlennBotJobsLoadResponse {
  connected: boolean;
  workbookTitle?: string;
  fileId?: string;
  jobs: JobRow[];
  ranking: PriorityRankingResult | null;
  syncedAt?: string;
  message?: string;
}

export interface GlennBotSyncResponse {
  ok: boolean;
  syncedAt?: string;
  jobCount?: number;
  message?: string;
}

export interface BatchActiveJobMeta {
  jobId: string;
  title: string;
  startedAt: string;
}

export type BatchStreamPhase = 'thinking' | 'writing';

export interface BatchQueueStatus {
  active: boolean;
  batchId: string | null;
  total: number;
  completed: number;
  failed: number;
  currentJobId: string | null;
  currentJobTitle: string | null;
  currentJobStartedAt: string | null;
  currentPhase: BatchStreamPhase | null;
  chunksReceived: number;
  charsReceived: number;
  lastHeartbeatAt: string | null;
  currentKeyLabel: string | null;
  currentKeyIsFailover?: boolean;
  failoverCount: number;
  startedAt: string | null;
  completedJobsMap: Record<string, JobAnalysis>;
  errorsMap: Record<string, string>;
  finishedAt: string | null;
  cancelled?: boolean;
  activeJobs?: BatchActiveJobMeta[];
  queuedJobIds?: string[];
  lastSyncedAt?: string | null;
}
