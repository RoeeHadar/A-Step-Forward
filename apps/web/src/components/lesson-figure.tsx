'use client';

import { useId, type ReactNode } from 'react';
import {
  fillValues,
  heightAt,
  showNumber,
  valueOf,
  type BarsFigure,
  type LessonFigure,
  type LineFigure,
  type PlotFigure,
  type Point,
  type ShapeFigure,
  type TankFigure,
  type Tone,
  type TreeBranch,
  type TreeFigure,
} from '@/lib/lesson-steps';

type Lang = 'en' | 'he';
type Labelled = { text?: string; text_he?: string; text_en?: string };

const FILL: Record<Tone, string> = {
  main: 'fill-primary-soft',
  accent: 'fill-mark',
  warm: 'fill-destructive/40',
  none: 'fill-none',
};
const STROKE: Record<Tone, string> = {
  main: 'stroke-primary',
  accent: 'stroke-mark',
  warm: 'stroke-destructive',
  none: 'stroke-muted-foreground',
};
const SOLID: Record<Tone, string> = {
  main: 'fill-primary',
  accent: 'fill-mark',
  warm: 'fill-destructive',
  none: 'fill-muted-foreground',
};
const W = 360;
const n = (v: number) => (Math.round(v * 10) / 10).toString();

function labelOf(item: Labelled, lang: Lang, t: number): string {
  return fillValues((lang === 'he' ? item.text_he : item.text_en) ?? item.text ?? '', t);
}

/** Text with a halo, so a line that runs under it doesn't cut it. */
function T({
  x,
  y,
  anchor = 'middle',
  bold = false,
  children,
}: {
  x: number;
  y: number;
  anchor?: 'start' | 'middle' | 'end';
  bold?: boolean;
  children: string;
}) {
  if (!children) return null;
  const rtl = /[א-ת]/.test(children);
  return (
    <text
      x={n(x)}
      y={n(y)}
      // In right-to-left text "start" is the right end.
      textAnchor={rtl && anchor !== 'middle' ? (anchor === 'start' ? 'end' : 'start') : anchor}
      direction={rtl ? 'rtl' : 'ltr'}
      className={`fill-foreground stroke-card text-[15px] ${bold ? 'font-bold' : ''}`}
      style={{ paintOrder: 'stroke' }}
      strokeWidth="4"
      strokeLinejoin="round"
    >
      {children}
    </text>
  );
}

function Segment({
  a,
  b,
  tone = 'main',
  dashed,
  arrow,
  ticks = 0,
}: {
  a: [number, number];
  b: [number, number];
  tone?: Tone;
  dashed?: boolean;
  arrow?: boolean;
  ticks?: number;
}) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!Number.isFinite(length) || length < 0.5) return null;
  const [ux, uy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const at = (along: number, side: number) =>
    `${n(a[0] + ux * along - uy * side)} ${n(a[1] + uy * along + ux * side)}`;
  return (
    <>
      <path
        d={`M${at(0, 0)}L${at(arrow ? length - 8 : length, 0)}`}
        className={STROKE[tone]}
        strokeWidth="2.5"
        strokeLinecap={arrow ? 'butt' : 'round'}
        strokeDasharray={dashed ? '6 6' : undefined}
      />
      {arrow ? (
        <path d={`M${at(length, 0)}L${at(length - 13, 6)}L${at(length - 13, -6)}Z`} className={SOLID[tone]} />
      ) : null}
      {Array.from({ length: ticks }, (_, i) => {
        const along = length / 2 + (i - (ticks - 1) / 2) * 6;
        return (
          <path key={i} d={`M${at(along, 6)}L${at(along, -6)}`} className={STROKE[tone]} strokeWidth="2" />
        );
      })}
    </>
  );
}

function Dot({ x, y, open }: { x: number; y: number; open?: boolean }) {
  return (
    <circle
      cx={n(x)}
      cy={n(y)}
      r="5"
      strokeWidth="2.5"
      className={`stroke-primary ${open ? 'fill-card' : 'fill-primary'}`}
    />
  );
}

const PAD = { left: 38, right: 16, top: 28 };

