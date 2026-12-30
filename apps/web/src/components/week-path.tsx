/** The learner's week as a curve with one point per step. Decorative: the step list says the same. */
export function WeekPath({ steps, current }: { steps: boolean[]; current: number }) {
  const n = steps.length;
  if (n < 2) return null;

  const at = (t: number): [number, number] => [
    30 + t * 580,
    205 - 165 * (t + 0.13 * Math.sin(t * 9.4)),
  ];
  const stepAt = (i: number) => 0.04 + (0.92 * i) / (n - 1);
  const line = (from: number, to: number) => {
    const points: string[] = [];
    for (let i = 0; i <= 60; i++) {
      points.push(
        at(from + ((to - from) * i) / 60)
          .map((v) => v.toFixed(1))
          .join(' '),
      );
    }
    return `M${points.join('L')}`;
  };

  return (
    <svg
      viewBox="0 0 640 230"
      aria-hidden
      // The week runs in reading direction.
      className="hidden h-auto w-full overflow-visible sm:block rtl:-scale-x-100"
      fill="none"
      stroke="currentColor"
    >
      <path d={line(0, 1)} strokeOpacity="0.45" strokeWidth="3" />
      {current > 0 ? <path d={line(0, stepAt(current))} strokeWidth="5" /> : null}
      {steps.map((done, i) => {
        const [x, y] = at(stepAt(i));
        const isCurrent = i === current;
        return (
          <circle
            key={i}
            cx={x.toFixed(1)}
            cy={y.toFixed(1)}
            r={isCurrent ? 15 : 9}
            strokeWidth="3"
            className={isCurrent ? 'fill-mark' : done ? 'fill-primary-foreground' : 'fill-primary'}
          />
        );
      })}
    </svg>
  );
}
