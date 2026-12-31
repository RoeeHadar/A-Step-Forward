import { answersMatch } from '@/lib/answer-normalize';
import { compareMath, parseFormula } from '@/lib/math-equal';

/**
 * Lessons that are read one screen at a time. Each section is a screen, and its
 * `step` holds what goes with the text: pictures, a slider, questions to try.
 * Everything is data, so a lesson file never needs code. See
 * docs/curriculum/lesson-steps.md for how to write one.
 */

/** A number, or a formula in t, the value of the screen's slider: "2t+1". */
export type Num = number | string;
export type Point = [Num, Num];
export type Tone = 'main' | 'accent' | 'warm' | 'none';

/** A caption under the picture, or `alt`: the same for people who cannot see it. One of them is needed. */
type Caption = { caption_he?: string; caption_en?: string; alt_he?: string; alt_en?: string };
/** Text in a picture. `{2t}` shows a value. Give both languages, or `text` for numbers and letters. */
type Label = { text?: string; text_he?: string; text_en?: string };

export type PlotFigure = Caption & {
  type: 'plot';
  x: [number, number];
  y: [number, number];
  /** One unit is as long upwards as sideways, for circles and slopes. */
  square?: boolean;
  curves?: Array<{ f: string; from?: Num; to?: Num; dashed?: boolean; tone?: Tone }>;
  /** Fills between f and g (the axis when g is missing). Below g it takes the warm colour. */
  areas?: Array<{ f: string; g?: string; from: Num; to: Num }>;
  segments?: Array<{ from: Point; to: Point; dashed?: boolean; arrow?: boolean; tone?: Tone }>;
  circles?: Array<{ at: Point; r: Num; tone?: Tone }>;
  points?: Array<Label & { at: Point; open?: boolean }>;
  labels?: Array<Label & { at: Point }>;
  xticks?: number[];
  yticks?: number[];
  xlabel_he?: string;
  xlabel_en?: string;
  ylabel_he?: string;
  ylabel_en?: string;
};

export type ShapeFigure = Caption & {
  type: 'shape';
  /** Width and height of the drawing in its own units. (0,0) is the bottom left corner. */
  size: [number, number];
  polygons?: Array<{ points: Point[]; tone?: Tone }>;
  circles?: Array<{ at: Point; r: Num; tone?: Tone }>;
  segments?: Array<{ from: Point; to: Point; dashed?: boolean; arrow?: boolean; tone?: Tone; ticks?: number }>;
  /** The angle at `at` between the directions of `from` and `to`. */
  angles?: Array<Label & { at: Point; from: Point; to: Point; right?: boolean; tone?: Tone }>;
  points?: Array<Label & { at: Point }>;
  labels?: Array<Label & { at: Point }>;
};

export type BarsFigure = Caption & {
  type: 'bars';
  max?: number;
  bars: Array<Label & { value: Num; tone?: Tone; shows?: string }>;
};

/** A number line, for inequalities and signs. */
export type LineFigure = Caption & {
  type: 'line';
  from: number;
  to: number;
  ticks: number[];
  spans?: Array<Label & { from: Num; to: Num; tone?: Tone }>;
  points?: Array<Label & { at: Num; open?: boolean }>;
};

export type TreeBranch = Label & { p?: string; tone?: Tone; then?: TreeBranch[] };
export type TreeFigure = Caption & { type: 'tree'; branches: TreeBranch[] };

export type TankFigure = Caption & {
  type: 'tank';
  level: Num;
  max: number;
  flow?: Num;
} & Label;

export type LessonFigure = PlotFigure | ShapeFigure | BarsFigure | LineFigure | TreeFigure | TankFigure;

export type LessonTry = {
  prompt_he: string;
  prompt_en: string;
  /** Typed answer: every accepted form, the one to show first. */
  accept?: string[];
  /** Picked answer: the options, and the index of the right one. */
  options_he?: string[];
  options_en?: string[];
  correct?: number;
  hint_he: string;
  hint_en: string;
  /** Said after "Correct.", or when the learner asks to see the answer. Holds the answer and why. */
  right_he: string;
  right_en: string;
  /** Wrong answers with a known cause, and what to say about each. */
  slips?: Array<{ answer: string; say_he: string; say_en: string }>;
};

export type ViewKind = 'numbers' | 'graph' | 'drawing' | 'words' | 'life';

