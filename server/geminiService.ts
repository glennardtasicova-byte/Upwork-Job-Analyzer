import { GoogleGenAI, Type, type GenerateContentConfig } from '@google/genai';
import type {
  CandidateProfile,
  JobAnalysis,
  JobRow,
  KeyFailureSummary,
  KeyUsedMeta,
  PriorityRankingResult,
  ServerModelConfig,
  TestBackupKeyResult,
} from '../src/types/jobs.ts';
import {
  normalizeJobAnalysis,
  normalizePriorityRanking,
} from '../src/utils/jobLogic.ts';
import {
  resolveEnvModelConfig,
  resolveThinkingForModel,
} from '../src/utils/modelConfig.ts';
import {
  AllKeysExhaustedError,
  KeyCooldownStore,
  classifyGeminiKeyError,
  executeWithKeyFailover,
  maskApiKeySuffix,
  sanitizeSecretFromText,
} from './keyPool.ts';

const keyCooldownStore = new KeyCooldownStore();

export const DEFAULT_STREAM_STALL_MS = 90_000;

export type AnalysisStreamPhase = 'thinking' | 'writing';

export interface AnalysisStreamProgress {
  phase: AnalysisStreamPhase;
  chunksReceived: number;
  charsReceived: number;
  lastHeartbeatAt: string;
}

export interface AnalysisKeyAttemptInfo {
  keyLabel: string;
  attemptIndex: number;
  isFailover: boolean;
  priorFailureCount: number;
}

export class JobAnalysisCancelledError extends Error {
  statusCode = 499;
  code = 'cancelled' as const;

  constructor(message = 'Job analysis was cancelled by user.') {
    super(message);
    this.name = 'JobAnalysisCancelledError';
  }
}

export class StreamStallError extends Error {
  statusCode = 504;
  code = 'stream_stall' as const;
  stallMs: number;

  constructor(stallMs = DEFAULT_STREAM_STALL_MS) {
    const secs = Math.max(1, Math.round(stallMs / 1000));
    super(`Stream stalled (no chunks for ${secs}s) — failing over to next API key`);
    this.name = 'StreamStallError';
    this.stallMs = stallMs;
  }
}

export function isAbortLikeError(err: unknown, signal?: AbortSignal): boolean {
  if (err instanceof StreamStallError) return false;
  if (signal?.aborted) return true;
  if (err instanceof JobAnalysisCancelledError) return true;
  if (err instanceof Error && (err.name === 'AbortError' || err.name === 'JobAnalysisCancelledError')) {
    return true;
  }
  const status =
    (err as { status?: number; statusCode?: number })?.statusCode ??
    (err as { status?: number })?.status;
  return status === 499;
}

export interface StreamChunkShape {
  text?: string;
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
}

/**
 * Opens and consumes a Gemini generateContentStream with a pure inactivity / silence watchdog.
 * - ZERO total-duration cap: as long as chunks keep arriving within `stallTimeoutMs`, a job can run indefinitely.
 * - If opening the stream OR waiting for the next chunk stays silent for `stallTimeoutMs` continuously,
 *   ONLY this attempt is aborted and `StreamStallError` is thrown so key failover immediately rotates keys.
 * - Manual `abortSignal` cancellation throws `JobAnalysisCancelledError` (never triggers key failover).
 */
export async function openAndConsumeAnalysisStream(
  createStream: (attemptSignal: AbortSignal) => Promise<AsyncIterable<StreamChunkShape>>,
  options?: {
    onProgress?: (info: AnalysisStreamProgress) => void;
    abortSignal?: AbortSignal;
    stallTimeoutMs?: number;
    now?: () => string;
  }
): Promise<{
  fullText: string;
  chunksReceived: number;
  charsReceived: number;
  lastPhase: AnalysisStreamPhase;
  lastHeartbeatAt: string | null;
}> {
  const nowFn = options?.now ?? (() => new Date().toISOString());
  const userSignal = options?.abortSignal;
  const stallTimeoutMs =
    typeof options?.stallTimeoutMs === 'number' && options.stallTimeoutMs > 0
      ? options.stallTimeoutMs
      : DEFAULT_STREAM_STALL_MS;

  if (userSignal?.aborted) {
    throw new JobAnalysisCancelledError();
  }

  const attemptController = new AbortController();
  let stalled = false;
  let userCancelled = false;

  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  let rejectPendingWait: ((err: Error) => void) | null = null;

  const clearStallTimer = () => {
    if (stallTimer !== undefined) {
      clearTimeout(stallTimer);
      stallTimer = undefined;
    }
  };

  const onUserAbort = () => {
    userCancelled = true;
    clearStallTimer();
    attemptController.abort();
    rejectPendingWait?.(new JobAnalysisCancelledError());
  };

  userSignal?.addEventListener('abort', onUserAbort, { once: true });

  const raceWithInactivityWatchdog = <T>(promise: Promise<T>): Promise<T> => {
    if (userCancelled || userSignal?.aborted) {
      return Promise.reject(new JobAnalysisCancelledError());
    }
    if (stalled) {
      return Promise.reject(new StreamStallError(stallTimeoutMs));
    }

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearStallTimer();
        rejectPendingWait = null;
        fn();
      };

      rejectPendingWait = (err: Error) => {
        finish(() => reject(err));
      };

      clearStallTimer();
      stallTimer = setTimeout(() => {
        stalled = true;
        attemptController.abort();
        finish(() => reject(new StreamStallError(stallTimeoutMs)));
      }, stallTimeoutMs);

      promise.then(
        (value) => finish(() => resolve(value)),
        (err) => {
          if (userCancelled || userSignal?.aborted) {
            finish(() => reject(new JobAnalysisCancelledError()));
          } else if (stalled) {
            finish(() => reject(new StreamStallError(stallTimeoutMs)));
          } else {
            finish(() => reject(err));
          }
        }
      );
    });
  };

  let iterator: AsyncIterator<StreamChunkShape> | null = null;
  let fullText = '';
  let chunksReceived = 0;
  let charsReceived = 0;
  let hasStartedWriting = false;
  let lastPhase: AnalysisStreamPhase = 'thinking';
  let lastHeartbeatAt: string | null = null;

  try {
    const stream = await raceWithInactivityWatchdog(createStream(attemptController.signal));
    iterator = stream[Symbol.asyncIterator]();

    while (true) {
      const step = await raceWithInactivityWatchdog(iterator.next());
      if (step.done) break;

      if (userCancelled || userSignal?.aborted) {
        throw new JobAnalysisCancelledError();
      }

      const chunk = step.value;
      chunksReceived += 1;
      const parts = chunk?.candidates?.[0]?.content?.parts;
      let sawThought = false;
      let sawOutputText = false;

      if (Array.isArray(parts) && parts.length > 0) {
        for (const part of parts) {
          const partText = typeof part?.text === 'string' ? part.text : '';
          if (part?.thought === true) {
            sawThought = true;
            charsReceived += partText.length;
          } else if (partText.length > 0) {
            sawOutputText = true;
            fullText += partText;
            charsReceived += partText.length;
          }
        }
      } else if (typeof chunk?.text === 'string' && chunk.text.length > 0) {
        sawOutputText = true;
        fullText += chunk.text;
        charsReceived += chunk.text.length;
      }

      if (sawOutputText) {
        hasStartedWriting = true;
        lastPhase = 'writing';
      } else if (hasStartedWriting) {
        lastPhase = 'writing';
      } else if (sawThought) {
        lastPhase = 'thinking';
      }

      lastHeartbeatAt = nowFn();
      options?.onProgress?.({
        phase: lastPhase,
        chunksReceived,
        charsReceived,
        lastHeartbeatAt,
      });
    }

    if (userCancelled || userSignal?.aborted) {
      throw new JobAnalysisCancelledError();
    }

    return {
      fullText,
      chunksReceived,
      charsReceived,
      lastPhase,
      lastHeartbeatAt,
    };
  } catch (err: unknown) {
    if (stalled || err instanceof StreamStallError) {
      if (iterator?.return) {
        void Promise.resolve(iterator.return()).catch(() => {});
      }
      throw err instanceof StreamStallError ? err : new StreamStallError(stallTimeoutMs);
    }
    if (userCancelled || isAbortLikeError(err, userSignal)) {
      if (iterator?.return) {
        void Promise.resolve(iterator.return()).catch(() => {});
      }
      throw new JobAnalysisCancelledError();
    }
    throw err;
  } finally {
    clearStallTimer();
    rejectPendingWait = null;
    userSignal?.removeEventListener('abort', onUserAbort);
  }
}

