import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AllKeysExhaustedError,
  KeyCooldownStore,
  buildAllKeysFailureSummary,
  buildKeyPool,
  classifyGeminiKeyError,
  executeWithKeyFailover,
  extractReadableGoogleErrorDetail,
  hashApiKey,
  maskApiKeySuffix,
} from './keyPool.ts';
import {
  mapFailureCodeToSessionStatus,
  maskBackupKeyForDisplay,
  parseMultiLineBackupKeys,
  reorderBackupApiKeys,
  toEnabledBackupPayloads,
} from '../src/services/backupKeysStorage.ts';

test('buildKeyPool orders Server .env Key first, preserves backup order, and deduplicates', () => {
  const pool = buildKeyPool('AIzaSyPrimaryKey0001', [
    { id: 'b1', label: 'Duplicate Primary', key: 'AIzaSyPrimaryKey0001' },
    { id: 'b2', label: 'Gmail #2', key: 'AIzaSyBackupKey0002' },
    'AQ.BackupKey0003',
    { id: 'b4', label: 'Dup Backup 2', key: 'AIzaSyBackupKey0002' },
    { id: 'b5', label: '', key: '   ' },
  ]);

  assert.equal(pool.length, 3);
  assert.equal(pool[0].label, 'Server .env Key');
  assert.equal(pool[0].source, 'env');
  assert.equal(pool[0].masked, '•••0001');

  assert.equal(pool[1].label, 'Gmail #2');
  assert.equal(pool[1].source, 'backup');
  assert.equal(pool[1].masked, '•••0002');

  assert.equal(pool[2].label, 'Backup Key #3');
  assert.equal(pool[2].masked, '•••0003');
});

test('executeWithKeyFailover switches automatically on 429 quota error and cools down exhausted key for 60s', async () => {
  const cooldownStore = new KeyCooldownStore(60_000);
  let clock = 1_000_000;
  const attempts: string[] = [];

  const firstRun = await executeWithKeyFailover({
    envApiKey: 'AIzaSyPrimaryKey1111',
    backupApiKeys: [
      { id: 'b1', label: 'Gmail #2', key: 'AIzaSyBackupKey2222' },
      { id: 'b2', label: 'Pro #3', key: 'AQ.BackupKey3333' },
    ],
    cooldownStore,
    now: () => clock,
    runWithKey: async (apiKey) => {
      attempts.push(apiKey);
      if (apiKey === 'AIzaSyPrimaryKey1111') {
        const err = new Error('RESOURCE_EXHAUSTED: quota exceeded') as Error & { status: number };
        err.status = 429;
        throw err;
      }
      return { ok: true, used: apiKey };
    },
  });

  assert.deepEqual(attempts, ['AIzaSyPrimaryKey1111', 'AIzaSyBackupKey2222']);
  assert.equal(firstRun.keyUsed.label, 'Gmail #2');
  assert.equal(firstRun.keyUsed.masked, '•••2222');
  assert.equal(firstRun.keyUsed.failedOver, true);
  assert.equal(firstRun.keyUsed.attemptedCount, 2);
  assert.equal(firstRun.failures.length, 1);
  assert.equal(firstRun.failures[0].code, 'quota');

  // Verify cooldown uses non-reversible SHA-256 hash and skips primary on next batch job within 60s
  assert.equal(cooldownStore.isInCooldown(hashApiKey('AIzaSyPrimaryKey1111'), clock + 10_000), true);

  const secondAttempts: string[] = [];
  const secondRun = await executeWithKeyFailover({
    envApiKey: 'AIzaSyPrimaryKey1111',
    backupApiKeys: [
      { id: 'b1', label: 'Gmail #2', key: 'AIzaSyBackupKey2222' },
    ],
    cooldownStore,
    now: () => clock + 10_000,
    runWithKey: async (apiKey) => {
      secondAttempts.push(apiKey);
      return 'done';
    },
  });

  assert.deepEqual(secondAttempts, ['AIzaSyBackupKey2222']);
  assert.equal(secondRun.keyUsed.label, 'Gmail #2');
  assert.equal(secondRun.keyUsed.attemptedCount, 1);

  // After 60s cooldown expires, primary is tried first again
  const thirdAttempts: string[] = [];
  await executeWithKeyFailover({
    envApiKey: 'AIzaSyPrimaryKey1111',
    backupApiKeys: [{ id: 'b1', label: 'Gmail #2', key: 'AIzaSyBackupKey2222' }],
    cooldownStore,
    now: () => clock + 61_000,
    runWithKey: async (apiKey) => {
      thirdAttempts.push(apiKey);
      return 'done';
    },
  });
  assert.deepEqual(thirdAttempts, ['AIzaSyPrimaryKey1111']);
});

