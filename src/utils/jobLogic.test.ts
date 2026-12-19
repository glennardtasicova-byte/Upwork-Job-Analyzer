import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  checkUpworkCompliance,
  computeKpiStats,
  countWords,
  deduplicateImportedJobs,
  filterJobs,
  findDuplicateJobByUrl,
  findDuplicateUrlGroups,
  mergeBatchStatusIntoJobs,
  migrateProfileIfStale,
  normalizeJobAnalysis,
  normalizeJobUrlKey,
  normalizePriorityRanking,
  planPendingBatchWithDuplicateGuard,
  pruneRankingForDeletedJobs,
  resolveStoredProfile,
  sanitizeExternalUrl,
} from './jobLogic';
import { buildJobsWorkbook, parseImportedWorkbook } from './excelEngine';
import { resolveEnvModelConfig, resolveThinkingForModel } from './modelConfig';
import {
  DEFAULT_PROFILE,
  INITIAL_SEED_JOBS,
  INITIAL_SEED_RANKING,
  UPWORK_STAGE_PRESETS,
} from '../data/defaultProfile';

test('sanitizeExternalUrl allows http/https and blocks javascript/data schemes', () => {
  assert.equal(
    sanitizeExternalUrl('https://www.upwork.com/jobs/~123'),
    'https://www.upwork.com/jobs/~123'
  );
  assert.equal(sanitizeExternalUrl('upwork.com/jobs/~456'), 'https://upwork.com/jobs/~456');
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeExternalUrl('data:text/html,<h1>x</h1>'), null);
  assert.equal(sanitizeExternalUrl(''), null);
});

test('checkUpworkCompliance flags personal emails, phone numbers, and WhatsApp', () => {
  const safe = checkUpworkCompliance(
    'You can view my live interactive demo at https://glennard-tasico.2.29.196.54.sslip.io/upwork#interactive-widgets and reply here on Upwork.'
  );
  assert.equal(safe.isCompliant, true);
  assert.equal(safe.warnings.length, 0);

  const unsafeEmail = checkUpworkCompliance('Email me at glennard@example.com for details.');
  assert.equal(unsafeEmail.isCompliant, false);
  assert.ok(unsafeEmail.warnings.some((w) => w.toLowerCase().includes('email')));

  const unsafePhone = checkUpworkCompliance('Call or WhatsApp me at +1 555-234-5678.');
  assert.equal(unsafePhone.isCompliant, false);
  assert.ok(unsafePhone.warnings.length >= 2);
});

test('countWords accurately counts proposal length', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('Hello   world\nfrom Upwork'), 4);
});

test('normalizeJobAnalysis clamps out-of-range scores and normalizes verdicts', () => {
  const normalized = normalizeJobAnalysis(
    {
      verdict: 'strong fit',
      overallScore: 145,
      subScores: {
        technicalFit: -10,
        winProbability: 82.6,
        connectsROI: '91',
        scopeClarity: 75,
      },
      executiveSummary: 'Strong match.',
      matchedProof: ['SYS-02'],
      gapsAndTraps: [],
      redFlags: [],
      implementationBlueprint: ['Step 1'],
      bidStrategy: {
        suggestedRateOrPrice: '$20/hr',
        connectsRecommendation: 'Apply',
        clarifyingQuestions: ['Timeline?'],
      },
      tailoredProposal: 'Hi there.',
    },
    'gemini-2.5-pro'
  );

  assert.equal(normalized.verdict, 'STRONG FIT — APPLY');
  assert.equal(normalized.overallScore, 100);
  assert.equal(normalized.subScores.technicalFit, 0);
  assert.equal(normalized.subScores.winProbability, 83);
  assert.equal(normalized.subScores.connectsROI, 91);
});

test('normalizePriorityRanking keeps valid jobs and appends missing analyzed jobs', () => {
  const analyzed = INITIAL_SEED_JOBS.filter((j) => Boolean(j.analysis));
  const result = normalizePriorityRanking(
    {
      connectsAllocationPlan: {
        recommendedApplyCount: 1,
        estimatedConnectsStrategy: 'Focus on #1',
        executiveOverview: 'Clear winner',
      },
      rankedJobs: [
        {
          jobId: 'job-seed-1',
          rank: 1,
          tier: 'P1 — APPLY FIRST (Must Bid)',
          headToHeadRationale: 'Best overall.',
          connectsAction: 'Apply now',
          keyLeveragePoint: 'SYS-02',
        },
        {
          jobId: 'non-existent-id',
          rank: 2,
          tier: 'P2',
        },
      ],
    },
    analyzed,
    'gemini-2.5-pro'
  );

  assert.equal(result.rankedJobs.length, analyzed.length);
  assert.equal(result.rankedJobs[0].jobId, 'job-seed-1');
  assert.equal(result.rankedJobs[0].rank, 1);
  assert.equal(result.rankedJobs[1].rank, 2);
  assert.equal(result.rankedJobs[2].rank, 3);
});

