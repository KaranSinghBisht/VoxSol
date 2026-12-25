/**
 * The light behind ribbed glass, worked out for every pixel on the graphics
 * card. A light stands at `source` on the panel's edge. Slow noise bends
 * its edge as cloth would, its colours follow each other outwards (the glow,
 * then the wave's second and third), and every rib of the glass bends what
 * is behind it, as a lens does. The grain is film grain: it breaks up the
 * steps a dark gradient shows.
 *
 * It gives light only: where there is none the panel's own black shows.
 */
export const LIGHT_VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

export const LIGHT_FRAGMENT = `#version 300 es
precision highp float;

uniform vec2 room;
uniform float ratio;
uniform float seconds;
uniform vec2 lean;
uniform vec2 source;
uniform vec2 spread;
uniform float edge;
uniform float strength;
uniform float voice;
uniform vec3 glow;
uniform vec3 second;
uniform vec3 third;
out vec4 light;

// A number from 0 to 1 for a whole-numbered place, unlike its neighbours'.
float scatter(vec2 at) {
  uvec2 cell = uvec2(ivec2(floor(at)));
  uint mixed = cell.x * 1597334677u ^ cell.y * 3812015801u;
  mixed ^= mixed >> 15;
  mixed *= 2246822519u;
  mixed ^= mixed >> 13;
  return float(mixed & 0xffffffu) / 16777215.0;
}

float hills(vec2 at) {
  vec2 cell = floor(at);
  vec2 part = fract(at);
  part = part * part * part * (part * (part * 6.0 - 15.0) + 10.0);
  return mix(
    mix(scatter(cell), scatter(cell + vec2(1.0, 0.0)), part.x),
    mix(scatter(cell + vec2(0.0, 1.0)), scatter(cell + vec2(1.0, 1.0)), part.x),
    part.y
  );
}

// How far from the light a place is: 0 at the light, 1 where the last of it ends.
float away(vec2 from, vec2 reach) {
  vec2 at = from / reach;
  float slow = seconds * 0.06;
  vec2 bend = vec2(hills(at * 1.9 + vec2(slow, 4.0)), hills(at * 1.9 + vec2(9.0, -slow * 0.8))) - 0.5;
  at += bend * (0.62 + 0.3 * voice) + lean * 0.09;
  float fold = sin(at.x * 5.2 - at.y * 6.4 + seconds * 0.16 + bend.y * 5.0);
  return length(at * vec2(0.94, 0.9)) + 0.075 * fold;
}

float band(float at, float middle, float wide) {
  float off = (at - middle) / wide;
  return exp(-off * off);
}

void main() {
  vec2 size = room / ratio;
  vec2 at = gl_FragCoord.xy / ratio;
  vec2 from = vec2(source.x * size.x - at.x, (1.0 - source.y) * size.y - at.y);
  float rib = clamp(size.x / 30.0, 21.0, 46.0);
  float across = fract(at.x / rib);
  vec2 seen = from - vec2((across - 0.5) * rib * 4.2, (across - 0.5) * rib * 0.7);
  float far = away(seen, spread * size);
  float grain = scatter(gl_FragCoord.xy / max(ratio * 0.75, 1.0)) - 0.5;
  far += grain * 0.07;

  vec3 shine = mix(glow, vec3(1.0), 0.5) * 0.92 * (1.0 - smoothstep(0.02, 0.30, far));
  shine = max(shine, glow * (0.80 * band(far, 0.27, 0.15) + 0.25 * band(far, 0.42, 0.12)));
  shine += second * 0.46 * band(far, 0.665, 0.13);
  shine += third * 0.27 * band(far, 0.85, 0.10);

  // One side of a rib is darker, and its edge catches the light.
  shine *= 0.62 + 0.50 * smoothstep(0.0, 1.0, across);
  shine += shine * 0.55 * smoothstep(0.93, 1.0, across);
  shine *= 1.0 + 0.25 * voice;
  shine *= 1.0 + grain * 0.34;
  // However it drifts, it ends here: the words beside it must stay easy to read.
  shine *= 1.0 - smoothstep(edge * 0.7, edge, length(from / (spread * size)));
  shine = clamp(shine * strength, 0.0, 1.0);
  light = vec4(shine, max(shine.r, max(shine.g, shine.b)));
}`;
