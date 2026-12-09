import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  checkUpworkCompliance,
  computeKpiStats,
  countWords,
  filterJobs,
  normalizeJobAnalysis,
  normalizePriorityRanking,
  sanitizeExternalUrl,
} from './jobLogic';
import { buildJobsWorkbook, parseImportedWorkbook } from './excelEngine';
import { resolveEnvModelConfig, resolveThinkingForModel } from './modelConfig';
import { INITIAL_SEED_JOBS, INITIAL_SEED_RANKING } from '../data/defaultProfile';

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