test('computeKpiStats accurately counts totals, P1, skips, funnel statuses, and never double-counts Pending/Analyzing rows with cached analysis', () => {
  const stats = computeKpiStats(INITIAL_SEED_JOBS, INITIAL_SEED_RANKING);
  assert.equal(stats.total, 4);
  assert.equal(stats.analyzed, 3);
  assert.equal(stats.p1MustApply, 2);
  assert.equal(stats.skipSaved, 1);
  assert.equal(stats.applied, 0);
  assert.equal(stats.viewed, 0);
  assert.equal(stats.interviewing, 0);
  assert.equal(stats.won, 0);
  assert.equal(stats.pending, 1);

  // Regression check: 16 jobs where 1 row was re-queued to Pending (while still holding old analysis)
  // must report Total 16, Analyzed 15, Pending 1 (never Analyzed 16 + Pending 1).
  const baseAnalyzed = INITIAL_SEED_JOBS[0];
  const sixteenJobs = Array.from({ length: 16 }, (_, idx) => {
    if (idx === 0) {
      return {
        ...baseAnalyzed,
        id: 'job-requeued',
        status: 'Pending' as const,
      };
    }
    if (idx === 1) return { ...baseAnalyzed, id: 'job-applied', status: 'Applied' as const };
    if (idx === 2) return { ...baseAnalyzed, id: 'job-viewed', status: 'Viewed' as const };
    if (idx === 3)
      return { ...baseAnalyzed, id: 'job-interview', status: 'Interviewing' as const };
    if (idx === 4) return { ...baseAnalyzed, id: 'job-won', status: 'Won' as const };
    if (idx === 5) return { ...baseAnalyzed, id: 'job-ghosted', status: 'Ghosted' as const };
    return { ...baseAnalyzed, id: `job-an-${idx}`, status: 'Analyzed' as const };
  });

  const kpi16 = computeKpiStats(sixteenJobs, null);
  assert.equal(kpi16.total, 16);
  assert.equal(kpi16.analyzed, 15);
  assert.equal(kpi16.pending, 1);
  assert.equal(kpi16.applied, 4); // Applied + Viewed + Interviewing + Won
  assert.equal(kpi16.viewed, 1);
  assert.equal(kpi16.interviewing, 1);
  assert.equal(kpi16.won, 1);

  // Also ensure Analyzing... with cached analysis is counted in pending, not analyzed
  const analyzingRequeued = sixteenJobs.map((j) =>
    j.id === 'job-requeued' ? { ...j, status: 'Analyzing...' as const } : j
  );
  const kpiAnalyzing = computeKpiStats(analyzingRequeued, null);
  assert.equal(kpiAnalyzing.analyzed, 15);
  assert.equal(kpiAnalyzing.pending, 1);
});

test('filterJobs filters by status, verdict shortcuts, and search query', () => {
  assert.equal(filterJobs(INITIAL_SEED_JOBS, '', 'Pending').length, 1);
  assert.equal(filterJobs(INITIAL_SEED_JOBS, '', 'STRONG FIT').length, 2);
  assert.equal(filterJobs(INITIAL_SEED_JOBS, 'paypal', 'All').length, 1);
  assert.equal(filterJobs(INITIAL_SEED_JOBS, 'nonexistentxyz', 'All').length, 0);
});

test('buildJobsWorkbook creates Job Analyses and Priority Ranking sheets and round-trips import', () => {
  const wb = buildJobsWorkbook(INITIAL_SEED_JOBS, INITIAL_SEED_RANKING);
  assert.deepEqual(wb.SheetNames, ['Job Analyses', 'Priority Ranking']);

  const sheet1Json = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Job Analyses']);
  const sheet2Json = XLSX.utils.sheet_to_json<Record<string, unknown>>(
    wb.Sheets['Priority Ranking']
  );

  assert.equal(sheet1Json.length, INITIAL_SEED_JOBS.length);
  assert.equal(sheet1Json[0]['Job Title'], INITIAL_SEED_JOBS[0].title);
  assert.equal(sheet1Json[0]['Verdict'], 'STRONG FIT — APPLY');
  assert.equal(sheet1Json[0]['Overall Score'], 94);

  assert.equal(sheet2Json.length, 3);
  assert.equal(sheet2Json[0]['Priority Rank'], '#1');
  assert.equal(sheet2Json[0]['Priority Tier'], 'P1 — APPLY FIRST (Must Bid)');

  // Round-trip write to buffer and re-parse with parseImportedWorkbook
  const arrayOut = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const parsed = parseImportedWorkbook(arrayOut);
  assert.equal(parsed.length, INITIAL_SEED_JOBS.length);
  assert.equal(parsed[0].title, INITIAL_SEED_JOBS[0].title);
  assert.equal(parsed[0].url, INITIAL_SEED_JOBS[0].url);
});