test('executeWithKeyFailover continues past 401/403 invalid key errors to working backup key', async () => {
  const cooldownStore = new KeyCooldownStore(60_000);
  const result = await executeWithKeyFailover({
    envApiKey: 'AIzaSyBadPrimaryKey0001',
    backupApiKeys: [
      { id: 'b1', label: 'Invalid Backup', key: 'AIzaSyInvalidBackup0002' },
      { id: 'b2', label: 'Working Key', key: 'AQ.WorkingKey9999' },
    ],
    cooldownStore,
    runWithKey: async (apiKey) => {
      if (apiKey.includes('BadPrimary')) {
        const err = new Error('API_KEY_INVALID') as Error & { status: number };
        err.status = 403;
        throw err;
      }
      if (apiKey.includes('InvalidBackup')) {
        const err = new Error('Unauthorized') as Error & { status: number };
        err.status = 401;
        throw err;
      }
      return 'success';
    },
  });

  assert.equal(result.data, 'success');
  assert.equal(result.keyUsed.label, 'Working Key');
  assert.equal(result.keyUsed.masked, '•••9999');
  assert.equal(result.keyUsed.attemptedCount, 3);
  assert.equal(result.failures.length, 2);
  assert.equal(result.failures[0].code, 'auth');
  assert.equal(result.failures[1].code, 'auth');
});

test('executeWithKeyFailover throws AllKeysExhaustedError only when every key fails and never leaks raw keys', async () => {
  const cooldownStore = new KeyCooldownStore(60_000);

  await assert.rejects(
    async () => {
      await executeWithKeyFailover({
        envApiKey: 'AIzaSySecretPrimary1234',
        backupApiKeys: [
          { id: 'b1', label: 'Backup Key #1', key: 'AIzaSySecretBackup5678' },
          { id: 'b2', label: 'Backup Key #2', key: 'AQ.SecretBackup9012' },
        ],
        cooldownStore,
        runWithKey: async () => {
          const err = new Error('RESOURCE_EXHAUSTED quota exceeded') as Error & { status: number };
          err.status = 429;
          throw err;
        },
      });
    },
    (err: unknown) => {
      assert.ok(err instanceof AllKeysExhaustedError);
      assert.equal(err.statusCode, 429);
      assert.equal(err.failures.length, 3);
      assert.match(err.message, /All 3 Gemini API keys failed/);
      assert.match(err.message, /Quota \(429\): Server \.env Key, Backup Key #1, Backup Key #2/);
      // Must NEVER leak raw secrets
      assert.equal(err.message.includes('AIzaSySecretPrimary1234'), false);
      assert.equal(err.message.includes('AIzaSySecretBackup5678'), false);
      assert.equal(err.message.includes('AQ.SecretBackup9012'), false);
      return true;
    }
  );
});

test('executeWithKeyFailover still attempts all keys in order as final pass even if all are in cooldown', async () => {
  const cooldownStore = new KeyCooldownStore(60_000);
  const now = 5_000_000;
  cooldownStore.markCooldown(hashApiKey('AIzaSyKeyA1111'), now);
  cooldownStore.markCooldown(hashApiKey('AIzaSyKeyB2222'), now);

  const tried: string[] = [];
  const res = await executeWithKeyFailover({
    envApiKey: 'AIzaSyKeyA1111',
    backupApiKeys: [{ id: 'b1', label: 'Backup B', key: 'AIzaSyKeyB2222' }],
    cooldownStore,
    now: () => now + 5_000,
    runWithKey: async (apiKey) => {
      tried.push(apiKey);
      if (apiKey === 'AIzaSyKeyA1111') {
        const err = new Error('429 rate limit') as Error & { status: number };
        err.status = 429;
        throw err;
      }
      return 'recovered';
    },
  });

  assert.deepEqual(tried, ['AIzaSyKeyA1111', 'AIzaSyKeyB2222']);
  assert.equal(res.data, 'recovered');
});

test('frontend backup key helpers mask keys, parse multi-line paste, filter enabled, and reorder', () => {
  assert.equal(maskApiKeySuffix('AIzaSyTestKey123459Q'), '•••459Q');
  assert.equal(maskBackupKeyForDisplay('AIzaSyTestKey123459Q'), 'AIza••••459Q');
  assert.equal(maskBackupKeyForDisplay('AQ.AbCdEfGhIjK59Q'), 'AQ.A••••K59Q');

  const parsed = parseMultiLineBackupKeys(
    'Gmail #2: AIzaSyKeyOne1111\nAQ.KeyTwo2222\nAIzaSyKeyOne1111',
    []
  );
  assert.equal(parsed.added.length, 2);
  assert.equal(parsed.skippedDuplicates, 1);
  assert.equal(parsed.added[0].label, 'Gmail #2');
  assert.equal(parsed.added[1].label, 'Backup Key #2');

  const reordered = reorderBackupApiKeys(parsed.added, 1, 'up');
  assert.equal(reordered[0].key, 'AQ.KeyTwo2222');

  reordered[0].enabled = false;
  const payloads = toEnabledBackupPayloads(reordered);
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].key, 'AIzaSyKeyOne1111');

  const quotaClass = classifyGeminiKeyError({ status: 429, message: 'RESOURCE_EXHAUSTED' });
  assert.equal(quotaClass.triggerCooldown, true);
  assert.equal(quotaClass.shouldFailover, true);
});

