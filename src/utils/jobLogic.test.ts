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

test('computeKpiStats accurately counts totals, P1, skips, and applied', () => {
  const stats = computeKpiStats(INITIAL_SEED_JOBS, INITIAL_SEED_RANKING);
  assert.equal(stats.total, 4);
  assert.equal(stats.analyzed, 3);
  assert.equal(stats.p1MustApply, 2);
  assert.equal(stats.skipSaved, 1);
  assert.equal(stats.applied, 0);
  assert.equal(stats.pending, 1);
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

test('DEFAULT_PROFILE contains full 12-module GlennBot specs, Multilingual AI, truthful engineeringBackground, and keeps SYS-01..SYS-04 intact', () => {
  assert.ok(DEFAULT_PROFILE.coreTechStack.includes('SQLite Failover'));
  assert.ok(DEFAULT_PROFILE.coreTechStack.includes('Linux Ubuntu VPS DevOps'));
  assert.ok(
    DEFAULT_PROFILE.coreTechStack.includes(
      'Multilingual / Bilingual AI Auto-Detection (English, Arabic, Spanish, French, Tagalog, etc.)'
    )
  );
  assert.equal(
    DEFAULT_PROFILE.engineeringBackground,
    'BEng Industrial Engineering with 11+ years in Operations Leadership, Kaizen, CAPA, capacity forecasting, and supplier/Excel macro reporting at Epson Precision — now applying that systems-thinking discipline to modern AI, n8n, and Python FastAPI workflow automation.'
  );
  assert.equal(DEFAULT_PROFILE.engineeringBackground.includes('Process Automation Lead'), false);
  assert.ok(DEFAULT_PROFILE.evaluationRubricNotes.includes('self-hosting n8n'));
  assert.equal(DEFAULT_PROFILE.liveSystems.length, 5);
  assert.deepEqual(
    DEFAULT_PROFILE.liveSystems.map((s) => s.code),
    ['SYS-01', 'SYS-02', 'SYS-03', 'SYS-04', 'GlennBot']
  );
  const sys02 = DEFAULT_PROFILE.liveSystems.find((s) => s.id === 'sys-02');
  assert.ok(sys02?.summary.includes('multilingual/bilingual'));
  assert.ok(sys02?.summary.includes('Arabic'));
  const glennbot = DEFAULT_PROFILE.liveSystems.find((s) => s.id === 'glennbot');
  assert.ok(glennbot?.summary.includes('Create Post Studio'));
  assert.ok(glennbot?.summary.includes('gb_live_*'));
  assert.ok(glennbot?.proofImpact.includes('12 enterprise modules'));
});

test('resolveStoredProfile auto-upgrades v1/v2/v3 cached profiles to v4 truthful engineeringBackground + Multilingual AI + GlennBot specs while preserving custom edits', () => {
  const legacyV3 = JSON.stringify({
    name: 'Glennard Tasico',
    targetRate: '$25/hr custom rate',
    engineeringBackground:
      'BEng Industrial Engineering + 11+ years at Epson Precision (Operations Supervisor, Process Automation Lead)',
    coreTechStack: 'Old stack without multilingual AI',
    evaluationRubricNotes: 'Old rubric',
    liveSystems: [
      {
        id: 'sys-02',
        code: 'SYS-02',
        name: '24/7 Omnichannel Inbox & AI Auto-Responder',
        summary: 'Old SYS-02 summary without multilingual.',
        stack: 'Old stack',
        proofImpact: 'Old impact',
      },
      {
        id: 'glennbot',
        code: 'GlennBot',
        name: 'Old GlennBot',
        summary: 'Old short summary',
        stack: 'Old stack',
        proofImpact: 'Old impact',
      },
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

  const upgraded = resolveStoredProfile(null, legacyV3, DEFAULT_PROFILE);
  assert.equal(upgraded.targetRate, '$25/hr custom rate');
  assert.equal(upgraded.engineeringBackground, DEFAULT_PROFILE.engineeringBackground);
  assert.equal(upgraded.coreTechStack, DEFAULT_PROFILE.coreTechStack);
  assert.equal(upgraded.evaluationRubricNotes, DEFAULT_PROFILE.evaluationRubricNotes);
  assert.equal(upgraded.liveSystems.length, 6);
  const sys02 = upgraded.liveSystems.find((s) => s.id === 'sys-02');
  assert.ok(sys02?.summary.includes('multilingual/bilingual'));
  const glennbot = upgraded.liveSystems.find((s) => s.id === 'glennbot');
  assert.ok(glennbot?.summary.includes('Create Post Studio'));
  assert.ok(upgraded.liveSystems.some((s) => s.id === 'sys-custom-1'));

  // When v4 is already saved, return v4 directly (including user edits to engineeringBackground)
  const customV4 = JSON.stringify({
    ...DEFAULT_PROFILE,
    targetRate: '$30/hr',
    engineeringBackground: 'Custom edited v4 background',
  });
  const loadedV4 = resolveStoredProfile(customV4, legacyV3, DEFAULT_PROFILE);
  assert.equal(loadedV4.targetRate, '$30/hr');
  assert.equal(loadedV4.engineeringBackground, 'Custom edited v4 background');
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

  // Verify Excel export includes Familiarity Score and Unfamiliar Tools cleanly
  const wb = buildJobsWorkbook(
    [
      {
        id: 'job-fam-1',
        title: 'HubSpot + Salon Iris n8n Sync',
        description: 'Sync bookings.',
        url: 'https://www.upwork.com/jobs/~fam1',
        budget: '$600 Fixed',
        clientNotes: 'Payment Verified',
        status: 'Analyzed',
        createdAt: '2026-12-10T02:00:00.000Z',
        analysis: full,
      },
    ],
    null
  );
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Job Analyses']);
  assert.equal(rows[0]['Familiarity Score'], 100);
  assert.equal(rows[0]['Unfamiliar Tools'], 'Risky: Salon Iris v13 | Easy: HubSpot');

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





