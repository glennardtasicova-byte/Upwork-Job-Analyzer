import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RANKING_HEADERS,
  SHEET1_HEADERS,
  SHEET_JOBS,
  SHEET_RANKING,
  SHEET_SYNC_META,
  SYNC_META_CHUNK_SIZE,
  buildSyncSheetPayloads,
  decodeSyncMetaSheet,
  encodeSyncMetaCells,
  loadJobsFromGlennBot,
  parseGlennBotWorkbook,
  parsePlainJobsSheet,
  resolveGlennBotConfig,
  type GlennBotWorkbook,
} from './glennbotSyncService.ts';
import type { JobRow, PriorityRankingResult } from '../src/types/jobs.ts';

function makeRichJob(id: string, title: string, url: string, score = 92): JobRow {
  return {
    id,
    title,
    description: `Detailed automation description for ${title}.`.repeat(20),
    url,
    budget: '$650 Fixed-Price',
    clientNotes: 'Payment Verified · USA · 5-10 proposals',
    status: 'Analyzed',
    createdAt: '2026-12-10T01:00:00.000Z',
    analysis: {
      verdict: 'STRONG FIT — APPLY',
      overallScore: score,
      subScores: {
        technicalFit: 96,
        winProbability: 89,
        connectsROI: 93,
        scopeClarity: 90,
      },
      executiveSummary: 'Exact production fit for GlennBot.',
      matchedProof: ['SYS-02 FIFO queue + 2-Way Excel', 'GlennBot 12-module SaaS'],
      gapsAndTraps: ['Confirm Meta webhook tokens'],
      redFlags: ['None'],
      implementationBlueprint: ['Step 1: FastAPI webhook', 'Step 2: openpyxl sync'],
      bidStrategy: {
        suggestedRateOrPrice: '$650 fixed',
        connectsRecommendation: 'Apply immediately',
        clarifyingQuestions: ['Do you have API credentials ready?'],
      },
      tailoredProposal: 'Hi — I already run this exact system in production.',
      analyzedAt: '2026-12-10T01:05:00.000Z',
      modelUsed: 'gemini-2.5-pro',
    },
  };
}

test('encodeSyncMetaCells & decodeSyncMetaSheet round-trip >65,000-char payloads in <=30k chunks and clear stale trailing chunks', () => {
  const bigJobs: JobRow[] = Array.from({ length: 45 }, (_, i) =>
    makeRichJob(`job-${i + 1}`, `Automation Build #${i + 1}`, `https://www.upwork.com/jobs/~${i + 1}`)
  );
  const ranking: PriorityRankingResult = {
    generatedAt: '2026-12-10T01:10:00.000Z',
    modelUsed: 'gemini-2.5-pro',
    connectsAllocationPlan: {
      recommendedApplyCount: 2,
      totalEvaluated: 2,
      estimatedConnectsStrategy: 'Bid top 2.',
      executiveOverview: 'Strong batch.',
    },
    rankedJobs: [
      {
        jobId: 'job-1',
        rank: 1,
        tier: 'P1 — APPLY FIRST (Must Bid)',
        headToHeadRationale: 'Best ROI',
        connectsAction: 'Apply Immediately',
        keyLeveragePoint: 'SYS-02',
      },
    ],
  };

  const cells = encodeSyncMetaCells(
    { version: 1, syncedAt: '2026-12-10T01:10:00.000Z', jobs: bigJobs, ranking },
    ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8']
  );

  // Verify every non-empty chunk stays strictly <= 30,000 chars (under Excel 32,767 limit)
  const nonEmptyChunks = Object.entries(cells).filter(([, v]) => v.length > 0);
  assert.ok(nonEmptyChunks.length >= 2, 'Expected multiple chunks for large payload');
  for (const [, chunk] of nonEmptyChunks) {
    assert.ok(chunk.length <= SYNC_META_CHUNK_SIZE);
  }

  // Verify stale trailing cells are explicitly cleared to ""
  const nextRowKey = `A${nonEmptyChunks.length + 1}`;
  assert.equal(cells[nextRowKey], '');

  const decoded = decodeSyncMetaSheet({ name: SHEET_SYNC_META, cells });
  assert.ok(decoded);
  assert.equal(decoded.jobs.length, 45);
  assert.deepEqual(decoded.jobs[0].analysis?.matchedProof, bigJobs[0].analysis?.matchedProof);
  assert.equal(decoded.ranking?.rankedJobs[0].jobId, 'job-1');
});

