import { describe, expect, it } from 'vitest';
import {
  BACKUP_LINK_IDLE,
  backupLinkReducer,
  privyErrorCodeOf,
  type BackupFlow,
  type BackupLinkEvent,
  type BackupLinkState,
} from '../backup-link-flow';

const start = (flow: BackupFlow): BackupLinkEvent => ({ type: 'start', flow });
const error = (code: string, method: string): BackupLinkEvent => ({ type: 'error', code, method });
const success = (method: string): BackupLinkEvent => ({ type: 'success', method });
const closed: BackupLinkEvent = { type: 'modal-closed' };

const WRONG_CODE = 'failed_to_link_account';
const EXITED = 'exited_link_flow';

/** The state after each event in turn, from idle. */
function run(...events: BackupLinkEvent[]): BackupLinkState {
  return events.reduce(backupLinkReducer, BACKUP_LINK_IDLE);
}

describe('backupLinkReducer: error then success', () => {
  it('keeps the flow open through a mistyped code, then clears it on success', () => {
    const afterError = run(start('email'), error(WRONG_CODE, 'email'));
    expect(afterError).toEqual({ flow: 'email', problem: 'failed', alert: null });
    expect(run(start('email'), error(WRONG_CODE, 'email'), success('email'))).toEqual(
      BACKUP_LINK_IDLE,
    );
  });

  it('shows nothing when the modal closes after the success', () => {
    const state = run(start('email'), error(WRONG_CODE, 'email'), success('email'), closed);
    expect(state.alert).toBeNull();
  });

  it('clears an alert already showing when a later success for the same method arrives', () => {
    const state = run(start('google'), error(WRONG_CODE, 'google'), closed, success('google'));
    expect(state).toEqual(BACKUP_LINK_IDLE);
  });
});

describe('backupLinkReducer: error then close', () => {
  it('holds the problem while the modal is open', () => {
    const state = run(start('email'), error(WRONG_CODE, 'email'), error(EXITED, 'email'));
    expect(state).toEqual({ flow: null, problem: 'failed', alert: null });
  });

  it('shows it once the modal has closed', () => {
    const state = run(start('email'), error(WRONG_CODE, 'email'), error(EXITED, 'email'), closed);
    expect(state).toEqual({ flow: null, problem: null, alert: 'failed' });
  });

  it('shows it when the close arrives before the exit error', () => {
    const state = run(start('email'), error(WRONG_CODE, 'email'), closed, error(EXITED, 'email'));
    expect(state.alert).toBe('failed');
  });

  it('says when the account belongs to another user', () => {
    const taken = error('linked_to_another_user', 'google');
    expect(run(start('google'), taken, closed).alert).toBe('taken');
  });

  it.each(['cannot_link_more_of_type', 'unknown_error'])('reports %s as a failure', (code) => {
    expect(run(start('email'), error(code, 'email'), closed).alert).toBe('failed');
  });
});

describe('backupLinkReducer: close only', () => {
  it('is no failure when the user closes the modal', () => {
    expect(run(start('email'), error(EXITED, 'email'), closed)).toEqual(BACKUP_LINK_IDLE);
  });

  it('ends the flow on a close without an exit error', () => {
    expect(run(start('email'), closed)).toEqual(BACKUP_LINK_IDLE);
  });
});

describe('backupLinkReducer: success only', () => {
  it.each<BackupFlow>(['email', 'google'])('shows nothing after a %s link', (flow) => {
    expect(run(start(flow), success(flow), closed)).toEqual(BACKUP_LINK_IDLE);
  });
});

describe('backupLinkReducer: passkey errors', () => {
  it("ignores a passkey error from Privy's MFA screen during an email link", () => {
    const state = run(start('email'), error(WRONG_CODE, 'passkey'));
    expect(state).toEqual({ flow: 'email', problem: null, alert: null });
    expect(run(start('email'), error(WRONG_CODE, 'passkey'), closed).alert).toBeNull();
  });

  it('ignores passkey errors throughout, before and after a flow', () => {
    const state = run(
      error(WRONG_CODE, 'passkey'),
      start('email'),
      error(WRONG_CODE, 'passkey'),
      error(EXITED, 'passkey'),
      success('email'),
      error(WRONG_CODE, 'passkey'),
      closed,
    );
    expect(state).toEqual(BACKUP_LINK_IDLE);
  });

  it('keeps an alert that a passkey success says nothing about', () => {
    const state = run(start('email'), error(WRONG_CODE, 'email'), closed, success('passkey'));
    expect(state.alert).toBe('failed');
  });
});

describe('backupLinkReducer: other screens', () => {
  it('ignores errors when this row started no flow', () => {
    expect(run(error(WRONG_CODE, 'email'), closed)).toEqual(BACKUP_LINK_IDLE);
  });

  it('ignores an error for a different method than the flow it started', () => {
    expect(run(start('email'), error(WRONG_CODE, 'google'), closed).alert).toBeNull();
  });

  it('keeps an alert when an unrelated modal closes later', () => {
    const state = run(start('email'), error(WRONG_CODE, 'email'), closed, closed);
    expect(state.alert).toBe('failed');
  });

  it('clears the alert when the row starts a new flow', () => {
    const state = run(start('email'), error(WRONG_CODE, 'email'), closed, start('email'));
    expect(state).toEqual({ flow: 'email', problem: null, alert: null });
  });
});

describe('privyErrorCodeOf', () => {
  it('reads the code from a Privy error', () => {
    const thrown = Object.assign(new Error('x'), { privyErrorCode: 'exited_link_flow' });
    expect(privyErrorCodeOf(thrown)).toBe('exited_link_flow');
  });

  it.each([
    ['a plain error', new Error('x')],
    ['a non-string code', { privyErrorCode: 42 }],
    ['a string', 'boom'],
    ['null', null],
  ])('falls back to unknown_error for %s', (_label, thrown) => {
    expect(privyErrorCodeOf(thrown)).toBe('unknown_error');
  });
});
