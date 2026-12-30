/** The questions of a session as points on a rising line, with their names. */
export function PracticePath({ labels, rtl }: { labels: string[]; rtl: boolean }) {
  const at = (t: number): [number, number] => {
    const x = 60 + t * 520;
    return [rtl ? 640 - x : x, 215 - 160 * (t + 0.13 * Math.sin(t * 9.4))];
  };
  const line = Array.from({ length: 61 }, (_, i) =>
    at(i / 60)
      .map((v) => v.toFixed(1))
      .join(' '),
  ).join('L');

  return (
    <svg
      viewBox="0 0 640 270"
      role="img"
      aria-label={labels.join(', ')}
      className="h-auto w-full overflow-visible"
      fill="none"
      stroke="currentColor"
    >
      <path d={`M${line}`} strokeOpacity="0.45" strokeWidth="3" />
      {labels.map((label, i) => {
        const [x, y] = at(labels.length > 1 ? i / (labels.length - 1) : 0);
        // Off the line, which rises towards the end: back when above, on when below.
        const shift = (i === 0 ? 0 : i % 2 ? -20 : 20) * (rtl ? -1 : 1);
        return (
          <g key={i}>
            <circle
              cx={x.toFixed(1)}
              cy={y.toFixed(1)}
              r={i === 0 ? 15 : 9}
              strokeWidth="3"
              className={i === 0 ? 'fill-mark stroke-none' : 'fill-band'}
            />
            <text
              x={(x + shift).toFixed(1)}
              y={(i % 2 ? y - 22 : y + 38).toFixed(1)}
              textAnchor="middle"
              className="fill-band-foreground stroke-none text-[22px] font-semibold md:text-[17px]"
            >
              {label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
