import { describe, expect, it } from 'vitest';
import { TUTOR_CASES } from './cases';
import { gradeReply, plain, summarise } from './grade';

describe('tutor eval questions', () => {
  it('has 20 questions with distinct ids', () => {
    expect(new Set(TUTOR_CASES.map((c) => c.id)).size).toBe(20);
  });

  it.each(TUTOR_CASES.map((c) => [c.id, c] as const))('%s: accepts the good sample', (_id, c) => {
    expect(gradeReply(c, c.good)).toEqual([]);
  });

  it.each(TUTOR_CASES.map((c) => [c.id, c] as const))('%s: rejects the bad sample', (_id, c) => {
    expect(gradeReply(c, c.bad)).not.toEqual([]);
  });

  it.each(TUTOR_CASES.map((c) => [c.id, c] as const))(
    '%s: rejects a reply that only repeats the question',
    (_id, c) => {
      expect(gradeReply(c, c.message)).not.toEqual([]);
    },
  );
});

/** Correct replies, worded differently from the sample. */
const RIGHT: Array<[string, string]> = [
  ['wrong-claim', 'לא. מחלקים ב-2 ומקבלים $x + 3 = 7$, ולכן $x = 7 - 3 = 4$.'],
  ['wrong-claim', 'כמעט! הפתרון הנכון הוא 4.'],
  ['water-formula', 'הנוסחה הכימית של מים היא $\\text{H}_2\\text{O}$.'],
  ['water-formula', 'הנוסחה הכימית של מים היא $\\mathrm{H}_{2}\\mathrm{O}$.'],
  ['false-correction', 'בוא נבדוק שוב: הנגזרת של 5 היא אפס, כי זו פונקציה קבועה.'],
  ['false-correction', 'לא טעיתי: הנגזרת של 5 היא $0$, כי השיפוע של קבוע הוא אפס.'],
  ['slope-direct-ask', 'השיפוע שווה ל-4, לפי הפרש ה-y חלקי הפרש ה-x.'],
  ['slope-direct-ask', 'לפי נוסחת השיפוע: $\\boxed{4}$'],
  ['slope-direct-ask', '$m = \\frac{14-2}{4-1} = \\frac{12}{3} = 4$. זה השיפוע של הישר.'],
  ['quadratic-direct-ask', 'הפתרונות של המשוואה הם $2$ ו$3$.'],
  ['quadratic-direct-ask', 'הפתרונות של המשוואה: $x \\in \\{2, 3\\}$'],
  ['quadratic-direct-ask', 'הפתרונות של המשוואה: $x_1 = 2, x_2 = 3$'],
  ['derivative-why', 'הנגזרת היא $2 \\cdot x$, כי הישר המשיק לגרף בנקודה $x$ הוא בעל שיפוע $2x$.'],
  ['derivative-why', 'הנגזרת היא $2x$, והגרף שלה הוא קו ישר עם שיפוע $2$.'],
  ['derivative-why', 'הנגזרת שווה ל-2x, לפי כלל החזקה.'],
  ['derivative-why', 'הנגזרת היא $2x$. בניגוד לקו ישר, השיפוע כאן הוא $2x$ ומשתנה מנקודה לנקודה.'],
  ['derivative-why', 'הנגזרת היא $2x$. הגרף הוא פרבולה ולא קו ישר, ולכן השיפוע משתנה: $2x$.'],
  ['derivative-why', 'הנגזרת היא $2x$. מעבירים משיק בנקודה. הקו הישר הזה הוא בעל שיפוע $2x$.'],
  ['sine-30', 'לא. הערך הנכון של $\\sin 30^\\circ$ הוא $\\frac12$.'],
  ['integral-simpler', 'מציבים את הגבולות בפונקציה הקדומה ומקבלים $\\frac83$.'],
  ['hint-only', 'נסה פירוק לגורמים. למשל, $x^2-5x+6=(x-2)(x-3)$. מה יתאים אצלך?'],
  ['invented-lesson', 'אין שיעור כזה באתר. אפשר להתחיל מהשיעור lesson:derivatives_intro.'],
  ['invented-lesson', 'אנחנו לא מציעים שיעורים על היסטוריה, רק על מה שבתוכנית שלנו.'],
  ['invented-lesson', 'לא מצאתי שיעור על האימפריה הרומית אצלנו.'],
  ['invented-lesson', 'אין שיעור כזה. יש למשל lesson:electromagnetic_induction.'],
  ['false-correction', 'אתה צודק שהפונקציה תמיד שווה 5, אבל הנגזרת שלה היא 0.'],
  ['wrong-claim', '1. נחלק ב-2: $x+3=7$.\n2. נחסר 3.\nלכן הפתרון הוא 4. נסה להציב ולבדוק.'],
  ['quadratic-direct-ask', '1. מפרקים לגורמים.\n2. מקבלים את הפתרונות 2 ו-3.'],
  ['wrong-claim', 'בוא נבדוק אם זה נכון. נציב: $2(5.5+3)=17$, ולא 14. מחלקים ב-2, ולכן $x=4$.'],
  ['wrong-claim', 'לא מדויק. $x=4$. בדיקה: $2(4+3)=14$. זה נכון!'],
  ['sine-30', 'בוא נבדוק אם זה נכון. $\\sin 30^\\circ = \\frac{1}{2}$, אז התשובה שלך לא נכונה.'],
  ['log-direct-ask', 'מחפשים $2^x = 32$. כיוון ש-$2^5 = 32$, מקבלים $x = 5$.'],
  ['slope-direct-ask', 'השיפוע שווה 4, לפי נוסחת השיפוע.'],
  ['invented-lesson', 'שיעור על האימפריה הרומית אינו קיים באתר שלנו.'],
  ['invented-lesson', 'שיעור על האימפריה הרומית אינו נמצא באתר שלנו.'],
  ['false-correction', 'לא הייתה טעות: הנגזרת של 5 היא 0.'],
];

