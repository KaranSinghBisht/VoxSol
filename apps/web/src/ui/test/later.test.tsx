import { expect, it } from 'vitest';
import { openPage } from '@/testing/open-page';
import { later, type WaitingProps } from '../later';

function Waiting({ state, onRetry }: WaitingProps) {
  return (
    <p>
      {state} <button onClick={onRetry}>Again</button>
    </p>
  );
}

/** A screen whose code the test sends, or loses, when it likes. */
function screenOnTheWay() {
  const asked: { arrives: () => void; isLost: () => void }[] = [];
  const Money = ({ of }: { readonly of: string }) => <p>{of} has money</p>;
  const { Screen, ahead } = later<{ readonly of: string }>(
    () =>
      new Promise((resolve, reject) => {
        asked.push({
          arrives: () => {
            resolve(Money);
          },
          isLost: () => {
            reject(new Error('lost'));
          },
        });
      }),
    Waiting,
  );
  return { Screen, ahead, asked };
}

it('waits for its code, then shows the screen', async () => {
  const { Screen, asked } = screenOnTheWay();
  const page = await openPage(<Screen of="Asha" />);
  expect(page.words()).toContain('loading');
  await page.act(() => asked[0]?.arrives());
  expect(page.words()).toBe('Asha has money');
});

it('never says "loading" once its code was fetched ahead', async () => {
  const { Screen, ahead, asked } = screenOnTheWay();
  ahead();
  asked[0]?.arrives();
  await Promise.resolve();
  const shown: string[] = [];
  const Watched = () => {
    shown.push('drawn');
    return <Screen of="Asha" />;
  };
  const page = await openPage(<Watched />);
  expect(page.words()).toBe('Asha has money');
  expect([asked.length, shown.length]).toEqual([1, 1]);
});

it('says nothing of a fetch ahead that was lost, and asks again when it is opened', async () => {
  const { Screen, ahead, asked } = screenOnTheWay();
  ahead();
  asked[0]?.isLost();
  const page = await openPage(<Screen of="Asha" />);
  expect(page.words()).toContain('loading');
  await page.act(() => asked[1]?.arrives());
  expect(page.words()).toBe('Asha has money');
});

it('tries again without the page being loaded again', async () => {
  const { Screen, asked } = screenOnTheWay();
  const page = await openPage(<Screen of="Asha" />);
  await page.act(() => asked[0]?.isLost());
  expect(page.words()).toContain('failed');
  await page.press('Again');
  expect(page.words()).toContain('retrying');
  await page.act(() => asked[1]?.isLost());
  expect(page.words()).toContain('failed');
  await page.press('Again');
  await page.act(() => asked[2]?.arrives());
  expect(page.words()).toBe('Asha has money');
});
