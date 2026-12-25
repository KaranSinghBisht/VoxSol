import { watchHand, type Hand } from './hand';
import { layoutOf, type Layout } from './layout';
import { hideNotes, placeNotes } from './notes';
import { mixPoses, POSES, type Pose } from './pose';
import { beatAt, LOOP_SECONDS } from './screen-view';
import type { Stage } from './stage';
import type { Trio } from './studio';
import { betweenRests, ease, mixPlaces, presence, type Place } from './track';

/** What the picture follows besides the scroll. */
export interface Signals {
  /** Whether anything on the page is speaking. */
  readonly speaking: () => boolean;
  /** Whether the person asked for less motion. */
  readonly still: boolean;
}

/** Seconds between pictures while only the screen and a slow sway are moving. */
const RESTING_GAP = 1 / 31;
/** Above this many seconds a picture, the phone is drawn with fewer pixels. */
const SLOW_PICTURE = 1 / 38;
const DARK = '(prefers-color-scheme: dark)';
const COLOURS = ['--wave-1', '--wave-2', '--wave-3'] as const;

export function coloursOf(page: HTMLElement): Trio {
  const style = getComputedStyle(page);
  const [first, second, third] = COLOURS.map((name) => style.getPropertyValue(name).trim());
  return [first || '#ff7a1a', second || '#2e8bff', third || '#14f195'];
}

/** The still picture shows the check, so the loop starts there too, and ends there. */
const OPENING = 5.7;
const REST = 7.7;
/** It plays twice, then rests: words that never stop changing are hard to read beside. */
const PLAYS = 2 * LOOP_SECONDS + REST;

/** What lights the phone: the wave's colours, and whether the whole page is dark. */
interface Light {
  readonly colours: Trio;
  readonly dark: boolean;
}

function lightNow(): Light {
  return {
    colours: coloursOf(document.documentElement),
    dark: window.matchMedia(DARK).matches,
  };
}

interface Moving {
  /** How much of the payment has played, in seconds, since the phone was last elsewhere. */
  played: number;
  /** Whether the phone is somewhere the payment plays. */
  playing: boolean;
  /** How far the page was scrolled, a moment behind the real scroll. */
  scroll: number;
  voice: number;
  last: number;
  drawn: number;
  /** A running average of the seconds between pictures while scrolling. */
  pace: number;
  sharpness: number;
}

/** What the phone moves by, read again whenever the page changes. */
interface Scene {
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly stage: Stage;
  readonly hand: Hand;
  readonly signals: Signals;
  readonly moving: Moving;
  layout: Layout;
  light: Light;
}

/**
 * Moves the phone down the page: every picture, it finds which two rests
 * the scroll is between, mixes their poses and places, and draws. Returns
 * how to stop it.
 */
export function direct(
  root: HTMLElement,
  canvas: HTMLCanvasElement,
  stage: Stage,
  signals: Signals,
): () => void {
  const layout = layoutOf(root);
  const hand = watchHand(root, signals.still);
  const moving = atRest(layout);
  const scene: Scene = { root, canvas, stage, hand, signals, moving, layout, light: lightNow() };
  fit(scene);
  const unwatch = watchPage(scene);
  let asked = 0;
  const tick = (now: number) => {
    asked = requestAnimationFrame(tick);
    step(scene, now / 1000);
  };
  asked = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(asked);
    unwatch();
    hand.stop();
    hideNotes(root);
  };
}

function atRest(layout: Layout): Moving {
  return {
    played: OPENING,
    playing: true,
    scroll: layout.scroll(),
    voice: 0,
    last: 0,
    drawn: 0,
    pace: 1 / 60,
    sharpness: Math.min(window.devicePixelRatio, 2),
  };
}

/** Reads the page's marks again and fits the picture to the window. */
function fit(scene: Scene): void {
  const { canvas, moving } = scene;
  scene.layout = layoutOf(scene.root);
  scene.stage.fit(canvas.clientWidth, canvas.clientHeight, moving.sharpness);
  moving.drawn = 0;
}

