/**
 * The first questions as the student sees them. Safe for the browser: which way
 * of thinking an option or a question stands for is only in `first-questions.ts`.
 */
import type { LessonFigure } from '@/lib/lesson-steps';

export interface FirstQuestion {
  prompt_he: string;
  prompt_en: string;
  figure?: LessonFigure;
  /** Missing: the student types the answer. */
  options_he?: string[];
  options_en?: string[];
}

export interface Explanation extends FirstQuestion {
  title_he: string;
  title_en: string;
  body_he: string;
  body_en: string;
  /** Goes with the explanation, above the question. */
  picture?: LessonFigure;
}

export const AREAS: Array<{ he: string; en: string }> = [
  { he: 'גרפים, ואיך דבר אחד משתנה כשדבר אחר משתנה', en: 'Graphs, and how one thing changes when another does' },
  { he: 'צורות: משולשים, מעגלים, שטחים', en: 'Shapes: triangles, circles, areas' },
  { he: 'קשרים בין גדלים, גם עם אותיות במקום מספרים', en: 'How quantities are connected, also with letters instead of numbers' },
  { he: 'חישובים עם מספרים', en: 'Calculating with numbers' },
  { he: 'לקרוא, להבין ולהסביר במילים', en: 'Reading, understanding and explaining in words' },
];

export const CLEARER = [
  { id: 'first', he: 'ההסבר הראשון', en: 'The first one' },
  { id: 'second', he: 'ההסבר השני', en: 'The second one' },
  { id: 'both', he: 'שניהם באותה מידה', en: 'Both the same' },
  { id: 'neither', he: 'אף אחד מהם', en: 'Neither' },
] as const;
export type Clearer = (typeof CLEARER)[number]['id'];

export const SOLVE_QUESTIONS: FirstQuestion[] = [
  {
    prompt_he: 'הגרף מראה את גובה המים בבריכה לאורך היום. מתי המים עלו הכי מהר?',
    prompt_en: 'The graph shows the height of the water in a pool over a day. When did the water rise fastest?',
    figure: {
      type: 'plot',
      x: [0, 8],
      y: [0, 8],
      segments: [
        { from: [0, 1], to: [2, 2] },
        { from: [2, 2], to: [4, 6] },
        { from: [4, 6], to: [6, 7] },
        { from: [6, 7], to: [8, 5] },
      ],
      xticks: [2, 4, 6, 8],
      xlabel_he: 'שעות',
      xlabel_en: 'hours',
      ylabel_he: 'גובה המים',
      ylabel_en: 'height of the water',
      alt_he: 'קו שעולה מ-1 ל-2 בין 0 ל-2, מ-2 ל-6 בין 2 ל-4, מ-6 ל-7 בין 4 ל-6, ויורד ל-5 עד 8.',
      alt_en: 'A line from 1 to 2 between hours 0 and 2, from 2 to 6 between 2 and 4, from 6 to 7 between 4 and 6, then down to 5 at hour 8.',
    },
    options_he: ['בין 0 ל־2', 'בין 2 ל־4', 'בין 4 ל־6', 'בין 6 ל־8'],
    options_en: ['Between 0 and 2', 'Between 2 and 4', 'Between 4 and 6', 'Between 6 and 8'],
  },
  {
    prompt_he: 'מה השטח של המשולש הצבוע?',
    prompt_en: 'What is the area of the coloured triangle?',
    figure: {
      type: 'shape',
      size: [8, 5.6],
      polygons: [
        { points: [[1, 1], [7, 1], [7, 5], [1, 5]], tone: 'none' },
        { points: [[1, 1], [7, 1], [3, 5]], tone: 'main' },
      ],
      labels: [
        { at: [4, 0.4], text: '6' },
        { at: [0.5, 3], text: '4' },
      ],
      alt_he: 'מלבן ברוחב 6 ובגובה 4. בתוכו משולש צבוע: הבסיס הוא הצלע התחתונה, והקודקוד על הצלע העליונה.',
      alt_en: 'A rectangle 6 wide and 4 high. Inside it a coloured triangle: its base is the bottom side and its top is on the upper side.',
    },
  },
  {
    prompt_he: 'שכר של עובדת הוא $a$ שקלים לשעה. היום היא עבדה 3 שעות וקיבלה גם תוספת אחת של $b$ שקלים. כמה כסף קיבלה היום?',
    prompt_en: 'A worker earns $a$ shekels an hour. Today they worked 3 hours and also got one bonus of $b$ shekels. How much did they get today?',
    options_he: ['$3a+b$', '$3(a+b)$', '$a+3b$', '$3ab$'],
    options_en: ['$3a+b$', '$3(a+b)$', '$a+3b$', '$3ab$'],
  },
  { prompt_he: 'כמה הם 15% מ־60?', prompt_en: 'How much is 15% of 60?' },
  {
    prompt_he: 'כל מי שעברו את המבחן הכינו את כל שיעורי הבית. דנה הכינה את כל שיעורי הבית. מה אפשר לומר בוודאות?',
    prompt_en: 'Everyone who passed the test did all the homework. Dana did all the homework. What can be said for certain?',
    options_he: ['דנה עברה את המבחן', 'דנה לא עברה את המבחן', 'אי אפשר לדעת אם דנה עברה'],
    options_en: ['Dana passed the test', 'Dana did not pass the test', 'We cannot know if Dana passed'],
  },
];
