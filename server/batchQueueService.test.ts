import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  BatchQueueManager,
  DEFAULT_BATCH_CONCURRENCY,
  DEFAULT_BATCH_COOLDOWN_MS,
} from './batchQueueService.ts';
import { JobAnalysisCancelledError } from './geminiService.ts';
import { createApiApp } from '../server.ts';
import { resolveAuthGateConfig } from './authGate.ts';
import { DEFAULT_PROFILE, INITIAL_SEED_JOBS, INITIAL_SEED_RANKING } from '../src/data/defaultProfile.ts';
import type { JobAnalysis, JobRow } from '../src/types/jobs.ts';

function makeFakeAnalysis(jobTitle: string, score = 88): JobAnalysis {
  return {
    verdict: 'STRONG FIT — APPLY',
    overallScore: score,
    subScores: {
      technicalFit: score,
      winProbability: score - 4,
      connectsROI: score,
      scopeClarity: 90,
    },
    executiveSummary: `Analyzed ${jobTitle}`,
    matchedProof: ['SYS-02'],
    gapsAndTraps: [],
    redFlags: [],
    implementationBlueprint: ['Step 1'],
    bidStrategy: {
      suggestedRateOrPrice: '$25/hr',
      connectsRecommendation: 'Apply Standard',
      clarifyingQuestions: ['Timeline?'],
    },
    tailoredProposal: 'Sample proposal.',
    analyzedAt: new Date().toISOString(),
    modelUsed: 'gemini-2.5-pro',
  };
}

function makeSampleJobs(count: number): JobRow[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `batch-job-${idx + 1}`,
    title: `Automation Job #${idx + 1}`,
    description: `Build an n8n + FastAPI workflow #${idx + 1} with live Excel sync.`,
    url: `https://www.upwork.com/jobs/~batch${idx + 1}`,
    budget: '$400 Fixed',
    clientNotes: 'Payment Verified',
    status: idx === 0 ? ('Applied' as const) : ('Pending' as const),
    createdAt: '2026-12-18T00:00:00.000Z',
  }));
}