function Plot({ figure, lang, t }: { figure: PlotFigure; lang: Lang; t: number }) {
  const clip = useId();
  const [x0, x1] = figure.x;
  const [y0, y1] = figure.y;
  const inner = W - PAD.left - PAD.right;
  const unit = inner / (x1 - x0);
  const innerH = figure.square ? unit * (y1 - y0) : 190;
  const xlabel = (lang === 'he' ? figure.xlabel_he : figure.xlabel_en) ?? '';
  // Room for the numbers, and for the name of the axis under them.
  const H = innerH + PAD.top + (xlabel ? 46 : 28);
  const px = (x: number) => PAD.left + (x - x0) * unit;
  const py = (y: number) => PAD.top + ((y1 - y) / (y1 - y0)) * innerH;
  const at = ([x, y]: Point): [number, number] => [px(valueOf(x, t)), py(valueOf(y, t))];
  const axisX = Math.min(Math.max(0, x0), x1);
  const axisY = Math.min(Math.max(0, y0), y1);
  const far = y1 - y0;

  const curve = (f: string, from: number, to: number) => {
    let d = '';
    let drawing = false;
    for (let i = 0; i <= 160; i++) {
      const x = from + ((to - from) * i) / 160;
      const y = heightAt(f, x, t);
      // A break in the graph, or a branch that runs off the picture.
      if (!Number.isFinite(y) || y > y1 + far || y < y0 - far) {
        drawing = false;
        continue;
      }
      d += `${drawing ? 'L' : 'M'}${n(px(x))} ${n(py(y))}`;
      drawing = true;
    }
    return d;
  };
  const band = (f: string, g: string, from: number, to: number, above: boolean) => {
    const xs = Array.from({ length: 81 }, (_, i) => from + ((to - from) * i) / 80);
    const low = xs.map((x) => heightAt(g, x, t));
    const high = xs.map((x, i) => {
      const y = heightAt(f, x, t);
      return above ? Math.max(y, low[i]!) : Math.min(y, low[i]!);
    });
    const line = (ys: number[]) => xs.map((x, i) => `${n(px(x))} ${n(py(ys[i]!))}`);
    return `M${[...line(high), ...line(low).reverse()].join('L')}Z`;
  };

  return (
    <svg viewBox={`0 0 ${W} ${n(H)}`} className="w-full" aria-hidden>
      <clipPath id={clip}>
        <rect x={PAD.left - 3} y={PAD.top - 3} width={inner + 6} height={n(innerH + 6)} />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        {figure.areas?.map((a, i) => {
          const [from, to] = [valueOf(a.from, t), valueOf(a.to, t)];
          if (!(to > from)) return null;
          return (
            <g key={i}>
              <path d={band(a.f, a.g ?? '0', from, to, true)} className={FILL.main} />
              <path d={band(a.f, a.g ?? '0', from, to, false)} className={FILL.warm} />
            </g>
          );
        })}
      </g>
      <path
        d={`M${n(px(axisX))} ${PAD.top - 8}V${n(PAD.top + innerH)}M${PAD.left} ${n(py(axisY))}H${W - PAD.right + 8}`}
        className="stroke-muted-foreground"
        strokeWidth="1.2"
      />
      {figure.xticks?.map((x) => (
        <g key={x}>
          <path d={`M${n(px(x))} ${n(py(axisY) - 3)}v6`} className="stroke-muted-foreground" />
          <T x={px(x)} y={py(axisY) + 19}>{showNumber(x)}</T>
        </g>
      ))}
      {figure.yticks?.map((y) => (
        <g key={y}>
          <path d={`M${n(px(axisX) - 3)} ${n(py(y))}h6`} className="stroke-muted-foreground" />
          <T x={px(axisX) - 8} y={py(y) + 5} anchor="end">{showNumber(y)}</T>
        </g>
      ))}
      <g clipPath={`url(#${clip})`} fill="none">
        {figure.circles?.map((c, i) => {
          const [cx, cy] = at(c.at);
          const r = valueOf(c.r, t);
          return (
            <ellipse
              key={i}
              cx={n(cx)}
              cy={n(cy)}
              rx={n(r * unit)}
              ry={n((r * innerH) / (y1 - y0))}
              strokeWidth="3"
              className={STROKE[c.tone ?? 'main']}
            />
          );
        })}
        {figure.curves?.map((c, i) => (
          <path
            key={i}
            d={curve(c.f, valueOf(c.from ?? x0, t), valueOf(c.to ?? x1, t))}
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={c.dashed ? '7 7' : undefined}
            className={STROKE[c.tone ?? 'main']}
          />
        ))}
        {figure.segments?.map((s, i) => (
          <Segment key={i} a={at(s.from)} b={at(s.to)} tone={s.tone} dashed={s.dashed} arrow={s.arrow} />
        ))}
      </g>
      {figure.points?.map((p, i) => {
        const [x, y] = at(p.at);
        return (
          <g key={i}>
            <Dot x={x} y={y} open={p.open} />
            <T x={x} y={y - 12} bold>{labelOf(p, lang, t)}</T>
          </g>
        );
      })}
      {figure.labels?.map((l, i) => {
        const [x, y] = at(l.at);
        return <T key={i} x={x} y={y + 5} bold>{labelOf(l, lang, t)}</T>;
      })}
      <T x={px(axisX) + (axisX === x0 ? -30 : 8)} y={14} anchor="start">
        {(lang === 'he' ? figure.ylabel_he : figure.ylabel_en) ?? ''}
      </T>
      <T x={W - 4} y={Math.min(py(axisY) + (figure.xticks ? 38 : 20), H - 4)} anchor="end">
        {xlabel}
      </T>
    </svg>
  );
}

