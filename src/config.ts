import { fileURLToPath } from 'node:url';

export interface RateLimitConfig {
  enabled: boolean;
  windowMs: number;
  /** login and signup, per IP */
  authMax: number;
  /** POST /api/eval/token, per IP */
  evalMax: number;
}

export interface Config {
  port: number;
  /** undefined or 'memory://' means in-memory PGlite. */
  databaseUrl?: string | undefined;
  publicUrl?: string | undefined;
  production: boolean;
  allowedOrigins: string[];
  allowedHosts: string[];
  trustProxy: number | boolean;
  webDist: string;
  dataDir: string;
  simSpeed: number;
  /** Delay (ms at speed 1) before each transition: ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED. */
  stageMs: [number, number, number, number];
  /** How soon the simulator looks again after a database error. */
  simRetryMs: number;
  confirmationTtlMs: number;
  highValueThreshold: number;
  travelSpeedKmh: number;
  maxQuantity: number;
  defaultBudget: number;
  sessionTtlMs: number;
  personalTokenTtlMs: number;
  evalTokenTtlMs: number;
  rateLimit: RateLimitConfig;
  geminiApiKey?: string | undefined;
  /** Used while geminiModel is over its limit or overloaded. */
  geminiBackupModel?: string | undefined;
  geminiModel: string;
  /** Global cap on chat turns per UTC day. */
  chatDailyLimit: number;
  /** Chat turns per user per minute. */
  chatPerUserPerMin: number;
  agentMaxSteps: number;
  /** Injectable clock (epoch ms) so expiry and the simulator are testable without sleeping. */
  now?: (() => number) | undefined;
}

const DAY = 86_400_000;

function list(v: string | undefined): string[] {
  return (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function num(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): Config {
  const publicUrl = env.PUBLIC_URL?.trim() || env.RENDER_EXTERNAL_URL?.trim() || undefined;
  const trust = env.TRUST_PROXY;
  const base: Config = {
    port: num(env.PORT, 3000),
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    publicUrl,
    production: env.NODE_ENV === 'production',
    allowedOrigins: list(env.ALLOWED_ORIGINS),
    allowedHosts: list(env.ALLOWED_HOSTS),
    trustProxy: trust === 'true' ? true : num(trust, 0),
    webDist: fileURLToPath(new URL('../web/dist', import.meta.url)),
    dataDir: fileURLToPath(new URL('../data/', import.meta.url)),
    simSpeed: num(env.SIM_SPEED, 1),
    stageMs: [15_000, 30_000, 90_000, 120_000],
    simRetryMs: 5000,
    confirmationTtlMs: 10 * 60_000,
    highValueThreshold: 2000,
    travelSpeedKmh: 25,
    maxQuantity: 50,
    defaultBudget: 500,
    sessionTtlMs: 30 * DAY,
    personalTokenTtlMs: 90 * DAY,
    evalTokenTtlMs: 90 * DAY,
    geminiApiKey: env.GEMINI_API_KEY?.trim() || undefined,
    geminiModel: env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
    geminiBackupModel: env.GEMINI_BACKUP_MODEL?.trim() || undefined,
    chatDailyLimit: num(env.CHAT_DAILY_LIMIT, 500),
    chatPerUserPerMin: num(env.CHAT_USER_PER_MIN, 8),
    agentMaxSteps: 10,
    rateLimit: { enabled: true, windowMs: 60_000, authMax: 30, evalMax: 300 },
  };
  const merged = { ...base, ...overrides };
  merged.rateLimit = { ...base.rateLimit, ...(overrides.rateLimit ?? {}) };
  return merged;
}