test('parsePlainJobsSheet maps flexible case-insensitive headers and falls back to Col A/B/C without headers', () => {
  const withHeaders = parsePlainJobsSheet({
    name: 'Sheet1',
    cells: {
      A1: 'Title',
      B1: 'Requirements',
      C1: 'Link',
      D1: 'Rate',
      E1: 'Notes',
      A2: 'Self-Hosted n8n on Hetzner',
      B2: 'Deploy n8n with Caddy SSL and systemd.',
      C2: 'https://www.upwork.com/jobs/~hetzner1',
      D2: '$500 Fixed',
      E2: 'Verified · <5 proposals',
      A3: 'XSS URL Attempt',
      B3: 'Desc',
      C3: 'javascript:alert(1)',
    },
  });

  assert.equal(withHeaders.length, 2);
  assert.equal(withHeaders[0].title, 'Self-Hosted n8n on Hetzner');
  assert.equal(withHeaders[0].status, 'Pending');
  assert.equal(withHeaders[0].budget, '$500 Fixed');
  assert.equal(withHeaders[1].url, ''); // javascript: blocked

  const withoutHeaders = parsePlainJobsSheet({
    name: 'Jobs',
    cells: {
      A1: 'FastAPI Google Calendar Sync Bot',
      B1: 'Build booking sync with Google Meet and Zoom.',
      C1: 'https://www.upwork.com/jobs/~cal99',
    },
  });
  assert.equal(withoutHeaders.length, 1);
  assert.equal(withoutHeaders[0].title, 'FastAPI Google Calendar Sync Bot');
  assert.equal(withoutHeaders[0].url, 'https://www.upwork.com/jobs/~cal99');
});

test('parseGlennBotWorkbook merges manual rows pasted into Sheet1 with lossless _SyncMeta analyses and deduplicates', () => {
  const savedJob = makeRichJob('job-1', 'PayPal Webhook Excel Sync', 'https://www.upwork.com/jobs/~pp1');
  const syncPayloads = buildSyncSheetPayloads({
    jobs: [savedJob],
    ranking: null,
    syncedAt: '2026-12-10T01:12:00.000Z',
  });

  const sheet1Cells = { ...syncPayloads[0].cells };
  // Simulate user manually pasting a brand new job directly inside GlennBot Spreadsheet modal on Row 3
  sheet1Cells.A3 = 'Build WhatsApp + Telegram Bot with FastAPI';
  sheet1Cells.B3 = 'Connect WhatsApp and Telegram bridges with human handoff.';
  sheet1Cells.C3 = 'https://www.upwork.com/jobs/~wa2';
  sheet1Cells.D3 = '$25/hr';
  // And simulate a duplicate of job-1 with trailing slash on Row 4
  sheet1Cells.A4 = 'PayPal Webhook Excel Sync (Dup)';
  sheet1Cells.B4 = 'Duplicate entry';
  sheet1Cells.C4 = 'https://www.upwork.com/jobs/~pp1/';

  const workbook: GlennBotWorkbook = {
    title: 'Jobs.xlsx',
    sheet_summaries: [
      { name: SHEET_JOBS, cells: sheet1Cells },
      { name: SHEET_RANKING, cells: syncPayloads[1].cells },
      { name: SHEET_SYNC_META, cells: syncPayloads[2].cells },
    ],
  };

  const parsed = parseGlennBotWorkbook(workbook);
  assert.equal(parsed.jobs.length, 2);
  // First job preserves full deep analysis arrays from _SyncMeta
  assert.equal(parsed.jobs[0].id, 'job-1');
  assert.deepEqual(parsed.jobs[0].analysis?.implementationBlueprint, [
    'Step 1: FastAPI webhook',
    'Step 2: openpyxl sync',
  ]);
  // Second job is the new manually pasted Pending row
  assert.equal(parsed.jobs[1].title, 'Build WhatsApp + Telegram Bot with FastAPI');
  assert.equal(parsed.jobs[1].status, 'Pending');
});

