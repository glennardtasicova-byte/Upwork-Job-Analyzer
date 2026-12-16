import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  resolveAuthGateConfig,
  verifyPasscodeTimingSafe,
  verifySessionToken,
} from './authGate.ts';
import { createApiApp } from '../server.ts';

async function startTestServer(env: NodeJS.ProcessEnv) {
  const app = createApiApp({
    getAuthConfig: () => resolveAuthGateConfig(env),
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

test('verifyPasscodeTimingSafe and signed session tokens validate strictly and invalidate on password change', () => {
  assert.equal(verifyPasscodeTimingSafe('s3cr3t-pass', 's3cr3t-pass'), true);
  assert.equal(verifyPasscodeTimingSafe('wrong', 's3cr3t-pass'), false);
  assert.equal(verifyPasscodeTimingSafe('', 's3cr3t-pass'), false);

  const cfg = resolveAuthGateConfig({
    APP_ACCESS_PASSWORD: 'my-strong-password',
    APP_SESSION_SECRET: 'custom-hmac-secret',
  });
  assert.equal(cfg.authRequired, true);

  const token = createSessionToken(cfg, 1_700_000_000_000);
  assert.equal(verifySessionToken(token, cfg, 1_700_000_100_000), true);
  // Expired after 14 days
  assert.equal(verifySessionToken(token, cfg, 1_700_000_000_000 + 15 * 24 * 3600 * 1000), false);
  // Tampered token fails
  assert.equal(verifySessionToken(`${token}x`, cfg, 1_700_000_100_000), false);
  // Changing password invalidates existing tokens
  const rotatedCfg = resolveAuthGateConfig({
    APP_ACCESS_PASSWORD: 'new-strong-password',
    APP_SESSION_SECRET: 'custom-hmac-secret',
  });
  assert.equal(verifySessionToken(token, rotatedCfg, 1_700_000_100_000), false);
});

test('server auth gate blocks all protected /api/* routes when APP_ACCESS_PASSWORD is set and unlocks via signed HttpOnly cookie', async () => {
  const srv = await startTestServer({
    APP_ACCESS_PASSWORD: 'test-workspace-passcode',
    APP_SESSION_SECRET: 'test-session-secret',
  });

  try {
    // 1. /api/health stays non-secret and hides envKeyMasked while unauthenticated
    const healthUnauth = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthUnauth.status, 200);
    const healthUnauthBody = (await healthUnauth.json()) as Record<string, unknown>;
    assert.equal(healthUnauthBody.ok, true);
    assert.equal(healthUnauthBody.authRequired, true);
    assert.equal(healthUnauthBody.authenticated, false);
    assert.ok(healthUnauthBody.modelConfig);
    assert.equal('envKeyMasked' in healthUnauthBody, false);

    // 2. /api/auth/status reports locked state
    const statusUnauth = await fetch(`${srv.baseUrl}/api/auth/status`);
    assert.equal(statusUnauth.status, 200);
    assert.deepEqual(await statusUnauth.json(), {
      authRequired: true,
      authenticated: false,
    });

    // 3. ALL protected /api/* endpoints reject unauthenticated requests with 401
    const protectedChecks: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/config' },
      { method: 'POST', path: '/api/analyze-job', body: {} },
      { method: 'POST', path: '/api/rank-jobs', body: {} },
      { method: 'POST', path: '/api/test-backup-key', body: {} },
      { method: 'GET', path: '/api/glennbot-jobs' },
      { method: 'POST', path: '/api/glennbot-jobs/sync', body: {} },
    ];
    for (const check of protectedChecks) {
      const res = await fetch(`${srv.baseUrl}${check.path}`, {
        method: check.method,
        headers: check.body ? { 'Content-Type': 'application/json' } : undefined,
        body: check.body ? JSON.stringify(check.body) : undefined,
      });
      assert.equal(res.status, 401, `Expected 401 for ${check.method} ${check.path}`);
    }

    // 4. Wrong passcode rejected with 401
    const badLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    assert.equal(badLogin.status, 401);

    // 5. Correct passcode succeeds and sets HttpOnly SameSite=Lax cookie with 14-day Max-Age
    const goodLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-workspace-passcode' }),
    });
    assert.equal(goodLogin.status, 200);
    const setCookie = goodLogin.headers.get('set-cookie') || '';
    assert.match(setCookie, new RegExp(`^${SESSION_COOKIE_NAME}=`));
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Max-Age=1209600/i);

    const cookiePair = setCookie.split(';')[0];

    // 6. Authenticated requests now pass /api/config and /api/health
    const configAuthed = await fetch(`${srv.baseUrl}/api/config`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(configAuthed.status, 200);
    const configBody = (await configAuthed.json()) as Record<string, unknown>;
    assert.ok(configBody.analysisModel);

    const healthAuthed = await fetch(`${srv.baseUrl}/api/health`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(healthAuthed.status, 200);
    const healthAuthedBody = (await healthAuthed.json()) as Record<string, unknown>;
    assert.equal(healthAuthedBody.authenticated, true);

    // 7. Logout clears session cookie
    const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair },
    });
    assert.equal(logoutRes.status, 200);
    const clearedCookie = logoutRes.headers.get('set-cookie') || '';
    assert.match(clearedCookie, /Max-Age=0/i);
  } finally {
    await srv.close();
  }
});

test('server allows direct local access cleanly when APP_ACCESS_PASSWORD is unset', async () => {
  const srv = await startTestServer({ APP_ACCESS_PASSWORD: '' });
  try {
    const statusRes = await fetch(`${srv.baseUrl}/api/auth/status`);
    assert.equal(statusRes.status, 200);
    assert.deepEqual(await statusRes.json(), {
      authRequired: false,
      authenticated: true,
    });

    const configRes = await fetch(`${srv.baseUrl}/api/config`);
    assert.equal(configRes.status, 200);
  } finally {
    await srv.close();
  }
});
