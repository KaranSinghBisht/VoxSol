let generation = 0;
let current: string | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/** The deletion date this browser is showing, or null when there is none. */
export function deletionSnapshot(): string | null {
  return current;
}

/** The server render has no date. The first client render matches it. */
export function deletionServerSnapshot(): null {
  return null;
}

export function subscribeDeletion(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The generation a load or a click started in. A later publish moves it on. */
export function noteLoadStarted(): number {
  return generation;
}

/** The date just decided here. A load already in flight must not overwrite it. */
export function publishDeletion(due: string | null): void {
  generation += 1;
  current = due;
  emit();
}

/**
 * Writes `due` only when nothing has been published since `seen`.
 * A request from the previous sign-in must not replace the next person's date.
 */
export function publishDeletionIfCurrent(seen: number, due: string | null): void {
  if (seen !== generation) return;
  publishDeletion(due);
}

/**
 * A load that started at `seen` may record what it read. It must not
 * overwrite an ask or a keep that happened while it was in flight.
 */
export function finishLoad(seen: number, due: string | null): void {
  if (seen !== generation) return;
  current = due;
  emit();
}
