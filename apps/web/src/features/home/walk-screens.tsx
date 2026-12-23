import { SpeakerIcon } from '@/ui/icons';
import motion from './scene.module.css';

const SCREEN = 'flex h-full flex-col px-5 pt-11 pb-5';
/** Each screen paints its own ground, so none shows at another's rounded corners. */
const PAPER = 'bg-[#f4f5f4]';
const GREY = 'text-[#596260]';
const WAVE = `M0 10 q7 -11 14 0 ${'t14 0 '.repeat(18).trim()}`;

/** A dotted wave in the voice's colours, moving. */
function MovingWave() {
  return (
    <svg viewBox="0 0 252 20" className="h-5 w-full" fill="none">
      <defs>
        <linearGradient id="walk-wave" x1="0" x2="252" y1="0" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--orange)" />
          <stop offset="0.5" stopColor="var(--blue)" />
          <stop offset="1" stopColor="var(--green)" />
        </linearGradient>
      </defs>
      <path
        d={WAVE}
        className={motion.marchFast}
        stroke="url(#walk-wave)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray="0 8"
      />
    </svg>
  );
}

/** Bars that move while something is heard or read out. */
function Bars({ tone }: { readonly tone: string }) {
  return (
    <span className="flex h-4 items-end gap-[3px]">
      {[0, 1, 2, 3, 4].map((bar) => (
        <span
          key={bar}
          className={`block h-full w-[3px] origin-bottom rounded-full ${tone} ${motion.bar ?? ''}`}
          style={{ animationDelay: `${String(-bar * 0.17)}s` }}
        />
      ))}
    </span>
  );
}

export interface SayWords {
  readonly listening: string;
  readonly youSay: string;
  readonly command: string;
}

/** Step one: the phone listens. */
export function SayScreen({ words }: { readonly words: SayWords }) {
  return (
    <div className={`${SCREEN} ${PAPER} items-center justify-between`}>
      <p className={`flex items-center gap-2 text-sm ${GREY}`}>
        <Bars tone="bg-[#ff7a1a]" />
        {words.listening}
      </p>
      <div className="relative flex size-28 items-center justify-center">
        <span
          className={`absolute inset-0 rounded-full border-2 border-[#ff7a1a] ${motion.pulse ?? ''}`}
        />
        <span className="flex size-24 items-center justify-center rounded-full bg-[#ff7a1a]">
          <svg viewBox="0 0 24 24" className="size-10" fill="none" stroke="#0d0e0e" strokeWidth="2">
            <rect x="9" y="3" width="6" height="11" rx="3" fill="#0d0e0e" />
            <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" strokeLinecap="round" />
          </svg>
        </span>
      </div>
      <MovingWave />
      <div className="flex flex-col gap-1.5 self-stretch">
        <p className={`text-sm ${GREY}`}>{words.youSay}</p>
        <p className="text-[1.35rem] leading-snug font-semibold">“{words.command}”</p>
      </div>
    </div>
  );
}

export interface CheckWords {
  readonly title: string;
  readonly from: string;
  readonly preview: string;
  readonly reading: string;
  readonly sends: string;
  readonly to: string;
  readonly fee: string;
  readonly approve: string;
}

/** Step two: the check, as the app's own black sheet, being read out. */
export function CheckScreen({ words }: { readonly words: CheckWords }) {
  const rows = [
    [words.sends, '1.5 USDC'],
    [words.to, 'Mummy'],
    [words.fee, '0.000005 SOL'],
  ] as const;
  return (
    <div className={`${SCREEN} gap-3 bg-[#0d0e0e] text-[#f1f2f1]`}>
      <p className="text-sm font-semibold">{words.title}</p>
      <p className="self-start rounded-full bg-[#222624] px-2.5 py-1 text-[0.7rem]">{words.from}</p>
      <p className="text-[1.02rem] leading-snug font-semibold">{words.preview}</p>
      <p className="flex items-center gap-2 text-xs text-[#9ba39f]">
        <span className="flex size-6 items-center justify-center rounded-full bg-[#ff7a1a] text-[#0d0e0e] [&_svg]:size-3.5">
          <SpeakerIcon />
        </span>
        <Bars tone="bg-[#9ba39f]" />
        {words.reading}
      </p>
      <dl className="mt-auto flex flex-col rounded-xl bg-[#181a19] px-3 py-1 text-xs">
        {rows.map(([term, value]) => (
          <div
            key={term}
            className="flex justify-between gap-3 border-t border-dashed border-[#2f3432] py-2 first:border-t-0"
          >
            <dt className="text-[#9ba39f]">{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="flex min-h-11 items-center justify-center rounded-md bg-[#14f195] px-3 text-center text-sm font-semibold text-[#02180e]">
        {words.approve}
      </p>
    </div>
  );
}

export interface SentWords {
  readonly sent: string;
  readonly note: string;
}

/** Step three: approved, and sent. */
export function SentScreen({ words }: { readonly words: SentWords }) {
  return (
    <div className={`${SCREEN} ${PAPER} items-center justify-center gap-5 text-center`}>
      <svg viewBox="0 0 96 96" className="size-28">
        <circle cx="48" cy="48" r="46" fill="#14f195" />
        <path
          d="M28 49 l14 14 l27 -30"
          className={motion.stepTick}
          fill="none"
          stroke="#0d0e0e"
          strokeWidth="7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <p className="wide text-2xl">{words.sent}</p>
      <div className="flex flex-col gap-0.5">
        <p className="wide text-lg">1.5 USDC</p>
        <p className={`text-sm ${GREY}`}>Mummy · 7xKX…gAsU</p>
      </div>
      <p className={`max-w-[22ch] text-sm ${GREY}`}>{words.note}</p>
    </div>
  );
}
