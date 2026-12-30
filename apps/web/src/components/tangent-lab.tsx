'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { useI18n } from '@/providers/i18n-provider';

const f = (x: number) => x ** 3 / 3 - x;
const slopeAt = (x: number) => x * x - 1;

const RANGE = 2.2;
/** Squared-paper units shown across and above the read-out. */
const UNITS_WIDE = 5.4;
const UNITS_HIGH = 3.1;
const Y_STRETCH = 1.25;
const READOUT_SPACE = 104;

/** Keeps the point on the graph and lets it settle on the two turning points. */
export function settle(x: number): number {
  const clamped = Math.max(-RANGE, Math.min(RANGE, x));
  if (Math.abs(clamped - 1) < 0.05) return 1;
  if (Math.abs(clamped + 1) < 0.05) return -1;
  return clamped;
}

/** The next position of the point when "step forward" is pressed. Never skips a turning point. */
export function stepForward(x: number): number {
  if (x >= RANGE - 0.05) return -RANGE;
  const next = settle(x + 0.3);
  return [-1, 1].find((turn) => x < turn && next > turn) ?? next;
}

const STR = {
  he: {
    label: 'גרף של פונקציה עם משיק בנקודה שאפשר להזיז',
    slope: 'שיפוע המשיק:',
    flat: 'המשיק אופקי. זו נקודת קיצון.',
    up: 'הפונקציה עולה כאן.',
    down: 'הפונקציה יורדת כאן.',
    step: 'צעד קדימה',
  },
  en: {
    label: 'Graph of a function with a tangent at a point you can move',
    slope: 'Slope of the tangent:',
    flat: 'The tangent is flat. This is a turning point.',
    up: 'The function is rising here.',
    down: 'The function is falling here.',
    step: 'Step forward',
  },
} as const;

/** f(x) = x³/3 − x on squared paper, with one point the visitor can drag. */
export function TangentLab() {
  const { locale } = useI18n();
  const t = STR[locale];
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 680, h: 540 });
  const [x0, setX0] = useState(-1.6);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const observer = new ResizeObserver(() => {
      if (svg.clientWidth) setSize({ w: svg.clientWidth, h: svg.clientHeight });
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  const { w, h } = size;
  const plotHeight = h - READOUT_SPACE;
  const unit = Math.min(w / UNITS_WIDE, plotHeight / UNITS_HIGH);
  const px = (x: number) => w / 2 + x * unit;
  const py = (y: number) => plotHeight / 2 + 16 - y * unit * Y_STRETCH;

  const points: string[] = [];
  for (let i = -75; i <= 75; i++) {
    const x = i / 25;
    points.push(`${px(x).toFixed(1)} ${py(f(x)).toFixed(1)}`);
  }

  const slope = slopeAt(x0);
  const flat = Math.abs(slope) < 0.001;
  const reach = 1.15 / Math.hypot(1, slope * Y_STRETCH);
  const tangentY = (x: number) => f(x0) + slope * (x - x0);

  const moveTo = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      const box = event.currentTarget.getBoundingClientRect();
      setX0(settle((event.clientX - box.left - box.width / 2) / unit));
    },
    [unit],
  );

  return (
    <div className="squared relative h-full min-h-[27.5rem] md:min-h-[31rem]">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={t.label}
        className="absolute inset-0 h-full w-full cursor-ew-resize touch-pan-y"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          moveTo(event);
        }}
        onPointerMove={(event) => {
          if (event.buttons) moveTo(event);
        }}
      >
        <path
          d={`M0 ${py(0).toFixed(1)}H${w}M${px(0).toFixed(1)} 0V${h}`}
          className="stroke-muted-foreground"
          strokeWidth="1.5"
        />
        <path
          d={`M${points.join('L')}`}
          fill="none"
          className="stroke-foreground"
          strokeWidth="4"
        />
        <path
          d={`M${px(x0 - reach).toFixed(1)} ${py(tangentY(x0 - reach)).toFixed(1)}L${px(x0 + reach).toFixed(1)} ${py(tangentY(x0 + reach)).toFixed(1)}`}
          className="stroke-primary"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <circle
          cx={px(x0).toFixed(1)}
          cy={py(f(x0)).toFixed(1)}
          r="12"
          className="fill-mark stroke-foreground"
          strokeWidth="3"
        />
      </svg>

      <div className="panel absolute inset-x-4 bottom-4 flex items-center gap-4 px-4 py-3 md:inset-x-6 md:bottom-6">
        <p className="flex-1 leading-snug" aria-live="polite">
          {t.slope}{' '}
          <b dir="ltr" className="tabular-nums">
            {flat ? '0' : slope.toFixed(1)}
          </b>
          <br />
          {flat ? t.flat : slope > 0 ? t.up : t.down}
        </p>
        <button
          type="button"
          onClick={() => setX0(stepForward)}
          className="min-h-11 shrink-0 rounded-md border-2 border-primary px-4 font-bold text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
        >
          {t.step}
        </button>
      </div>
    </div>
  );
}
