const DOTS = 21;
/** The dots up to the limit's mark, of all there are. */
const UP_TO_LIMIT = 13;

/**
 * An allowance as a dial of dots: full up to a mark the AI cannot pass,
 * faint beyond it. Decoration: the card's words say what it is.
 */
export function LimitDial() {
  const at = (step: number, radius: number) => {
    const angle = Math.PI - (step / (DOTS - 1)) * Math.PI;
    // Rounded, so the server and the browser write the same drawing.
    return {
      x: (80 + Math.cos(angle) * radius).toFixed(2),
      y: (76 - Math.sin(angle) * radius).toFixed(2),
    };
  };
  const from = at(UP_TO_LIMIT - 0.5, 50);
  const to = at(UP_TO_LIMIT - 0.5, 76);
  return (
    <svg aria-hidden="true" viewBox="0 0 160 84" className="h-24 w-auto self-start">
      {Array.from({ length: DOTS }, (_, step) => {
        const { x, y } = at(step, 64);
        const within = step < UP_TO_LIMIT;
        return (
          <circle
            key={step}
            cx={x}
            cy={y}
            r={within ? 3.6 : 2.4}
            fill="currentColor"
            opacity={within ? 1 : 0.35}
          />
        );
      })}
      <path
        d={`M${from.x} ${from.y} L${to.x} ${to.y}`}
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}