export type LessonStep = {
  /** Order on the screen: text, slider, pictures, key sentence, views, tries, more. */
  figures?: LessonFigure[];
  slider?: { min: number; max: number; step: number; start: number; label_he: string; label_en: string };
  readouts?: Array<{ value: string; label_he: string; label_en: string }>;
  /** The one sentence to remember from this screen. */
  key_he?: string;
  key_en?: string;
  /** The same idea told in several ways. The learner picks one. */
  views?: Array<{ kind: ViewKind; body_he: string; body_en: string; figure?: LessonFigure }>;
  tries?: LessonTry[];
  /** Background that nobody has to read. */
  more?: { title_he: string; title_en: string; body_he: string; body_en: string };
};

export function isStepLesson(sections: Array<{ step?: unknown }>): boolean {
  return sections.some((s) => s.step != null);
}

const formulas = new Map<string, ((v: Record<string, number>) => number) | null>();

function formula(text: string): ((v: Record<string, number>) => number) | null {
  let f = formulas.get(text);
  if (f === undefined) {
    f = parseFormula(text, false)?.evaluate ?? null;
    formulas.set(text, f);
  }
  return f;
}

/** The value of a number or of a formula in t. NaN when it cannot be read. */
export function valueOf(n: Num, t = 0): number {
  return typeof n === 'number' ? n : (formula(n)?.({ t }) ?? Number.NaN);
}

/** The height of a curve at x. */
export function heightAt(f: string, x: number, t = 0): number {
  return formula(f)?.({ x, t }) ?? Number.NaN;
}

export function showNumber(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return String(rounded === 0 ? 0 : rounded).replace('-', '−');
}

/** "{2t} m" at t = 3 is "6 m". */
export function fillValues(text: string, t = 0): string {
  return text.replace(/\{([^{}]+)\}/g, (_all, f: string) => showNumber(valueOf(f, t)));
}

/** English words after a number, but no maths: not pi, sin, ln, dx or xy. */
const UNIT_WORDS =
  /(\d)\s*(?:(?!(?:sin|cos|tan|cot|log|ln|exp|sqrt|root|pi\b|theta|point\b|billion|dozen|double|factorial|sixth|seventh|eighth|ninth|alpha|beta|xy|and|over|times|plus|minus|squared|cubed|hundred|thousand|million|hal[fv]|third|quarter|fifth|tenth))(?:[a-z]{3,}|cm|mm|km|kg|ml|of)\b\s*)+\.?$/i;

/** What the learner meant: without a unit, a currency or "x =" around the value. */
function bare(typed: string): string {
  return typed
    .trim()
    .replace(/^(?:∠?\s*[a-zA-Z]|∠?\s*[A-Z]{2,3})\s*=\s*/, '')
    .replace(/^[₪$€]\s*/, '')
    .replace(/[\s.]*(?:[א-ת"״׳']+[\s.]*|[%₪°$€])+$/, '')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/^(-?\d+),(\d+)$/, '$1.$2');
}

function same(typed: string, key: string): boolean {
  typed = typed.replace(/\s*(?:אחוז(?:ים)?|percent)[\s.]*$/i, '%');
  if (answersMatch(typed, [key])) return true;
  const b = bare(key);
  // "21 cubic metres" is 21, but only when a number is asked for: "2 pi" is not 2.
  const a = Number.isFinite(valueOf(b)) ? bare(typed).replace(UNIT_WORDS, '$1') : bare(typed);
  if (a === '' || b === '') return false;
  const percent = (s: string) => /%\s*$/.test(s);
  // 70% is 0.7. It is 70 only when the answer itself is asked for in percent.
  if (percent(typed) && !percent(key)) {
    // A typed decimal may be rounded, so 31% has to look like 0.31 and not like 31/100.
    const share = Number.isFinite(Number(a)) ? String(Number((Number(a) / 100).toPrecision(12))) : `(${a})/100`;
    return compareMath(share, b) === 'equal' || (valueOf(b) > 1 && compareMath(a, b) === 'equal');
  }
  if (percent(key) && !percent(typed) && compareMath(a, `(${b})/100`) === 'equal') return true;
  return compareMath(a, b) === 'equal';
}

export type TryResult = { right: boolean; slip?: NonNullable<LessonTry['slips']>[number] };

export function checkTry(item: Pick<LessonTry, 'accept' | 'slips'>, typed: string): TryResult {
  const letters = (s: string) => s.replace(/[\s*()]/g, '').toLowerCase();
  // Copying the question back has the right value and is still not the answer.
  const copied = item.slips?.find((s) => letters(s.answer) === letters(typed) && same(typed.toLowerCase(), s.answer.toLowerCase()));
  if (copied) return { right: false, slip: copied };
  if (item.accept?.some((key) => same(typed, key))) return { right: true };
  const withoutConstant = typed.replace(/\+\s*c\s*$/i, '');
  return {
    right: false,
    slip: item.slips?.find((s) => same(typed, s.answer) || same(withoutConstant, s.answer)),
  };
}
