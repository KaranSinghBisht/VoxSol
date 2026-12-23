/**
 * VoxSol's mark: a dotted wave in the wave's colours on a black tile,
 * beside the name. The name is the heading; the mark is decoration.
 */
export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <svg aria-hidden="true" viewBox="0 0 32 32" className="size-8 shrink-0">
        <defs>
          <linearGradient
            id="wordmark-wave"
            x1="6"
            y1="0"
            x2="26"
            y2="0"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0" stopColor="var(--wave-1)" />
            <stop offset="0.5" stopColor="var(--wave-2)" />
            <stop offset="1" stopColor="var(--wave-3)" />
          </linearGradient>
        </defs>
        {/* The faint edge keeps the tile in sight on a black page. */}
        <rect x="0.5" y="0.5" width="31" height="31" rx="6.5" fill="#0d0e0e" stroke="#2f3432" />
        <path
          d="M6 16 q2.5 -8 5 0 t5 0 t5 0 t5 0"
          fill="none"
          stroke="url(#wordmark-wave)"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeDasharray="0 3.6"
        />
      </svg>
      <span className="wide text-lg">VoxSol</span>
    </span>
  );
}
