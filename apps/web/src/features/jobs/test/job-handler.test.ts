import { DbError } from '@voxsol/db';
import { describe, expect, it } from 'vitest';
import { failed, handleJobRequest, JobAlert, methodNotAllowed } from '../server/job-handler';
import { AUTHORIZED, deps, fakeJob, jobRequest, read, SECRET } from './job-helpers';

const DONE = {
  kind: 'done',
  summary: { expiredProposals: 2 },
  log: { expiredProposals: 2 },
} as const;

describe('handleJobRequest refuses', () => {
  it('a request without the header, or with a wrong one, before running anything', async () => {
    const { job, run } = fakeJob(DONE);
    for (const header of [undefined, 'Bearer wrong', `Bearer ${SECRET.slice(1)}`]) {
      const response = await handleJobRequest(jobRequest(header), job, deps());
      expect(await read(response)).toEqual([401, { error: 'unauthorized' }, 'no-store']);
      expect(response.headers.get('www-authenticate')).toBe('Bearer');
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('in the same words whether or not a secret is set, logging only which on the server', async () => {
    const { job, run } = fakeJob(DONE);
    const unset = deps({});
    const withUnset = await read(await handleJobRequest(jobRequest('Bearer x'), job, unset));
    const withSet = await read(await handleJobRequest(jobRequest('Bearer x'), job, deps()));
    expect(withUnset).toEqual(withSet);
    expect(unset.log.error).toHaveBeenCalledWith('jobs.cron_secret_unusable', { state: 'missing' });
    expect(run).not.toHaveBeenCalled();
  });

  it('every request while the secret is unset, even one that sends an empty bearer', async () => {
    const { job, run } = fakeJob(DONE);
    const response = await handleJobRequest(jobRequest('Bearer '), job, deps({ CRON_SECRET: '' }));
    expect(response.status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('handleJobRequest runs an authorized job', () => {
  it('and answers 200 with its fixed summary, logging the run at info level', async () => {
    const { job, run } = fakeJob(DONE);
    const d = deps();
    const response = await handleJobRequest(jobRequest(AUTHORIZED), job, d);
    expect(await read(response)).toEqual([
      200,
      { expiredProposals: 2, job: 'housekeeping', alert: false },
      'no-store',
    ]);
    expect(run).toHaveBeenCalledWith(d.env);
    expect(d.log.info).toHaveBeenCalledWith('jobs.housekeeping', {
      expiredProposals: 2,
      alert: false,
    });
    expect(d.report).not.toHaveBeenCalled();
  });

  it('and raises an alert: an error log line, a report, and a failed status', async () => {
    const { job } = fakeJob({
      kind: 'alert',
      reasons: ['prune_failed', 'db_permission_denied'],
      status: 500,
      summary: { prunedLogs: null },
      log: { prunedLogs: null, pruneFailure: 'db_permission_denied' },
    });
    const d = deps();
    const response = await handleJobRequest(jobRequest(AUTHORIZED), job, d);
    expect(await read(response)).toEqual([
      500,
      { prunedLogs: null, error: 'job_alert', job: 'housekeeping', alert: true },
      'no-store',
    ]);
    expect(d.log.error).toHaveBeenCalledWith('jobs.housekeeping', {
      prunedLogs: null,
      pruneFailure: 'db_permission_denied',
      alert: true,
    });
    const [alert, context] = d.report.mock.calls[0] ?? [];
    expect(alert).toBeInstanceOf(JobAlert);
    expect(alert?.message).toBe('housekeeping: prune_failed db_permission_denied');
    expect(context).toEqual({ routeType: 'route', routePath: '/api/jobs/housekeeping/route' });
  });

  it('and says itself whether it raised an alert, first in the line, whatever the job’s fields say', async () => {
    const d = deps();
    const raised = fakeJob({
      kind: 'alert',
      reasons: ['prune_failed'],
      status: 500,
      summary: {},
      log: { prunedLogs: null, alert: false },
    });
    await handleJobRequest(jobRequest(AUTHORIZED), raised.job, d);
    const quiet = fakeJob({ kind: 'done', summary: {}, log: { prunedLogs: 1, alert: true } });
    await handleJobRequest(jobRequest(AUTHORIZED), quiet.job, d);
    const [loud, calm] = [d.log.error.mock.calls[0]?.[1], d.log.info.mock.calls[0]?.[1]];
    expect(Object.entries(loud ?? {})).toEqual([
      ['alert', true],
      ['prunedLogs', null],
    ]);
    expect(Object.entries(calm ?? {})).toEqual([
      ['alert', false],
      ['prunedLogs', 1],
    ]);
  });

  it('and still answers when the reporter fails, logging that it did', async () => {
    const { job } = fakeJob(failed(new DbError('database_error')));
    const d = deps();
    d.report.mockRejectedValueOnce(new TypeError('fetch failed'));
    const response = await handleJobRequest(jobRequest(AUTHORIZED), job, d);
    expect(response.status).toBe(500);
    expect(d.log.warn).toHaveBeenCalledWith('jobs.alert_report_failed', {
      job: 'housekeeping',
      failure: 'TypeError',
    });
  });

  it('and answers 503 not_configured when what it needs is missing', async () => {
    const { job } = fakeJob({ kind: 'not_configured', reason: 'certificate_missing' });
    const d = deps();
    const response = await handleJobRequest(jobRequest(AUTHORIZED), job, d);
    expect(await read(response)).toEqual([503, { error: 'not_configured' }, 'no-store']);
    expect(d.log.warn).toHaveBeenCalledWith('jobs.not_configured', {
      job: 'housekeeping',
      reason: 'certificate_missing',
    });
    expect(d.report).not.toHaveBeenCalled();
  });

  it('and turns a job that throws into an alert that never repeats the error message', async () => {
    const leaky = new Error('password authentication failed for postgresql://u:s3cret@h/db');
    const { job } = fakeJob(leaky);
    const d = deps();
    const response = await handleJobRequest(jobRequest(AUTHORIZED), job, d);
    const [status, body] = await read(response);
    expect([status, body]).toEqual([
      500,
      { outcome: 'failed', error: 'job_alert', job: 'housekeeping', alert: true },
    ]);
    const everything = JSON.stringify([
      d.log.error.mock.calls,
      d.report.mock.calls.map(([e]) => e.message),
    ]);
    expect(everything).not.toContain('s3cret');
  });

  it('and answers 503 when the database is out, so a retry is worth it', async () => {
    const { job } = fakeJob(new DbError('unavailable'));
    const response = await handleJobRequest(jobRequest(AUTHORIZED), job, deps());
    expect(response.status).toBe(503);
  });
});

describe('methodNotAllowed', () => {
  it('answers 405 in JSON, never cached, naming GET', async () => {
    const response = methodNotAllowed();
    expect(await read(response)).toEqual([405, { error: 'method_not_allowed' }, 'no-store']);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
  });
});
