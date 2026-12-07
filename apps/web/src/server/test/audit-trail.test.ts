import { afterEach, describe, expect, it, vi } from 'vitest';
import { logServerInfo } from '@/observability/server-log';
import { appLogAudit } from '../audit-trail';

vi.mock('@/observability/server-log', () => ({ logServerInfo: vi.fn() }));

const USER = '0b6c4c1e-8a59-4a8e-9e43-7d1b2f0c9a11';

describe('appLogAudit', () => {
  afterEach(() => {
    vi.mocked(logServerInfo).mockReset();
  });

  it('writes one info line named audit.<event>, with the user last', () => {
    appLogAudit(USER, { event: 'first_use', fields: { decision: 'stored', user: 'forged' } });
    expect(logServerInfo).toHaveBeenCalledExactlyOnceWith('audit.first_use', {
      decision: 'stored',
      user: USER,
    });
  });

  it('keeps a fact with a malformed event name, under a name that says so', () => {
    appLogAudit(USER, { event: 'First Use!', fields: {} });
    expect(logServerInfo).toHaveBeenCalledExactlyOnceWith('audit.invalid_event', { user: USER });
  });
});