function Shape({ figure, lang, t }: { figure: ShapeFigure; lang: Lang; t: number }) {
  const [w, h] = figure.size;
  const pad = 26;
  const unit = Math.min((W - 2 * pad) / w, 260 / h);
  const left = (W - w * unit) / 2;
  const H = h * unit + 2 * pad;
  const at = ([x, y]: Point): [number, number] => [
    left + valueOf(x, t) * unit,
    H - pad - valueOf(y, t) * unit,
  ];

  return (
    <svg viewBox={`0 0 ${W} ${n(H)}`} className="w-full" aria-hidden>
      {figure.circles?.map((c, i) => {
        const [cx, cy] = at(c.at);
        return (
          <circle
            key={i}
            cx={n(cx)}
            cy={n(cy)}
            r={n(valueOf(c.r, t) * unit)}
            strokeWidth="2.5"
            className={`stroke-primary ${FILL[c.tone ?? 'none']}`}
          />
        );
      })}
      {figure.polygons?.map((p, i) => (
        <path
          key={i}
          d={`M${p.points.map((q) => at(q).map(n).join(' ')).join('L')}Z`}
          strokeWidth="2.5"
          strokeLinejoin="round"
          className={`stroke-primary ${FILL[p.tone ?? 'none']}`}
        />
      ))}
      {figure.angles?.map((a, i) => {
        const [c, p, q] = [at(a.at), at(a.from), at(a.to)];
        const unitTo = (to: [number, number]) => {
          const d = Math.hypot(to[0] - c[0], to[1] - c[1]) || 1;
          return [(to[0] - c[0]) / d, (to[1] - c[1]) / d] as const;
        };
        const [u, v] = [unitTo(p), unitTo(q)];
        const r = a.right ? 13 : 24;
        const spot = (d: readonly [number, number]) => `${n(c[0] + d[0] * r)} ${n(c[1] + d[1] * r)}`;
        const turn = u[0] * v[1] - u[1] * v[0] > 0 ? 1 : 0;
        const mid: [number, number] = [u[0] + v[0], u[1] + v[1]];
        const size = Math.hypot(...mid);
        const out: [number, number] = size < 0.05 ? [u[1], -u[0]] : [mid[0] / size, mid[1] / size];
        // A narrow angle has room for its label only further out.
        const halfSin = Math.sqrt(Math.max(0, 1 - (size / 2) ** 2));
        const reach = Math.min(72, Math.max(42, 11 / Math.max(0.12, halfSin)));
        return (
          <g key={i}>
            <path
              d={
                a.right
                  ? `M${spot(u)}L${n(c[0] + (u[0] + v[0]) * r)} ${n(c[1] + (u[1] + v[1]) * r)}L${spot(v)}`
                  : `M${n(c[0])} ${n(c[1])}L${spot(u)}A${r} ${r} 0 0 ${turn} ${spot(v)}Z`
              }
              strokeWidth="1.5"
              className={`stroke-primary ${a.right ? 'fill-none' : FILL[a.tone ?? 'accent']}`}
            />
            <T x={c[0] + out[0] * reach} y={c[1] + out[1] * reach + 5}>
              {labelOf(a, lang, t)}
            </T>
          </g>
        );
      })}
      {figure.segments?.map((s, i) => (
        <Segment
          key={i}
          a={at(s.from)}
          b={at(s.to)}
          tone={s.tone}
          dashed={s.dashed}
          arrow={s.arrow}
          ticks={s.ticks}
        />
      ))}
      {figure.points?.map((p, i) => {
        const [x, y] = at(p.at);
        const below = y > H / 2;
        return (
          <g key={i}>
            <Dot x={x} y={y} />
            <T x={x} y={below ? y + 21 : y - 11} bold>{labelOf(p, lang, t)}</T>
          </g>
        );
      })}
      {figure.labels?.map((l, i) => {
        const [x, y] = at(l.at);
        return <T key={i} x={x} y={y + 5} bold>{labelOf(l, lang, t)}</T>;
      })}
    </svg>
  );
}

