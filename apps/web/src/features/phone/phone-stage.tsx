'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { useSpeaking } from '@/ui/speaking';
import type { ScreenWords } from './screen-words';

interface PhoneStageProps {
  readonly words: ScreenWords;
  readonly children: ReactNode;
}

/** Runs once the page has nothing better to do, so its words and buttons come first. */
function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback !== 'function') {
    const timer = window.setTimeout(run, 300);
    return () => {
      window.clearTimeout(timer);
    };
  }
  const idle = window.requestIdleCallback(run, { timeout: 1200 });
  return () => {
    window.cancelIdleCallback(idle);
  };
}

/** Starts the phone on `canvas`. Its code and three.js load here and nowhere else. */
async function begin(
  root: HTMLElement,
  canvas: HTMLCanvasElement,
  words: ScreenWords,
  speaking: () => boolean,
): Promise<() => void> {
  const [{ createStage }, { direct }, { typefacesOf }] = await Promise.all([
    import('./stage'),
    import('./director'),
    import('./screen-brush'),
  ]);
  const faces = typefacesOf(document.documentElement);
  const sample = Object.values(words).join(' ');
  await Promise.all(
    [`400 20px ${faces.wide}`, `400 20px ${faces.plain}`, `600 20px ${faces.plain}`].map((font) =>
      document.fonts.load(font, sample),
    ),
  );
  const stage = createStage(canvas, words, faces);
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stop = direct(root, canvas, stage, { speaking, still });
  const cancel = whenIdle(stage.warm);
  return () => {
    cancel();
    stop();
    stage.dispose();
  };
}

/**
 * Brings the phone up when the page is idle and marks the page: `on` once it
 * is there, `off` where it cannot be, which shows the still pictures instead.
 */
function keepRunning(
  page: HTMLElement,
  picture: HTMLCanvasElement,
  words: ScreenWords,
  speaking: () => boolean,
): () => void {
  let left = false;
  let stop: (() => void) | null = null;
  const end = () => {
    stop?.();
    stop = null;
    delete page.dataset['phone'];
    delete page.dataset['beat'];
  };
  const giveUp = () => {
    end();
    if (!left) page.dataset['phone'] = 'off';
  };
  if (typeof WebGL2RenderingContext === 'undefined') {
    giveUp();
    return end;
  }
  const cancel = whenIdle(() => {
    begin(page, picture, words, speaking)
      .then((stopIt) => {
        stop = stopIt;
        if (left) end();
        else page.dataset['phone'] = 'on';
      })
      // No WebGL after all, or its code did not arrive.
      .catch(giveUp);
  });
  picture.addEventListener('webglcontextlost', giveUp);
  return () => {
    left = true;
    cancel();
    picture.removeEventListener('webglcontextlost', giveUp);
    end();
  };
}

/**
 * The landing page's phone: one 3D phone, drawn over the whole window, that
 * goes down the page with the reader (director.ts). The parts of the page
 * inside say where it stands. It is decoration: every word it shows is on
 * the page too, and where a browser cannot draw it, still pictures stay.
 */
export function PhoneStage({ words, children }: PhoneStageProps) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const speaking = useSpeaking();
  const voice = useRef(false);
  useEffect(() => {
    voice.current = speaking;
  }, [speaking]);

  useEffect(() => {
    const [page, picture] = [root.current, canvas.current];
    if (page === null || picture === null) return undefined;
    return keepRunning(page, picture, words, () => voice.current);
  }, [words]);

  return (
    <div ref={root} className="group/phone">
      <canvas
        ref={canvas}
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-20 h-lvh w-full opacity-0 transition-opacity duration-700 group-data-[phone=on]/phone:opacity-100"
      />
      {children}
    </div>
  );
}