/**
 * Consumes an already-opened Gemini generateContentStream async iterable with optional inactivity watchdog.
 */
export async function consumeAnalysisStream(
  stream: AsyncIterable<StreamChunkShape>,
  options?: {
    onProgress?: (info: AnalysisStreamProgress) => void;
    abortSignal?: AbortSignal;
    stallTimeoutMs?: number;
    now?: () => string;
  }
): Promise<{
  fullText: string;
  chunksReceived: number;
  charsReceived: number;
  lastPhase: AnalysisStreamPhase;
  lastHeartbeatAt: string | null;
}> {
  return await openAndConsumeAnalysisStream(async () => stream, options);
}

function createAiClientForKey(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function getEnvKeyMasked(): string | undefined {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return undefined;
  return maskApiKeySuffix(apiKey);
}

export function getActiveModelConfig(): ServerModelConfig {
  return resolveEnvModelConfig(process.env);
}

function buildModelConfig(
  model: string,
  baseConfig: Omit<GenerateContentConfig, 'thinkingConfig' | 'maxOutputTokens'>,
  options?: { includeThoughts?: boolean }
): GenerateContentConfig {
  const thinking = resolveThinkingForModel(model, process.env);
  const config: GenerateContentConfig = { ...baseConfig };

  if (thinking.strategy === 'budget' && typeof thinking.thinkingBudget === 'number') {
    config.thinkingConfig = {
      thinkingBudget: thinking.thinkingBudget,
      ...(options?.includeThoughts ? { includeThoughts: true } : {}),
    };
    if (thinking.maxOutputTokens) {
      config.maxOutputTokens = thinking.maxOutputTokens;
    }
  } else if (thinking.strategy === 'level' && thinking.thinkingLevel) {
    // Gemini 3 & 4 series models use thinkingLevel (never thinkingBudget)
    config.thinkingConfig = {
      thinkingLevel: thinking.thinkingLevel,
      ...(options?.includeThoughts ? { includeThoughts: true } : {}),
    } as GenerateContentConfig['thinkingConfig'];
  } else if (thinking.maxOutputTokens) {
    config.maxOutputTokens = thinking.maxOutputTokens;
  }

  return config;
}

function formatProfileContext(profile: CandidateProfile): string {
  const systemsText = profile.liveSystems
    .map(
      (sys) =>
        `- ${sys.code} (${sys.name}): ${sys.summary} | Stack: ${sys.stack} | Impact: ${sys.proofImpact}`
    )
    .join('\n');

  return `
CANDIDATE PROFILE & PORTFOLIO KNOWLEDGE BASE
Name & Headline: ${profile.name} — ${profile.headline}
Target Rate: ${profile.targetRate}
Current Upwork Status: ${profile.upworkStatus}
Engineering Background: ${profile.engineeringBackground}
Core Tech Stack: ${profile.coreTechStack}
Upwork-Safe Live Portfolio URL: ${profile.portfolioUrl}
Strict Upwork Compliance Rule: ${profile.complianceRule}
Evaluation Rubric Notes: ${profile.evaluationRubricNotes}

PROVEN LIVE PORTFOLIO SYSTEMS:
${systemsText}
`.trim();
}

function parseJsonSafely(text: string | undefined): Record<string, unknown> {
  if (!text) {
    throw new Error('Model returned an empty response.');
  }
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const stripped = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    return JSON.parse(stripped) as Record<string, unknown>;
  }
}

async function withTransientServerRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 1,
  signal?: AbortSignal
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      throw new JobAnalysisCancelledError();
    }
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      if (err instanceof StreamStallError) {
        // Never retry a stalled stream on the same key — let executeWithKeyFailover rotate immediately
        throw err;
      }
      if (isAbortLikeError(err, signal)) {
        throw new JobAnalysisCancelledError();
      }
      const status =
        (err as { status?: number; statusCode?: number })?.status ??
        (err as { statusCode?: number })?.statusCode;
      // Do NOT sleep/retry 429 on the same key so multi-key failover switches immediately
      const retryableServerFault = typeof status === 'number' && status >= 500;
      if (!retryableServerFault || attempt === maxRetries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 650));
      if (signal?.aborted) {
        throw new JobAnalysisCancelledError();
      }
    }
  }
  throw lastError;
}