test('resolveEnvModelConfig reads GEMINI_MODEL and optional GEMINI_RANKING_MODEL from env', () => {
  const fromEnv = resolveEnvModelConfig({
    GEMINI_MODEL: 'gemini-2.5-flash',
    GEMINI_RANKING_MODEL: 'gemini-2.5-pro',
    GEMINI_THINKING_BUDGET: '12000',
  });
  assert.equal(fromEnv.analysisModel, 'gemini-2.5-flash');
  assert.equal(fromEnv.rankingModel, 'gemini-2.5-pro');
  assert.equal(fromEnv.source, 'env');
  assert.equal(fromEnv.thinkingLabel, 'Max Thinking (12000 budget)');

  const singleEnv = resolveEnvModelConfig({
    GEMINI_MODEL: '"gemini-4-hydrogen"',
  });
  assert.equal(singleEnv.analysisModel, 'gemini-4-hydrogen');
  assert.equal(singleEnv.rankingModel, 'gemini-4-hydrogen');
  assert.equal(singleEnv.source, 'env');
  assert.equal(singleEnv.thinkingLabel, 'Thinking: HIGH');

  const fallback = resolveEnvModelConfig({});
  assert.equal(fallback.analysisModel, 'gemini-2.5-pro');
  assert.equal(fallback.rankingModel, 'gemini-2.5-pro');
  assert.equal(fallback.source, 'default');
});

test('resolveThinkingForModel uses thinkingBudget for 2.5 and thinkingLevel for 3/4', () => {
  const g25 = resolveThinkingForModel('gemini-2.5-pro', {});
  assert.equal(g25.strategy, 'budget');
  assert.equal(g25.thinkingBudget, 24576);
  assert.equal(g25.maxOutputTokens, 32768);

  const g4 = resolveThinkingForModel('gemini-4-neon', { GEMINI_THINKING_LEVEL: 'HIGH' });
  assert.equal(g4.strategy, 'level');
  assert.equal(g4.thinkingLevel, 'HIGH');
  assert.equal(g4.thinkingBudget, undefined);
});

