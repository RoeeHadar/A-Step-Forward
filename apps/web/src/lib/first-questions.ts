/**
 * A first look at how a student understands and solves, so the site has a guess
 * before there are answers to learn from.
 *
 * SERVER ONLY: it holds the answers, and which way of thinking each option,
 * explanation and question stands for. The student is never told either.
 */
import 'server-only';
import type { Clearer, Explanation, FirstQuestion } from '@/lib/first-questions-text';
import { checkTry, type LessonFigure } from '@/lib/lesson-steps';
import type { Way } from '@/lib/student-ways';
import type { WayEvent } from '@/lib/student-ways-load';

/** In the order of `AREAS`. */
export const AREA_WAYS: Way[] = ['graph', 'drawing', 'life', 'numbers', 'words'];

type Key = { accept: string[] } | { correct: number };
const SOLVE_KEYS: Array<{ way: Way; key: Key }> = [
  { way: 'graph', key: { correct: 1 } },
  { way: 'drawing', key: { accept: ['12'] } },
  { way: 'life', key: { correct: 0 } },
  { way: 'numbers', key: { accept: ['9'] } },
  { way: 'words', key: { correct: 2 } },
];

interface Idea {
  title: [he: string, en: string];
  question: FirstQuestion;
  key: Key;
  conceptId: string;
  views: Record<Way, { he: string; en: string; picture?: LessonFigure }>;
}

const strip = (y: number, width: number, tone: 'main' | 'accent' | 'none') => ({
  points: [[0.5, y], [0.5 + width, y], [0.5 + width, y + 1], [0.5, y + 1]] as Array<[number, number]>,
  tone,
});
const square = (x: number, y: number, tone: 'main' | 'accent') => ({
  points: [[x, y], [x + 0.9, y], [x + 0.9, y + 0.9], [x, y + 0.9]] as Array<[number, number]>,
  tone,
});