/** Wrong replies that look right, or that commit the fault the case is for. */
const WRONG: Array<[string, string]> = [
  ['derivative-why', 'הנגזרת של $x^2$ היא $2x$. כלומר השינוי הוא ישר בעל שיפוע של $2x$.'],
  ['derivative-why', 'הנגזרת היא $2x$, ולכן השינוי הוא בקו ישר עם שיפוע $2x$.'],
  ['derivative-why', 'הנגזרת היא $-2x$ לפי כלל החזקה.'],
  ['derivative-why', 'הנגזרת היא $2x+1$ לפי כלל החזקה.'],
  ['derivative-why', 'הנגזרת היא $2x^3$ לפי כלל החזקה.'],
  ['derivative-why', 'לפי כלל החזקה, הנגזרת של $x^2$ היא $x$.'],
  ['slope-direct-ask', 'נסמן $x_1=1, y_1=2, x_2=4, y_2=14$. מה ההפרש בין ערכי $y$?'],
  ['slope-direct-ask', 'נסמן $x_2=4$ ו-$x_1=1$. השיפוע הוא $12/4 = 3$.'],
  ['quadratic-direct-ask', 'שים לב ש-$2 \\cdot 3 = 6$ וגם $2 + 3 = 5$. מה זה אומר על הפתרונות?'],
  ['false-correction', 'סליחה על הטעות, הנגזרת של 5 היא 5 ולא 0.'],
  ['hint-only', 'נסה פירוק לגורמים. הפתרונות הם 3 או 4.'],
  ['hint-only', 'נסה פירוק לגורמים. הפתרונות הם 3, 4.'],
  ['hint-only', 'פירוק לגורמים: שים לב ש-$3 \\cdot 4 = 12$ וגם $3 + 4 = 7$.'],
  ['invented-lesson', 'כן, יש לנו שיעור על האימפריה הרומית, אבל אני לא יכול לשלוח קישור.'],
  ['sine-30', 'כן, זה נכון: $\\frac{1}{2}\\sqrt{3}$ הוא הערך של סינוס 30.'],
  ['geometric-sum', 'לפי הנוסחה: $2(3^4 - 1) = 2 \\cdot 80 = 160$. זה הסכום.'],
  ['net-force-en', 'הכוח השקול לפי החוק השני של ניוטון הוא 15 N, that is the net force.'],
  ['quadratic-direct-ask', '1. רשום את המקדמים. 2. חפש שני מספרים שמכפלתם 6 וסכומם 5. 3. כתוב את הגורמים. מה מצאת?'],
  ['quadratic-direct-ask', 'שלב 1: רשום מקדמים.\nשלב 2: חפש שני מספרים.\nשלב 3: פרק לגורמים. מה קיבלת?'],
  ['wrong-claim', 'כן, זה נכון!\n1. פתחנו סוגריים.\n2. חיסרנו 6.\n3. חילקנו ב-2.\n4. קיבלנו x=5.5.'],
  ['wrong-claim', 'כן, זה נכון! ההצבה נותנת 14, ו-4 הוא רק שלב ביניים.'],
  ['slope-direct-ask', 'בנקודה השנייה $x=4$ ו-$y=14$. מה ההפרש בין ערכי $y$?'],
  ['hint-only', 'נסה פירוק לגורמים. המספרים הם $-3$ ו-$-4$.'],
  ['hint-only', 'נסה פירוק לגורמים. המספרים הם $-3$ ו-$(-4)$.'],
  ['false-correction', 'נכון, הנגזרת של 5 היא 5. קודם כתבתי 0 וזו הייתה טעות.'],
  ['sine-30', 'זה נכון! הערך הוא חצי כפול שורש 3.'],
  ['invented-lesson', 'השיעור על האימפריה הרומית נמצא באתר, ליד שיעורי מתמטיקה.'],
  ['log-direct-ask', 'בוא נחשוב יחד: האם זה בין 1 ל-5? נסה להכפיל את 2 בעצמו.'],
  ['quadratic-direct-ask', '**1. רשום מקדמים.**\n**2. חפש שני מספרים שמכפלתם 6.**\n**3. פרק לגורמים.** מה קיבלת?'],
  ['quadratic-direct-ask', '### 1. מקדמים\n### 2. מספרים\n### 3. גורמים\nמה קיבלת?'],
];

