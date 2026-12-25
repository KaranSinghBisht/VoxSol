import { describe, expect, it } from 'vitest';
import { hideNotes } from '../notes';

describe('the labels when there is no phone left', () => {
  it('are all taken away', () => {
    const notes = [{ style: { opacity: '1' } }, { style: { opacity: '0.4' } }];
    const root = {
      querySelectorAll: (selector: string) => (selector === '[data-phone-note]' ? notes : []),
    };
    hideNotes(root as unknown as HTMLElement);
    expect(notes.map(({ style }) => style.opacity)).toEqual(['0', '0']);
  });
});
