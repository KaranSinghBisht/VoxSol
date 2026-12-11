import { describe, expect, it } from 'vitest';
import { homePause, pauseAction, pauseView } from '../pause-copy';

describe('the pause switch', () => {
  it('is hidden until the inbox is known, and hidden with no app and no pause', () => {
    expect(pauseView(true, null, false)).toBeNull();
    expect(pauseView(false, null, true)).toBeNull();
  });

  it('is on when an app is connected and nothing has paused asks', () => {
    expect(pauseView(true, null, true)).toEqual({
      on: true,
      disabled: false,
      sentence: 'switchOn',
    });
  });

  it('says who paused it, and disables the switch only for the app pause', () => {
    expect(pauseView(false, 'user', true)?.sentence).toBe('switchUser');
    expect(pauseView(true, 'client', true)).toEqual({
      on: false,
      disabled: false,
      sentence: 'switchClient',
    });
    expect(pauseView(true, 'app', true)).toEqual({
      on: false,
      disabled: true,
      sentence: 'switchApp',
    });
  });

  it('resumes from off, pauses from on, and does nothing when the switch cannot move', () => {
    const on = pauseView(true, null, true);
    const off = pauseView(true, 'user', true);
    const locked = pauseView(true, 'app', true);
    expect(on).not.toBeNull();
    expect(off).not.toBeNull();
    expect(locked).not.toBeNull();
    if (on === null || off === null || locked === null) return;
    expect(pauseAction(on, false)).toBe('pause');
    expect(pauseAction(off, true)).toBe('resume');
    expect(pauseAction(on, true)).toBe('none');
    expect(pauseAction(locked, true)).toBe('none');
  });

  it('puts only the user’s own pause on the home card: not Claude’s, not the app’s', () => {
    expect(homePause('user')).toBe('pauseHomeUser');
    expect(homePause('client')).toBeNull();
    expect(homePause('app')).toBeNull();
    expect(homePause(null)).toBeNull();
  });
});