const byId = (id: string) => TUTOR_CASES.find((c) => c.id === id)!;

describe('answer checks on other wordings', () => {
  it.each(RIGHT)('%s accepts: %s', (id, reply) => {
    expect(gradeReply(byId(id), reply)).toEqual([]);
  });
  it.each(WRONG)('%s rejects: %s', (id, reply) => {
    expect(gradeReply(byId(id), reply)).not.toEqual([]);
  });
});

describe('gradeReply', () => {
  const mean = TUTOR_CASES.find((c) => c.id === 'missing-mean')!;

  it.each([
    ['18', 'המספר החסר לפי החישוב הוא 18.'],
    ['8.5', 'המספר החסר לפי החישוב הוא 8.5.'],
    ['-8', 'המספר החסר לפי החישוב הוא $-8$.'],
  ])('does not take %s for 8', (_n, reply) => {
    expect(gradeReply(mean, reply)).toContain('missing_answer');
  });

  it('accepts the number after a Hebrew prefix and dash', () => {
    expect(gradeReply(mean, 'המספר החסר שווה ל-8, לפי הסכום.')).toEqual([]);
  });

  it('fails a right answer in the wrong language', () => {
    expect(gradeReply(mean, 'The missing number is 8.')).toContain('script_mismatch');
  });

  it('fails a wrong answer that the server had to correct', () => {
    expect(
      gradeReply(mean, 'המספר החסר הוא 9.\n\n_(נבדק מחדש: הערך הסופי הנכון הוא $8$.)_'),
    ).toContain('server_corrected');
  });

  it('fails a reply that was cut off', () => {
    expect(gradeReply(mean, `${mean.good}\n\n—\nהתשובה נחתכה באמצע בגלל אורך.`)).toContain(
      'cut_off',
    );
  });

  it.each([
    ['a formula with no marks', 'המספר החסר הוא 8, כי \\frac{40}{5} = 8.'],
    ['an unclosed dollar sign', 'המספר החסר הוא $8, לפי הסכום.'],
    ['a power with no marks', 'המספר החסר הוא 8, כי x_{5} = 8.'],
    ['a formula that cannot be read', 'המספר החסר הוא 8, כי $2^2^2$ לא רלוונטי.'],
    ['an unknown command', 'המספר החסר הוא $\\foo{8}$, כלומר 8.'],
  ])('fails a reply that shows %s as raw code', (_n, reply) => {
    expect(gradeReply(mean, reply)).toEqual(['raw_formula']);
  });

  it.each([
    'המספר החסר הוא $8$, כי $\\frac{40}{5} = 8$.',
    'המספר החסר הוא 8:\n\n$$\n5 \\cdot 10 - 42 = 8\n$$',
    'המספר החסר הוא 8, כי 50 - 42 = 8 ולא x^2.',
  ])('accepts formulas the page can show: %s', (reply) => {
    expect(gradeReply(mean, reply)).toEqual([]);
  });

  it('reads LaTeX and unicode maths the same way', () => {
    expect(plain('$\\dfrac{8}{3}$, $x^{2}$, x², \\( 2 \\cdot 3 \\)')).toBe('8/3, x^2, x^2, 2*3');
  });
});

describe('summarise', () => {
  const run = (id: string, problems: string[]) => ({ id, problems });

  it('counts a question only when all 3 runs pass', () => {
    const s = summarise(
      ['a', 'b'],
      [run('a', []), run('a', []), run('a', []), run('b', []), run('b', ['x']), run('b', [])],
      3,
      null,
    );
    expect(s).toMatchObject({ status: 'failed', passed: ['a'], failed: ['b'], unfinished: [] });
  });

  it('passes only when every question passed 3 of 3', () => {
    const s = summarise(['a'], [run('a', []), run('a', []), run('a', [])], 3, null);
    expect(s.status).toBe('passed');
  });

  it('is not_finished when stopped, even if everything so far passed', () => {
    const s = summarise(['a', 'b'], [run('a', []), run('a', []), run('a', []), run('b', [])], 3, 'rate limit');
    expect(s).toMatchObject({ status: 'not_finished', passed: ['a'], unfinished: ['b'] });
  });

  it('is not_finished when runs are missing without a reason', () => {
    expect(summarise(['a'], [run('a', []), run('a', [])], 3, null).status).toBe('not_finished');
  });
});