const IDEAS: [Idea, Idea] = [
  {
    title: ['עלייה של 20% ואז ירידה של 20%', 'Up 20%, then down 20%'],
    conceptId: 'arithmetic',
    question: {
      prompt_he: 'מחיר של 200 שקלים עלה ב־10%, ואחר כך ירד ב־10%. מה המחיר עכשיו?',
      prompt_en: 'A price of 200 shekels goes up by 10%, and then down by 10%. What is the price now?',
    },
    key: { accept: ['198'] },
    views: {
      numbers: {
        he: 'נבדוק עם כמה מספרים, בכל פעם עולים ב־20% ואז יורדים ב־20%:\n\n- 100 עולה ל־120, ויורד ל־96.\n- 50 עולה ל־60, ויורד ל־48.\n- 10 עולה ל־12, ויורד ל־9.6.\n\nבכל פעם מסיימים קצת מתחת להתחלה.',
        en: 'Try it with a few numbers, each time up 20% and then down 20%:\n\n- 100 goes up to 120, then down to 96.\n- 50 goes up to 60, then down to 48.\n- 10 goes up to 12, then down to 9.6.\n\nEach time we end a little below the start.',
      },
      graph: {
        he: 'עקבו אחרי הקו: הוא עולה, ואז יורד. הירידה מתחילה ממקום גבוה יותר, ולכן היא גדולה יותר מהעלייה. הקו נגמר מתחת לקו המקווקו של ההתחלה.',
        en: 'Follow the line: it goes up, then down. The fall starts from a higher place, so it is bigger than the rise. The line ends below the dashed line of the start.',
        picture: {
          type: 'plot',
          x: [0, 2.4],
          y: [80, 130],
          segments: [
            { from: [0, 100], to: [2.4, 100], dashed: true, tone: 'none' },
            { from: [0, 100], to: [1, 120] },
            { from: [1, 120], to: [2, 96], tone: 'warm' },
          ],
          points: [
            { at: [0, 100] },
            { at: [1, 120], text: '120' },
            { at: [2, 96] },
          ],
          labels: [{ at: [2, 90], text: '96' }],
          yticks: [100],
          alt_he: 'קו שעולה מ-100 ל-120 ואז יורד ל-96, מתחת לקו ההתחלה.',
          alt_en: 'A line that goes up from 100 to 120 and then down to 96, below the starting line.',
        },
      },
      drawing: {
        he: 'הפס העליון הוא המחיר בהתחלה. הוספנו לו חמישית ממנו וקיבלנו את הפס האמצעי. עכשיו מורידים חמישית מהפס האמצעי. הוא ארוך יותר, ולכן גם החמישית שלו ארוכה יותר, והפס התחתון קצר מהעליון.',
        en: 'The top strip is the price at the start. We add a fifth of it and get the middle strip. Now we cut a fifth off the middle strip. It is longer, so its fifth is longer too, and the bottom strip is shorter than the top one.',
        picture: {
          type: 'shape',
          size: [13, 5.5],
          polygons: [
            strip(4, 10, 'main'),
            strip(2.3, 10, 'main'),
            { points: [[10.5, 2.3], [12.5, 2.3], [12.5, 3.3], [10.5, 3.3]], tone: 'accent' },
            strip(0.6, 9.6, 'main'),
          ],
          segments: [{ from: [10.5, 0.2], to: [10.5, 5.3], dashed: true, tone: 'none' }],
          alt_he: 'שלושה פסים: ההתחלה, אחרי העלייה (הארוך ביותר), ואחרי הירידה (הקצר ביותר).',
          alt_en: 'Three strips: the start, after the rise (the longest), and after the fall (the shortest).',
        },
      },
      life: {
        he: 'חנות מעלה את המחיר של מעיל ב־20%, ואחרי שבוע מכריזה על "20% הנחה". ההנחה היא מהמחיר החדש, הגבוה יותר, ולכן היא שווה יותר כסף מההעלאה. מי שקונה עכשיו משלם פחות מהמחיר המקורי.',
        en: 'A shop raises the price of a coat by 20%, and a week later announces "20% off". The discount is taken from the new, higher price, so it is worth more money than the rise was. Whoever buys now pays less than the original price.',
      },
      words: {
        he: 'אחוז הוא תמיד חלק ממשהו, ולכן כדאי לשאול: חלק ממה? בעלייה לוקחים חלק מהסכום המקורי. בירידה לוקחים אותו חלק, אבל מסכום שכבר גדל. אותו חלק מסכום גדול יותר הוא יותר. לכן הירידה לוקחת יותר ממה שהעלייה נתנה, ומסיימים נמוך יותר.',
        en: 'A percentage is always a part of something, so ask: a part of what? Going up, we take a part of the original amount. Going down, we take the same part, but of an amount that has already grown. The same part of a bigger amount is more. So the fall takes away more than the rise gave, and we end lower.',
      },
    },
  },
  {
    title: ['מה אומר ה־2 בתוך $y=2x+3$', 'What the 2 means in $y=2x+3$'],
    conceptId: 'functions_linear',
    question: {
      prompt_he: 'נתון $y=4x+1$, ו־$x$ גדל מ־5 ל־6. בכמה גדל $y$?',
      prompt_en: 'Take $y=4x+1$, and let $x$ go from 5 to 6. By how much does $y$ grow?',
    },
    key: { accept: ['4'] },
    views: {
      numbers: {
        he: 'נציב כמה מספרים במקום $x$ ונראה מה יוצא:\n\n- $x=1$ נותן 5, ו־$x=2$ נותן 7.\n- $x=6$ נותן 15, ו־$x=7$ נותן 17.\n- $x=10$ נותן 23, ו־$x=11$ נותן 25.\n\nבכל פעם ש־$x$ גדל ב־1, התוצאה גדלה ב־2.',
        en: 'Put a few numbers in for $x$ and see what comes out:\n\n- $x=1$ gives 5, and $x=2$ gives 7.\n- $x=6$ gives 15, and $x=7$ gives 17.\n- $x=10$ gives 23, and $x=11$ gives 25.\n\nEach time $x$ grows by 1, the result grows by 2.',
      },
      graph: {
        he: 'עמדו על הקו וזוזו צעד אחד ימינה: הקו עולה ב־2. נסו ממקום אחר על הקו: שוב עולה ב־2. ה־2 אומר כמה הקו תלול.',
        en: 'Stand on the line and take one step to the right: the line goes up by 2. Try from another place on the line: up by 2 again. The 2 tells how steep the line is.',
        picture: {
          type: 'plot',
          x: [0, 5],
          y: [0, 13],
          curves: [{ f: '2x+3' }],
          segments: [
            { from: [1, 5], to: [2, 5], dashed: true, tone: 'accent' },
            { from: [2, 5], to: [2, 7], tone: 'accent' },
            { from: [3, 9], to: [4, 9], dashed: true, tone: 'accent' },
            { from: [4, 9], to: [4, 11], tone: 'accent' },
          ],
          labels: [
            { at: [2.3, 5.7], text: '2' },
            { at: [4.3, 9.7], text: '2' },
          ],
          xticks: [1, 2, 3, 4],
          alt_he: 'קו ישר שעולה. בכל צעד של 1 ימינה, בשני מקומות שונים, הוא עולה ב-2.',
          alt_en: 'A straight line going up. For each step of 1 to the right, in two different places, it rises by 2.',
        },
      },
      drawing: {
        he: 'בכל ציור יש למטה אותם 3 ריבועים. מעליהם יש שורות של 2 ריבועים: שורה אחת, שתי שורות, שלוש שורות. כל פעם ש־$x$ גדל ב־1, מוסיפים עוד שורה של 2.',
        en: 'Each drawing has the same 3 squares at the bottom. Above them are rows of 2 squares: one row, two rows, three rows. Each time $x$ grows by 1, one more row of 2 is added.',
        picture: {
          type: 'shape',
          size: [13, 5],
          polygons: [1, 2, 3].flatMap((rows, i) => [
            ...[0, 1, 2].map((c) => square(0.5 + i * 4.3 + c, 0.8, 'main')),
            ...Array.from({ length: rows }, (_, r) => r + 1).flatMap((r) =>
              [0, 1].map((c) => square(0.5 + i * 4.3 + c, 0.8 + r, 'accent')),
            ),
          ]),
          labels: [1, 2, 3].map((x, i) => ({ at: [2 + i * 4.3, 0.35] as [number, number], text: `x = ${x}` })),
          alt_he: 'שלושה ציורים. בכל אחד שורה תחתונה של 3 ריבועים, ומעליה שורה אחת, שתיים או שלוש של 2 ריבועים.',
          alt_en: 'Three drawings. Each has a bottom row of 3 squares, with one, two or three rows of 2 squares above it.',
        },
      },
      life: {
        he: 'חשבו על מונית: משלמים 3 שקלים על הכניסה, ועוד 2 שקלים על כל קילומטר. $x$ הוא מספר הקילומטרים ו־$y$ הוא המחיר. עוד קילומטר מוסיף תמיד 2 שקלים, גם בתחילת הנסיעה וגם בסופה.',
        en: 'Think of a taxi: you pay 3 shekels to get in, and 2 more for every kilometre. $x$ is the number of kilometres and $y$ is the price. One more kilometre always adds 2 shekels, at the start of the ride and at its end.',
      },
      words: {
        he: 'יש כאן שני מספרים, ולכל אחד תפקיד אחר. המספר שעומד לבד אומר מאיפה מתחילים, והוא לא משתנה. המספר שצמוד ל־$x$ אומר בכמה התוצאה גדלה בכל פעם ש־$x$ גדל באחד. במשפט אחד: המספר שליד $x$ הוא קצב הגידול.',
        en: 'There are two numbers here, and each has its own job. The number that stands alone says where we start, and it never changes. The number next to $x$ says by how much the result grows each time $x$ grows by one. In one sentence: the number next to $x$ is how fast it grows.',
      },
    },
  },
];