test('BatchQueueManager defaults to sequential concurrency=1 with 2s cooldown, clears stale errors on start, persists batch-queue.json without secrets, preserves funnel status, and auto-syncs to GlennBot', async () => {
  assert.equal(DEFAULT_BATCH_CONCURRENCY, 1);
  assert.equal(DEFAULT_BATCH_COOLDOWN_MS, 2_000);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-queue-test-'));
  const queueFile = path.join(tmpDir, 'batch-queue.json');
  const jobs = makeSampleJobs(4).map((job) => ({
    ...job,
    errorMessage: 'Previous timeout error that should be cleared immediately',
  }));
  let activeNow = 0;
  let maxConcurrentSeen = 0;
  const finishTimestamps: number[] = [];
  const startTimestamps: number[] = [];
  const syncCalls: Array<{
    jobCount: number;
    hasRanking: boolean;
    anyQueuedErrorRemaining: boolean;
  }> = [];

  let observedThinkingStatus = false;
  let observedWritingStatus = false;
  let observedPrimaryKeyLabel: string | null = null;
  let observedFailoverKeyLabel: string | null = null;
  let receivedBackupKeysCount = 0;

  const manager = new BatchQueueManager({
    queueFilePath: queueFile,
    cooldownMs: 30,
    syncEveryNCompleted: 2,
    analyzeJob: async ({ job, backupApiKeys, onProgress, onKeyAttempt }) => {
      if (Array.isArray(backupApiKeys)) {
        receivedBackupKeysCount = backupApiKeys.length;
      }
      startTimestamps.push(Date.now());
      activeNow += 1;
      maxConcurrentSeen = Math.max(maxConcurrentSeen, activeNow);

      onKeyAttempt?.({
        keyLabel: 'Server .env (•••1234)',
        attemptIndex: 0,
        isFailover: false,
        priorFailureCount: 0,
      });
      observedPrimaryKeyLabel = manager.getStatus().currentKeyLabel;

      onProgress?.({
        phase: 'thinking',
        chunksReceived: 12,
        charsReceived: 640,
        lastHeartbeatAt: new Date().toISOString(),
      });
      const duringThinking = manager.getStatus();
      if (duringThinking.currentPhase === 'thinking' && duringThinking.chunksReceived === 12) {
        observedThinkingStatus = true;
      }

      if (job.title === 'Automation Job #2') {
        // Simulate automatic stall/quota failover to Backup #1
        onKeyAttempt?.({
          keyLabel: 'Backup #1 (•••9999)',
          attemptIndex: 1,
          isFailover: true,
          priorFailureCount: 1,
        });
        observedFailoverKeyLabel = manager.getStatus().currentKeyLabel;
      }

      await new Promise((r) => setTimeout(r, 15));

      onProgress?.({
        phase: 'writing',
        chunksReceived: 24,
        charsReceived: 2400,
        lastHeartbeatAt: new Date().toISOString(),
      });
      const duringWriting = manager.getStatus();
      if (
        duringWriting.currentPhase === 'writing' &&
        duringWriting.chunksReceived === 24 &&
        duringWriting.charsReceived === 2400 &&
        Boolean(duringWriting.lastHeartbeatAt)
      ) {
        observedWritingStatus = true;
      }

      await new Promise((r) => setTimeout(r, 5));
      activeNow -= 1;
      finishTimestamps.push(Date.now());
      return {
        analysis: makeFakeAnalysis(job.title),
        keyUsed: {
          id: 'env-primary',
          label: 'Server .env Key',
          masked: '•••1234',
          failedOver: false,
          attemptedCount: 1,
          source: 'env',
        },
        keyFailures: [],
      };
    },
    syncJobs: async ({ jobs: syncedJobs, ranking }) => {
      syncCalls.push({
        jobCount: syncedJobs.filter((j) => Boolean(j.analysis)).length,
        hasRanking: Boolean(ranking),
        anyQueuedErrorRemaining: syncedJobs.some((j) => Boolean(j.errorMessage)),
      });
      return { ok: true, syncedAt: new Date().toISOString(), jobCount: syncedJobs.length };
    },
  });

  try {
    const startRes = manager.start({
      jobIds: jobs.map((j) => j.id),
      jobs,
      ranking: INITIAL_SEED_RANKING,
      profile: DEFAULT_PROFILE,
      backupApiKeys: [{ id: 'bk-1', label: 'Backup 1', key: 'AIzaSyFakeSecretKeyForTesting999999' }],
    });

    assert.equal(startRes.ok, true);
    if (!startRes.ok) return;
    assert.equal(startRes.status.active, true);
    assert.equal(startRes.status.total, 4);
    assert.deepEqual(startRes.status.queuedJobIds, jobs.map((j) => j.id));

    // Reject a second overlapping batch with 409
    const dupStart = manager.start({
      jobIds: [jobs[0].id],
      jobs,
      profile: DEFAULT_PROFILE,
    });
    assert.equal(dupStart.ok, false);
    if (!dupStart.ok) {
      assert.equal(dupStart.statusCode, 409);
    }

    await manager.waitForIdle();

    assert.equal(observedThinkingStatus, true, 'Expected live thinking phase & chunks in status');
    assert.equal(observedWritingStatus, true, 'Expected live writing phase & heartbeat in status');
    assert.equal(receivedBackupKeysCount, 1, 'Expected backupApiKeys to be forwarded to analyzeJob');
    assert.equal(observedPrimaryKeyLabel, 'Server .env (•••1234)');
    assert.equal(observedFailoverKeyLabel, 'Backup #1 (•••9999)');

    const finalStatus = manager.getStatus();
    assert.equal(finalStatus.active, false);
    assert.equal(finalStatus.completed, 4);
    assert.equal(finalStatus.failed, 0);
    assert.equal(finalStatus.cancelled, false);
    assert.equal(finalStatus.currentPhase, null);
    assert.equal(finalStatus.chunksReceived, 0);
    assert.equal(finalStatus.failoverCount, 1);
    assert.ok(finalStatus.finishedAt);
    assert.equal(Object.keys(finalStatus.completedJobsMap).length, 4);
    assert.equal(maxConcurrentSeen, 1, 'Expected strictly sequential concurrency=1 execution');

    // Verify inter-job cooldown elapsed between consecutive jobs
    for (let i = 1; i < startTimestamps.length; i += 1) {
      const gapMs = startTimestamps[i] - finishTimestamps[i - 1];
      assert.ok(
        gapMs >= 20,
        `Expected inter-job cooldown between job #${i} and #${i + 1}, got ${gapMs}ms`
      );
    }

    assert.ok(syncCalls.length >= 2, 'Expected periodic GlennBot sync every 2 jobs plus completion');
    assert.ok(syncCalls.every((c) => c.hasRanking), 'Expected ranking to be preserved during cloud sync');
    assert.ok(
      syncCalls.every((c) => !c.anyQueuedErrorRemaining),
      'Expected stale errorMessage to be cleared immediately on all queued jobs before first sync'
    );

    // Persisted file exists and NEVER contains backup API key secrets
    const persistedRaw = fs.readFileSync(queueFile, 'utf8');
    assert.equal(persistedRaw.includes('AIzaSyFakeSecretKeyForTesting999999'), false);
    const persistedJson = JSON.parse(persistedRaw);
    assert.equal(persistedJson.completed, 4);
    assert.equal(persistedJson.active, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BatchQueueManager recovers cleanly from real SDK/network errors without stalling remaining jobs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-queue-error-'));
  const queueFile = path.join(tmpDir, 'batch-queue.json');
  const jobs = makeSampleJobs(3);

  const manager = new BatchQueueManager({
    queueFilePath: queueFile,
    concurrency: 1,
    cooldownMs: 10,
    analyzeJob: async ({ job }) => {
      if (job.title === 'Automation Job #2') {
        const err = new Error('Upstream Gemini 503 service unavailable') as Error & { status?: number };
        err.status = 503;
        throw err;
      }
      await new Promise((r) => setTimeout(r, 15));
      return {
        analysis: makeFakeAnalysis(job.title),
        keyUsed: {
          id: 'env-primary',
          label: 'Server .env Key',
          masked: '•••1234',
          failedOver: false,
          attemptedCount: 1,
          source: 'env',
        },
        keyFailures: [],
      };
    },
    syncJobs: async () => ({ ok: true, syncedAt: new Date().toISOString() }),
  });

  try {
    const startRes = manager.start({
      jobIds: jobs.map((j) => j.id),
      jobs,
      profile: DEFAULT_PROFILE,
    });
    assert.equal(startRes.ok, true);

    await manager.waitForIdle();

    const status = manager.getStatus();
    assert.equal(status.active, false);
    assert.equal(status.completed, 2);
    assert.equal(status.failed, 1);
    assert.ok(status.completedJobsMap['batch-job-1']);
    assert.ok(status.completedJobsMap['batch-job-3']);
    assert.match(status.errorsMap['batch-job-2'] || '', /503|unavailable/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BatchQueueManager cancel() aborts active stream immediately via AbortSignal without recording a failure, and crash recovery resets interrupted state', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-queue-cancel-'));
  const queueFile = path.join(tmpDir, 'batch-queue.json');
  const jobs = makeSampleJobs(6);
  let startedCount = 0;
  let signalWasAborted = false;

  const manager = new BatchQueueManager({
    queueFilePath: queueFile,
    concurrency: 1,
    cooldownMs: 500,
    analyzeJob: async ({ job, abortSignal }) => {
      startedCount += 1;
      if (startedCount === 2) {
        // Simulate a long streaming job that listens to abortSignal
        return await new Promise<never>((_resolve, reject) => {
          abortSignal?.addEventListener('abort', () => {
            signalWasAborted = true;
            reject(new JobAnalysisCancelledError());
          });
        });
      }
      await new Promise((r) => setTimeout(r, 20));
      return {
        analysis: makeFakeAnalysis(job.title),
        keyUsed: {
          id: 'env-primary',
          label: 'Server .env Key',
          masked: '•••1234',
          failedOver: false,
          attemptedCount: 1,
          source: 'env',
        },
        keyFailures: [],
      };
    },
    syncJobs: async () => ({ ok: true, syncedAt: new Date().toISOString() }),
  });

  try {
    const startRes = manager.start({
      jobIds: jobs.map((j) => j.id),
      jobs,
      profile: DEFAULT_PROFILE,
    });
    assert.equal(startRes.ok, true);

    // Wait briefly so job #1 completes (20ms) and cancel during cooldown or job #2
    await new Promise((r) => setTimeout(r, 30));
    const cancellingStatus = manager.cancel();
    assert.equal(cancellingStatus.cancelled, true);

    await manager.waitForIdle();

    const afterCancel = manager.getStatus();
    assert.equal(afterCancel.active, false);
    assert.equal(afterCancel.cancelled, true);
    assert.equal(afterCancel.failed, 0, 'Cancelled job must NOT be counted as a failure');
    assert.equal(afterCancel.completed, 1);
    assert.ok(afterCancel.finishedAt);

    // Also test aborting an actively streaming job directly
    const abortTestManager = new BatchQueueManager({
      queueFilePath: queueFile,
      concurrency: 1,
      cooldownMs: 0,
      analyzeJob: async ({ abortSignal }) => {
        return await new Promise<never>((_resolve, reject) => {
          abortSignal?.addEventListener('abort', () => {
            signalWasAborted = true;
            reject(new JobAnalysisCancelledError());
          });
        });
      },
      syncJobs: async () => ({ ok: true, syncedAt: new Date().toISOString() }),
    });
    abortTestManager.start({ jobIds: [jobs[0].id], jobs, profile: DEFAULT_PROFILE });
    await new Promise((r) => setTimeout(r, 15));
    abortTestManager.cancel();
    await abortTestManager.waitForIdle();
    assert.equal(signalWasAborted, true, 'Expected cancel() to abort in-flight job AbortSignal');
    assert.equal(abortTestManager.getStatus().failed, 0);

    // Simulate process crash while active=true on disk and verify clean recovery on restart
    const interruptedPayload = {
      ...afterCancel,
      active: true,
      finishedAt: null,
      currentJobId: 'batch-job-2',
      currentJobTitle: 'Automation Job #2',
    };
    fs.writeFileSync(queueFile, JSON.stringify(interruptedPayload), 'utf8');

    const recoveredManager = new BatchQueueManager({ queueFilePath: queueFile });
    const recoveredStatus = recoveredManager.getStatus();
    assert.equal(recoveredStatus.active, false);
    assert.equal(recoveredStatus.currentJobId, null);
    assert.equal(recoveredStatus.currentPhase, null);
    assert.ok(recoveredStatus.finishedAt);
    assert.ok(recoveredStatus.completedJobsMap['batch-job-1']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Express /api/batch-analyze/start, /status, and /cancel endpoints operate end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-http-test-'));
  const queueFile = path.join(tmpDir, 'batch-queue.json');
  const queueManager = new BatchQueueManager({
    queueFilePath: queueFile,
    concurrency: 1,
    cooldownMs: 15,
    analyzeJob: async ({ job }) => {
      await new Promise((r) => setTimeout(r, 35));
      return {
        analysis: makeFakeAnalysis(job.title),
        keyUsed: {
          id: 'env-primary',
          label: 'Server .env Key',
          masked: '•••1234',
          failedOver: false,
          attemptedCount: 1,
          source: 'env',
        },
        keyFailures: [],
      };
    },
    syncJobs: async () => ({ ok: true, syncedAt: new Date().toISOString() }),
  });

  const app = createApiApp({
    getAuthConfig: () => resolveAuthGateConfig({ APP_ACCESS_PASSWORD: '' }),
    batchQueueManager: queueManager,
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Initial idle status
    const initialRes = await fetch(`${baseUrl}/api/batch-analyze/status`);
    assert.equal(initialRes.status, 200);
    const initialBody = (await initialRes.json()) as { active: boolean; total: number };
    assert.equal(initialBody.active, false);
    assert.equal(initialBody.total, 0);

    // 2. Start batch
    const jobs = INITIAL_SEED_JOBS.slice(0, 3);
    const startRes = await fetch(`${baseUrl}/api/batch-analyze/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobIds: jobs.map((j) => j.id),
        jobs,
        profile: DEFAULT_PROFILE,
      }),
    });
    assert.equal(startRes.status, 200);
    const startBody = (await startRes.json()) as {
      ok: boolean;
      batchId: string;
      status: {
        active: boolean;
        total: number;
        currentPhase: string | null;
        chunksReceived: number;
        charsReceived: number;
        lastHeartbeatAt: string | null;
        currentKeyLabel: string | null;
        failoverCount: number;
      };
    };
    assert.equal(startBody.ok, true);
    assert.ok(startBody.batchId.startsWith('batch-'));
    assert.equal(startBody.status.active, true);
    assert.equal(startBody.status.total, 3);
    assert.equal(startBody.status.currentPhase, 'thinking');
    assert.equal(typeof startBody.status.chunksReceived, 'number');
    assert.equal(typeof startBody.status.charsReceived, 'number');
    assert.ok(startBody.status.lastHeartbeatAt);
    assert.equal(typeof startBody.status.failoverCount, 'number');

    // 3. Cancel endpoint returns ok + updated status
    const cancelRes = await fetch(`${baseUrl}/api/batch-analyze/cancel`, { method: 'POST' });
    assert.equal(cancelRes.status, 200);
    const cancelBody = (await cancelRes.json()) as { ok: boolean; status: { cancelled?: boolean } };
    assert.equal(cancelBody.ok, true);
    assert.equal(cancelBody.status.cancelled, true);

    await queueManager.waitForIdle();

    const finalRes = await fetch(`${baseUrl}/api/batch-analyze/status`);
    assert.equal(finalRes.status, 200);
    const finalBody = (await finalRes.json()) as {
      active: boolean;
      finishedAt: string | null;
      cancelled?: boolean;
    };
    assert.equal(finalBody.active, false);
    assert.equal(finalBody.cancelled, true);
    assert.ok(finalBody.finishedAt);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
