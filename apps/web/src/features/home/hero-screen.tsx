import { GREY, INK, PAPER, PHONE, TEXT, WIDE, nth, type HeroWords } from './hero-palette';
import motion from './scene.module.css';

const VOICE_WAVE = `M16 0 q6 -9 12 0 ${'t12 0 '.repeat(11).trim()}`;

/**
 * The phone's screen, drawn flat (170 by 280) and laid on the phone by its
 * parent. Three states share it, one after another: listening, the check,
 * and sent. Still, it shows the check.
 */
export function HeroScreen({ words }: { readonly words: HeroWords }) {
  return (
    <g stroke="none" fill={INK}>
      <defs>
        <linearGradient
          id="hero-wave"
          x1="16"
          x2="154"
          y1="0"
          y2="0"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="var(--orange)" />
          <stop offset="0.5" stopColor="var(--blue)" />
          <stop offset="1" stopColor="var(--green)" />
        </linearGradient>
      </defs>
      <Check words={words} />
      <Listening words={words} />
      <Sent words={words} />
      <rect x="62" y="10" width="46" height="5" rx="2.5" />
    </g>
  );
}

/** Part one: the phone hears "Send 1.5 USDC to Mummy". */
function Listening({ words }: { readonly words: HeroWords }) {
  return (
    <g className={motion.listen}>
      <rect width={PHONE.w} height={PHONE.h} rx="22" fill={PAPER} />
      <text x="85" y="52" fontSize="9" fill={GREY} textAnchor="middle" style={TEXT}>
        {words.youSay}
      </text>
      <circle cx="85" cy="112" r="30" fill="none" stroke="var(--orange)" className={motion.pulse} />
      <circle cx="85" cy="112" r="30" fill="var(--orange)" />
      <rect x="77" y="94" width="16" height="25" rx="8" />
      <path
        d="M70 112 a15 15 0 0 0 30 0 M85 127 v7"
        fill="none"
        stroke={INK}
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <g transform="translate(0 176)">
        <path
          d={VOICE_WAVE}
          className={motion.marchFast}
          fill="none"
          stroke="url(#hero-wave)"
          strokeWidth="3.4"
          strokeLinecap="round"
          strokeDasharray="0 8"
        />
      </g>
      <text x="85" y="216" fontSize="11.5" fontWeight="600" textAnchor="middle" style={TEXT}>
        “{words.command}”
      </text>
    </g>
  );
}

/** Part two: the check, a line at a time, read out as it shows. */
function Check({ words }: { readonly words: HeroWords }) {
  return (
    <g className={motion.check}>
      <text
        x="16"
        y="42"
        fontSize="9"
        fill={GREY}
        style={{ ...TEXT, ...nth(0) }}
        className={motion.line}
      >
        {words.title}
      </text>
      <g className={motion.line} style={nth(1)}>
        <text x="16" y="72" fontSize="8.5" fill={GREY} style={TEXT}>
          {words.sends}
        </text>
        <text x="16" y="98" fontSize="21" style={WIDE}>
          1.5 USDC
        </text>
      </g>
      <g className={motion.line} style={nth(2)}>
        <text x="16" y="120" fontSize="12" style={TEXT}>
          Mummy · 7xKX…gAsU
        </text>
        <text x="16" y="138" fontSize="10" fill={GREY} style={TEXT}>
          ≈ ₹135
        </text>
      </g>
      <Fee label={words.fee} />
      <g className={motion.line} style={nth(4)}>
        <Reading />
        <ApproveButton label={words.approve} />
      </g>
    </g>
  );
}

/** The network fee, between two dashed rules. */
function Fee({ label }: { readonly label: string }) {
  return (
    <g className={motion.line} style={nth(3)}>
      <g stroke="#c4cbc8" strokeDasharray="2 3" strokeWidth="1">
        <line x1="16" y1="156" x2="154" y2="156" />
        <line x1="16" y1="180" x2="154" y2="180" />
      </g>
      <text x="16" y="172" fontSize="8.5" fill={GREY} style={TEXT}>
        {label}
      </text>
      <text x="154" y="172" fontSize="8.5" textAnchor="end" style={TEXT}>
        0.000005 SOL
      </text>
    </g>
  );
}

/** Approve, which sinks when it is pressed in part three. */
function ApproveButton({ label }: { readonly label: string }) {
  return (
    <g className={motion.press}>
      <rect x="16" y="228" width="138" height="34" rx="5" fill="var(--green)" />
      <text
        x="85"
        y="249"
        fontSize="11"
        fontWeight="600"
        textAnchor="middle"
        fill="#02180e"
        style={TEXT}
      >
        {label}
      </text>
    </g>
  );
}

/** A small speaker with moving bars: the check is being read out. */
function Reading() {
  return (
    <g>
      <circle cx="26" cy="204" r="10" fill="var(--orange)" />
      <path d="M21.5 202 h3 l4 -3.5 v11 l-4 -3.5 h-3 z" />
      {[0, 1, 2, 3, 4, 5, 6].map((bar) => (
        <rect
          key={bar}
          x={44 + bar * 7}
          y="197"
          width="3"
          height="14"
          rx="1.5"
          fill={GREY}
          className={motion.bar}
          style={{ animationDelay: `${String(-bar * 0.17)}s` }}
        />
      ))}
    </g>
  );
}

/** Part three: approved, and sent. */
function Sent({ words }: { readonly words: HeroWords }) {
  return (
    <g className={motion.sent}>
      <rect width={PHONE.w} height={PHONE.h} rx="22" fill={PAPER} />
      <circle cx="85" cy="116" r="36" fill="var(--green)" />
      <path
        d="M68 117 l12 12 l23 -26"
        className={motion.draw}
        fill="none"
        stroke={INK}
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text x="85" y="186" fontSize="17" textAnchor="middle" style={WIDE}>
        {words.sent}
      </text>
      <text x="85" y="208" fontSize="11" fill={GREY} textAnchor="middle" style={TEXT}>
        1.5 USDC · Mummy
      </text>
    </g>
  );
}
