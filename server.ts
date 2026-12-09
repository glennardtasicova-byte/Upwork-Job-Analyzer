import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CandidateProfile, JobRow } from './src/types/jobs.ts';
import {
  analyzeSingleJob,
  formatGeminiError,
  getActiveModelConfig,
  rankAnalyzedJobs,
} from './server/geminiService.ts';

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

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasApiKey: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ),
      modelConfig: getActiveModelConfig(),
    });
  });

  // Per-Job Deep Analysis (strictly uses GEMINI_MODEL from .env)
  app.post('/api/analyze-job', async (req, res) => {
    try {
      const { job, profile } = req.body as {
        job?: Partial<JobRow>;
        profile?: CandidateProfile;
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

      const analysis = await analyzeSingleJob({
        job: {
          title: job.title.slice(0, 300),
          description: job.description.slice(0, 20000),
          url: typeof job.url === 'string' ? job.url.slice(0, 1000) : '',
          budget: typeof job.budget === 'string' ? job.budget.slice(0, 200) : '',
          clientNotes: typeof job.clientNotes === 'string' ? job.clientNotes.slice(0, 1000) : '',
        },
        profile,
      });

      res.json({ analysis });
    } catch (err: unknown) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Cross-Job Final Priority Ranker (strictly uses GEMINI_RANKING_MODEL || GEMINI_MODEL from .env)
  app.post('/api/rank-jobs', async (req, res) => {
    try {
      const { jobs, profile } = req.body as {
        jobs?: JobRow[];
        profile?: CandidateProfile;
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

      const ranking = await rankAnalyzedJobs({
        jobs,
        profile,
      });

      res.json({ ranking });
    } catch (err: unknown) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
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