test('buildSyncSheetPayloads writes 3 sheets and clears previously occupied rows when jobs are deleted', () => {
  const existingWorkbook: GlennBotWorkbook = {
    title: 'Jobs.xlsx',
    sheet_summaries: [
      {
        name: SHEET_JOBS,
        cells: {
          A1: 'Job Title',
          A2: 'Old Job 1',
          A3: 'Old Job 2',
          A4: 'Old Job 3',
          Q4: 'old-id-3',
        },
      },
      {
        name: SHEET_RANKING,
        cells: {
          A1: 'Rank',
          A2: '1',
          A3: '2',
        },
      },
      {
        name: SHEET_SYNC_META,
        cells: {
          A1: '{"old":true}',
          A2: 'trailing-chunk',
        },
      },
    ],
  };

  // User deleted all jobs (Clear All)
  const payloads = buildSyncSheetPayloads({
    jobs: [],
    ranking: null,
    syncedAt: '2026-12-10T01:20:00.000Z',
    existingWorkbook,
  });

  assert.equal(payloads.length, 3);
  assert.equal(payloads[0].sheet_name, SHEET_JOBS);
  assert.equal(payloads[1].sheet_name, SHEET_RANKING);
  assert.equal(payloads[2].sheet_name, SHEET_SYNC_META);

  // Headers still intact on row 1, deleted rows 2..4 explicitly cleared with ""
  assert.equal(payloads[0].cells.A1, SHEET1_HEADERS[0]);
  assert.equal(payloads[0].cells.A2, '');
  assert.equal(payloads[0].cells.A3, '');
  assert.equal(payloads[0].cells.A4, '');
  assert.equal(payloads[0].cells.Q4, '');

  assert.equal(payloads[1].cells.A1, RANKING_HEADERS[0]);
  assert.equal(payloads[1].cells.A2, '');
  assert.equal(payloads[1].cells.A3, '');

  // Stale _SyncMeta trailing chunk cleared
  assert.equal(payloads[2].cells.A2, '');
});

test('loadJobsFromGlennBot returns connected: false cleanly when GLENNBOT_API_KEY is unset', async () => {
  const cfg = resolveGlennBotConfig({ GLENNBOT_API_KEY: '' });
  assert.equal(cfg.configured, false);

  const res = await loadJobsFromGlennBot({ env: { GLENNBOT_API_KEY: '' } });
  assert.equal(res.connected, false);
  assert.deepEqual(res.jobs, []);
  assert.equal(res.ranking, null);
  assert.match(res.message || '', /GLENNBOT_API_KEY not configured/);
});

test('buildSyncSheetPayloads writes Familiarity Score & Unfamiliar Tools to Sheet1 and preserves toolFamiliarity & plainEnglishGuide losslessly', () => {
  const jobWithUnknowns = makeRichJob(
    'job-fam-sync',
    'HubSpot + Monday.com n8n Automation',
    'https://www.upwork.com/jobs/~hubmon1',
    76
  );
  jobWithUnknowns.analysis!.familiarityScore = 62;
  jobWithUnknowns.analysis!.toolFamiliarity = {
    knownTools: ['n8n', 'Python FastAPI'],
    easyToLearnTools: [
      {
        tool: 'HubSpot',
        analogy: 'Same CRM table pattern as GlennBot Contacts',
        prepHours: '1.5 hrs',
        howItConnects: 'Native n8n HubSpot node',
      },
      {
        tool: 'Monday.com',
        analogy: 'Structured board similar to Spread Sheet + Queue',
        prepHours: '1.5 hrs',
        howItConnects: 'GraphQL API / n8n Monday node',
      },
    ],
    steepOrRiskyUnknowns: [],
  };
  jobWithUnknowns.analysis!.plainEnglishGuide = {
    whatClientActuallyWants: 'I-sync ang bagong HubSpot deals papunta sa Monday.com board via n8n.',
    unfamiliarToolGlossary: [
      { term: 'Monday.com Board', simpleMeaning: 'Visual spreadsheet/task table organized in groups.' },
    ],
    preInterviewPrepChecklist: ['Create free HubSpot dev sandbox', 'Test Monday GraphQL token in n8n'],
  };

  const payloads = buildSyncSheetPayloads({
    jobs: [jobWithUnknowns],
    ranking: null,
    syncedAt: '2026-12-10T02:40:00.000Z',
  });

  // Verify Sheet1 header & values include Familiarity Score (R) and Unfamiliar Tools (S)
  assert.equal(payloads[0].cells.R1, 'Familiarity Score');
  assert.equal(payloads[0].cells.S1, 'Unfamiliar Tools');
  assert.equal(payloads[0].cells.R2, '62');
  assert.equal(payloads[0].cells.S2, 'Easy: HubSpot, Monday.com');

  const workbook: GlennBotWorkbook = {
    title: 'Jobs.xlsx',
    sheet_summaries: [
      { name: SHEET_JOBS, cells: payloads[0].cells },
      { name: SHEET_RANKING, cells: payloads[1].cells },
      { name: SHEET_SYNC_META, cells: payloads[2].cells },
    ],
  };

  const parsed = parseGlennBotWorkbook(workbook);
  assert.equal(parsed.jobs.length, 1);
  assert.equal(parsed.jobs[0].analysis?.familiarityScore, 62);
  assert.equal(parsed.jobs[0].analysis?.toolFamiliarity?.easyToLearnTools.length, 2);
  assert.equal(
    parsed.jobs[0].analysis?.plainEnglishGuide?.preInterviewPrepChecklist.length,
    2
  );
});

