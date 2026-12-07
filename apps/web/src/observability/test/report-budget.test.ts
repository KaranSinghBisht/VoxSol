import { describe, expect, it } from 'vitest';
import { createReportBudget } from '../server/report-budget';

function from(address?: string): Request {
  const headers: Record<string, string> =
    address === undefined ? {} : { 'x-vercel-forwarded-for': address };
  return new Request('https://voxsol.app/api/monitoring/events', { method: 'POST', headers });
}

/** Spends `count` requests and says how many were allowed. */
function spend(
  budget: ReturnType<typeof createReportBudget>,
  request: () => Request,
  count: number,
) {
  let allowed = 0;
  for (let index = 0; index < count; index += 1) if (budget(request()).ok) allowed += 1;
  return allowed;
}

describe('createReportBudget', () => {
  it('lets one client send 10 at once, then 6 a minute', () => {
    let now = 0;
    const budget = createReportBudget(() => now);
    expect(spend(budget, () => from('203.0.113.9'), 12)).toBe(10);
    expect(budget(from('203.0.113.9'))).toEqual({ ok: false, retryAfterSeconds: 10 });
    now += 60_000;
    expect(spend(budget, () => from('203.0.113.9'), 10)).toBe(6);
  });

  it("keeps each client's budget apart, by the address Vercel sets", () => {
    const budget = createReportBudget(() => 0);
    expect(spend(budget, () => from('203.0.113.9'), 10)).toBe(10);
    expect(budget(from('198.51.100.7')).ok).toBe(true);
    // A client can't pick another bucket by adding addresses after its own.
    expect(budget(from('203.0.113.9, 198.51.100.7')).ok).toBe(false);
  });

  it('caps one server instance at 60 an hour, from everyone together', () => {
    let now = 0;
    const budget = createReportBudget(() => now);
    let client = 0;
    const next = () => from(`198.51.100.${String((client += 1) % 250)}`);
    expect(spend(budget, next, 100)).toBe(60);
    now += 60_000;
    expect(spend(budget, next, 10)).toBe(1);
  });

  it('puts requests without the header in one shared bucket', () => {
    const budget = createReportBudget(() => 0);
    expect(spend(budget, () => from(), 12)).toBe(10);
  });
});
