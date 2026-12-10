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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '2mb' }));

  // Exposes non-secret active Gemini model resolved strictly from .env
  app.get('/api/config', (_req, res) => {
    res.json(getActiveModelConfig());
  });

  // Health endpoint (never exposes raw server API keys)
  app.get('/api/health', (_req, res) => {
    const envKeyMasked = getEnvKeyMasked();
    res.json({
      ok: true,
      hasApiKey: Boolean(envKeyMasked),
      envKeyMasked,
      modelConfig: getActiveModelConfig(),
    });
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
  app.listen(port, '0.0.0.0', () => {
    console.log(
      `Upwork Job Fit Analyzer server listening on http://0.0.0.0:${port} | GEMINI_MODEL=${activeConfig.analysisModel} (${activeConfig.source})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
