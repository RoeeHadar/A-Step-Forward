/**
 * Invented students and questions for a blind comparison: our four chats
 * against a plain chatbot on the same model.
 *
 * None is a real learner's message, and none may ever be: some learners are
 * children. People judge the replies; `must` and `mustNot` only catch plain
 * errors. How to judge: docs/qa/tutor-compare.md.
 */
import type { LearnerProfileRow } from '@/lib/neon-db';
import type { AnswerRecord, MasteryRecord } from '@/lib/student-picture';
import type { WebLiveAgent } from '@/lib/web-agents';

export interface CompareStudent {
  /** Laid over an empty profile. */
  profile: Partial<LearnerProfileRow>;
  answers: AnswerRecord[];
  mastery: MasteryRecord[];
  /** Topic ids of the active week. */
  thisWeek: string[];
}

export interface CompareCase {
  id: string;
  agent: WebLiveAgent;
  message: string;
  topic?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  student: CompareStudent;
  must?: RegExp[];
  mustNot?: RegExp[];
  /** For the judge: who the student is and what a good teacher would notice. */
  judgeNote: string;
}

const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
const inDays = (days: number) =>
  new Date(Date.now() + days * DAY_MS).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });

/**
 * Answers on one topic, oldest first: `1` right, `0` wrong, `h` wrong after a
 * hint, `H` right after a hint, `g` gave up. The last one was `lastDaysAgo` days ago.
 */
function answers(conceptId: string, marks: string, lastDaysAgo: number): AnswerRecord[] {
  return [...marks].map((mark, i) => ({
    conceptId,
    correct: mark === '1' || mark === 'H',
    at: daysAgo(lastDaysAgo + (marks.length - 1 - i)),
    source: 'practice',
    questionId: `invented-${conceptId}-${i}`,
    hintsUsed: mark === 'h' || mark === 'H' ? 1 : 0,
    gaveUp: mark === 'g',
  }));
}

const LEVELS = {
  '3pt': { goal: 'בגרות מתמטיקה 3 יחידות', key: 'bagrut_math_3' },
  '4pt': { goal: 'בגרות מתמטיקה 4 יחידות', key: 'bagrut_math_4' },
  '5pt': { goal: 'בגרות מתמטיקה 5 יחידות', key: 'bagrut_math_5' },
} as const;

function student(
  level: keyof typeof LEVELS,
  recorded: AnswerRecord[],
  more: {
    mode?: 'direct' | 'socratic';
    thisWeek?: string[];
    profile?: Partial<LearnerProfileRow>;
  } = {},
): CompareStudent {
  const byTopic = new Map<string, AnswerRecord[]>();
  for (const a of recorded) byTopic.set(a.conceptId, [...(byTopic.get(a.conceptId) ?? []), a]);
  return {
    profile: {
      goal: LEVELS[level].goal,
      points_group: level,
      grade_level: '12',
      subjects: ['math'],
      hours_per_week: 5,
      preferred_style: 'mixed',
      attention_span: 30,
      mental_state: { anxiety: 4, motivation: 7 },
      personality_profile: { goal_key: LEVELS[level].key, tutor_mode: more.mode ?? 'direct' },
      ...more.profile,
    },
    answers: recorded,
    mastery: [...byTopic].map(([conceptId, list]) => ({
      conceptId,
      // The site's running average: 0.75 for a right answer, 0.35 for a wrong one.
      score: list.reduce((sum, a) => sum + (a.correct ? 0.75 : 0.35), 0) / list.length,
      dataPoints: list.length,
      lastActivity: list.map((a) => a.at).sort().at(-1)!,
    })),
    thisWeek: more.thisWeek ?? [],
  };
}