function Bars({ figure, lang, t }: { figure: BarsFigure; lang: Lang; t: number }) {
  const values = figure.bars.map((b) => valueOf(b.value, t));
  const max = figure.max ?? Math.max(...values);
  const step = (W - 20) / figure.bars.length;
  const width = Math.min(step * 0.7, 64);
  return (
    <svg viewBox={`0 0 ${W} 220`} className="w-full" aria-hidden>
      {figure.bars.map((b, i) => {
        // The first bar is on the side where reading starts.
        const x = lang === 'he' ? W - 10 - step * (i + 0.5) : 10 + step * (i + 0.5);
        const h = (Math.max(0, values[i]!) / max) * 155;
        return (
          <g key={i}>
            <rect
              x={n(x - width / 2)}
              y={n(188 - h)}
              width={n(width)}
              height={n(h)}
              className={FILL[b.tone ?? 'main']}
            />
            <T x={x} y={180 - h} bold>{b.shows ? fillValues(b.shows, t) : showNumber(values[i]!)}</T>
            <T x={x} y={208}>{labelOf(b, lang, t)}</T>
          </g>
        );
      })}
      <path d={`M8 188H${W - 8}`} className="stroke-muted-foreground" strokeWidth="1.2" />
    </svg>
  );
}

function Line({ figure, lang, t }: { figure: LineFigure; lang: Lang; t: number }) {
  const px = (x: number) =>
    36 + ((Math.min(Math.max(x, figure.from), figure.to) - figure.from) / (figure.to - figure.from)) * (W - 72);
  return (
    <svg viewBox={`0 0 ${W} 100`} className="w-full" aria-hidden>
      {figure.spans?.map((s, i) => {
        const [a, b] = [px(valueOf(s.from, t)), px(valueOf(s.to, t))];
        return (
          <g key={i}>
            <rect x={n(a)} y="47" width={n(Math.max(0, b - a))} height="12" className={FILL[s.tone ?? 'main']} />
            <T x={(a + b) / 2} y={36} bold>{labelOf(s, lang, t)}</T>
          </g>
        );
      })}
      <path d={`M10 53H${W - 14}`} className="stroke-foreground" strokeWidth="1.5" />
      <path d={`M${W - 8} 53l-9 -4.5v9z`} className="fill-foreground" />
      {figure.ticks.map((x) => (
        <g key={x}>
          <path d={`M${n(px(x))} 48v10`} className="stroke-foreground" strokeWidth="1.5" />
          <T x={px(x)} y={80}>{showNumber(x)}</T>
        </g>
      ))}
      {figure.points?.map((p, i) => {
        const x = px(valueOf(p.at, t));
        return (
          <g key={i}>
            <Dot x={x} y={53} open={p.open} />
            {/* Kept inside the picture at both ends. */}
            <T x={Math.min(Math.max(x, 42), W - 42)} y={36} bold>{labelOf(p, lang, t)}</T>
          </g>
        );
      })}
    </svg>
  );
}

const leaves = (b: TreeBranch): number =>
  b.then?.length ? b.then.reduce((sum, c) => sum + leaves(c), 0) : 1;
const depth = (branches: TreeBranch[]): number =>
  branches.length ? 1 + Math.max(...branches.map((b) => depth(b.then ?? []))) : 0;