test('classifyGeminiKeyError preserves sanitized Google error details, redacts secrets, and groups failure breakdown', () => {
  const sdk404 = classifyGeminiKeyError({
    status: 404,
    message:
      '{"error":{"code":404,"message":"models/gemini-3.5-flash is not found for API version v1beta using key=AIzaSyLeakyKey9999999999","status":"NOT_FOUND"}}',
  });
  assert.equal(sdk404.code, 'not_found');
  assert.match(sdk404.reason, /^Model Not Found \(404\): models\/gemini-3\.5-flash is not found/);
  assert.equal(sdk404.reason.includes('AIzaSyLeakyKey9999999999'), false);

  const auth403 = classifyGeminiKeyError({
    status: 403,
    message: 'API_KEY_INVALID: API key AIzaSySecret1234567890 is not valid.',
  });
  assert.equal(auth403.code, 'auth');
  assert.match(auth403.reason, /^Invalid\/Unauthorized \(403\):/);
  assert.equal(auth403.reason.includes('AIzaSySecret1234567890'), false);

  const transient503 = classifyGeminiKeyError({
    status: 503,
    message: 'The model is currently overloaded. Please try again later.',
  });
  assert.equal(transient503.code, 'transient');
  assert.match(transient503.reason, /^Upstream Error \(503\): The model is currently overloaded/);

  // Long detail truncated cleanly
  const longDetail = extractReadableGoogleErrorDetail('x'.repeat(240), 160);
  assert.equal(longDetail.length, 160);
  assert.ok(longDetail.endsWith('…'));

  // Grouped breakdown clearly distinguishes quota vs 404 vs auth vs transient
  const summary = buildAllKeysFailureSummary([
    { id: 'env-primary', label: 'Server .env Key', masked: '•••0001', code: 'quota', reason: 'Quota / Rate Limit (429)' },
    { id: 'b1', label: 'Backup 1', masked: '•••0002', code: 'not_found', reason: 'Model Not Found (404): models/gemini-3.5-flash is not found' },
    { id: 'b2', label: 'Backup 2', masked: '•••0003', code: 'not_found', reason: 'Model Not Found (404): models/gemini-3.5-flash is not found' },
    { id: 'b3', label: 'Backup 3', masked: '•••0004', code: 'transient', reason: 'Upstream Error (503): overloaded' },
  ]);
  assert.match(
    summary,
    /All 4 Gemini API keys failed — Quota \(429\): Server \.env Key \| Model Not Found \(404\): Backup 1, Backup 2 \| Upstream Error \(5xx\): Backup 3/
  );

  // Status badge mapping covers every failure code (no more stuck on "Ready")
  assert.equal(mapFailureCodeToSessionStatus('quota'), 'Quota Hit');
  assert.equal(mapFailureCodeToSessionStatus('auth'), 'Invalid Key');
  assert.equal(mapFailureCodeToSessionStatus('not_found'), 'Model 404');
  assert.equal(mapFailureCodeToSessionStatus('transient'), 'Error');
  assert.equal(mapFailureCodeToSessionStatus('unknown'), 'Error');
});

