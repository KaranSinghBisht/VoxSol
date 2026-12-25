import type { AnchorName } from './rig';

/**
 * Shows the labels of a rest as the phone arrives, and draws the line from
 * each to the part it is about. A label is `data-at` a part, with an empty
 * `data-line` box in it for its line, and sits left or right of the phone.
 */
export function placeNotes(
  notes: readonly HTMLElement[],
  shown: number,
  find: (name: AnchorName) => readonly [number, number],
): void {
  for (const note of notes) {
    note.style.opacity = String(shown);
    const line = note.querySelector<HTMLElement>('[data-line]');
    const at = note.dataset['at'];
    if (line === null || at === undefined || shown <= 0) continue;
    const [x, y] = find(at as AnchorName);
    const box = note.getBoundingClientRect();
    const onLeft = note.dataset['side'] === 'left';
    const start = onLeft ? box.right : box.left;
    const [across, down] = [x - start, y - (box.top + 10)];
    line.style.left = onLeft ? '100%' : '0';
    line.style.width = `${String(Math.hypot(across, down) * shown)}px`;
    line.style.transform = `rotate(${String(Math.atan2(down, across))}rad)`;
  }
}

/** Takes every label away, for when there is no phone left to point at. */
export function hideNotes(root: HTMLElement): void {
  for (const note of root.querySelectorAll<HTMLElement>('[data-phone-note]')) {
    note.style.opacity = '0';
  }
}