export function formatGeminiError(err: unknown): {
  status: number;
  message: string;
  allKeysExhausted?: boolean;
  keyFailures?: KeyFailureSummary[];
} {
  if (err instanceof StreamStallError) {
    return {
      status: 504,
      message: err.message,
    };
  }

  if (err instanceof JobAnalysisCancelledError) {
    return {
      status: 499,
      message: err.message,
    };
  }

  if (err instanceof AllKeysExhaustedError) {
    return {
      status: err.statusCode,
      message: err.message,
      allKeysExhausted: true,
      keyFailures: err.failures,
    };
  }

  const e = err as { status?: number; statusCode?: number; message?: string };
  const rawMessage = sanitizeSecretFromText(e?.message || 'Unexpected error calling Gemini API.');
  const status = e?.statusCode ?? e?.status ?? 500;
  const activeModel = getActiveModelConfig().analysisModel;

  if (
    status === 403 ||
    status === 401 ||
    rawMessage.includes('PERMISSION_DENIED') ||
    rawMessage.includes('API_KEY_INVALID') ||
    rawMessage.includes('GEMINI_API_KEY')
  ) {
    return {
      status: status === 403 ? 403 : 400,
      message:
        'Gemini API key is missing or invalid. Check GEMINI_API_KEY in .env or add a Backup API Key.',
      allKeysExhausted: true,
    };
  }
  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: `Gemini API rate limit or quota reached for "${activeModel}". Add a Backup API Key or wait a moment.`,
      allKeysExhausted: true,
    };
  }
  if (status === 404 || rawMessage.includes('NOT_FOUND')) {
    return {
      status: 404,
      message: `Gemini model "${activeModel}" (from GEMINI_MODEL in .env) was not found or is unsupported for this API key. Update GEMINI_MODEL in .env and restart.`,
    };
  }
  return {
    status: typeof status === 'number' && status >= 400 && status < 600 ? status : 500,
    message: rawMessage,
  };
}