test('DEFAULT_PROFILE & INITIAL_SEED_JOBS reflect 13-Module GlennBot, FIT-AI 6th system, pgvector Hybrid RAG, and ZERO Supabase/Cloudinary references', () => {
  const serializedProfile = JSON.stringify(DEFAULT_PROFILE);
  const serializedSeeds = JSON.stringify(INITIAL_SEED_JOBS);
  assert.equal(/supabase/i.test(serializedProfile), false, 'DEFAULT_PROFILE must not reference Supabase');
  assert.equal(/cloudinary/i.test(serializedProfile), false, 'DEFAULT_PROFILE must not reference Cloudinary');
  assert.equal(/supabase/i.test(serializedSeeds), false, 'INITIAL_SEED_JOBS must not reference Supabase');
  assert.equal(/cloudinary/i.test(serializedSeeds), false, 'INITIAL_SEED_JOBS must not reference Cloudinary');

  assert.equal(UPWORK_STAGE_PRESETS.length, 3);
  assert.equal(UPWORK_STAGE_PRESETS[0].label, 'Stage 1: 0 Reviews (First-Win Focus)');
  assert.equal(UPWORK_STAGE_PRESETS[1].label, 'Stage 2: 1–3 Reviews (Momentum)');
  assert.equal(UPWORK_STAGE_PRESETS[2].label, 'Stage 3: Rising Talent / Top Rated');

  assert.ok(DEFAULT_PROFILE.coreTechStack.includes('Self-Hosted PostgreSQL + pgvector'));
  assert.ok(DEFAULT_PROFILE.coreTechStack.includes('Hybrid RAG'));
  assert.ok(DEFAULT_PROFILE.coreTechStack.includes('Vector Databases & Semantic Search (pgvector)'));
  assert.ok(DEFAULT_PROFILE.coreTechStack.includes('Zernio Social API & Media Cloud'));
  assert.ok(DEFAULT_PROFILE.coreTechStack.includes('3-Tier RBAC'));
  assert.ok(DEFAULT_PROFILE.coreTechStack.includes('React, TypeScript, Vite'));
  assert.ok(DEFAULT_PROFILE.coreTechStack.includes('SQLite Failover'));
  assert.ok(DEFAULT_PROFILE.coreTechStack.includes('Linux Ubuntu VPS DevOps'));
  assert.ok(
    DEFAULT_PROFILE.coreTechStack.includes(
      'Multilingual / Bilingual AI Auto-Detection (English, Arabic, Spanish, French, Tagalog, etc.)'
    )
  );
  assert.ok(
    DEFAULT_PROFILE.engineeringBackground.includes(
      '11+ years in manufacturing operations at Epson Precision'
    )
  );
  assert.ok(
    DEFAULT_PROFILE.engineeringBackground.includes('work instructions/SOPs in process-flow format')
  );
  assert.ok(DEFAULT_PROFILE.engineeringBackground.includes('Excel VBA macro efficiency tools'));
  assert.ok(
    DEFAULT_PROFILE.engineeringBackground.includes(
      'AI-assisted full-stack systems & automation engineering'
    )
  );
  assert.equal(DEFAULT_PROFILE.engineeringBackground.includes('Process Automation Lead'), false);
  assert.equal(/11\+ years in process automation/i.test(DEFAULT_PROFILE.engineeringBackground), false);
  assert.ok(DEFAULT_PROFILE.evaluationRubricNotes.includes('Greenfield builds'));
  assert.ok(DEFAULT_PROFILE.evaluationRubricNotes.includes('legacy codebases'));
  assert.ok(DEFAULT_PROFILE.evaluationRubricNotes.includes('whiteboard/live-coding'));
  assert.ok(DEFAULT_PROFILE.evaluationRubricNotes.includes('6 proven live systems'));
  assert.ok(DEFAULT_PROFILE.evaluationRubricNotes.includes('FIT-AI'));
  assert.ok(DEFAULT_PROFILE.evaluationRubricNotes.includes('pgvector'));
  assert.ok(DEFAULT_PROFILE.evaluationRubricNotes.includes('Hybrid RAG'));
  assert.ok(DEFAULT_PROFILE.evaluationRubricNotes.includes('self-hosting n8n'));
  assert.equal(DEFAULT_PROFILE.liveSystems.length, 6);
  assert.deepEqual(
    DEFAULT_PROFILE.liveSystems.map((s) => s.code),
    ['SYS-01', 'SYS-02', 'SYS-03', 'SYS-04', 'GlennBot', 'FIT-AI']
  );
  const sys01 = DEFAULT_PROFILE.liveSystems.find((s) => s.id === 'sys-01');
  assert.ok(sys01?.summary.includes('Zernio Social API & Media Cloud'));
  assert.ok(sys01?.stack.includes('Self-Hosted PostgreSQL'));
  const sys02 = DEFAULT_PROFILE.liveSystems.find((s) => s.id === 'sys-02');
  assert.ok(sys02?.summary.includes('multilingual/bilingual'));
  assert.ok(sys02?.summary.includes('Arabic'));
  assert.ok(sys02?.summary.includes('pgvector'));
  assert.ok(sys02?.summary.includes('Hybrid RAG'));
  const glennbot = DEFAULT_PROFILE.liveSystems.find((s) => s.id === 'glennbot');
  assert.ok(glennbot?.name.includes('13-Module'));
  assert.ok(glennbot?.summary.includes('13-module'));
  assert.ok(glennbot?.summary.includes('Admin-Only PostgreSQL Inspector'));
  assert.ok(glennbot?.summary.includes('Create Post Studio'));
  assert.ok(glennbot?.summary.includes('Zernio Social API'));
  assert.ok(glennbot?.summary.includes('3-Tier RBAC'));
  assert.ok(glennbot?.summary.includes('gb_live_*'));
  assert.ok(glennbot?.proofImpact.includes('13 enterprise modules'));
  const fitAi = DEFAULT_PROFILE.liveSystems.find((s) => s.id === 'upwork-fit-engine');
  assert.equal(fitAi?.code, 'FIT-AI');
  assert.ok(fitAi?.name.includes('Upwork Fit Engine'));
  assert.ok(fitAi?.stack.includes('HMAC-SHA256 Passcode Auth Gate'));
  assert.ok(fitAi?.proofImpact.includes('Gemini structured-output engineering'));
});

