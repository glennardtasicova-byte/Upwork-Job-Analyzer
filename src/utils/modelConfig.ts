export interface EnvModelConfig {
  analysisModel: string;
  rankingModel: string;
  source: 'env' | 'default';
  thinkingLabel: string;
}

export interface ModelThinkingResolution {
  strategy: 'budget' | 'level' | 'none';
  thinkingBudget?: number;
  thinkingLevel?: 'HIGH' | 'MEDIUM' | 'LOW';
  maxOutputTokens?: number;
  label: string;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-pro';

function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^["']|["']$/g, '').trim();
}

/**
 * Resolves the appropriate Gemini thinkingConfig strategy for any model name set in .env.
 * - Gemini 2.5 models use `thinkingBudget` + high `maxOutputTokens` headroom.
 * - Gemini 3 & Gemini 4 models use `thinkingLevel` (never `thinkingBudget`).
 */
export function resolveThinkingForModel(
  model: string,
  env: Record<string, string | undefined> = {}
): ModelThinkingResolution {
  const lower = model.toLowerCase();

  if (lower.startsWith('gemini-2.5')) {
    const rawBudget = cleanEnvValue(env.GEMINI_THINKING_BUDGET);
    const parsedBudget = rawBudget ? Number.parseInt(rawBudget, 10) : NaN;
    const defaultBudget = lower.includes('flash') ? 16384 : 24576;
    const budget =
      Number.isFinite(parsedBudget) && parsedBudget >= 0
        ? Math.min(32768, parsedBudget)
        : defaultBudget;

    return {
      strategy: 'budget',
      thinkingBudget: budget,
      maxOutputTokens: Math.max(32768, budget + 8192),
      label: budget > 0 ? `Max Thinking (${budget} budget)` : 'Thinking Off',
    };
  }

  if (lower.startsWith('gemini-4') || lower.startsWith('gemini-3')) {
    const rawLevel = cleanEnvValue(env.GEMINI_THINKING_LEVEL).toUpperCase();
    const level: 'HIGH' | 'MEDIUM' | 'LOW' =
      rawLevel === 'LOW' || rawLevel === 'MEDIUM' || rawLevel === 'HIGH' ? rawLevel : 'HIGH';

    return {
      strategy: 'level',
      thinkingLevel: level,
      label: `Thinking: ${level}`,
    };
  }

  return {
    strategy: 'none',
    maxOutputTokens: 8192,
    label: 'Standard Output',
  };
}

/**
 * Resolves the authoritative Gemini model strictly from environment variables (.env).
 */
export function resolveEnvModelConfig(
  env: Record<string, string | undefined> = {}
): EnvModelConfig {
  const envPrimary = cleanEnvValue(env.GEMINI_MODEL);
  const envRanking = cleanEnvValue(env.GEMINI_RANKING_MODEL);

  const analysisModel = envPrimary || DEFAULT_GEMINI_MODEL;
  const rankingModel = envRanking || analysisModel;
  const source: 'env' | 'default' = envPrimary || envRanking ? 'env' : 'default';
  const thinking = resolveThinkingForModel(analysisModel, env);

  return {
    analysisModel,
    rankingModel,
    source,
    thinkingLabel: thinking.label,
  };
}