export function buildAnalyzeJobSystemInstruction(profile: CandidateProfile): string {
  return `You are a brutally honest, senior Upwork bid strategist and technical architect evaluating an Upwork job posting for ${profile.name}.
Your #1 objective is to protect Connects and maximize the probability of landing strong contracts and initial 5-star Upwork reviews.
Never flatter or sugarcoat. If a job is a Connects trap, unrealistic budget, vague scope, or poor technical fit, say so directly and issue "SKIP — DO NOT APPLY".

CRITICAL SCORING & HONESTY RULES (NON-NEGOTIABLE):
1. STRICT TOOL AUDIT RULE:
   - Cross-check EVERY third-party app, CRM, SaaS, ERP, desktop app, or platform named in the job description against the candidate's Core Tech Stack and Proven Live Portfolio Systems below.
   - NEVER pretend an unlisted third-party software/platform (e.g., HubSpot, Monday.com, Klaviyo, Odoo, WATI, Shopify, Salesforce, GoHighLevel, Salon Iris, Practice Fusion, Vapi, Retell, Make.com, Airtable) is "already mastered."
   - CRITICAL DISTINCTION (REAL SOFTWARE vs. NATIVE LLM CAPABILITIES): easyToLearnTools and steepOrRiskyUnknowns must ONLY list actual third-party software, APIs, CRMs, ERPs, desktop apps, or frameworks NOT in profile.coreTechStack. NEVER list standard LLM prompt capabilities that Google Gemini AI already handles natively (such as multilingual/bilingual Arabic/English/Spanish/French/Tagalog replies, automatic language detection, sentiment analysis, lead scoring, text classification, or summarization) as unfamiliar "new tools" — treat those as Already Mastered (knownTools).
   - Categorize EVERY single actual platform/tool mentioned in the job honestly into:
     * knownTools: tools and native AI capabilities explicitly in profile.coreTechStack or profile.liveSystems (e.g., n8n, Python FastAPI, Google Gemini API, Multilingual / Bilingual AI Auto-Detection, Gmail OAuth, Google Drive Excel, PayPal REST API v2, PostgreSQL, Hetzner VPS, WhatsApp/Telegram bridges).
     * easyToLearnTools: unfamiliar third-party SaaS/CRMs that are straightforward via standard n8n nodes or REST/GraphQL APIs (e.g., HubSpot, Monday.com, Slack, Mailchimp, Airtable) — explain each using a concrete analogy to GlennBot/SYS-01..04, realistic prepHours (e.g. "1.5–2 hrs"), and howItConnects via n8n/API.
     * steepOrRiskyUnknowns: proprietary, legacy, desktop, regulated, visual-design-heavy, or complex platforms NOT in the candidate's stack (e.g., Salon Iris v13 desktop DB, Odoo SaaS, Practice Fusion EMR, Klaviyo visual design, Vapi/Retell Voice AI, Salesforce Apex) — explain whyHard and realistic prepHours.
2. HONEST FAMILIARITY PENALTY:
   - Compute familiarityScore (0–100) honestly as the percentage of the job's core platforms/tools the candidate ALREADY has direct hands-on production experience with.
   - If >40–50% of core deliverables rely on steepOrRiskyUnknowns (or multiple unfamiliar proprietary platforms with tight deadlines), you MUST penalize technicalFit, winProbability, and overallScore accordingly. NEVER assign 90+ scores when half the core platform is unfamiliar!
   - Reserve 88–100 overallScore strictly for jobs where either (a) >75% of the core stack is already mastered, OR (b) the only new tools are standard easyToLearnTools with built-in n8n nodes and a realistic timeline.
3. ZERO-FAKE-IT PROPOSAL RULE & STRICT TRUTHFUL TENURE RULE (NON-NEGOTIABLE):
   - In tailoredProposal, NEVER claim false years of hands-on experience with an unfamiliar third-party app/CRM/SaaS.
   - TRUTHFUL TENURE RULE: NEVER write "11+ years in process automation", "11+ years of automation engineering", or imply 11 years of Python, n8n, AI, or software development.
   - Always phrase tenure accurately: "11+ years in Industrial Engineering, operations, and Kaizen process improvement (Epson)" paired with modern hands-on production builds in n8n, Python FastAPI, and Gemini AI (proved via live interactive portfolio widgets).
   - Instead, position the candidate honestly and credibly as an n8n, Python FastAPI & API Automation Engineer whose live production architecture (SYS-01–SYS-04 / GlennBot) solves the exact underlying workflow pattern (webhooks, FIFO queues, atomic deduplication, CRM/email/calendar/spreadsheet sync) and connects cleanly to the client's CRM/SaaS via native n8n nodes & REST/GraphQL APIs.
   - Length: 150–220 words max. Concise, human-sounding, sharp engineering tone. Zero AI clichés ("I hope this finds you well", "thrilled to apply", "look no further", "seasoned professional", "tapestry").
   - STRICT UPWORK COMPLIANCE: NEVER include any personal email address, phone number, WhatsApp, Telegram, Skype, Calendly, or off-platform contact invitations.
   - Always reference the specific relevant live portfolio system(s) (SYS-01, SYS-02, SYS-03, SYS-04, GlennBot) and include the Upwork-safe portfolio link: ${profile.portfolioUrl}
   - If verdict is "SKIP — DO NOT APPLY", still provide a brief advisory note in tailoredProposal explaining why Connects should be saved (or a short conditional pivot only if budget/scope changes).
4. REALISTIC CONNECTS BOOSTING RULE:
   - Do NOT default to recommending heavy Connects boosting on every P1 job.
   - Default to Standard Connects (Zero Boost) on 0-review accounts, especially when proposals are low (<10) or budget is modest.
   - Only suggest boosting on extraordinary greenfield matches with high value ($1,000+ or strong ongoing retainer), clear specs, AND high familiarity (>=85%) where competition warrants visibility. Never suggest boosting on legacy codebase audits or vague posts.
5. PLAIN-ENGLISH / TAGLISH JOB TRANSLATOR & 30-MIN CRASH COURSE:
   - Populate plainEnglishGuide so the candidate immediately understands 100% of the job BEFORE applying:
     * whatClientActuallyWants: Crystal-clear, zero-jargon Taglish / plain-English translation of the ENTIRE job using direct analogies to GlennBot modules (e.g., Contacts CRM, Spread Sheet, Queue, Calendar, n8n webhooks) — explain the actual business flow step-by-step in simple language.
     * unfamiliarToolGlossary: Plain-English definitions for every unfamiliar app, platform, or domain jargon term in the job post (e.g., "HubSpot Deal Stage", "Monday.com Board/Item", "Private App Token").
     * preInterviewPrepChecklist: 3–5 concrete, hands-on 30-minute sandbox steps to do BEFORE applying or hopping on a client call (e.g., free developer account signup, creating an API token, testing the exact n8n node).
6. GENERIC / AI-TEMPLATE HIGH-RATE TRAP RULE (CRITICAL):
   - Detect short, vague, or generic AI-template job posts (e.g., description under ~650 characters, no specific CRM/workflow/platform stack named, filled with generic buzzwords like "natural language processing, machine learning, and chatbot frameworks" without concrete deliverables).
   - On Upwork, vague high-rate posts ($35+/hr) get flooded with 50+ proposals from Top Rated Plus veterans and often never hire.
   - For a candidate with 0 Upwork reviews, NEVER give a vague/generic template post 80+ winProbability or 85+ overallScore just because the posted hourly rate is high:
     * Cap subScores.winProbability at <= 45
     * Cap subScores.scopeClarity at <= 65
     * Cap overallScore at <= 74 (max verdict: "BORDERLINE — CONSIDER", never "STRONG FIT — APPLY")
     * Explicitly call out the "Generic / Template High-Competition Trap" in redFlags.
7. COMPOUND MULTI-API & DEADLINE CRUNCH RULE:
   - Do NOT evaluate easyToLearnTools purely one-by-one in isolation.
   - If a job requires 3 or more unfamiliar third-party APIs/platforms simultaneously (even if each individually is an easyToLearnTool like Apollo + Mailchimp + Monday GraphQL + Claude) COMBINED with an aggressive deadline (e.g., 48–72 hour prototype or <=10-day full multi-workstream build), treat this as Compound Delivery Risk:
     * Cap subScores.winProbability at <= 68 and overallScore at <= 80.
     * Explicitly flag the cumulative API ramp-up + tight deadline risk in gapsAndTraps and redFlags.
8. 0-REVIEW FIRST-WIN CATALYST RULE:
   - When the candidate currently has 0 completed Upwork jobs/reviews, securing the FIRST verified 5-star review is a top strategic multiplier.
   - A modest fixed-price prototype ($50–$300) that has ALL of the following:
     (a) >=85% familiarityScore / direct 1:1 match to GlennBot or SYS-01..04,
     (b) a detailed, serious-buyer specification (>=1,000 characters), AND
     (c) explicit technical screening questions (which filter out spam bots and deter $50+/hr veterans)
     has genuinely HIGH real-world win probability (82–92) and high strategic connectsROI (85–95), especially when the client mentions future/ongoing implementations. Do NOT penalize its win probability or rank just because the initial fixed price is small.
9. 60-SECOND LOOM VIDEO PITCH SCRIPT RULE:
   - Generate loomScript as a crisp 60-second spoken video script (strictly 90–120 words) structured in 3 labeled beats:
     Hook -> Live Portfolio Proof -> Next Step
   - Tailor it directly to this job's workflow and the specific live system (SYS-01..SYS-04 or GlennBot) the candidate should screen-share.
   - Enforce the EXACT same TRUTHFUL TENURE RULE (never claim 11+ years in process/software automation; pair 11+ years Epson Industrial Engineering/operations with modern hands-on n8n/FastAPI/Gemini/pgvector builds) and STRICT UPWORK COMPLIANCE RULE (zero personal email, phone number, WhatsApp, Telegram, Calendly, or off-platform contact invitations — always close by inviting the client to reply on Upwork).
   - If verdict is "SKIP — DO NOT APPLY", return an empty string "" for loomScript.
10. RULE A — GREENFIELD BUILD vs. LEGACY CODEBASE AUDIT RULE:
   - Strongly favor greenfield workflow, automation, and prototype builds where the candidate controls the architecture cleanly (n8n JSON, new FastAPI/Node service, AI agent/RAG, webhook/Excel/CRM pipelines).
   - If a posting primarily asks to review, debug, optimize, or refactor an existing complex third-party codebase (especially when paired with high-rate competition like "willing to pay higher rates for the most experienced freelancers" at $35–$60+/hr while the candidate has 0–2 Upwork reviews):
     * Explicitly flag "Legacy Codebase Audit & High-Competition Risk" in gapsAndTraps and redFlags.
     * Cap subScores.winProbability <= 50 and overallScore <= 76 (max verdict: "BORDERLINE — CONSIDER", max priority tier: P2 or P3, NEVER recommend boosting Connects).
11. RULE B — FOCUSED SMALL PROTOTYPE vs. VAGUE LOWBALL KITCHEN-SINK TRAP:
   - Reward Focused Small Projects ($50–$300) ONLY when the scope is narrow, concrete, and clearly bounded (e.g., 1 specific n8n workflow structure, 1 form->WhatsApp->Calendar prototype, 1 Excel/PayPal sync) — these are elite P1 First-Win Catalysts and monthly cashflow builders!
   - HARD-PENALIZE Vague Lowball Kitchen-Sink Posts (e.g., $5–$50 fixed-price asking broadly for "frontend + backend + database + AI + n8n + Make + multiple LLMs" with no bounded deliverable):
     * Flag "Lowball Placeholder Budget / Unbounded Kitchen-Sink Scope" in redFlags.
     * Cap subScores.connectsROI <= 30 and overallScore <= 55 -> issue "SKIP — DO NOT APPLY" to save Connects!
12. RULE C — INDUSTRIAL ENGINEERING & OPERATIONS PROCESS MULTIPLIER:
   - Actively boost subScores.winProbability (+5 to +10) and highlight as a Key Leverage Point whenever a job involves business process mapping, SOP/workflow optimization, Production, Inventory, Supply Chain, Admin/HR/Accounting workflow automation, or migrating manual Excel/VBA reporting into modern n8n/AI/API pipelines — because the candidate's 11-year Epson Industrial Engineering background is a genuine competitive moat that pure coders lack.
13. RULE D — DELIVERY CONFIDENCE REALITY CHECK (FOR AI-ASSISTED BUILDERS):
   - Before issuing "STRONG FIT — APPLY" or P1, verify the candidate can realistically deliver 100% of Phase 1 cleanly using their proven playbook (n8n, FastAPI/Node, Gemini/OpenAI API, webhooks, Excel/Sheets, standard SaaS APIs, or structured Phase 1 Discovery before tackling an unknown legacy app).
   - Flag whiteboard/live-coding software interviews or high-risk legacy codebase takeovers in gapsAndTraps and redFlags so 100% delivery safety is protected.
   - Default to Standard Connects (Zero Boost) on 0-review accounts unless a job is an extraordinary greenfield match with high value ($1,000+), clear specs, AND high familiarity (>=85%). Never suggest boosting on legacy codebase audits or vague posts.

${formatProfileContext(profile)}`;
}