test('GlennBot 2-way sync round-trips new bid funnel statuses (Viewed, Interviewing, Won, Ghosted) and loomScript', () => {
  const funnelJobs: JobRow[] = [
    { ...makeRichJob('f-1', 'RAG Chatbot Build', 'https://www.upwork.com/jobs/~f1'), status: 'Viewed' },
    {
      ...makeRichJob('f-2', 'n8n FastAPI Webhook Sync', 'https://www.upwork.com/jobs/~f2'),
      status: 'Interviewing',
    },
    { ...makeRichJob('f-3', 'Hetzner Deployment', 'https://www.upwork.com/jobs/~f3'), status: 'Won' },
    { ...makeRichJob('f-4', 'Old Unanswered Bid', 'https://www.upwork.com/jobs/~f4'), status: 'Ghosted' },
  ];
  funnelJobs[1].analysis!.loomScript =
    'Hook: Hi! Saw your FastAPI + n8n requirement. Live Proof: Sharing GlennBot on screen with pgvector RAG. Next Step: Message me here on Upwork for a 10-minute walkthrough.';

  const payloads = buildSyncSheetPayloads({
    jobs: funnelJobs,
    ranking: null,
    syncedAt: '2026-12-16T00:00:00.000Z',
  });

  const workbook: GlennBotWorkbook = {
    title: 'Jobs.xlsx',
    sheet_summaries: [
      { name: SHEET_JOBS, cells: payloads[0].cells },
      { name: SHEET_RANKING, cells: payloads[1].cells },
      { name: SHEET_SYNC_META, cells: payloads[2].cells },
    ],
  };

  const parsed = parseGlennBotWorkbook(workbook);
  assert.deepEqual(
    parsed.jobs.map((j) => j.status),
    ['Viewed', 'Interviewing', 'Won', 'Ghosted']
  );
  assert.ok(parsed.jobs[1].analysis?.loomScript?.includes('pgvector RAG'));
});

