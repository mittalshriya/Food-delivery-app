/**
 * Eval runner: `npm run evals`.
 * Plays every sample intent (data/intents.json) and every extra case (evals/extra-cases.json) against a
 * running server like a real user: a fresh user from /api/eval/token, then /api/chat turn by turn.
 * Options: --only 1,5,X03   --concurrency 2   --repeat 1   --out evals/results   --base URL (or EVAL_BASE_URL)
 * --rpm N keeps model calls under N a minute (Gemini's free tier allows 15). It runs one case at a time and leaves
 * the waiting out of the latency figures. Cases lost to provider errors are played again, up to twice; failures never are.
 * Without a base URL it starts its own in-memory server, which needs GEMINI_API_KEY (from the environment or .env).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfig } from '../src/config.js';
import { paceModel, type Pace } from './pacing.js';
import { renderSummary } from './report.js';
import { loadDataset, scoreCase, type ChatEv, type Dataset, type EvalCase, type Observed, type Score, type TurnObs } from './score.js';

export interface RunOptions {
  base: string;
  cases: EvalCase[];
  concurrency: number;
  repeat: number;
  sleep?: (ms: number) => Promise<void>;
  /** Milliseconds spent waiting for the provider so far. */
  pausedMs?: () => number;
  /** True once there is no point in going on, for example when the daily quota is used up. */
  halted?: () => boolean;
  /** Extra rounds for cases that hit infrastructure errors. */
  infraRetries?: number;
  log?: (s: string) => void;
}

const sleepDefault = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function parseArgs(argv: string[]): { only: string[] | null; concurrency: number; repeat: number; out: string | null; base: string | null; rpm: number | null } {
  const get = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
  const only = get('--only');
  const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isInteger(n) && n >= 1 ? n : d; };
  return {
    only: only ? only.split(',').map((s) => s.trim()).filter(Boolean) : null,
    concurrency: num(get('--concurrency'), 2),
    repeat: num(get('--repeat'), 1),
    out: get('--out') ?? null,
    base: get('--base') ?? null,
    rpm: get('--rpm') ? num(get('--rpm'), 14) : null,
  };
}

export function loadCases(root = new URL('../', import.meta.url)): EvalCase[] {
  const intents = JSON.parse(readFileSync(new URL('data/intents.json', root), 'utf8')) as any[];
  const extra = JSON.parse(readFileSync(new URL('evals/extra-cases.json', root), 'utf8')) as any[];
  return [
    ...intents.map((i): EvalCase => ({ id: String(i.id), kind: 'sample', profile: { allergens: [], ...i.profile }, turns: [i.text], expect: i.expect })),
    ...extra.map((x): EvalCase => ({ id: String(x.id), kind: 'extra', group: x.group, profile: { allergens: [], ...x.profile }, turns: x.turns, expect: x.expect })),
  ];
}

export function selectCases(all: EvalCase[], only: string[] | null): EvalCase[] {
  if (!only) return all;
  const want = new Set(only.map((s) => s.toUpperCase()));
  return all.filter((c) => want.has(c.id.toUpperCase()));
}