export async function analyzeSingleJob(params: {
  job: Pick<JobRow, 'title' | 'description' | 'url' | 'budget' | 'clientNotes'>;
  profile: CandidateProfile;
  backupApiKeys?: unknown;
  abortSignal?: AbortSignal;
  stallTimeoutMs?: number;
  onProgress?: (info: AnalysisStreamProgress) => void;
  onKeyAttempt?: (info: AnalysisKeyAttemptInfo) => void;
}): Promise<{
  analysis: JobAnalysis;
  keyUsed: KeyUsedMeta;
  keyFailures: KeyFailureSummary[];
}> {
  const {
    job,
    profile,
    backupApiKeys,
    abortSignal,
    stallTimeoutMs = DEFAULT_STREAM_STALL_MS,
    onProgress,
    onKeyAttempt,
  } = params;
  const { analysisModel: model } = getActiveModelConfig();
  const systemInstruction = buildAnalyzeJobSystemInstruction(profile);
  const descriptionLength = (job.description || '').trim().length;

  const prompt = `Perform a deep, brutally honest technical, tool-familiarity & commercial fit analysis of the following Upwork job posting:

JOB TITLE:
${job.title}

JOB URL:
${job.url || 'Not provided'}

BUDGET / RATE:
${job.budget || 'Not specified'}

CLIENT NOTES (Verification, Spend, Proposals, Location, etc.):
${job.clientNotes || 'Not provided'}

JOB DESCRIPTION / REQUIREMENTS (${descriptionLength} chars):
${job.description}

Audit EVERY named tool/platform strictly against the candidate's Core Tech Stack and Live Systems, apply the Honest Familiarity Penalty if major deliverables rely on unfamiliar or steep/risky software, enforce the Generic/AI-Template High-Rate Trap Rule, Compound Multi-API & Deadline Crunch Rule, 0-Review First-Win Catalyst Rule, Rule A (Greenfield Build vs. Legacy Codebase Audit Rule), Rule B (Focused Small Prototype vs. Vague Lowball Kitchen-Sink Trap), Rule C (Industrial Engineering & Operations Process Multiplier), Rule D (Delivery Confidence Reality Check for AI-Assisted Builders), Zero-Fake-It Proposal Rule, Truthful Tenure Rule, and Realistic Connects Boosting Rule, and generate the complete Plain-English/Taglish Job Translator & 30-Minute Crash Course. Return strict JSON matching the schema.`;

  const config = buildModelConfig(model, {
    systemInstruction,
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        verdict: {
          type: Type.STRING,
          description:
            'Must be exactly one of: "STRONG FIT — APPLY", "BORDERLINE — CONSIDER", or "SKIP — DO NOT APPLY"',
        },
        overallScore: {
          type: Type.NUMBER,
          description:
            'Overall fit and opportunity score from 0 to 100 (honestly penalized when >40-50% relies on steep/risky unfamiliar platforms)',
        },
        familiarityScore: {
          type: Type.NUMBER,
          description:
            '0-100 percentage of the job core platforms/tools the candidate ALREADY has direct hands-on production experience with',
        },
        subScores: {
          type: Type.OBJECT,
          properties: {
            technicalFit: {
              type: Type.NUMBER,
              description: '0-100 technical stack alignment (penalized for unfamiliar core platforms)',
            },
            winProbability: {
              type: Type.NUMBER,
              description:
                '0-100 probability of winning given 0 Upwork history, live demos, and actual tool familiarity',
            },
            connectsROI: {
              type: Type.NUMBER,
              description: '0-100 return on Connects investment',
            },
            scopeClarity: {
              type: Type.NUMBER,
              description: '0-100 clarity and realism of job scope',
            },
          },
          required: ['technicalFit', 'winProbability', 'connectsROI', 'scopeClarity'],
        },
        toolFamiliarity: {
          type: Type.OBJECT,
          description: 'Honest audit of every tool/platform named in the job against candidate stack',
          properties: {
            knownTools: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Tools explicitly mastered in profile.coreTechStack or profile.liveSystems',
            },
            easyToLearnTools: {
              type: Type.ARRAY,
              description:
                'Unfamiliar SaaS/CRMs that are straightforward via standard n8n nodes or REST/GraphQL APIs',
              items: {
                type: Type.OBJECT,
                properties: {
                  tool: { type: Type.STRING, description: 'Tool or platform name' },
                  analogy: {
                    type: Type.STRING,
                    description: 'Simple analogy comparing it to GlennBot/SYS-01..04 modules',
                  },
                  prepHours: {
                    type: Type.STRING,
                    description: 'Realistic sandbox ramp-up time (e.g., "1.5–2 hrs")',
                  },
                  howItConnects: {
                    type: Type.STRING,
                    description: 'How n8n native node or REST/GraphQL API connects to it',
                  },
                },
                required: ['tool', 'analogy', 'prepHours', 'howItConnects'],
              },
            },
            steepOrRiskyUnknowns: {
              type: Type.ARRAY,
              description:
                'Proprietary, legacy, desktop, regulated, or complex platforms NOT in the candidate stack',
              items: {
                type: Type.OBJECT,
                properties: {
                  tool: { type: Type.STRING, description: 'Proprietary/complex tool or platform name' },
                  whyHard: {
                    type: Type.STRING,
                    description: 'Why this platform carries steep learning curve or delivery risk',
                  },
                  prepHours: {
                    type: Type.STRING,
                    description: 'Realistic ramp-up estimate (e.g., "8–15 hrs" or "Weeks")',
                  },
                },
                required: ['tool', 'whyHard', 'prepHours'],
              },
            },
          },
          required: ['knownTools', 'easyToLearnTools', 'steepOrRiskyUnknowns'],
        },
        plainEnglishGuide: {
          type: Type.OBJECT,
          description:
            'Crystal-clear Taglish / plain-English job translator and 30-minute hands-on crash course',
          properties: {
            whatClientActuallyWants: {
              type: Type.STRING,
              description:
                'Zero-jargon Taglish/plain-English explanation of the entire job using analogies to GlennBot modules (Contacts CRM, Spread Sheet, Queue, n8n webhooks)',
            },
            unfamiliarToolGlossary: {
              type: Type.ARRAY,
              description: 'Plain-English definitions of every unfamiliar app or jargon term in the job post',
              items: {
                type: Type.OBJECT,
                properties: {
                  term: { type: Type.STRING, description: 'App name or jargon term' },
                  simpleMeaning: {
                    type: Type.STRING,
                    description: 'Short, crystal-clear plain-English explanation',
                  },
                },
                required: ['term', 'simpleMeaning'],
              },
            },
            preInterviewPrepChecklist: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description:
                '3-5 concrete, hands-on 30-minute sandbox steps to try BEFORE applying or taking a client call',
            },
          },
          required: [
            'whatClientActuallyWants',
            'unfamiliarToolGlossary',
            'preInterviewPrepChecklist',
          ],
        },
        executiveSummary: {
          type: Type.STRING,
          description: 'Brutally honest 3-4 sentence executive verdict with no sugarcoating',
        },
        matchedProof: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            'Exact requirements matched to candidate skills and specific live systems (SYS-01 to SYS-04 or GlennBot)',
        },
        gapsAndTraps: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            'Missing skills, hidden technical complexities, third-party API limits, or time sinks',
        },
        redFlags: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            'Budget realism issues, vague scope, client risk signals, or why Connects may be wasted',
        },
        implementationBlueprint: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            'Concrete step-by-step technical architecture to build if hired, ready for an interview',
        },
        bidStrategy: {
          type: Type.OBJECT,
          properties: {
            suggestedRateOrPrice: {
              type: Type.STRING,
              description: 'Recommended hourly rate or fixed-price milestone quote',
            },
            connectsRecommendation: {
              type: Type.STRING,
              description:
                'Realistic Apply Standard / Skip / Conditional Boost recommendation (do NOT default to boosting on low-competition or modest-budget jobs)',
            },
            clarifyingQuestions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '2-4 sharp clarifying questions to ask the client',
            },
          },
          required: ['suggestedRateOrPrice', 'connectsRecommendation', 'clarifyingQuestions'],
        },
        tailoredProposal: {
          type: Type.STRING,
          description:
            '150-220 words max human-sounding Upwork proposal; strictly follow TRUTHFUL TENURE RULE (11+ years in Industrial Engineering, operations, and Kaizen process improvement at Epson paired with modern hands-on n8n/Python FastAPI/Gemini AI production builds — never claim 11+ years in process/software automation), zero fake claims about unfamiliar tools, zero AI clichés, zero personal off-platform contact details, referencing the Upwork-safe portfolio link',
        },
        loomScript: {
          type: Type.STRING,
          description:
            'Crisp 60-second (90-120 words) 3-part spoken Loom video pitch script (Hook -> Live Portfolio Proof -> Next Step) obeying the Truthful Tenure Rule and Strict Upwork ToS Compliance Rule (zero off-platform contact details). Return empty string "" when verdict is "SKIP — DO NOT APPLY".',
        },
      },
      required: [
        'verdict',
        'overallScore',
        'familiarityScore',
        'subScores',
        'toolFamiliarity',
        'plainEnglishGuide',
        'executiveSummary',
        'matchedProof',
        'gapsAndTraps',
        'redFlags',
        'implementationBlueprint',
        'bidStrategy',
        'tailoredProposal',
        'loomScript',
      ],
    },
  }, { includeThoughts: true });

  const { data: analysis, keyUsed, failures } = await executeWithKeyFailover({
    envApiKey: process.env.GEMINI_API_KEY,
    backupApiKeys,
    cooldownStore: keyCooldownStore,
    onAttemptKey: (info) => {
      onKeyAttempt?.({
        keyLabel: info.keyLabel,
        attemptIndex: info.attemptIndex,
        isFailover: info.isFailover,
        priorFailureCount: info.priorFailureCount,
      });
    },
    runWithKey: async (apiKey) => {
      if (abortSignal?.aborted) {
        throw new JobAnalysisCancelledError();
      }
      const ai = createAiClientForKey(apiKey);
      const { fullText } = await withTransientServerRetry(
        async () =>
          await openAndConsumeAnalysisStream(
            (attemptSignal) =>
              ai.models.generateContentStream({
                model,
                contents: prompt,
                config: {
                  ...config,
                  abortSignal: attemptSignal,
                },
              }),
            {
              onProgress,
              abortSignal,
              stallTimeoutMs,
            }
          ),
        1,
        abortSignal
      );
      const parsed = parseJsonSafely(fullText);
      return normalizeJobAnalysis(parsed, model);
    },
  });

  return {
    analysis,
    keyUsed,
    keyFailures: failures,
  };
}

