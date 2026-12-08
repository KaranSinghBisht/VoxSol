import { randomUUID } from 'node:crypto';
import { describeStoreContract } from '@voxsol/db/oauth-contract';
import { memoryStore } from './memory-store';
import { testClock } from './support';

describeStoreContract('in memory (the test double)', () => {
  const clock = testClock();
  return Promise.resolve({
    store: memoryStore(clock.now).store,
    advance: clock.advance,
    newUser: () => Promise.resolve(randomUUID()),
  });
});