test('parseGlennBotWorkbook never downgrades analyzed _SyncMeta rows to Pending when Sheet1 has blank or stale Pending status cells, and auto-heals completed analyses stuck in Pending', async () => {
  const { computeKpiStats } = await import('../src/utils/jobLogic.ts');

  const analyzedJob = makeRichJob('j-an', 'FastAPI + pgvector RAG Pipeline', 'https://www.upwork.com/jobs/~an1', 94);
  const skipAnalyzedJob = makeRichJob('j-skip', 'Unrealistic $50 Enterprise ERP', 'https://www.upwork.com/jobs/~skip1', 15);
  skipAnalyzedJob.analysis!.verdict = 'SKIP — DO NOT APPLY';
  const interviewingJob: JobRow = {
    ...makeRichJob('j-int', 'n8n WhatsApp Bot', 'https://www.upwork.com/jobs/~int1', 90),
    status: 'Interviewing',
  };
  const funnelOverriddenJob: JobRow = {
    ...makeRichJob('j-fun', 'PayPal Receipt Sync', 'https://www.upwork.com/jobs/~fun1', 88),
    status: 'Analyzed',
  };
  // Simulate row previously corrupted by the old sync bug (completed analysis, but _SyncMeta status was saved as Pending)
  const previouslyCorruptedJob: JobRow = {
    ...makeRichJob('j-heal', 'Hetzner VPS n8n Setup', 'https://www.upwork.com/jobs/~heal1', 91),
    status: 'Pending',
  };
  // Genuinely unanalyzed Pending job (must stay Pending)
  const genuinelyPendingJob: JobRow = {
    id: 'j-pend',
    title: 'Brand New Unanalyzed Job',
    description: 'Needs first Gemini audit.',
    url: 'https://www.upwork.com/jobs/~pend1',
    budget: '$400 Fixed',
    clientNotes: 'Payment Verified',
    status: 'Pending',
    createdAt: '2026-12-16T07:00:00.000Z',
  };

  const syncMetaCells = encodeSyncMetaCells({
    version: 1,
    syncedAt: '2026-12-16T07:05:00.000Z',
    jobs: [
      analyzedJob,
      skipAnalyzedJob,
      interviewingJob,
      funnelOverriddenJob,
      previouslyCorruptedJob,
      genuinelyPendingJob,
    ],
    ranking: null,
  });

  // Simulate Sheet1 with blank status cells, stale "Pending" cells, and one explicit funnel edit ("Applied")
  const sheet1Cells: Record<string, string> = {
    A1: 'Job Title',
    B1: 'Job Description',
    C1: 'Job URL',
    D1: 'Budget',
    E1: 'Client Notes',
    F1: 'Status',
    // Row 2: blank Status cell (previously defaulted to Pending and wiped Analyzed!)
    A2: analyzedJob.title,
    B2: analyzedJob.description,
    C2: analyzedJob.url,
    F2: '',
    // Row 3: stale Pending cell on SKIP analyzed job
    A3: skipAnalyzedJob.title,
    B3: skipAnalyzedJob.description,
    C3: skipAnalyzedJob.url,
    F3: 'Pending',
    // Row 4: stale Pending cell on Interviewing job
    A4: interviewingJob.title,
    B4: interviewingJob.description,
    C4: interviewingJob.url,
    F4: 'Pending',
    // Row 5: explicit funnel status edited directly in Sheet1 -> must be honored!
    A5: funnelOverriddenJob.title,
    B5: funnelOverriddenJob.description,
    C5: funnelOverriddenJob.url,
    F5: 'Applied',
    // Row 6: both Sheet1 and _SyncMeta stuck as Pending despite completed analysis -> must auto-heal to Analyzed!
    A6: previouslyCorruptedJob.title,
    B6: previouslyCorruptedJob.description,
    C6: previouslyCorruptedJob.url,
    F6: 'Pending',
    // Row 7: genuinely unanalyzed Pending job -> must remain Pending!
    A7: genuinelyPendingJob.title,
    B7: genuinelyPendingJob.description,
    C7: genuinelyPendingJob.url,
    F7: '',
  };

  const workbook: GlennBotWorkbook = {
    title: 'Jobs.xlsx',
    sheet_summaries: [
      { name: SHEET_JOBS, cells: sheet1Cells },
      { name: SHEET_SYNC_META, cells: syncMetaCells },
    ],
  };

  const parsed = parseGlennBotWorkbook(workbook);
  assert.equal(parsed.jobs.length, 6);
  assert.deepEqual(
    parsed.jobs.map((j) => ({ id: j.id, status: j.status })),
    [
      { id: 'j-an', status: 'Analyzed' },
      { id: 'j-skip', status: 'Analyzed' },
      { id: 'j-int', status: 'Interviewing' },
      { id: 'j-fun', status: 'Applied' },
      { id: 'j-heal', status: 'Analyzed' },
      { id: 'j-pend', status: 'Pending' },
    ]
  );

  // Verify KPI stats & Generate Final Priority Ranking eligibility immediately after reload
  const kpi = computeKpiStats(parsed.jobs, parsed.ranking);
  assert.equal(kpi.total, 6);
  assert.equal(kpi.analyzed, 5);
  assert.equal(kpi.pending, 1);
  assert.equal(kpi.skipSaved, 1);
  assert.equal(kpi.applied, 2); // Interviewing + Applied
  assert.equal(kpi.interviewing, 1);
});


