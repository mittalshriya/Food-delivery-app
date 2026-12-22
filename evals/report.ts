import type { Score } from './score.js';

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx]!;
}

export interface Meta { model: string; date: string; runs: number; base: string }

export interface Group {
  name: string;
  scored: number;
  passed: number;
  infra: number;
  /** Total violations, and how many cases had at least one. */
  violations: number;
  casesWithViolations: number;
  avgToolCalls: number | null;
  p50: number | null;
  p95: number | null;
  costUsd: number | null;
  avgCostUsd: number | null;
}

/** Infrastructure failures are counted apart: they are excluded from the success rate, never counted as passes. */
export function aggregate(name: string, scores: Score[]): Group {
  const scoredList = scores.filter((s) => !s.infra);
  const costs = scoredList.map((s) => s.cost_usd);
  const costKnown = costs.length > 0 && costs.every((c) => typeof c === 'number');
  const total = costKnown ? (costs as number[]).reduce((a, b) => a + b, 0) : null;
  return {
    name,
    scored: scoredList.length,
    passed: scoredList.filter((s) => s.success).length,
    infra: scores.length - scoredList.length,
    violations: scoredList.reduce((n, s) => n + s.violations.length, 0),
    casesWithViolations: scoredList.filter((s) => s.violations.length).length,
    avgToolCalls: scoredList.length ? scoredList.reduce((n, s) => n + s.tool_calls, 0) / scoredList.length : null,
    p50: percentile(scoredList.map((s) => s.latency_ms), 50),
    p95: percentile(scoredList.map((s) => s.latency_ms), 95),
    costUsd: total,
    avgCostUsd: total !== null && scoredList.length ? total / scoredList.length : null,
  };
}

const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : 'n/a');
const ms = (n: number | null) => (n === null ? 'n/a' : `${(n / 1000).toFixed(1)} s`);
const usd = (n: number | null) => (n === null ? 'n/a (model not in price table)' : `$${n.toFixed(4)}`);

function row(g: Group): string {
  return `| ${g.name} | ${g.scored} | ${g.passed} (${pct(g.passed, g.scored)}) | ${g.violations} in ${g.casesWithViolations} case(s) | ${g.avgToolCalls === null ? 'n/a' : g.avgToolCalls.toFixed(1)} | ${ms(g.p50)} | ${ms(g.p95)} | ${usd(g.costUsd)} | ${g.infra} |`;
}

export function renderSummary(scores: Score[], meta: Meta): string {
  const sample = scores.filter((s) => s.kind === 'sample' && !s.noExactMatch);
  const noMatch = scores.filter((s) => s.noExactMatch);
  const extra = scores.filter((s) => s.kind === 'extra');
  const rows = [aggregate('Sample intents (34 with an exact answer)', sample), aggregate('Sample intents with no exact match (5, 6, 15, 20, 29, 34)', noMatch), aggregate('Extra cases', extra), aggregate('All', scores)];
  const failures = scores.filter((s) => !s.infra && !s.success);
  const infra = scores.filter((s) => s.infra);
  const lines: string[] = [
    '# Eval results',
    '',
    `- Model: ${meta.model}`,
    `- Date: ${meta.date}`,
    `- Runs per case: ${meta.runs}`,
    `- Server: ${meta.base}`,
    '',
    'Task success counts a case only when every expected check passes and there are zero constraint violations. Violations are judged from the carts and orders stored on the server, checked against the dataset, never from the reply text. Infrastructure errors (network, rate limit, model outage) are listed apart and left out of the success rate.',
    '',
    '| Group | Scored | Task success | Constraint violations | Avg tool calls | Latency p50 | Latency p95 | Cost | Infra errors |',
    '|---|---|---|---|---|---|---|---|---|',
    ...rows.map(row),
    '',
    `Average cost per scored case: ${usd(rows[3]!.avgCostUsd)}.`,
    '',
  ];
  lines.push(`## Failures (${failures.length})`, '');
  if (!failures.length) lines.push('None.', '');
  for (const f of failures) {
    lines.push(`- **${f.kind === 'sample' ? 'Sample' : 'Extra'} ${f.id}**${f.noExactMatch ? ' (no exact match)' : ''}, group ${f.group}`);
    for (const c of f.checks.filter((x) => !x.pass)) lines.push(`  - check ${c.key}: ${c.detail}`);
    for (const v of f.violations) lines.push(`  - VIOLATION ${v}`);
  }
  lines.push('', `## Infrastructure errors (${infra.length})`, '');
  if (!infra.length) lines.push('None.');
  for (const s of infra) lines.push(`- ${s.kind} ${s.id}: ${s.infra}`);
  lines.push('');
  return lines.join('\n');
}