test('resolveStoredProfile and migrateProfileIfStale auto-migrate v5/v6 profiles to v7 (Industrial Engineering + Greenfield/Legacy rubric) while preserving custom edits', () => {
  const legacyV5 = JSON.stringify({
    ...DEFAULT_PROFILE,
    targetRate: '$29/hr custom rate',
    upworkStatus: '2 verified 5-star reviews · Momentum stage',
    liveSystems: [
      ...DEFAULT_PROFILE.liveSystems
        .filter((s) => s.id !== 'upwork-fit-engine')
        .map((s) =>
          s.id === 'glennbot'
            ? {
                ...s,
                name: 'GlennBot Automations — 12-Module Full-Stack Automation SaaS',
                summary: 'Production 12-module full-stack automation SaaS.',
                proofImpact: 'Complete self-hosted SaaS proof covering 12 enterprise modules',
              }
            : s
        ),
      {
        id: 'sys-custom-1',
        code: 'SYS-05',
        name: 'Custom User System',
        summary: 'Added by user',
        stack: 'Python',
        proofImpact: 'Custom impact',
      },
    ],
  });

  const upgradedFromV5 = resolveStoredProfile(null, legacyV5, DEFAULT_PROFILE);
  assert.equal(upgradedFromV5.targetRate, '$29/hr custom rate');
  assert.equal(upgradedFromV5.upworkStatus, '2 verified 5-star reviews · Momentum stage');
  assert.equal(upgradedFromV5.liveSystems.length, 7);
  assert.ok(upgradedFromV5.liveSystems.some((s) => s.id === 'upwork-fit-engine' && s.code === 'FIT-AI'));
  assert.ok(upgradedFromV5.liveSystems.find((s) => s.id === 'glennbot')?.name.includes('13-Module'));
  assert.ok(upgradedFromV5.liveSystems.some((s) => s.id === 'sys-custom-1'));
  assert.ok(upgradedFromV5.evaluationRubricNotes.includes('Greenfield builds'));

  // v6 saved profile (already has 13-Module GlennBot + FIT-AI + pgvector, but old v6 background & rubric)
  const legacyV6Obj = {
    ...DEFAULT_PROFILE,
    targetRate: '$32/hr custom v6 rate',
    upworkStatus: '3 verified 5-star reviews · Custom stage',
    engineeringBackground:
      'BEng Industrial Engineering with 11+ years in Operations Leadership, Kaizen, CAPA, capacity forecasting, and supplier/Excel macro reporting at Epson Precision — now applying that systems-thinking discipline to modern AI, n8n, and Python FastAPI workflow automation.',
    evaluationRubricNotes:
      'Be brutally honest and protective of Connects. Reward jobs where my 6 proven live systems (SYS-01..SYS-04, 13-module GlennBot Automations, and FIT-AI Upwork Fit Engine) directly prove production capability.',
  };

  // migrateProfileIfStale upgrades v6 server profile to v7 while preserving custom targetRate & upworkStatus
  const v6ServerMig = migrateProfileIfStale(legacyV6Obj, DEFAULT_PROFILE);
  assert.equal(v6ServerMig.migrated, true);
  assert.equal(v6ServerMig.profile.targetRate, '$32/hr custom v6 rate');
  assert.equal(v6ServerMig.profile.upworkStatus, '3 verified 5-star reviews · Custom stage');
  assert.ok(
    v6ServerMig.profile.engineeringBackground.includes('work instructions/SOPs in process-flow format')
  );
  assert.ok(v6ServerMig.profile.evaluationRubricNotes.includes('Greenfield builds'));
  assert.ok(v6ServerMig.profile.evaluationRubricNotes.includes('legacy codebases'));

  // resolveStoredProfile upgrades cached localStorage v6 -> v7 without clobbering targetRate/upworkStatus
  const v6LocalMig = resolveStoredProfile(null, JSON.stringify(legacyV6Obj), DEFAULT_PROFILE);
  assert.equal(v6LocalMig.targetRate, '$32/hr custom v6 rate');
  assert.equal(v6LocalMig.upworkStatus, '3 verified 5-star reviews · Custom stage');
  assert.ok(v6LocalMig.evaluationRubricNotes.includes('Greenfield builds'));

  // Clean v7 profile with user edits is preserved verbatim without triggering migration
  const customV7 = {
    ...DEFAULT_PROFILE,
    targetRate: '$35/hr',
    engineeringBackground: 'Custom edited v7 background',
  };
  const noMig = migrateProfileIfStale(customV7, DEFAULT_PROFILE);
  assert.equal(noMig.migrated, false);
  const loadedV7 = resolveStoredProfile(JSON.stringify(customV7), legacyV5, DEFAULT_PROFILE);
  assert.equal(loadedV7.targetRate, '$35/hr');
  assert.equal(loadedV7.engineeringBackground, 'Custom edited v7 background');
});

test('pruneRankingForDeletedJobs removes deleted IDs, renumbers 1..N, and clears when empty', () => {
  const pruned = pruneRankingForDeletedJobs(INITIAL_SEED_RANKING, new Set(['job-seed-1']));
  assert.ok(pruned);
  assert.equal(pruned.rankedJobs.length, 2);
  assert.equal(pruned.rankedJobs[0].jobId, 'job-seed-2');
  assert.equal(pruned.rankedJobs[0].rank, 1);
  assert.equal(pruned.rankedJobs[1].jobId, 'job-seed-3');
  assert.equal(pruned.rankedJobs[1].rank, 2);
  assert.equal(pruned.connectsAllocationPlan.totalEvaluated, 2);

  const cleared = pruneRankingForDeletedJobs(
    INITIAL_SEED_RANKING,
    new Set(['job-seed-1', 'job-seed-2', 'job-seed-3'])
  );
  assert.equal(cleared, null);
});

