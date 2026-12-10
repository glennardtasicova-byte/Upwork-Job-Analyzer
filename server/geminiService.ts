import { GoogleGenAI, Type, type GenerateContentConfig } from '@google/genai';
import type {
  CandidateProfile,
  JobAnalysis,
  JobRow,
  KeyFailureSummary,
  KeyUsedMeta,
  PriorityRankingResult,
  ServerModelConfig,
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
  executeWithKeyFailover,
  maskApiKeySuffix,
  sanitizeSecretFromText,
} from './keyPool.ts';

const keyCooldownStore = new KeyCooldownStore();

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
  baseConfig: Omit<GenerateContentConfig, 'thinkingConfig' | 'maxOutputTokens'>
): GenerateContentConfig {
  const thinking = resolveThinkingForModel(model, process.env);
  const config: GenerateContentConfig = { ...baseConfig };

  if (thinking.strategy === 'budget' && typeof thinking.thinkingBudget === 'number') {
    config.thinkingConfig = {
      thinkingBudget: thinking.thinkingBudget,
    };
    if (thinking.maxOutputTokens) {
      config.maxOutputTokens = thinking.maxOutputTokens;
    }
  } else if (thinking.strategy === 'level' && thinking.thinkingLevel) {
    // Gemini 3 & 4 series models use thinkingLevel (never thinkingBudget)
    config.thinkingConfig = {
      thinkingLevel: thinking.thinkingLevel,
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

async function withTransientServerRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const status =
        (err as { status?: number; statusCode?: number })?.status ??
        (err as { statusCode?: number })?.statusCode;
      // Do NOT sleep/retry 429 on the same key so multi-key failover switches immediately
      const retryableServerFault = typeof status === 'number' && status >= 500;
      if (!retryableServerFault || attempt === maxRetries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 650));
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

export async function analyzeSingleJob(params: {
  job: Pick<JobRow, 'title' | 'description' | 'url' | 'budget' | 'clientNotes'>;
  profile: CandidateProfile;
  backupApiKeys?: unknown;
}): Promise<{
  analysis: JobAnalysis;
  keyUsed: KeyUsedMeta;
  keyFailures: KeyFailureSummary[];
}> {
  const { job, profile, backupApiKeys } = params;
  const { analysisModel: model } = getActiveModelConfig();

  const systemInstruction = `You are a brutally honest, senior Upwork bid strategist and technical architect evaluating an Upwork job posting for ${profile.name}.
Your #1 objective is to protect Connects and maximize the probability of landing strong contracts and initial 5-star Upwork reviews.
Never flatter or sugarcoat. If a job is a Connects trap, unrealistic budget, vague scope, or poor technical fit, say so directly and issue "SKIP — DO NOT APPLY".

CRITICAL RULES FOR TAILORED PROPOSAL:
- Length: 150–220 words max. Concise, human-sounding, sharp engineering tone. Zero AI clichés ("I hope this finds you well", "thrilled to apply", "look no further", "seasoned professional", "tapestry").
- STRICT UPWORK COMPLIANCE: NEVER include any personal email address, phone number, WhatsApp, Telegram, Skype, Calendly, or off-platform contact invitations.
- Always reference the specific relevant live portfolio system(s) (e.g., SYS-01, SYS-02, SYS-03, SYS-04, GlennBot) and include the Upwork-safe portfolio link: ${profile.portfolioUrl}
- If verdict is "SKIP — DO NOT APPLY", still provide a brief advisory note in tailoredProposal explaining why Connects should be saved (or a short conditional pivot only if budget/scope changes).

${formatProfileContext(profile)}`;

  const prompt = `Perform a deep, structured technical & commercial fit analysis of the following Upwork job posting:

JOB TITLE:
${job.title}

JOB URL:
${job.url || 'Not provided'}

BUDGET / RATE:
${job.budget || 'Not specified'}

CLIENT NOTES (Verification, Spend, Proposals, Location, etc.):
${job.clientNotes || 'Not provided'}

JOB DESCRIPTION / REQUIREMENTS:
${job.description}

Evaluate deeply across Technical Fit, Win Probability (explicitly factoring in 0 completed Upwork contracts yet, where live interactive proof beats legacy reviews only when competition is reasonable), Connects ROI, and Scope Clarity. Return strict JSON matching the schema.`;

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
          description: 'Overall fit and opportunity score from 0 to 100',
        },
        subScores: {
          type: Type.OBJECT,
          properties: {
            technicalFit: { type: Type.NUMBER, description: '0-100 technical stack alignment' },
            winProbability: {
              type: Type.NUMBER,
              description: '0-100 probability of winning given 0 Upwork history + live demos',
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
              description: 'Apply / Skip / Boost recommendation with reasoning',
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
            '150-220 words max human-sounding Upwork proposal, zero AI clichés, zero personal off-platform contact details, referencing the Upwork-safe portfolio link',
        },
      },
      required: [
        'verdict',
        'overallScore',
        'subScores',
        'executiveSummary',
        'matchedProof',
        'gapsAndTraps',
        'redFlags',
        'implementationBlueprint',
        'bidStrategy',
        'tailoredProposal',
      ],
    },
  });

  const { data: analysis, keyUsed, failures } = await executeWithKeyFailover({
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
      return normalizeJobAnalysis(parsed, model);
    },
  });

  return {
    analysis,
    keyUsed,
    keyFailures: failures,
  };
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

  const systemInstruction = `You are a ruthless, high-precision executive Connects portfolio strategist for ${profile.name}.
You are performing a Second-Pass Head-to-Head Cross-Job Comparison across ALL analyzed Upwork opportunities.
Your job is to order them strictly from #1 (highest leverage opportunity to apply to FIRST) down to #N (lowest leverage / save Connects).
Explicitly compare jobs against each other in headToHeadRationale—explain WHY #1 outranks #2 and #3 (e.g., faster path to first 5-star Upwork review, strongest exact live demo match to SYS-01..SYS-04 or GlennBot, lower proposal competition, superior Connects ROI, cleaner scope).

Assign every job exactly one of these Priority Tiers:
- "P1 — APPLY FIRST (Must Bid)"
- "P2 — STRONG BACKUP"
- "P3 — OPTIONAL (Only if Extra Connects)"
- "DO NOT APPLY (Save Connects)"

${formatProfileContext(profile)}`;

  const jobDigest = analyzedJobs
    .map((job, idx) => {
      const a = job.analysis!;
      return `
[JOB ${idx + 1}]
jobId: ${job.id}
Title: ${job.title}
Status: ${job.status}
Budget: ${job.budget || 'Not specified'}
Client Notes: ${job.clientNotes || 'Not provided'}
First-Pass Verdict: ${a.verdict}
Overall Score: ${a.overallScore}/100 (Tech: ${a.subScores.technicalFit}, WinProb: ${a.subScores.winProbability}, ConnectsROI: ${a.subScores.connectsROI}, ScopeClarity: ${a.subScores.scopeClarity})
Executive Summary: ${a.executiveSummary}
Matched Proof: ${a.matchedProof.join(' | ')}
Gaps & Traps: ${a.gapsAndTraps.join(' | ')}
Red Flags: ${a.redFlags.join(' | ')}
Bid Strategy: ${a.bidStrategy.suggestedRateOrPrice} — ${a.bidStrategy.connectsRecommendation}
`.trim();
    })
    .join('\n\n---\n\n');

  const prompt = `Compare all ${analyzedJobs.length} analyzed Upwork jobs head-to-head and produce the definitive execution order (#1 to #${analyzedJobs.length}) and Connects Allocation Plan.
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
