import { describe, expect, it } from 'vitest';
import { hintsForQuestion } from './practice-hints';

const steps = (...s: string[]) => s.map((x, i) => `**שלב ${i + 1} — ${x}`).join('\n\n');
const hints = (explanation: string, answers: string[], kind = 'numeric') =>
  hintsForQuestion({ explanationHe: explanation, explanationEn: explanation, answers, kind }).map(
    (h) => h.he,
  );

describe('hintsForQuestion', () => {
  it('gives the first steps of the solution, not the last and not the exam tips', () => {
    const text = `${steps(
      'גזירה.** $f(x)=6x^2+2x-5$ היא הנגזרת.',
      'הצבת $x=2$.** מציבים בנגזרת את הנקודה.',
      'חישוב.** $f(2)=23$.',
    )}\n\n**תשובה:** 23\n\n**טיפ לבחינה.** לסמן כל צעד.`;
    expect(hints(text, ['23'])).toEqual([
      'גזירה: $f(x)=6x^2+2x-5$ היא הנגזרת.',
      'הצבת $x=2$: מציבים בנגזרת את הנקודה.',
    ]);
  });

  it.each([
    ['$2x=12\\Rightarrow x=6$.', '6'],
    ['$k^2=16$, ולכן $k=\\pm4$.', '4'],
    ['קבלו $3$.', '3'],
    ['זווית מרכזית 100, חצי: $50^\\circ$', '50'],
    ['זווית ההיקף היא מחצית מהזווית המרכזית, כלומר $50^{\\circ}$ בדיוק.', '50°'],
    ['האיבר האמצעי הוא $ab$ כאן.', 'ab'],
    ['נכתוב את זה כחזקה $4^{-x}$ ונשווה.', '-x'],
    ['מכאן $d=5$, ולכן $y=5$.', 'y=5'],
    ['נקבל $20 x^{3} - 6 x^{2} + 7$ אחרי גזירה.', '20 x^{3} - 6 x^{2} + 7'],
  ])('stops before a step that gives the answer: %s', (leak, answer) => {
    const text = steps('הכלל.** כותבים את הנוסחה המתאימה.', `חישוב.** ${leak}`, 'סיום.** זהו.');
    expect(hints(text, [answer])).toEqual(['הכלל: כותבים את הנוסחה המתאימה.']);
  });

  it('shows at most half of the solution of an open question', () => {
    const text = steps('א.** נסמן $u=x^2$.', 'ב.** נגזור את $u$.', 'ג.** נכפול.', 'ד.** נפשט.');
    expect(hints(text, [], 'open')).toHaveLength(2);
  });

  it('gives no hint for true or false, nor a step that only points at the lesson', () => {
    const text = steps('הכלל.** השתמשו בנוסחת השיעור.', 'חישוב.** מחשבים.', 'סיום.** זהו.');
    expect(hints(text, ['7'])).toEqual([]);
    expect(hints(steps('א.** נסמן $u=x^2$.', 'ב.** נגזור.'), [], 'true_false')).toEqual([]);
  });

  it('gives nothing when the two languages do not match', () => {
    const he = steps('א.** נסמן $u=x^2$.', 'ב.** נגזור.');
    expect(
      hintsForQuestion({
        explanationHe: he,
        explanationEn: 'Just do it.',
        answers: ['1'],
        kind: 'numeric',
      }),
    ).toEqual([]);
  });
});
