import { GUIDE, INK, PAPER, PHONE, SCENE, SHADE, type HeroWords } from './hero-palette';
import { HeroScreen } from './hero-screen';
import { ApprovedTile, RupeeTile, SpeechDots, VoiceTile } from './hero-tiles';
import { boxEdges, disc, frontFace, sideFace } from './iso';
import motion from './scene.module.css';

/**
 * The landing page's picture: a phone on a pedestal inside the dashed box it
 * was drawn in, with tiles for the voice, the rupee and the approval around
 * it. It plays a payment in three parts (scene.module.css): said, checked
 * and read out, then approved. Decoration: the page says all of it.
 */
export function HeroScene({ words }: { readonly words: HeroWords }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 430 570" className="h-auto w-full" fill="none">
      <Guides />
      <Pedestal />
      <g className={motion.floatSlow}>
        <Phone words={words} />
      </g>
      <SpeechDots />
      <VoiceTile />
      <RupeeTile />
      <ApprovedTile />
    </svg>
  );
}

function Guides() {
  const cage = boxEdges(SCENE, { min: [-40, -70, 0], max: [210, 40, 320] });
  return (
    <g stroke={GUIDE} strokeDasharray="3 5" strokeWidth="1" className={motion.march}>
      {cage.map(([from, to]) => (
        <line key={`${from.join()}-${to.join()}`} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} />
      ))}
    </g>
  );
}

function Pedestal() {
  const lower = { top: disc(SCENE, 85, -7, -26, 128), bottom: disc(SCENE, 85, -7, -46, 128) };
  const upper = { top: disc(SCENE, 85, -7, 0, 100), bottom: disc(SCENE, 85, -7, -26, 100) };
  const shadow = disc(SCENE, 85, -7, 0, 50);
  return (
    <g strokeWidth="1.5">
      <Cylinder {...lower} fill="#1c1f1e" side="#1c1f1e" stroke={PAPER} dashed />
      <ellipse
        {...lower.top}
        className={motion.glow}
        fill="none"
        stroke="var(--green)"
        strokeWidth="3"
      />
      <Cylinder {...upper} fill={PAPER} side={INK} stroke={INK} />
      <ellipse {...shadow} fill={INK} stroke="none" opacity="0.08" />
    </g>
  );
}

interface CylinderProps {
  readonly top: ReturnType<typeof disc>;
  readonly bottom: ReturnType<typeof disc>;
  readonly fill: string;
  readonly side: string;
  readonly stroke: string;
  readonly dashed?: boolean;
}

function Cylinder({ top, bottom, fill, side, stroke, dashed = false }: CylinderProps) {
  const dash = dashed ? '4 4' : undefined;
  const wall = `M${String(top.cx - top.rx)} ${String(top.cy)} V${String(bottom.cy)} A${String(bottom.rx)} ${String(bottom.ry)} 0 0 0 ${String(bottom.cx + bottom.rx)} ${String(bottom.cy)} V${String(top.cy)} Z`;
  return (
    <g stroke={stroke}>
      <path d={wall} fill={side} strokeDasharray={dash} />
      <ellipse
        cx={top.cx}
        cy={top.cy}
        rx={top.rx}
        ry={top.ry}
        fill={fill}
        strokeDasharray={dash}
        className={dashed ? motion.march : undefined}
      />
    </g>
  );
}

function Phone({ words }: { readonly words: HeroWords }) {
  const { w, h, t } = PHONE;
  return (
    <g strokeWidth="1.5" stroke={INK}>
      <g transform={sideFace(SCENE, w, 0, h)}>
        <rect width={t} height={h} rx="4" fill={SHADE} />
      </g>
      <g transform={frontFace(SCENE, 0, -t, h)}>
        <rect width={w} height={h} rx="22" fill={INK} />
      </g>
      <g transform={frontFace(SCENE, 0, 0, h)}>
        <rect width={w} height={h} rx="22" fill={PAPER} />
        <HeroScreen words={words} />
        <rect width={w} height={h} rx="22" fill="none" />
      </g>
    </g>
  );
}
