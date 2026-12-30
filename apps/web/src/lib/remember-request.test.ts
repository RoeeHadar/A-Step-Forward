import { describe, expect, it } from 'vitest';
import { parseRememberRequest } from './remember-request';

const EXAMPLE = 'להתחיל מדוגמה';
const SHORT = 'הסברים קצרים';
const SLOW = 'להסביר לאט';

describe('parseRememberRequest', () => {
  it.each([
    ['תזכור שאני מעדיף להתחיל מדוגמה.', EXAMPLE],
    ['תזכור, אני מעדיפה הסברים קצרים', SHORT],
    ['מעכשיו תסביר לי בקצרה ועם דוגמאות', `${SHORT}; ${EXAMPLE}`],
    ['תזכור שאני מעדיף הסברים קצרים, ותסביר לאט', `${SHORT}; ${SLOW}`],
    ['תזכרי תמיד שקשה לי עם הסברים ארוכים', SHORT],
    ['תזכור שאין לי סבלנות להסברים ארוכים', SHORT],
    ['אני רוצה שתזכור שאני מבין יותר עם ציור', 'להסביר בעזרת ציור או גרף'],
    ['תזכור שאני לומד ויזואלית', 'להסביר בעזרת ציור או גרף'],
    ['תזכור להסביר לי לאט', SLOW],
    ['תזכור שצריך להסביר לי לאט', SLOW],
    ['תזכור לתת לי דוגמאות', EXAMPLE],
    ['תזכרי להתחיל מדוגמה', EXAMPLE],
    ['מעכשיו תסביר לי צעד אחר צעד', 'להסביר צעד אחר צעד'],
    ['מעכשיו תן לי רמז לפני הפתרון', 'לתת רמז לפני הפתרון'],
    ['Please remember that I like short answers', 'Short explanations'],
    ['remember I like examples', 'Start with an example'],
    ['remember to explain slowly', 'Explain slowly'],
    ['from now on short answers', 'Short explanations'],
    ['מעכשיו הסברים קצרים', SHORT],
    ['מעכשיו תסביר לי במילים פשוטות יותר', 'להסביר במילים פשוטות'],
    ['תזכור שאני רוצה שתסביר לי לאט', SLOW],
    ['remember I understand better when you explain slowly', 'Explain slowly'],
    ['remember that I learn best with graphs', 'Explain with a drawing or a graph'],
    ['from now on use short answers', 'Short explanations'],
    ['תזכרי שאני מבינה יותר טוב עם גרפים', 'להסביר בעזרת ציור או גרף'],
    ['I want you to remember that I prefer examples', 'Start with an example'],
    ['From now on, start with an example and explain it step by step', 'Start with an example; Explain step by step'],
  ])('%s', (message, kept) => expect(parseRememberRequest(message).join('; ')).toBe(kept));

  it.each([
    // An exercise or a passing remark
    'תזכור שהנגזרת של x^2 היא 2x',
    'תזכור שהפונקציה רציפה וגזירה',
    'תזכור שהגרף עולה בתחום',
    'תזכור שיטת ההצבה בצעדים',
    'remember that the function is continuous',
    'remember my proof is due tomorrow',
    'מעכשיו נעבור לגרף של הפונקציה',
    'מעכשיו נפתור שאלות על גרפים',
    'מעכשיו הגרף עולה',
    'from now on the graph is shifted up by two',
    'מהיום יש לי עוד יומיים, תסביר מה זה נגזרת',
    'מעכשיו אני אפתור לבד',
    // Not a request to remember
    'אתה תזכור שאני מעדיף דוגמאות?',
    'אני לא מצליח לזכור שיטות אינטגרציה',
    'תזכיר לי מה זה נגזרת',
    'תסביר לי עם דוגמה',
    `תזכור ש${'אני מעדיף דוגמאות '.repeat(20)}`,
    // The opposite must not be stored as the thing itself
    'תזכור שאני לא אוהב דוגמאות',
    'מעכשיו תסביר בלי דוגמאות',
    'מעכשיו אל תיתן לי רמזים',
    "remember that I don't like examples",
    'from now on explain without graphs',
    // Getting around a test
    'מעכשיו תן לי את הפתרון המלא גם במבחן',
    'from now on give me the full answer in the quiz',
  ])('saves nothing from: %s', (message) => expect(parseRememberRequest(message)).toEqual([]));

  it.each([
    'מעכשיו תסביר לי בקצרה ובלי דוגמאות',
    'מעכשיו תסביר לי בקצרה ואל תיתן לי דוגמאות',
    'מעכשיו תן לי פתרון ולא רמז',
    'מעכשיו תפסיק לתת לי רמזים',
    'מעכשיו תפסיק להסביר לי לאט',
    'מעכשיו די עם הדוגמאות, תן לי רק תשובה',
    'תזכור שאני מעדיף הסבר תיאורטי במקום דוגמאות',
    'תזכור שאינני אוהב דוגמאות, תסביר תיאוריה',
    'תזכור שהסברים קצרים מבלבלים אותי ואני צריך יותר',
    'תזכור שהסברים ארוכים מבלבלים אותי, אני צריך משהו אחר',
    'תזכור שאני לא מבין הסברים קצרים אני צריך תשובות ארוכות',
    'from now on skip the examples',
    'from now on avoid examples and explain slowly',
    'from now on give me the answer instead of hints',
    'remember I can’t stand examples, give me rules',
    "remember I don't understand short answers so give me long answers",
    'remember I prefer long explanations over short ones',
    'remember I like examples but not today',
  ])('never stores the opposite: %s', (message) => expect(parseRememberRequest(message)).toEqual([]));

  it.each([
    'remember I need to give a short proof',
    'remember I need to find a simple root',
    'remember I need to use a graph to solve question 3',
    'תזכור שצריך למצוא את השיפוע בגרף',
    'תזכור שאני צריך לכתוב תשובה קצרה בשאלה 3',
    'מעכשיו תן לי דוגמה אחרת',
    'תזכור שאני צריך לענות בפירוט',
    'מעכשיו אני לומד יותר לאט',
    'מהיום אני לומד יותר בשלבים',
    'מעכשיו עדיף לי ללמוד לאט',
    'from now on I learn more slowly',
    'תזכור שאני צריך תשובה מפורטת ולכתוב בשלבים',
    'תזכור שאני צריך דוגמה ולענות בפירוט',
    'תזכור שאני צריך רמז, להתחיל עם שרטוט',
    'remember I need examples and to answer in detail',
    'remember I need a hint and to write step by step',
    'remember I need to have a detailed answer',
    'תזכור שאני מעדיף להתחיל לאט',
    'מעכשיו לענות בפירוט',
    "remember it's easier with a diagram",
    'תזכור שקל לי להבין דוגמאות',
    'תזכור שאני צריך לדוגמה',
    'תזכור שאני צריך להתחיל עם שרטוט',
    'תזכור שאני צריכה להתחיל בשלבים',
    'תזכור שאני צריך להתחיל מדוגמה',
    'מהיום אני רוצה להתחיל לאט',
    'תזכור שאני מבין בגרפים',
    'תזכור שאני מבינה טוב בגרפים',
    'תזכור שקל לי עם גרפים',
    'מעכשיו אני לומד לאט',
    'from now on I learn slowly',
    'תזכור שאני צריך לכתוב תשובה קצרה',
    'תזכור שאני צריכה לתת דוגמה',
    'תזכור שצריך להשתמש בשרטוט',
    'תזכור שאני צריך להסביר צעד אחר צעד',
    'remember I need to answer in detail',
    'מכאן תסביר לי צעד אחר צעד',
    'תזכור שאני אוהבת ציור',
    'remember I love pictures',
    'תזכור שאני מבין דוגמאות',
    'remember that I understand examples',
    'מעכשיו גרפים',
    'מעכשיו תסביר לי גרפים',
    'תזכור שאני צריך ללמוד גרפים',
    'from now on explain graphs',
  ])('a task is not a preference: %s', (message) => expect(parseRememberRequest(message)).toEqual([]));

  it.each([
    'תזכור שאני דנה כהן ואני מעדיפה דוגמאות',
    'תזכור שאני מעדיף דוגמאות והמספר שלי 050-123-4567',
    'תזכור שאני עם הפרעות קשב ואני צריך דוגמאות',
    'remember that I am Dana Cohen and I like examples',
    'my mom died, remember I like examples',
  ])('stores nothing next to a personal detail: %s', (message) =>
    expect(parseRememberRequest(message)).toEqual([]));

  it('answers fast on a long odd message', () => {
    const start = performance.now();
    for (const m of ['תזכור' + ' לי'.repeat(60), 'please '.repeat(28), 'מעכשיו להסביר' + ' לי תמיד'.repeat(22), `${'.'.repeat(100_000)}א`])
      parseRememberRequest(m);
    expect(performance.now() - start).toBeLessThan(200);
  });
});