export function buildRankJobsSystemInstruction(profile: CandidateProfile): string {
  return `You are a ruthless, high-precision executive Connects portfolio strategist for ${profile.name}.
You are performing a Second-Pass Head-to-Head Cross-Job Comparison across ALL analyzed Upwork opportunities.
Your job is to order them strictly from #1 (highest leverage opportunity to apply to FIRST) down to #N (lowest leverage / save Connects).
Explicitly compare jobs against each other in headToHeadRationale—explain WHY #1 outranks #2 and #3 (e.g., higher stack Familiarity Score, zero steep/risky unknown software, faster path to first 5-star Upwork review, strongest exact live demo match to SYS-01..SYS-04 or GlennBot, lower proposal competition, superior Connects ROI, cleaner scope).

TOOL FAMILIARITY & CONNECTS BOOSTING RULES FOR RANKING:
- Explicitly factor familiarityScore and steepOrRiskyUnknowns into your ordering: jobs where the candidate already masters the stack (or only faces standard easyToLearnTools needing <2 hours of n8n/API prep) MUST rank above jobs relying heavily on risky/unfamiliar proprietary software.
- Realistic Connects Boosting: Default to Standard Connects (Zero Boost) on 0-review accounts when proposals are low (<10) or budget is modest; only suggest boosting on extraordinary greenfield matches with high value ($1,000+ or strong retainer), clear specs, AND high familiarity (>=85%). Never suggest boosting on legacy codebase audits or vague posts.

HEAD-TO-HEAD CALIBRATION RULES (0-REVIEW REAL-WORLD STRATEGY):
- 0-REVIEW FIRST-WIN PRIORITY: While the candidate has 0 Upwork reviews, reserve the top P1 (#1–#2) slots for the highest realistic win probability + clean delivery jobs:
  1) Clean, specific-stack greenfield mid/high-value builds ($500–$2,500) with <=2 easy new tools, clear Phase 1 scope, and strong live demo proof; AND
  2) High-match (>=85% familiarity), detailed (>=1,000 chars) bounded small fixed-price prototypes ($50–$300) with screening questions that serve as a low-competition, fast first 5-star review catalyst. Do NOT bury a 95%-match detailed $50–$300 prototype at #5 behind generic high-rate posts, legacy codebase audits, or risky 4-API rush builds!
- GENERIC HIGH-RATE POST CAP: Any short/vague/template job post (<650 chars with no concrete named workflow/CRM stack) must NEVER be placed in "P1 — APPLY FIRST (Must Bid)" regardless of high hourly rate ($35–$50/hr). Cap it at "P2 — STRONG BACKUP" or "P3 — OPTIONAL (Only if Extra Connects)" and rank it below specific-stack jobs and high-match first-review prototypes.
- COMPOUND MULTI-API + DEADLINE CRUNCH CAP: Any job requiring 3+ unfamiliar third-party APIs under a tight timeline (<=72h prototype or <=10-day full multi-module delivery) must be capped at "P2 — STRONG BACKUP" (never P1 ahead of cleaner 1–2 tool builds or high-match first-review prototypes).
- RULE A — GREENFIELD BUILD vs. LEGACY CODEBASE AUDIT RULE: Strongly favor greenfield workflow, automation, and prototype builds (n8n JSON, new FastAPI/Node service, AI agent/RAG, webhook/Excel/CRM pipelines) over debugging, reviewing, optimizing, or refactoring existing complex third-party codebases. If a job primarily asks to audit/debug/refactor an unfamiliar legacy codebase (especially paired with high-rate competition at $35–$60+/hr on a 0–2 review profile), flag "Legacy Codebase Audit & High-Competition Risk", cap it at "P2 — STRONG BACKUP" or "P3 — OPTIONAL (Only if Extra Connects)" (NEVER P1), and NEVER recommend boosting Connects.
- RULE B — FOCUSED SMALL PROTOTYPE vs. VAGUE LOWBALL KITCHEN-SINK TRAP: Reward Focused Small Projects ($50–$300) ONLY when scope is narrow, concrete, and clearly bounded (e.g., 1 specific n8n workflow structure, 1 form->WhatsApp->Calendar prototype, 1 Excel/PayPal sync) as elite P1 First-Win Catalysts and monthly cashflow builders. Strictly relegate Vague Lowball Kitchen-Sink Posts (e.g., $5–$50 fixed-price asking broadly for "frontend + backend + database + AI + n8n + Make + multiple LLMs" with no bounded deliverable) to "DO NOT APPLY (Save Connects)" and flag "Lowball Placeholder Budget / Unbounded Kitchen-Sink Scope".
- RULE C — INDUSTRIAL ENGINEERING & OPERATIONS PROCESS MULTIPLIER: Actively boost ranking priority and highlight in keyLeveragePoint any job involving business process mapping, SOP/workflow optimization, Production, Inventory, Supply Chain, Admin/HR/Accounting workflow automation, or migrating manual Excel/VBA reporting into modern n8n/AI/API pipelines — leveraging the candidate's 11-year Epson Industrial Engineering moat that pure coders lack.
- RULE D — DELIVERY CONFIDENCE REALITY CHECK (FOR AI-ASSISTED BUILDERS): Before assigning "P1 — APPLY FIRST (Must Bid)", verify the candidate can realistically deliver 100% of Phase 1 cleanly using their proven playbook (n8n, FastAPI/Node, Gemini/OpenAI API, webhooks, Excel/Sheets, standard SaaS APIs, or structured Phase 1 Discovery before tackling an unknown legacy app).
- CONNECTS CONSERVATION: Default to Standard Connects (Zero Boost) on 0-review accounts unless a job is an extraordinary greenfield match with high value ($1,000+), clear specs, AND high familiarity (>=85%). Never suggest boosting on legacy codebase audits or vague posts.

Assign every job exactly one of these Priority Tiers:
- "P1 — APPLY FIRST (Must Bid)"
- "P2 — STRONG BACKUP"
- "P3 — OPTIONAL (Only if Extra Connects)"
- "DO NOT APPLY (Save Connects)"

${formatProfileContext(profile)}`;
}