test('executeWithKeyFailover rethrows manual AbortError / 499 cancellation immediately without failing over to backup keys', async () => {
  const store = new KeyCooldownStore(60_000);
  const tried: string[] = [];

  await assert.rejects(
    async () => {
      await executeWithKeyFailover({
        envApiKey: 'AIzaSyPrimaryKey1111',
        backupApiKeys: ['AIzaSyBackupKey2222'],
        cooldownStore: store,
        runWithKey: async (key) => {
          tried.push(key);
          const err = new Error('Cancelled by user') as Error & { statusCode?: number };
          err.name = 'JobAnalysisCancelledError';
          err.statusCode = 499;
          throw err;
        },
      });
    },
    (err: unknown) => err instanceof Error && err.name === 'JobAnalysisCancelledError'
  );

  assert.deepEqual(tried, ['AIzaSyPrimaryKey1111']);
});

test('StreamStallError classifies as transient failover+cooldown and automatically fails over from stalled primary key to Backup Key #1', async () => {
  const { StreamStallError, openAndConsumeAnalysisStream } = await import('./geminiService.ts');

  const classified = classifyGeminiKeyError(new StreamStallError(90_000));
  assert.deepEqual(classified, {
    code: 'transient',
    reason: 'Stream stalled (no chunks for 90s) — failing over to next API key',
    shouldFailover: true,
    triggerCooldown: true,
    httpStatus: 504,
  });

  const store = new KeyCooldownStore(60_000);
  const attempts: Array<{ keyLabel: string; isFailover: boolean; attemptIndex: number }> = [];

  const result = await executeWithKeyFailover({
    envApiKey: 'AIzaSyStalledPrimary1234',
    backupApiKeys: [{ id: 'bk-1', label: 'Backup #1', key: 'AIzaSyHealthyBackupABCD' }],
    cooldownStore: store,
    onAttemptKey: ({ keyLabel, isFailover, attemptIndex }) => {
      attempts.push({ keyLabel, isFailover, attemptIndex });
    },
    runWithKey: async (apiKey) => {
      if (apiKey === 'AIzaSyStalledPrimary1234') {
        // Frozen TCP stream emitting 0 chunks past stallTimeoutMs -> throws StreamStallError
        return await openAndConsumeAnalysisStream(
          () => new Promise<never>(() => {}),
          { stallTimeoutMs: 35 }
        );
      }

      // Backup Key #1 streams cleanly and succeeds
      async function* healthyBackupStream() {
        yield {
          candidates: [{ content: { parts: [{ text: 'Thinking on backup...', thought: true }] } }],
        };
        yield {
          candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
        };
      }
      return await openAndConsumeAnalysisStream(async () => healthyBackupStream(), {
        stallTimeoutMs: 100,
      });
    },
  });

  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].keyLabel, 'Server .env (•••1234)');
  assert.equal(attempts[0].isFailover, false);
  assert.equal(attempts[1].keyLabel, 'Backup #1 (•••ABCD)');
  assert.equal(attempts[1].isFailover, true);
  assert.equal(result.keyUsed.id, 'bk-1');
  assert.equal(result.keyUsed.failedOver, true);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].code, 'transient');
  assert.match(result.failures[0].reason, /stream stalled/i);
  assert.deepEqual(JSON.parse(result.data.fullText), { ok: true });
});