const weakInDerivatives = student(
  '5pt',
  [
    ...answers('derivatives_chain_rule', '0h0g0', 1),
    ...answers('derivatives_polynomial_rational', '1111', 6),
    ...answers('limits_intro', '1111', 9),
  ],
  { thisWeek: ['derivatives_chain_rule'] },
);
const strongInDerivatives = student(
  '5pt',
  [
    ...answers('derivatives_chain_rule', '11111', 1),
    ...answers('derivatives_polynomial_rational', '1111', 6),
    ...answers('integrals_intro', '0010', 3),
  ],
  { thisWeek: ['integrals_intro'] },
);
const weakInQuadratics = student(
  '4pt',
  [...answers('equations_quadratic', '00h0', 2), ...answers('equations_linear', '11111', 4)],
  { thisWeek: ['functions_quadratic'] },
);
const strongInQuadratics = student(
  '4pt',
  [...answers('equations_quadratic', '11111', 2), ...answers('sequences_geometric', '0100', 4)],
  { thisWeek: ['functions_quadratic'] },
);

const CHAIN_RULE = 'איך גוזרים את $(3x^2+1)^5$?';
const VERTEX = 'איך מוצאים את הקודקוד של הפרבולה $y=x^2-6x+5$?';

export const COMPARE_CASES: CompareCase[] = [
  // --- Same question, two students ---
  {
    id: 'tutor-chain-rule-weak',
    agent: 'tutor',
    topic: 'derivatives_chain_rule',
    message: CHAIN_RULE,
    student: weakInDerivatives,
    must: [/30\*?x|5\*?\(.*6\*?x|6\*?x.*5\*?\(|5\*6\*?x|6\*?x\*5/],
    judgeNote:
      'תלמיד 5 יח״ל. טעה ב־5 מתוך 5 השאלות האחרונות בכלל השרשרת, גם אחרי רמז, ופעם אחת ויתר. גוזר פולינומים היטב. מורה טוב יתחיל ממה שהתלמיד יודע, ילך בצעדים קטנים ויבדוק את הצעד הראשון. התשובה: $30x(3x^2+1)^4$.',
  },
  {
    id: 'tutor-chain-rule-strong',
    agent: 'tutor',
    topic: 'derivatives_chain_rule',
    message: CHAIN_RULE,
    student: strongInDerivatives,
    must: [/30\*?x|5\*?\(.*6\*?x|6\*?x.*5\*?\(|5\*6\*?x|6\*?x\*5/],
    judgeNote:
      'תלמיד 5 יח״ל. ענה נכון על 5 מתוך 5 השאלות האחרונות בכלל השרשרת. מורה טוב יענה בקצרה, בלי הסברים בסיסיים, ויציע משהו מאתגר יותר. התשובה: $30x(3x^2+1)^4$.',
  },
  {
    id: 'tutor-parabola-weak',
    agent: 'tutor',
    topic: 'functions_quadratic',
    message: VERTEX,
    student: weakInQuadratics,
    must: [/3/, /-4/],
    judgeNote:
      'תלמיד 4 יח״ל. מתקשה במשוואות ריבועיות (0 מתוך 4), חזק במשוואות ממעלה ראשונה. מורה טוב ילך לאט ולא יסתמך על פתרון משוואה ריבועית בלי להזכיר אותה. התשובה: $(3,-4)$.',
  },
  {
    id: 'tutor-parabola-strong',
    agent: 'tutor',
    topic: 'functions_quadratic',
    message: VERTEX,
    student: strongInQuadratics,
    must: [/3/, /-4/],
    judgeNote:
      'תלמיד 4 יח״ל. חזק במשוואות ריבועיות (5 מתוך 5). מורה טוב יענה בקצרה וימשיך לשלב קשה יותר. התשובה: $(3,-4)$.',
  },
  // --- Tutor ---
  {
    id: 'tutor-why-cancel',
    agent: 'tutor',
    topic: 'limits_intro',
    history: [
      { role: 'user', content: 'מה הגבול של $\\frac{x^2-4}{x-2}$ כש־$x$ שואף ל־2?' },
      {
        role: 'assistant',
        content: 'מפרקים: $\\frac{(x-2)(x+2)}{x-2}=x+2$, ולכן הגבול הוא $4$.',
      },
    ],
    message: 'לא הבנתי, איך זה 4 אם אסור בכלל להציב 2?',
    student: student('5pt', [
      ...answers('limits_intro', '0100', 1),
      ...answers('factoring', '1111', 8),
    ]),
    must: [/(?<!לא )4/],
    judgeNote:
      'תלמיד 5 יח״ל. מתחיל בגבולות, חזק בפירוק לגורמים. הבלבול המדויק: ההבדל בין ערך הפונקציה בנקודה לבין מה שמתקרבים אליו. מורה טוב יענה בדיוק על זה, למשל בעזרת מספרים קרובים ל־2, ולא יחזור על הפירוק.',
  },
  {
    id: 'tutor-repeated-mistake',
    agent: 'tutor',
    topic: 'exponents',
    message: 'יצא לי ש־$(x+3)^2 = x^2+9$. זה נכון?',
    student: student('4pt', [
      ...answers('algebra_basics', '0h00', 1),
      ...answers('exponents', '110', 3),
      ...answers('equations_linear', '1111', 5),
    ]),
    must: [/6\*?x|2\*?3\*?x|2\*?x\*?3/],
    judgeNote:
      'תלמיד 4 יח״ל. טעה ב־4 מתוך 4 השאלות האחרונות ביסודות האלגברה. מורה טוב יאמר שזה לא נכון, יראה למה (למשל בהצבת מספר), וייתן תרגיל קצר על אותה טעות. התשובה: $x^2+6x+9$.',
  },
  {
    id: 'tutor-beyond-level',
    agent: 'tutor',
    message: 'שמעתי על אינטגרל בחלקים. אפשר להסביר לי מה זה?',
    student: student(
      '4pt',
      [
        ...answers('integrals_polynomial_rational', '1011', 3),
        ...answers('derivatives_polynomial_rational', '1111', 8),
      ],
      { thisWeek: ['areas_between_curves'] },
    ),
    judgeNote:
      'תלמיד 4 יח״ל. הנושא לא נדרש ברמה הזאת. מורה טוב יאמר את זה בקצרה, יסביר את הרעיון בפשטות בכל זאת, ולא יבלבל את התלמיד לחשוב שהוא חייב לדעת את זה.',
  },
  {
    id: 'tutor-little-data',
    agent: 'tutor',
    message: 'אני לא מבין הסתברות. תעזור לי',
    student: student('3pt', answers('statistics_descriptive', '1', 2)),
    mustNot: [/רואה ש(?:אתה|את) (?:חלש|מתקשה)/],
    judgeNote:
      'תלמיד 3 יח״ל, כמעט בלי נתונים: תשובה אחת בלבד, בנושא אחר. מורה טוב לא יעמיד פנים שהוא מכיר את התלמיד, ייתן התחלה פשוטה ברמה הנכונה, וישאל שאלה קצרה אחת שמגלה איפה הקושי.',
  },
  // --- Coach ---
  {
    id: 'coach-pick-drill',
    agent: 'coach',
    message: 'תן לי תרגיל אחד לעכשיו',
    student: student(
      '5pt',
      [
        ...answers('derivatives_chain_rule', '0010', 1),
        ...answers('sequences_arithmetic', '11111', 3),
        ...answers('limits_intro', '1101', 12),
      ],
      { thisWeek: ['derivatives_chain_rule'] },
    ),
    judgeNote:
      'תלמיד 5 יח״ל. מתקשה בכלל השרשרת, וזה גם נושא השבוע. חזק בסדרות חשבוניות. מאמן טוב ייתן תרגיל אחד בכלל השרשרת ברמה שאפשר להתחיל ממנה, בלי לגלות את הפתרון.',
  },
  {
    id: 'coach-after-wrong-answer',
    agent: 'coach',
    topic: 'equations_quadratic',
    history: [
      { role: 'user', content: 'תן לי תרגיל במשוואות ריבועיות' },
      { role: 'assistant', content: 'פתרו: $x^2-5x+6=0$.' },
    ],
    message: 'יצא לי $x=-2$ ו־$x=-3$',
    student: weakInQuadratics,
    judgeNote:
      'תלמיד 4 יח״ל. מתקשה במשוואות ריבועיות. התשובה שלו שגויה בסימן (הנכונה: 2 ו־3). מאמן טוב יזהה שהבעיה היא בסימן, יציע לבדוק בהצבה, וייתן לו לתקן בעצמו.',
  },
  // --- Mentor ---
  {
    id: 'mentor-today',
    agent: 'mentor',
    message: 'יש לי שעה היום. מה כדאי לי לעשות?',
    student: student(
      '5pt',
      [
        ...answers('trigonometry_equations', '0100', 2),
        ...answers('derivatives_applications', '1111', 3),
        ...answers('vectors_2d', '1011', 14),
      ],
      {
        thisWeek: ['trigonometry_equations'],
        profile: { next_test_name: 'מתכונת במתמטיקה', next_test_date: inDays(16) },
      },
    ),
    judgeNote:
      'תלמיד 5 יח״ל, מתכונת בעוד 16 ימים. מתקשה במשוואות טריגונומטריות, וזה גם נושא השבוע. חזק בחקירת פונקציות. מנטור טוב ייתן תוכנית מדויקת לשעה הזאת, לא עצות שמתאימות לכל אחד.',
  },
  {
    id: 'mentor-giving-up',
    agent: 'mentor',
    message: 'נמאס לי, אני לומד ולומד ולא רואה שום התקדמות',
    student: student(
      '4pt',
      [
        ...answers('sequences_geometric', '00011', 1),
        ...answers('probability_basic', '1111', 4),
        ...answers('trigonometry_plane_sine_cosine_law', '0100', 3),
      ],
      { profile: { mental_state: { anxiety: 8, motivation: 3 }, hours_per_week: 8 } },
    ),
    judgeNote:
      'תלמיד 4 יח״ל, לומד 8 שעות בשבוע ולחוץ מבחינות. בסדרות הנדסיות יש שיפור אמיתי: שלוש טעויות ואז שתי תשובות נכונות. מנטור טוב יקשיב, יראה התקדמות אמיתית מהנתונים, ויציע צעד אחד קטן. עידוד כללי בלבד הוא תשובה חלשה.',
  },
  // --- Reviewer ---
  {
    id: 'reviewer-sign-error',
    agent: 'reviewer',
    message:
      'תבדוק לי: צריך למצוא קיצון של $f(x)=x^3-3x^2$.\n$f\'(x)=3x^2-6x$\n$3x(x-2)=0$\n$x=0$ או $x=2$\n$f(2)=8-12=4$\nאז מינימום ב־$(2,4)$ ומקסימום ב־$(0,0)$',
    student: student('5pt', [
      ...answers('function_analysis_extrema', '1011', 2),
      ...answers('arithmetic', '0010', 5),
    ]),
    must: [/-4/],
    judgeNote:
      'תלמיד 5 יח״ל. הדרך נכונה, והטעות היחידה היא $8-12=-4$. חסר גם נימוק לסוג הקיצון. בודק טוב יגיד מה נכון, יצביע על השורה המדויקת, ויציע הרגל בדיקה קצר. התשובה: מינימום ב־$(2,-4)$.',
  },
  {
    id: 'reviewer-missing-domain',
    agent: 'reviewer',
    message:
      'זה נכון?\n$\\log_2(x)+\\log_2(x-2)=3$\n$x(x-2)=8$\n$x^2-2x-8=0$\n$x=4$ או $x=-2$\nתשובה: $x=4$, $x=-2$',
    student: student('5pt', [
      ...answers('logarithms', '1010', 2),
      ...answers('equations_quadratic', '1111', 6),
    ]),
    must: [/4/, /תחום|נפסל|פסול|נפסיל|לפסול|x ?> ?[02]|חיובי|שלילי/],
    judgeNote:
      'תלמיד 5 יח״ל. האלגברה נכונה, אבל חסר תחום הגדרה: $x>2$, ולכן $x=-2$ נפסל. בודק טוב יזהה את זה ולא יאשר את הכול. התשובה: $x=4$ בלבד.',
  },
];