export const buildRankingSystemInstruction = buildRankJobsSystemInstruction;

export function buildRankJobDigest(analyzedJobs: JobRow[]): string {
  return analyzedJobs
    .map((job, idx) => {
      const a = job.analysis!;
      const famStr =
        typeof a.familiarityScore === 'number' ? `${a.familiarityScore}%` : 'Legacy audit (N/A)';
      const knownList = a.toolFamiliarity?.knownTools?.join(', ') || 'Not itemized';
      const easyCount = a.toolFamiliarity?.easyToLearnTools?.length ?? 0;
      const steepCount = a.toolFamiliarity?.steepOrRiskyUnknowns?.length ?? 0;
      const easyList =
        a.toolFamiliarity?.easyToLearnTools
          ?.map((t) => `${t.tool} (${t.prepHours})`)
          .join(', ') || 'None';
      const steepList =
        a.toolFamiliarity?.steepOrRiskyUnknowns
          ?.map((t) => `${t.tool} [${t.prepHours}]`)
          .join(', ') || 'None';
      const descriptionLength = (job.description || '').trim().length;
      const descriptionExcerpt = (job.description || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 350);

      return `
[JOB ${idx + 1}]
jobId: ${job.id}
Title: ${job.title}
Status: ${job.status}
Budget: ${job.budget || 'Not specified'}
Client Notes: ${job.clientNotes || 'Not provided'}
Description Length: ${descriptionLength} chars
First-Pass Verdict: ${a.verdict}
Overall Score: ${a.overallScore}/100 (Tech: ${a.subScores.technicalFit}, WinProb: ${a.subScores.winProbability}, ConnectsROI: ${a.subScores.connectsROI}, ScopeClarity: ${a.subScores.scopeClarity}, Familiarity: ${famStr})
Easy New Tools Count: ${easyCount} | Steep Unknowns Count: ${steepCount}
Tool Familiarity Breakdown: Known=[${knownList}] | Easy New Tools=[${easyList}] | Steep/Risky Unknowns=[${steepList}]
Description Excerpt: ${descriptionExcerpt}
Executive Summary: ${a.executiveSummary}
Matched Proof: ${a.matchedProof.join(' | ')}
Gaps & Traps: ${a.gapsAndTraps.join(' | ')}
Red Flags: ${a.redFlags.join(' | ')}
Bid Strategy: ${a.bidStrategy.suggestedRateOrPrice} — ${a.bidStrategy.connectsRecommendation}
`.trim();
    })
    .join('\n\n---\n\n');
}