/** Follows the page's size, its colours (the flag picker sets them on <html>) and dark mode. */
function watchPage(scene: Scene): () => void {
  const sizes = new ResizeObserver(() => {
    fit(scene);
  });
  sizes.observe(scene.root);
  sizes.observe(scene.canvas);
  const relight = () => {
    scene.light = lightNow();
    scene.moving.drawn = 0;
  };
  const paint = new MutationObserver(relight);
  paint.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  const dark = window.matchMedia(DARK);
  dark.addEventListener('change', relight);
  return () => {
    sizes.disconnect();
    paint.disconnect();
    dark.removeEventListener('change', relight);
  };
}

/** One tick: catches up, then draws if anything moved or the loop is due its next picture. */
function step(scene: Scene, seconds: number): void {
  const { moving, signals } = scene;
  const elapsed = Math.min(seconds - moving.last, 0.1);
  moving.last = seconds;
  const busy = follow(scene, elapsed);
  play(moving, scene.hand.held(), elapsed);
  const waiting = signals.still ? moving.drawn > 0 : seconds - moving.drawn < RESTING_GAP;
  if (!busy && waiting) return;
  if (busy && slowed(moving, elapsed)) fit(scene);
  moving.drawn = seconds;
  draw(scene, signals.still ? null : seconds);
}

/** Catches up with the scroll, the hand and the voice. True while any of them is still moving. */
function follow({ moving, layout, hand, signals }: Scene, elapsed: number): boolean {
  const goal = layout.scroll();
  const before = moving.scroll;
  const caught = signals.still ? goal : ease(before, goal, 11, elapsed);
  moving.scroll = Math.abs(goal - caught) < 0.3 ? goal : caught;
  moving.voice = ease(moving.voice, signals.speaking() ? 1 : 0, 6, elapsed);
  const turning = hand.settle(elapsed);
  return layout.moved() || moving.scroll !== before || turning;
}

/** Plays the payment on. Coming back to it, or taking hold of the phone, plays it once more. */
function play(moving: Moving, held: boolean, elapsed: number): void {
  if (!moving.playing) moving.played = OPENING;
  else if (held && moving.played >= PLAYS) moving.played = LOOP_SECONDS + REST;
  else moving.played = Math.min(moving.played + elapsed, PLAYS);
}

/** Lowers the sharpness once when pictures keep coming too slowly. */
function slowed(moving: Moving, elapsed: number): boolean {
  moving.pace += (elapsed - moving.pace) * 0.04;
  if (moving.pace < SLOW_PICTURE || moving.sharpness <= 1) return false;
  moving.pace = 1 / 60;
  moving.sharpness = Math.max(1, moving.sharpness * 0.75);
  return true;
}

function draw(scene: Scene, seconds: number | null): void {
  const { root, stage, layout, moving, hand, light } = scene;
  const between = betweenRests(layout.rests, moving.scroll);
  const [from, to] = [layout.cues[between.from], layout.cues[between.to]];
  if (from === undefined || to === undefined) return;
  const amount = seconds === null ? Math.round(between.amount) : between.amount;
  const place = mixPlaces(from.place(), to.place(), amount);
  const mixed = mixPoses(POSES[from.pose], POSES[to.pose], amount);
  const pose = light.dark ? { ...mixed, night: 1 } : mixed;
  const now = seconds ?? 0;
  stage.show({
    pose: seconds === null ? { ...pose, playing: 0 } : pose,
    place: seconds === null ? place : swayed(place, now, pose),
    seconds: now,
    playhead: moving.played % LOOP_SECONDS,
    voice: Math.max(moving.voice, 0.3 * pose.dots),
    nudge: hand.nudge(),
    colours: light.colours,
  });
  moving.playing = pose.playing > 0;
  const resting = seconds === null || moving.played >= PLAYS;
  root.dataset['beat'] = resting ? 'all' : beatAt(moving.played);
  layout.cues.forEach((cue, index) => {
    placeNotes(cue.notes, presence({ ...between, amount }, index), stage.find);
  });
}

/** A slow rise and fall, so it hangs in the air. Less of it while it is a drawing of parts. */
function swayed(place: Place, seconds: number, pose: Pose): Place {
  const lift = Math.sin(seconds * 0.9) * 0.006 * (1 - 0.6 * pose.apart);
  return { ...place, y: place.y + lift * place.height };
}
