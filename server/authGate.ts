import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const SESSION_COOKIE_NAME = 'upwork_fit_session';
export const SESSION_MAX_AGE_SECONDS = 14 * 24 * 60 * 60; // 14 days
const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SECONDS * 1000;

export interface AuthGateConfig {
  accessPassword: string;
  sessionSecret: string;
  authRequired: boolean;
  isProduction: boolean;
}

interface SessionPayload {
  v: 1;
  iat: number;
  exp: number;
}

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

export function resolveAuthGateConfig(
  env: Record<string, string | undefined> = process.env
): AuthGateConfig {
  const accessPassword = (env.APP_ACCESS_PASSWORD || '').trim();
  const configuredSecret = (env.APP_SESSION_SECRET || '').trim();
  const sessionSecret = configuredSecret || EPHEMERAL_SESSION_SECRET;
  return {
    accessPassword,
    sessionSecret,
    authRequired: accessPassword.length > 0,
    isProduction: env.NODE_ENV === 'production',
  };
}

/**
 * Constant-time passcode verification via fixed-length SHA-256 digests + crypto.timingSafeEqual.
 * Prevents both timing side-channels and password-length leakage.
 */
export function verifyPasscodeTimingSafe(candidate: string, expected: string): boolean {
  if (!expected || typeof candidate !== 'string') return false;
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}

/**
 * Derives a signing key bound to both APP_SESSION_SECRET and APP_ACCESS_PASSWORD so rotating
 * the passcode immediately invalidates any previously issued session cookies.
 */
function deriveSigningKey(config: AuthGateConfig): Buffer {
  return crypto
    .createHmac('sha256', config.sessionSecret)
    .update(`upwork-fit-session:${config.accessPassword}`, 'utf8')
    .digest();
}

export function createSessionToken(config: AuthGateConfig, nowMs = Date.now()): string {
  const payload: SessionPayload = {
    v: 1,
    iat: nowMs,
    exp: nowMs + SESSION_MAX_AGE_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', deriveSigningKey(config))
    .update(encodedPayload, 'utf8')
    .digest('base64url');
  return `${encodedPayload}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined,
  config: AuthGateConfig,
  nowMs = Date.now()
): boolean {
  if (!config.authRequired) return true;
  if (!token || typeof token !== 'string') return false;

  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === token.length - 1 || token.indexOf('.', dotIdx + 1) !== -1) {
    return false;
  }

  const encodedPayload = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);

  const expectedSig = crypto
    .createHmac('sha256', deriveSigningKey(config))
    .update(encodedPayload, 'utf8')
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as Partial<SessionPayload>;
    if (
      parsed.v !== 1 ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.iat !== 'number' ||
      !Number.isFinite(parsed.exp)
    ) {
      return false;
    }
    return nowMs < parsed.exp;
  } catch {
    return false;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(rawVal);
    } catch {
      result[name] = rawVal;
    }
  }
  return result;
}

export function isRequestSecure(req: Request, config: AuthGateConfig): boolean {
  if (config.isProduction || req.secure) return true;
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

export function buildSessionCookieHeader(
  token: string,
  options: { secure: boolean; maxAge?: number }
): string {
  const maxAge = options.maxAge ?? SESSION_MAX_AGE_SECONDS;
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function isRequestAuthenticated(
  req: Request,
  config: AuthGateConfig = resolveAuthGateConfig()
): boolean {
  if (!config.authRequired) return true;
  const cookies = parseCookies(req.headers.cookie);
  return verifySessionToken(cookies[SESSION_COOKIE_NAME], config);
}

/**
 * Checks Origin header on mutating cookie-authenticated requests to mitigate cross-site CSRF.
 */
function hasMismatchedOrigin(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  const origin = req.headers.origin;
  if (!origin || typeof origin !== 'string') return false;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  if (!host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host.toLowerCase() !== host.toLowerCase();
  } catch {
    return true;
  }
}

export function createApiAuthMiddleware(
  getConfig: () => AuthGateConfig = () => resolveAuthGateConfig()
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const config = getConfig();
    if (!config.authRequired) {
      next();
      return;
    }

    if (!isRequestAuthenticated(req, config)) {
      res.status(401).json({
        error: 'Authentication required. Enter your workspace passcode to continue.',
        authRequired: true,
      });
      return;
    }

    if (hasMismatchedOrigin(req)) {
      res.status(403).json({
        error: 'Cross-origin request rejected.',
      });
      return;
    }

    next();
  };
}
