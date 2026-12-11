import { beforeEach, describe, expect, it } from 'vitest';
import {
  deletionSnapshot,
  finishLoad,
  noteLoadStarted,
  publishDeletion,
  publishDeletionIfCurrent,
} from '../deletion-store';

const DUE = '2026-12-18T18:30:00.000Z';

describe('the deletion date this browser is showing', () => {
  beforeEach(() => {
    publishDeletion(null);
  });

  it('keeps a date an ask published while a load was in flight', () => {
    const seen = noteLoadStarted();
    publishDeletion(DUE);
    finishLoad(seen, null);
    expect(deletionSnapshot()).toBe(DUE);
  });

  it('records a load that is still the latest thing to happen', () => {
    const seen = noteLoadStarted();
    finishLoad(seen, DUE);
    expect(deletionSnapshot()).toBe(DUE);
  });

  it('does not let a request from an earlier sign-in clear the date', () => {
    const seen = noteLoadStarted();
    publishDeletion(DUE);
    publishDeletionIfCurrent(seen, null);
    expect(deletionSnapshot()).toBe(DUE);
  });

  it('clears the date when the keep is still current', () => {
    publishDeletion(DUE);
    const seen = noteLoadStarted();
    publishDeletionIfCurrent(seen, null);
    expect(deletionSnapshot()).toBeNull();
  });
});