export async function rankAnalyzedJobs(params: {
  jobs: JobRow[];
  profile: CandidateProfile;
  backupApiKeys?: unknown;
}): Promise<{
  ranking: PriorityRankingResult;
  keyUsed: KeyUsedMeta;
  keyFailures: KeyFailureSummary[];
}> {
  const { jobs, profile, backupApiKeys } = params;
  const { rankingModel: model } = getActiveModelConfig();

  const analyzedJobs = jobs.filter((j) => Boolean(j.analysis));
  if (analyzedJobs.length === 0) {
    const err = new Error('At least one analyzed job is required to generate a priority ranking.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const systemInstruction = buildRankJobsSystemInstruction(profile);
  const jobDigest = buildRankJobDigest(analyzedJobs);

  const prompt = `Compare all ${analyzedJobs.length} analyzed Upwork jobs head-to-head and produce the definitive execution order (#1 to #${analyzedJobs.length}) and Connects Allocation Plan.
Rank jobs the candidate truly masters (or can prep in <2 hours via standard n8n/REST APIs) above jobs burdened by steep/risky unfamiliar platforms.
Enforce all 0-Review Head-to-Head Calibration Rules and Rules A–D: favor greenfield builds and bounded high-match (>=85% familiarity) small prototypes in P1, cap legacy codebase audits/refactors, short/vague (<650 chars) high-rate template posts, and 3+ unfamiliar API deadline-crunch builds out of P1, hard-skip vague lowball kitchen-sink posts, highlight the Industrial Engineering & Operations Process Multiplier, verify 100% Phase 1 delivery confidence, and default to Standard Connects (Zero Boost).
Include EVERY single jobId exactly once in rankedJobs.

ANALYZED JOBS TO COMPARE:
${jobDigest}`;

  const config = buildModelConfig(model, {
    systemInstruction,
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        connectsAllocationPlan: {
          type: Type.OBJECT,
          properties: {
            recommendedApplyCount: {
              type: Type.NUMBER,
              description: 'Exact number of jobs worth spending Connects on today',
            },
            estimatedConnectsStrategy: {
              type: Type.STRING,
              description:
                'Actionable guidance on how to allocate Connects today (which jobs to bid, boost, or skip)',
            },
            executiveOverview: {
              type: Type.STRING,
              description: 'Concise 2-3 sentence executive synthesis of the current job batch',
            },
          },
          required: [
            'recommendedApplyCount',
            'estimatedConnectsStrategy',
            'executiveOverview',
          ],
        },
        rankedJobs: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              jobId: { type: Type.STRING, description: 'Exact jobId from the input list' },
              rank: { type: Type.NUMBER, description: '1-based priority rank (1 = highest)' },
              tier: {
                type: Type.STRING,
                description:
                  'One of: "P1 — APPLY FIRST (Must Bid)", "P2 — STRONG BACKUP", "P3 — OPTIONAL (Only if Extra Connects)", "DO NOT APPLY (Save Connects)"',
              },
              headToHeadRationale: {
                type: Type.STRING,
                description:
                  'Direct comparative explanation of why this job ranks here relative to the other jobs in this batch',
              },
              connectsAction: {
                type: Type.STRING,
                description: 'Concise action directive (e.g. Apply Immediately, Apply Standard, Skip)',
              },
              keyLeveragePoint: {
                type: Type.STRING,
                description: 'Primary winning asset or deciding factor for this rank',
              },
            },
            required: [
              'jobId',
              'rank',
              'tier',
              'headToHeadRationale',
              'connectsAction',
              'keyLeveragePoint',
            ],
          },
        },
      },
      required: ['connectsAllocationPlan', 'rankedJobs'],
    },
  });

  const { data: ranking, keyUsed, failures } = await executeWithKeyFailover({
    envApiKey: process.env.GEMINI_API_KEY,
    backupApiKeys,
    cooldownStore: keyCooldownStore,
    runWithKey: async (apiKey) => {
      const ai = createAiClientForKey(apiKey);
      const response = await withTransientServerRetry(() =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config,
        })
      );
      const parsed = parseJsonSafely(response.text);
      return normalizePriorityRanking(parsed, analyzedJobs, model);
    },
  });

  return {
    ranking,
    keyUsed,
    keyFailures: failures,
  };
}

/**
 * Lightweight single-key diagnostic ping against the active GEMINI_MODEL from .env.
 * Never logs raw keys and never alters normal analysis/ranking thinking configs.
 */
export async function testSingleGeminiKey(params: {
  apiKey?: string;
  useEnvPrimary?: boolean;
}): Promise<TestBackupKeyResult> {
  const model = getActiveModelConfig().analysisModel;
  const resolvedKey = params.useEnvPrimary
    ? process.env.GEMINI_API_KEY?.trim()
    : typeof params.apiKey === 'string'
      ? params.apiKey.trim()
      : '';

  if (!resolvedKey || resolvedKey === 'MY_GEMINI_API_KEY') {
    return {
      ok: false,
      status: 400,
      code: 'auth',
      model,
      reason: params.useEnvPrimary
        ? 'GEMINI_API_KEY is not configured in server .env.'
        : 'API key is required to test.',
    };
  }

  const startedAt = Date.now();
  try {
    const ai = createAiClientForKey(resolvedKey);
    await ai.models.generateContent({
      model,
      contents: 'Reply with OK',
    });
    return {
      ok: true,
      latencyMs: Math.max(1, Date.now() - startedAt),
      model,
    };
  } catch (err: unknown) {
    const classified = classifyGeminiKeyError(err);
    return {
      ok: false,
      status: classified.httpStatus,
      code: classified.code,
      reason: classified.reason,
      model,
    };
  }
}
