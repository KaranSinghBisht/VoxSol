import { describe, expect, it, vi } from 'vitest';
import { createLightPainter, standOn } from '../light-paint';
import { LIGHT_FRAGMENT } from '../light-shader';

/** A canvas whose WebGL is `gl`, and nothing else a painter may not touch. */
const canvasWith = (gl: object | null) =>
  ({ getContext: vi.fn(() => gl), isConnected: true }) as unknown as HTMLCanvasElement;

/** Only as much of WebGL as setting up a program asks for. */
function fakeGl(links: boolean) {
  return {
    createProgram: () => ({}),
    createShader: () => ({}),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    attachShader: vi.fn(),
    deleteShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: () => links,
    getUniformLocation: vi.fn((_: unknown, name: string) => name),
  };
}

describe('the light behind ribbed glass', () => {
  it('says no where the browser has no WebGL, so that the still glow stays', () => {
    expect(createLightPainter(canvasWith(null), { low: 0.5 })).toBeNull();
  });

  it('says no where the light does not compile', () => {
    expect(createLightPainter(canvasWith(fakeGl(false)), { low: 0.5 })).toBeNull();
  });

  it('sets only what the light reads', () => {
    const gl = fakeGl(true);
    expect(createLightPainter(canvasWith(gl), { low: 0.5 })).not.toBeNull();
    const asked = gl.getUniformLocation.mock.calls.map(([, name]) => name).sort();
    const read = [...LIGHT_FRAGMENT.matchAll(/^uniform \w+ (\w+);$/gm)].map((match) => match[1]);
    expect(asked).toEqual(read.sort());
  });

  it("stands in a wide panel's corner, and lower down a narrow one, however tall", () => {
    expect(standOn(1440, 900, { low: 0.8 }).source).toEqual([1, 0]);
    const [short, tall] = [900, 1800].map((height) => standOn(390, height, { low: 0.8 })) as [
      ReturnType<typeof standOn>,
      ReturnType<typeof standOn>,
    ];
    expect(short.source[1]).toBe(0.8);
    expect(short.spread[1] * 900).toBeCloseTo(tall.spread[1] * 1800);
  });
});