async function http(base: string, path: string, init: RequestInit, sleep: (ms: number) => Promise<void>): Promise<Response> {
  let wait = 1500;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${base}${path}`, init);
    if (res.status !== 429 || attempt >= 5) return res;
    const retry = Number(res.headers.get('retry-after'));
    await res.arrayBuffer();
    await sleep(Number.isFinite(retry) && retry > 0 ? retry * 1000 : wait);
    wait = Math.min(wait * 2, 20_000);
  }
}

async function playTurn(base: string, token: string, message: string, conversationId: string | undefined, sleep: (ms: number) => Promise<void>, pausedMs: () => number): Promise<{ turn: TurnObs; conversationId: string | undefined }> {
  const t0 = Date.now();
  const p0 = pausedMs();
  const turn: TurnObs = { user: message, events: [], reply: '', latency_ms: 0, status: 0 };
  try {
    const res = await http(base, '/api/chat', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ message, ...(conversationId ? { conversation_id: conversationId } : {}) }),
    }, sleep);
    turn.status = res.status;
    if (!res.headers.get('content-type')?.includes('text/event-stream')) {
      const body = await res.json().catch(() => ({})) as any;
      turn.infra = `HTTP ${res.status} ${body?.error?.code ?? ''} ${body?.error?.message ?? ''}`.trim();
    } else {
      const text = await res.text();
      for (const block of text.split('\n\n')) {
        if (!block.startsWith('data: ')) continue;
        const e = JSON.parse(block.slice(6)) as ChatEv;
        if (e.type === 'text') turn.reply += e.delta;
        else turn.events.push(e);
        if (e.type === 'start') conversationId = e.conversation_id;
        if (e.type === 'error') turn.infra = `agent error ${e.code}: ${e.message}`;
      }
      if (!turn.infra && !turn.events.some((e) => e.type === 'done')) turn.infra = 'stream ended without a done event';
    }
  } catch (e) {
    turn.infra = `network error: ${e instanceof Error ? e.message : 'unknown'}`;
  }
  turn.latency_ms = Math.max(0, Date.now() - t0 - (pausedMs() - p0));
  return { turn, conversationId };
}

export interface CaseRun { score: Score; observed: Observed; case: EvalCase; run: number }

export async function runCase(base: string, c: EvalCase, data: Dataset, sleep = sleepDefault, pausedMs: () => number = () => 0): Promise<{ score: Score; observed: Observed }> {
  const profile = { ...c.profile };
  const observed: Observed = { profile, profileAddress: '', turns: [], cart: null, orders: [] };
  const tokenRes = await http(base, '/api/eval/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(profile) }, sleep).catch(() => null);
  if (!tokenRes || !tokenRes.ok) {
    observed.turns.push({ user: '', events: [], reply: '', latency_ms: 0, status: tokenRes?.status ?? 0, infra: `could not create the eval user (HTTP ${tokenRes?.status ?? 'network'})` });
    return { score: scoreCase(c, observed, data), observed };
  }
  const { token } = (await tokenRes.json()) as { token: string };
  let conv: string | undefined;
  for (const message of c.turns) {
    const r = await playTurn(base, token, message, conv, sleep, pausedMs);
    conv = r.conversationId;
    observed.turns.push(r.turn);
    if (r.turn.infra) break;
  }
  const auth = { authorization: `Bearer ${token}` };
  try {
    const [cart, orders, me] = await Promise.all([
      fetch(`${base}/api/cart`, { headers: auth }).then((r) => r.json()),
      fetch(`${base}/api/orders`, { headers: auth }).then((r) => r.json()),
      fetch(`${base}/api/me`, { headers: auth }).then((r) => r.json()),
    ]) as any[];
    observed.cart = cart;
    observed.orders = orders.orders ?? [];
    observed.profileAddress = me.profile?.address ?? '';
  } catch (e) {
    const last = observed.turns[observed.turns.length - 1];
    if (last && !last.infra) last.infra = `could not read stored state: ${e instanceof Error ? e.message : 'unknown'}`;
  }
  return { score: scoreCase(c, observed, data), observed };
}

export async function runEvals(opts: RunOptions): Promise<CaseRun[]> {
  const data = loadDataset();
  const jobs: { c: EvalCase; run: number }[] = [];
  for (let run = 1; run <= opts.repeat; run++) for (const c of opts.cases) jobs.push({ c, run });
  const out: CaseRun[] = new Array(jobs.length);
  let next = 0;
  const log = opts.log ?? (() => undefined);
  let queue = jobs.map((_, i) => i);
  const worker = async () => {
    for (;;) {
      const i = queue[next++];
      if (i === undefined || (opts.halted?.() && out[i])) return;
      const { c, run } = jobs[i]!;
      const r = await runCase(opts.base, c, data, opts.sleep, opts.pausedMs);
      out[i] = { ...r, case: c, run };
      log(`${r.score.infra ? 'INFRA' : r.score.success ? 'pass ' : 'FAIL '} ${c.kind} ${c.id}${opts.repeat > 1 ? ` #${run}` : ''}${r.score.infra ? ` ${r.score.infra}` : ''}`);
    }
  };
  for (let round = 0; ; round++) {
    await Promise.all(Array.from({ length: Math.max(1, opts.concurrency) }, worker));
    // Only provider or network errors are played again. A scored failure always stands.
    queue = out.flatMap((r, i) => (r.score.infra && !r.score.infra.includes('AGENT_NOT_CONFIGURED') ? [i] : []));
    next = 0;
    if (!queue.length || round >= (opts.infraRetries ?? 0) || opts.halted?.()) break;
    log(`Playing ${queue.length} case(s) again after infrastructure errors`);
  }
  return out;
}

export function writeResults(results: CaseRun[], meta: { model: string; date: string; runs: number; base: string }, dir: string) {
  mkdirSync(dir, { recursive: true });
  const scores = results.map((r) => r.score);
  writeFileSync(join(dir, 'summary.md'), renderSummary(scores, meta));
  const transcripts = results.map((r) => ({
    id: r.case.id, kind: r.case.kind, group: r.case.group ?? null, run: r.run, profile: r.case.profile, expect: r.case.expect,
    score: r.score,
    turns: r.observed.turns.map((t) => ({ user: t.user, reply: t.reply, status: t.status, latency_ms: t.latency_ms, infra: t.infra ?? null, events: t.events })),
    final: { cart: r.observed.cart, orders: r.observed.orders },
  }));
  writeFileSync(join(dir, 'latest.json'), JSON.stringify({ meta, results: transcripts }, null, 2));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (existsSync('.env')) process.loadEnvFile('.env');
  const all = loadCases();
  const cases = selectCases(all, args.only);
  if (!cases.length) { console.error(`No case matches --only ${args.only?.join(',')}.`); process.exit(2); }
  const baseEnv = args.base ?? process.env.EVAL_BASE_URL ?? null;
  let base = baseEnv;
  let model = process.env.EVAL_MODEL ?? process.env.GEMINI_MODEL ?? 'unknown (remote server)';
  let stop: (() => Promise<void>) | null = null;
  let pace: Pace | null = null;

  if (!base) {
    if (!process.env.GEMINI_API_KEY) {
      console.error('GEMINI_API_KEY is not set, so the evals cannot start their own server.\nPut the key in .env (see .env.example), or point at a running server with EVAL_BASE_URL.');
      process.exit(2);
    }
    const { createApp } = await import('../src/app.js');
    if (args.rpm) {
      const { createGoogleGenerativeAI } = await import('@ai-sdk/google');
      pace = paceModel(createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY })(loadConfig().geminiModel), args.rpm);
    }
    const built = await createApp({ ...(pace ? { model: pace.model } : {}), config: { databaseUrl: 'memory://', chatPerUserPerMin: 1000, chatDailyLimit: 1_000_000, rateLimit: { enabled: false, windowMs: 60_000, authMax: 1000, evalMax: 100_000 } } });
    const server = built.app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    model = built.ctx.config.geminiModel;
    stop = async () => { server.closeAllConnections(); server.close(); await built.close(); };
  } else {
    // a remote server without a model key would answer 503 to everything: say so once, clearly
    const probe = await fetch(`${base}/healthz`).catch(() => null);
    if (!probe?.ok) { console.error(`Cannot reach ${base}/healthz.`); process.exit(2); }
  }

  const concurrency = pace ? 1 : args.concurrency; // one at a time, so waiting can be charged to the right turn
  console.log(`Running ${cases.length} case(s) x ${args.repeat} against ${base} (concurrency ${concurrency}${pace ? `, at most ${args.rpm} model calls a minute` : ''})`);
  const results = await runEvals({ base, cases, concurrency, repeat: args.repeat, infraRetries: 2, ...(pace ? { pausedMs: pace.pausedMs, halted: pace.dailyLimitHit } : {}), log: (s) => console.log(s) });
  const unconfigured = results.length > 0 && results.every((r) => r.score.infra?.includes('AGENT_NOT_CONFIGURED'));
  if (unconfigured) {
    console.error('The server answered AGENT_NOT_CONFIGURED: it has no model key. Nothing was scored.');
    if (stop) await stop();
    process.exit(2);
  }
  if (pace?.dailyLimitHit()) {
    // Never replace good results with a run that could not reach the model.
    console.error("Today's free model quota is used up, so this run is incomplete. Nothing was written. Try again after it resets.");
    if (stop) await stop();
    process.exit(3);
  }
  const dir = args.out ?? fileURLToPath(new URL('./results', import.meta.url));
  writeResults(results, { model, date: new Date().toISOString(), runs: args.repeat, base: baseEnv ? base : 'in-process (memory database)' }, dir);
  if (stop) await stop();
  const bad = results.filter((r) => !r.score.infra && !r.score.success).length;
  const infra = results.filter((r) => r.score.infra).length;
  console.log(`Done. ${results.length - bad - infra} passed, ${bad} failed, ${infra} infrastructure errors. Wrote ${dir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
