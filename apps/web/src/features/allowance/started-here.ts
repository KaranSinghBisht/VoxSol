import type { Address } from '@solana/kit';
import type { JournalRead } from './gate/journal';
import { openPresetStore } from './presets';

/**
 * Configs of setups this browser started. A preset counts only after a setup
 * transaction for it has been journaled. A setup row in the journal counts
 * on its own. A corrupt journal is `failed`, so a caller does not skip a
 * half-built account and build at the next id.
 */
export async function startedHere(
  userId: string,
  readJournal: () => Promise<JournalRead>,
): Promise<readonly Address[] | 'failed'> {
  try {
    const preset = await (await openPresetStore()).get(userId);
    const read = await readJournal();
    if (read.status === 'corrupt') return 'failed';
    const marked = preset?.journaled === true ? preset.config : null;
    return configsOf(marked, read);
  } catch {
    return 'failed';
  }
}

function configsOf(preset: Address | null, read: JournalRead): readonly Address[] {
  const configs: Address[] = [];
  if (preset !== null) configs.push(preset);
  if (read.status !== 'ok') return configs;
  for (const entry of read.entries) {
    if (entry.operation === 'setup' && !configs.includes(entry.config)) configs.push(entry.config);
  }
  return configs;
}