test('deduplicateImportedJobs skips matching URLs and normalized titles while keeping distinct new rows', () => {
  const incoming = [
    // Duplicate by URL (with trailing slash + query string difference)
    {
      ...INITIAL_SEED_JOBS[0],
      id: 'imp-1',
      url: 'https://www.upwork.com/jobs/~01n8nfastapiinboxsync/?referrer_url_path=find_work',
    },
    // Duplicate by title (no URL)
    {
      ...INITIAL_SEED_JOBS[1],
      id: 'imp-2',
      url: '',
      title: '  automate paypal invoice webhooks to instant pdf/html receipts & live excel ledger ',
    },
    // Genuine new job
    {
      id: 'imp-3',
      title: 'Hetzner VPS n8n Self-Hosting Setup',
      description: 'Deploy n8n with Caddy SSL on Ubuntu.',
      url: 'https://www.upwork.com/jobs/~99hetznern8n',
      budget: '$300 Fixed',
      clientNotes: 'Payment Verified',
      status: 'Pending' as const,
      createdAt: '2026-12-09T09:00:00.000Z',
    },
    // Internal duplicate inside the same uploaded spreadsheet
    {
      id: 'imp-4',
      title: 'Hetzner VPS n8n Self-Hosting Setup',
      description: 'Duplicate row inside same sheet.',
      url: 'https://www.upwork.com/jobs/~99hetznern8n/',
      budget: '$300 Fixed',
      clientNotes: 'Payment Verified',
      status: 'Pending' as const,
      createdAt: '2026-12-09T09:01:00.000Z',
    },
  ];

  const { uniqueIncoming, duplicateCount } = deduplicateImportedJobs(
    INITIAL_SEED_JOBS,
    incoming
  );
  assert.equal(uniqueIncoming.length, 1);
  assert.equal(uniqueIncoming[0].id, 'imp-3');
  assert.equal(duplicateCount, 3);
});

test('normalizeJobAnalysis normalizes toolFamiliarity & plainEnglishGuide and stays backward-compatible with legacy payloads', () => {
  const full = normalizeJobAnalysis(
    {
      verdict: 'BORDERLINE — CONSIDER',
      overallScore: 68,
      familiarityScore: 112,
      subScores: {
        technicalFit: 65,
        winProbability: 62,
        connectsROI: 70,
        scopeClarity: 78,
      },
      toolFamiliarity: {
        knownTools: ['n8n', 'Python FastAPI', ' '],
        easyToLearnTools: [
          {
            tool: 'HubSpot',
            analogy: 'Same CRM table concept as GlennBot Contacts module',
            prepHours: '1.5–2 hrs',
            howItConnects: 'Native n8n HubSpot node + Private App Token',
          },
          { tool: '' },
        ],
        steepOrRiskyUnknowns: [
          {
            tool: 'Salon Iris v13',
            whyHard: 'Legacy desktop DB with no public REST API',
            prepHours: '12+ hrs',
          },
        ],
      },
      plainEnglishGuide: {
        whatClientActuallyWants:
          'Gusto ng client na mag-sync ng bookings sa HubSpot at Salon Iris gamit ang n8n.',
        unfamiliarToolGlossary: [
          { term: 'HubSpot Deal Stage', simpleMeaning: 'Pipeline column for tracking lead status.' },
        ],
        preInterviewPrepChecklist: [
          'Sign up for free HubSpot Developer Sandbox',
          'Create a Private App Token and test the n8n HubSpot node',
        ],
      },
      executiveSummary: 'Penalized due to Salon Iris desktop dependency.',
      matchedProof: ['GlennBot n8n webhooks'],
      gapsAndTraps: ['Salon Iris desktop connector'],
      redFlags: ['Tight 5-day deadline'],
      implementationBlueprint: ['Connect n8n to HubSpot first'],
      bidStrategy: {
        suggestedRateOrPrice: '$22/hr',
        connectsRecommendation: 'Apply Standard (no boost)',
        clarifyingQuestions: ['Does Salon Iris have CSV export or SQL access?'],
      },
      tailoredProposal: 'Hi — I build production FastAPI + n8n automation pipelines.',
      loomScript:
        'Hook: Hi! I noticed you need HubSpot synced via n8n. Live Proof: Right here on screen is GlennBot running live webhooks on Hetzner with pgvector RAG. Next Step: Reply here on Upwork if you want a quick walkthrough.',
    },
    'gemini-2.5-pro'
  );

  assert.equal(full.familiarityScore, 100);
  assert.deepEqual(full.toolFamiliarity?.knownTools, ['n8n', 'Python FastAPI']);
  assert.equal(full.toolFamiliarity?.easyToLearnTools.length, 1);
  assert.equal(full.toolFamiliarity?.easyToLearnTools[0].tool, 'HubSpot');
  assert.equal(full.toolFamiliarity?.steepOrRiskyUnknowns[0].tool, 'Salon Iris v13');
  assert.equal(full.plainEnglishGuide?.unfamiliarToolGlossary.length, 1);
  assert.equal(full.plainEnglishGuide?.preInterviewPrepChecklist.length, 2);
  assert.ok(full.loomScript?.includes('Live Proof:'));

  // Verify Excel export includes Familiarity Score, Unfamiliar Tools, and Loom Script cleanly
  const wb = buildJobsWorkbook(
    [
      {
        id: 'job-fam-1',
        title: 'HubSpot + Salon Iris n8n Sync',
        description: 'Sync bookings.',
        url: 'https://www.upwork.com/jobs/~fam1',
        budget: '$600 Fixed',
        clientNotes: 'Payment Verified',
        status: 'Interviewing',
        createdAt: '2026-12-10T02:00:00.000Z',
        analysis: full,
      },
    ],
    null
  );
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Job Analyses']);
  assert.equal(rows[0]['Familiarity Score'], 100);
  assert.equal(rows[0]['Unfamiliar Tools'], 'Risky: Salon Iris v13 | Easy: HubSpot');
  assert.equal(rows[0]['Status'], 'Interviewing');
  assert.ok(String(rows[0]['Loom Script']).includes('Hook:'));

  // Legacy payload without new optional fields must remain undefined without crashing
  const legacy = normalizeJobAnalysis(
    {
      verdict: 'STRONG FIT — APPLY',
      overallScore: 90,
      subScores: { technicalFit: 92, winProbability: 88, connectsROI: 90, scopeClarity: 90 },
      executiveSummary: 'Legacy audit.',
      matchedProof: ['SYS-01'],
      gapsAndTraps: [],
      redFlags: [],
      implementationBlueprint: ['Deploy'],
      bidStrategy: {
        suggestedRateOrPrice: '$20/hr',
        connectsRecommendation: 'Apply Standard',
        clarifyingQuestions: [],
      },
      tailoredProposal: 'Hi.',
    },
    'gemini-2.5-pro'
  );
  assert.equal(legacy.familiarityScore, undefined);
  assert.equal(legacy.toolFamiliarity, undefined);
  assert.equal(legacy.plainEnglishGuide, undefined);
  assert.equal(legacy.loomScript, undefined);
});