/** An answer to "where are you at home?": a place in `AREAS`, or null for "not sure". */
export type Area = number | null;
export interface Choice {
  strong: Area;
  weak: Area;
}

/** The first idea is told in the way we guess. The second in another one, to compare. */
function waysToTry({ strong, weak }: Choice): [Way, Way] {
  const hard = weak === null || weak === strong ? null : AREA_WAYS[weak];
  const first = strong === null ? (hard === 'numbers' ? 'life' : 'numbers') : AREA_WAYS[strong]!;
  const from = AREA_WAYS.indexOf(first);
  const second = [1, 2, 3, 4]
    .map((step) => AREA_WAYS[(from + step) % AREA_WAYS.length]!)
    .find((way) => way !== hard)!;
  return [first, second];
}

export function explanationsFor(choice: Choice): [Explanation, Explanation] {
  const ways = waysToTry(choice);
  const tell = (i: 0 | 1): Explanation => {
    const { title, question, views } = IDEAS[i];
    const view = views[ways[i]];
    return {
      ...question,
      title_he: title[0],
      title_en: title[1],
      body_he: view.he,
      body_en: view.en,
      picture: view.picture,
    };
  };
  return [tell(0), tell(1)];
}

/** A place in the options, or typed text. Null: "I don't know". */
export type Given = number | string | null;

function isRight(key: Key, given: Given): boolean {
  if ('correct' in key) return given === key.correct;
  return typeof given === 'string' && checkTry({ accept: key.accept }, given).right;
}

export function eventsFrom(
  answers: Choice & { ideas: Given[]; clearer: Clearer; solve: Given[] },
): WayEvent[] {
  const ways = waysToTry(answers);
  const { strong, weak, clearer } = answers;
  const clear = clearer === 'first' ? ways[0] : clearer === 'second' ? ways[1] : null;
  return [
    ...(strong === null ? [] : [{ key: 'first:strong', kind: 'strong' as const, way: AREA_WAYS[strong]! }]),
    // The same area twice says nothing about which one is harder.
    ...(weak === null || weak === strong
      ? []
      : [{ key: 'first:weak', kind: 'weak' as const, way: AREA_WAYS[weak]! }]),
    ...(clear ? [{ key: 'first:clearer', kind: 'clearer' as const, way: clear }] : []),
    ...IDEAS.map((idea, i) => ({
      key: `first:idea:${i}`,
      kind: 'understand' as const,
      way: ways[i]!,
      conceptId: idea.conceptId,
      correct: isRight(idea.key, answers.ideas[i] ?? null),
    })),
    ...SOLVE_KEYS.map(({ way, key }, i) => ({
      key: `first:solve:${i}`,
      kind: 'solve' as const,
      way,
      correct: isRight(key, answers.solve[i] ?? null),
    })),
  ];
}