function Tree({ figure, lang, t }: { figure: TreeFigure; lang: Lang; t: number }) {
  const total = figure.branches.reduce((sum, b) => sum + leaves(b), 0);
  const step = (W - 16) / total;
  const H = 28 + depth(figure.branches) * 84;
  const lines: ReactNode[] = [];
  const texts: ReactNode[] = [];
  const draw = (branches: TreeBranch[], from: [number, number], first: number, key: string) => {
    let slot = first;
    branches.forEach((b, i) => {
      const size = leaves(b);
      const middle = 8 + step * (slot + size / 2);
      const x = lang === 'he' ? W - middle : middle;
      const y = from[1] + 72;
      const id = `${key}${i}`;
      lines.push(
        <Segment key={id} a={[from[0], from[1] + 6]} b={[x, y - 14]} tone={b.tone ?? 'none'} />,
      );
      texts.push(
        <g key={id}>
          <T x={(from[0] + x) / 2} y={(from[1] + y) / 2 + 2} bold>{fillValues(b.p ?? '', t)}</T>
          <T x={x} y={y + 4}>{labelOf(b, lang, t)}</T>
        </g>,
      );
      if (b.then?.length) draw(b.then, [x, y + 8], slot, id);
      slot += size;
    });
  };
  draw(figure.branches, [W / 2, 8], 0, 'b');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" aria-hidden>
      {lines}
      <circle cx={W / 2} cy="10" r="5" className="fill-primary" />
      {texts}
    </svg>
  );
}

/** A tap that fills a bathtub: how much has gathered. */
function Tank({ figure, lang, t }: { figure: TankFigure; lang: Lang; t: number }) {
  const clip = useId();
  const h = Math.min(1, Math.max(0, valueOf(figure.level, t) / figure.max)) * 88;
  const flow = Math.min(24, Math.max(0, valueOf(figure.flow ?? 0, t)) * 1.6);
  return (
    <svg viewBox={`0 0 ${W} 236`} className="w-full" aria-hidden>
      <path
        d="M60 40h62v22"
        fill="none"
        strokeWidth="12"
        strokeLinejoin="round"
        className="stroke-muted-foreground"
      />
      <path d="M84 32V20m-14 0h28" strokeWidth="6" strokeLinecap="round" className="stroke-muted-foreground" />
      {flow > 0 ? <rect x={n(122 - flow / 2)} y="64" width={n(flow)} height="134" className={FILL.main} /> : null}
      <clipPath id={clip}>
        <path d="M48 100H312L300 180Q296 200 276 200H84Q64 200 60 180Z" />
      </clipPath>
      <rect
        clipPath={`url(#${clip})`}
        x="40"
        y={n(200 - h)}
        width="280"
        height={n(h)}
        className={FILL.main}
      />
      <path
        d="M36 100H324M48 100L60 180Q64 200 84 200H276Q296 200 300 180L312 100M92 200v14M268 200v14"
        fill="none"
        strokeWidth="5"
        strokeLinecap="round"
        className="stroke-primary"
      />
      <T x={210} y={84} bold>{labelOf(figure, lang, t)}</T>
    </svg>
  );
}

function drawing(figure: LessonFigure, lang: Lang, t: number): ReactNode {
  switch (figure.type) {
    case 'plot':
      return <Plot figure={figure} lang={lang} t={t} />;
    case 'shape':
      return <Shape figure={figure} lang={lang} t={t} />;
    case 'bars':
      return <Bars figure={figure} lang={lang} t={t} />;
    case 'line':
      return <Line figure={figure} lang={lang} t={t} />;
    case 'tree':
      return <Tree figure={figure} lang={lang} t={t} />;
    case 'tank':
      return <Tank figure={figure} lang={lang} t={t} />;
  }
}

/** A picture in a lesson, drawn from data. The caption says in words what it shows. */
export function LessonFigureView({
  figure,
  lang,
  t = 0,
  caption,
}: {
  figure: LessonFigure;
  lang: Lang;
  /** Value of the slider on the same screen. */
  t?: number;
  caption?: ReactNode;
}) {
  return (
    <figure className="mx-auto w-full max-w-[27rem]">
      {/* Graphs run left to right in Hebrew too. */}
      <div dir="ltr">{drawing(figure, lang, t)}</div>
      {!caption && figure.alt_he ? (
        <figcaption className="sr-only">
          {fillValues((lang === 'he' ? figure.alt_he : figure.alt_en) ?? '', t)}
        </figcaption>
      ) : null}
      {caption ? (
        <figcaption className="mt-1 text-center text-base text-muted-foreground">{caption}</figcaption>
      ) : null}
    </figure>
  );
}