test('normalizeJobUrlKey canonicalizes Upwork ~id tokens across slugs/query params and normalizes generic URLs', () => {
  assert.equal(normalizeJobUrlKey(''), '');
  assert.equal(normalizeJobUrlKey('   '), '');

  // Same Upwork job with slug + query params vs short path vs uppercase token
  assert.equal(
    normalizeJobUrlKey(
      'https://www.upwork.com/jobs/Some-Title_~0221302877/?referrer_url_path=%2Fnx%2Ffind-work%2F~9999999'
    ),
    'upwork:~0221302877'
  );
  assert.equal(
    normalizeJobUrlKey('https://www.upwork.com/jobs/~0221302877'),
    'upwork:~0221302877'
  );
  assert.equal(
    normalizeJobUrlKey('  UPWORK.COM/freelance-jobs/apply/Build-Bot_~0221302877/  '),
    'upwork:~0221302877'
  );

  // Generic URL strips protocol, www., query string, hash, and trailing slashes
  assert.equal(
    normalizeJobUrlKey('https://www.Example.com/careers/python-dev/?utm_source=x#apply'),
    'example.com/careers/python-dev'
  );
  assert.equal(
    normalizeJobUrlKey('http://example.com/careers/python-dev///'),
    'example.com/careers/python-dev'
  );
});

test('findDuplicateJobByUrl, findDuplicateUrlGroups, and planPendingBatchWithDuplicateGuard protect against duplicate URLs and wasted quota', () => {
  const analyzedRow = {
    ...INITIAL_SEED_JOBS[0],
    id: 'job-analyzed-1',
    url: 'https://www.upwork.com/jobs/~0221302877',
    status: 'Analyzed' as const,
    createdAt: '2026-12-09T08:00:00.000Z',
  };
  const redundantPendingRow = {
    id: 'job-dup-pending',
    title: 'Duplicate Slug Copy',
    description: 'Same posting pasted with slug + referrer.',
    url: 'https://www.upwork.com/jobs/Automation-Engineer_~0221302877/?referrer_url_path=find_work',
    budget: '$400 Fixed',
    clientNotes: 'Payment Verified',
    status: 'Pending' as const,
    createdAt: '2026-12-10T09:00:00.000Z',
  };
  const uniquePendingRow1 = {
    id: 'job-pending-unique-1',
    title: 'Unique FastAPI Build',
    description: 'Fresh job posting.',
    url: 'https://www.upwork.com/jobs/~0999888777',
    budget: '$800 Fixed',
    clientNotes: 'Payment Verified',
    status: 'Pending' as const,
    createdAt: '2026-12-10T09:05:00.000Z',
  };
  const uniquePendingRow2Dup = {
    id: 'job-pending-unique-2-dup',
    title: 'Unique FastAPI Build (Copy)',
    description: 'Second pending copy of same URL.',
    url: 'https://www.upwork.com/jobs/FastAPI-Build_~0999888777/?ref=abc',
    budget: '$800 Fixed',
    clientNotes: 'Payment Verified',
    status: 'Pending' as const,
    createdAt: '2026-12-10T09:06:00.000Z',
  };

  const allJobs = [analyzedRow, redundantPendingRow, uniquePendingRow1, uniquePendingRow2Dup];

  // Live duplicate lookup matches slug variant & excludes self
  const match = findDuplicateJobByUrl(
    allJobs,
    'https://www.upwork.com/jobs/Another-Slug_~0221302877/'
  );
  assert.equal(match?.id, 'job-analyzed-1');
  assert.equal(
    findDuplicateJobByUrl([analyzedRow], analyzedRow.url, analyzedRow.id),
    null
  );

  // Duplicate groups mark all 4 rows and pick analyzed + most recent as keepers
  const groups = findDuplicateUrlGroups(allJobs);
  assert.equal(groups.duplicateRowIds.size, 4);
  assert.equal(groups.redundantCount, 2);
  assert.equal(groups.redundantRowIds.has('job-dup-pending'), true);
  assert.equal(groups.redundantRowIds.has('job-analyzed-1'), false);
  // Between two unanalyzed pending rows, newer createdAt wins as keeper
  assert.equal(groups.redundantRowIds.has('job-pending-unique-1'), true);
  assert.equal(groups.redundantRowIds.has('job-pending-unique-2-dup'), false);

  // Analyze All Pending skips already-analyzed canonical URL AND second pending duplicate
  const plan = planPendingBatchWithDuplicateGuard(allJobs, [
    'job-dup-pending',
    'job-pending-unique-1',
    'job-pending-unique-2-dup',
  ]);
  assert.deepEqual(plan.idsToAnalyze, ['job-pending-unique-1']);
  assert.deepEqual(plan.skippedDuplicateIds, ['job-dup-pending', 'job-pending-unique-2-dup']);

  // Import deduplication also catches slug vs short Upwork URL
  const { uniqueIncoming, duplicateCount } = deduplicateImportedJobs(
    [analyzedRow],
    [redundantPendingRow]
  );
  assert.equal(uniqueIncoming.length, 0);
  assert.equal(duplicateCount, 1);
});

