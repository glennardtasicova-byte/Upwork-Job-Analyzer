import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CandidateProfile, JobRow, PriorityRankingResult } from './src/types/jobs.ts';
import {
  analyzeSingleJob,
  formatGeminiError,
  getActiveModelConfig,
  getEnvKeyMasked,
  rankAnalyzedJobs,
  testSingleGeminiKey,
} from './server/geminiService.ts';
import {
  loadJobsFromGlennBot,
  sanitizeGlennBotError,
  syncJobsToGlennBot,
} from './server/glennbotSyncService.ts';

import {
  buildSessionCookieHeader,
  createApiAuthMiddleware,
  createSessionToken,
  isRequestAuthenticated,
  isRequestSecure,
  resolveAuthGateConfig,
  verifyPasscodeTimingSafe,
  type AuthGateConfig,
} from './server/authGate.ts';

import {
  readServerProfile,
  validateAndSanitizeProfilePayload,
  writeServerProfile,
} from './server/profileStore.ts';
import {
  BatchQueueManager,
  DEFAULT_BATCH_CONCURRENCY,
  DEFAULT_BATCH_COOLDOWN_MS,
} from './server/batchQueueService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApiApp(options?: {
  getAuthConfig?: () => AuthGateConfig;
  profileFilePath?: string;
  batchQueueFilePath?: string;
  batchQueueManager?: BatchQueueManager;
}): express.Express {
  const app = express();
  const getAuthConfig = options?.getAuthConfig ?? (() => resolveAuthGateConfig(process.env));
  const profileFilePath =
    options?.profileFilePath ?? path.resolve(process.cwd(), 'data', 'profile.json');
  const batchQueue =
    options?.batchQueueManager ??
    new BatchQueueManager({
      queueFilePath:
        options?.batchQueueFilePath ?? path.resolve(process.cwd(), 'data', 'batch-queue.json'),
      concurrency: DEFAULT_BATCH_CONCURRENCY,
      cooldownMs: DEFAULT_BATCH_COOLDOWN_MS,
    });

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));

  // Lightweight in-memory brute-force guard for passcode login attempts (per IP)
  const failedAttemptsByIp = new Map<string, { count: number; resetAt: number }>();
  const LOGIN_WINDOW_MS = 5 * 60 * 1000;
  const MAX_FAILED_ATTEMPTS = 12;

  // Public auth status check
  app.get('/api/auth/status', (req, res) => {
    const config = getAuthConfig();
    const authenticated = isRequestAuthenticated(req, config);
    res.json({
      authRequired: config.authRequired,
      authenticated,
    });
  });

  // Public passcode login endpoint (timing-safe comparison + HMAC-SHA256 HttpOnly cookie)
  app.post('/api/auth/login', (req, res) => {
    const config = getAuthConfig();
    if (!config.authRequired) {
      res.json({ ok: true, authRequired: false, authenticated: true });
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const record = failedAttemptsByIp.get(clientIp);
    if (record && record.resetAt > now && record.count >= MAX_FAILED_ATTEMPTS) {
      res.status(429).json({
        ok: false,
        error: 'Too many failed passcode attempts. Please wait a few minutes and try again.',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password || !verifyPasscodeTimingSafe(password, config.accessPassword)) {
      const nextCount = record && record.resetAt > now ? record.count + 1 : 1;
      failedAttemptsByIp.set(clientIp, {
        count: nextCount,
        resetAt: record && record.resetAt > now ? record.resetAt : now + LOGIN_WINDOW_MS,
      });
      res.status(401).json({
        ok: false,
        error: 'Invalid workspace passcode.',
      });
      return;
    }

    failedAttemptsByIp.delete(clientIp);
    const token = createSessionToken(config, now);
    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(token, { secure: isRequestSecure(req, config) })
    );
    res.json({
      ok: true,
      authRequired: true,
      authenticated: true,
    });
  });

  // Public logout endpoint (clears HttpOnly session cookie)
  app.post('/api/auth/logout', (req, res) => {
    const config = getAuthConfig();
    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader('', { secure: isRequestSecure(req, config), maxAge: 0 })
    );
    res.json({
      ok: true,
      authRequired: config.authRequired,
      authenticated: !config.authRequired,
    });
  });

  // Non-secret health endpoint (never exposes envKeyMasked when unauthenticated)
  app.get('/api/health', (req, res) => {
    const config = getAuthConfig();
    const authenticated = isRequestAuthenticated(req, config);
    const envKeyMasked = authenticated ? getEnvKeyMasked() : undefined;
    res.json({
      ok: true,
      authRequired: config.authRequired,
      authenticated,
      modelConfig: getActiveModelConfig(),
      ...(authenticated
        ? {
            hasApiKey: Boolean(envKeyMasked),
            envKeyMasked,
          }
        : {}),
    });
  });

  // Protect ALL remaining /api/* endpoints when APP_ACCESS_PASSWORD is set
  app.use('/api', createApiAuthMiddleware(getAuthConfig));

  // Exposes non-secret active Gemini model resolved strictly from .env
  app.get('/api/config', (_req, res) => {
    res.json(getActiveModelConfig());
  });

  // Protected server-side CandidateProfile persistence for cross-device sync (./data/profile.json)
  app.get('/api/profile', (_req, res) => {
    const stored = readServerProfile(profileFilePath);
    res.json({
      exists: stored.exists,
      profile: stored.profile,
      updatedAt: stored.updatedAt ?? null,
    });
  });

  app.put('/api/profile', (req, res) => {
    const rawBody =
      req.body && typeof req.body === 'object' && 'profile' in req.body
        ? (req.body as { profile?: unknown }).profile
        : req.body;

    const validated = validateAndSanitizeProfilePayload(rawBody);
    if (!validated.ok) {
      res.status(400).json({ ok: false, error: validated.error });
      return;
    }

    try {
      const { updatedAt } = writeServerProfile(profileFilePath, validated.profile);
      res.json({
        ok: true,
        profile: validated.profile,
        updatedAt,
      });
    } catch {
      res.status(500).json({
        ok: false,
        error: 'Failed to persist profile to server storage.',
      });
    }
  });

  // Lightweight single-key diagnostic ping against active GEMINI_MODEL from .env (never logs keys)
  app.post('/api/test-backup-key', async (req, res) => {
    try {
      const { apiKey, useEnvPrimary } = (req.body ?? {}) as {
        apiKey?: unknown;
        useEnvPrimary?: unknown;
      };

      const result = await testSingleGeminiKey({
        apiKey: typeof apiKey === 'string' ? apiKey.slice(0, 256) : undefined,
        useEnvPrimary: Boolean(useEnvPrimary),
      });

      res.status(result.ok ? 200 : result.status ?? 500).json(result);
    } catch (err: unknown) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({
        ok: false,
        status: formatted.status,
        code: 'unknown',
        reason: formatted.message,
        model: getActiveModelConfig().analysisModel,
      });
    }
  });

  // Per-Job Deep Analysis (strictly uses GEMINI_MODEL from .env + automatic multi-key failover)
  app.post('/api/analyze-job', async (req, res) => {
    try {
      const { job, profile, backupApiKeys } = req.body as {
        job?: Partial<JobRow>;
        profile?: CandidateProfile;
        backupApiKeys?: unknown;
      };

      if (
        !job ||
        typeof job.title !== 'string' ||
        !job.title.trim() ||
        typeof job.description !== 'string' ||
        !job.description.trim()
      ) {
        res.status(400).json({
          error: 'Both Job Title and Job Description / Requirements are required for analysis.',
        });
        return;
      }

      if (!profile || typeof profile.name !== 'string' || !Array.isArray(profile.liveSystems)) {
        res.status(400).json({ error: 'Valid candidate profile payload is required.' });
        return;
      }

      const result = await analyzeSingleJob({
        job: {
          title: job.title.slice(0, 300),
          description: job.description.slice(0, 20000),
          url: typeof job.url === 'string' ? job.url.slice(0, 1000) : '',
          budget: typeof job.budget === 'string' ? job.budget.slice(0, 200) : '',
          clientNotes: typeof job.clientNotes === 'string' ? job.clientNotes.slice(0, 1000) : '',
        },
        profile,
        backupApiKeys,
      });

      res.json({
        analysis: result.analysis,
        keyUsed: result.keyUsed,
        keyFailures: result.keyFailures,
      });
    } catch (err: unknown) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({
        error: formatted.message,
        allKeysExhausted: Boolean(formatted.allKeysExhausted),
        keyFailures: formatted.keyFailures ?? [],
      });
    }
  });

  // Resilient Server-Side Background Batch Queue (persisted to ./data/batch-queue.json, auto-synced to Jobs.xlsx)
  app.post('/api/batch-analyze/start', (req, res) => {
    const body = (req.body ?? {}) as {
      jobIds?: unknown;
      jobs?: unknown;
      ranking?: unknown;
      profile?: unknown;
      backupApiKeys?: unknown;
    };

    const validatedProfile = validateAndSanitizeProfilePayload(body.profile);
    if (!validatedProfile.ok) {
      res.status(400).json({ ok: false, error: validatedProfile.error });
      return;
    }

    const result = batchQueue.start({
      jobIds: Array.isArray(body.jobIds) ? (body.jobIds as string[]) : [],
      jobs: Array.isArray(body.jobs) ? (body.jobs as JobRow[]) : [],
      ranking:
        body.ranking && typeof body.ranking === 'object'
          ? (body.ranking as PriorityRankingResult)
          : null,
      profile: validatedProfile.profile,
      backupApiKeys: body.backupApiKeys,
    });

    if (!result.ok) {
      res.status(result.statusCode).json({
        ok: false,
        error: result.error,
        ...(result.status ? { status: result.status } : {}),
      });
      return;
    }

    res.json({
      ok: true,
      batchId: result.batchId,
      status: result.status,
    });
  });

  app.get('/api/batch-analyze/status', (_req, res) => {
    res.json(batchQueue.getStatus());
  });

  app.post('/api/batch-analyze/cancel', (_req, res) => {
    const status = batchQueue.cancel();
    res.json({ ok: true, status });
  });

  // Cross-Job Final Priority Ranker (strictly uses GEMINI_RANKING_MODEL || GEMINI_MODEL from .env + automatic multi-key failover)
  app.post('/api/rank-jobs', async (req, res) => {
    try {
      const { jobs, profile, backupApiKeys } = req.body as {
        jobs?: JobRow[];
        profile?: CandidateProfile;
        backupApiKeys?: unknown;
      };

      if (!Array.isArray(jobs) || jobs.length === 0) {
        res.status(400).json({ error: 'Provide at least one analyzed job to rank.' });
        return;
      }

      if (jobs.length > 60) {
        res.status(400).json({ error: 'Batch ranking supports up to 60 analyzed jobs at once.' });
        return;
      }

      if (!profile || typeof profile.name !== 'string' || !Array.isArray(profile.liveSystems)) {
        res.status(400).json({ error: 'Valid candidate profile payload is required.' });
        return;
      }

      const result = await rankAnalyzedJobs({
        jobs,
        profile,
        backupApiKeys,
      });

      res.json({
        ranking: result.ranking,
        keyUsed: result.keyUsed,
        keyFailures: result.keyFailures,
      });
    } catch (err: unknown) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({
        error: formatted.message,
        allKeysExhausted: Boolean(formatted.allKeysExhausted),
        keyFailures: formatted.keyFailures ?? [],
      });
    }
  });

  // GlennBot Automations 2-Way Cloud Sync: Pull Jobs.xlsx from Files Vault / Google Drive
  app.get('/api/glennbot-jobs', async (req, res) => {
    try {
      const syncGdrive = req.query.sync_gdrive !== 'false';
      const result = await loadJobsFromGlennBot({ syncGdrive });
      res.json(result);
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? sanitizeGlennBotError(err.message)
          : 'Failed to load Jobs.xlsx from GlennBot Automations.';
      res.status(502).json({
        connected: false,
        jobs: [],
        ranking: null,
        message,
      });
    }
  });

  // GlennBot Automations 2-Way Cloud Sync: Write Jobs.xlsx sheets back to Files Vault / Google Drive
  app.post('/api/glennbot-jobs/sync', async (req, res) => {
    try {
      const { jobs, ranking } = req.body as {
        jobs?: unknown;
        ranking?: PriorityRankingResult | null;
      };

      if (!Array.isArray(jobs)) {
        res.status(400).json({ ok: false, message: 'Expected jobs array in sync payload.' });
        return;
      }

      if (jobs.length > 500) {
        res.status(400).json({ ok: false, message: 'Cloud sync supports up to 500 job rows.' });
        return;
      }

      const safeRanking =
        ranking && typeof ranking === 'object' && Array.isArray(ranking.rankedJobs)
          ? ranking
          : null;

      const result = await syncJobsToGlennBot({
        jobs: jobs as JobRow[],
        ranking: safeRanking,
      });

      res.json(result);
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? sanitizeGlennBotError(err.message)
          : 'Failed to sync Jobs.xlsx to GlennBot Automations.';
      res.status(502).json({
        ok: false,
        message,
      });
    }
  });

  return app;
}

async function startServer() {
  const app = createApiApp();
  const port = Number(process.env.PORT) || 3000;

  // Mount Vite middleware in dev, or serve static dist in production
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const activeConfig = getActiveModelConfig();
  const authConfig = resolveAuthGateConfig(process.env);
  const httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(
      `Upwork Job Fit Analyzer server listening on http://0.0.0.0:${port} | GEMINI_MODEL=${activeConfig.analysisModel} (${activeConfig.source}) | AuthGate=${authConfig.authRequired ? 'ENABLED' : 'OPEN'}`
    );
  });
  httpServer.requestTimeout = 0;
}

const isDirectEntry =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectEntry) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

