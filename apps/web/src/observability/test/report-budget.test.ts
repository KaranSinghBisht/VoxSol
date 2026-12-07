import { describe, expect, it } from 'vitest';
import { createReportBudget, type ReportBudget } from '../server/report-budget';

function from(address?: string): Request {
  const headers: Record<string, string> =
    address === undefined ? {} : { 'x-vercel-forwarded-for': address };
  return new Request('https://voxsol.app/api/monitoring/events', { method: 'POST', headers });
}

/** Charges `count` requests to the sender side and says how many were allowed. */
function spend(budget: ReportBudget, request: () => Request, count: number): number {
  let allowed = 0;
  for (let index = 0; index < count; index += 1) if (budget.client(request()).ok) allowed += 1;
  return allowed;
}

describe('createReportBudget: per client', () => {
  it('lets one client send 10 at once, then 6 a minute', () => {
    let now = 0;
    const budget = createReportBudget(() => now);
    expect(spend(budget, () => from('203.0.113.9'), 12)).toBe(10);
    expect(budget.client(from('203.0.113.9'))).toEqual({ ok: false, retryAfterSeconds: 10 });
    now += 60_000;
    expect(spend(budget, () => from('203.0.113.9'), 10)).toBe(6);
  });

  it("keeps each client's budget apart, by the address Vercel sets", () => {
    const budget = createReportBudget(() => 0);
    expect(spend(budget, () => from('203.0.113.9'), 10)).toBe(10);
    expect(budget.client(from('198.51.100.7')).ok).toBe(true);
    // A client can't pick another bucket by adding addresses after its own.
    expect(budget.client(from('203.0.113.9, 198.51.100.7')).ok).toBe(false);
  });

  it('gives one IPv6 network one budget, however many of its addresses it uses', () => {
    const budget = createReportBudget(() => 0);
    let host = 0;
    const rotating = () => from(`2001:db8:1:2::${(host += 1).toString(16)}`);
    expect(spend(budget, rotating, 200)).toBe(10);
    expect(budget.client(from('2001:db8:1:3::1')).ok).toBe(true);
  });

  it('puts requests without the header in one shared bucket', () => {
    const budget = createReportBudget(() => 0);
    expect(spend(budget, () => from(), 12)).toBe(10);
  });
});

describe('createReportBudget: per instance', () => {
  it('forwards 60 an hour, from everyone together', () => {
    let now = 0;
    const budget = createReportBudget(() => now);
    let forwarded = 0;
    for (let index = 0; index < 100; index += 1) if (budget.forward().ok) forwarded += 1;
    expect(forwarded).toBe(60);
    now += 60_000;
    expect(budget.forward().ok).toBe(true);
    expect(budget.forward().ok).toBe(false);
  });

  it("isn't charged by the sender side", () => {
    const budget = createReportBudget(() => 0);
    let client = 0;
    spend(budget, () => from(`198.51.100.${String((client += 1) % 250)}`), 200);
    let forwarded = 0;
    for (let index = 0; index < 60; index += 1) if (budget.forward().ok) forwarded += 1;
    expect(forwarded).toBe(60);
  });
});