test('mergeBatchStatusIntoJobs idempotently merges live server batch completions, errors, active rows, and clears stale errors on queued rows while preserving funnel statuses', async () => {
  const { SINGLE_JOB_ANALYSIS_TIMEOUT_MS } = await import('../services/api');
  assert.equal(SINGLE_JOB_ANALYSIS_TIMEOUT_MS, 190_000);

  const appliedRow = { ...INITIAL_SEED_JOBS[0], id: 'j-applied', status: 'Applied' as const };
  const pendingRow = { ...INITIAL_SEED_JOBS[3], id: 'j-pending', status: 'Pending' as const };
  const activeRow = { ...INITIAL_SEED_JOBS[3], id: 'j-active', status: 'Pending' as const };
  const queuedStaleErrRow = {
    ...INITIAL_SEED_JOBS[3],
    id: 'j-queued-retry',
    status: 'Pending' as const,
    errorMessage: 'Old timeout error from prior run',
  };
  const failedRow = { ...INITIAL_SEED_JOBS[3], id: 'j-failed', status: 'Analyzing...' as const };

  const freshAnalysis = {
    ...INITIAL_SEED_JOBS[0].analysis!,
    analyzedAt: '2026-12-18T20:15:00.000Z',
    overallScore: 96,
  };

  const status = {
    active: true,
    batchId: 'batch-live-1',
    completedJobsMap: {
      'j-applied': freshAnalysis,
      'j-pending': freshAnalysis,
    },
    errorsMap: {
      'j-failed': 'Job analysis timed out after 180s — aborted so the queue can continue.',
    },
    activeJobs: [{ jobId: 'j-active' }],
    queuedJobIds: ['j-applied', 'j-pending', 'j-active', 'j-queued-retry', 'j-failed'],
    currentJobId: 'j-active',
  };

  const first = mergeBatchStatusIntoJobs(
    [appliedRow, pendingRow, activeRow, queuedStaleErrRow, failedRow],
    status
  );
  assert.equal(first.changed, true);
  assert.equal(first.jobs[0].status, 'Applied');
  assert.equal(first.jobs[0].analysis?.overallScore, 96);
  assert.equal(first.jobs[1].status, 'Analyzed');
  assert.equal(first.jobs[1].analysis?.overallScore, 96);
  assert.equal(first.jobs[2].status, 'Analyzing...');
  assert.equal(first.jobs[3].status, 'Pending');
  assert.equal(first.jobs[3].errorMessage, undefined);
  assert.equal(first.jobs[4].status, 'Pending');
  assert.match(first.jobs[4].errorMessage || '', /timed out/i);

  // Re-applying same status is a strict no-op (changed: false)
  const second = mergeBatchStatusIntoJobs(first.jobs, status);
  assert.equal(second.changed, false);
  assert.equal(second.jobs, first.jobs);

  // When batch becomes inactive, any leftover Analyzing... row recovers cleanly
  const ended = mergeBatchStatusIntoJobs(first.jobs, { ...status, active: false, activeJobs: [] });
  assert.equal(ended.changed, true);
  assert.equal(ended.jobs[2].status, 'Pending');
});





