import { describe, expect, it } from 'vitest';
import { parseRememberRequest } from './remember-request';

const EXAMPLE = 'להתחיל מדוגמה';
const SHORT = 'הסברים קצרים';
const SLOW = 'להסביר לאט';

describe('parseRememberRequest', () => {
  it.each([
    ['תזכור שאני מעדיף להתחיל מדוגמה.', EXAMPLE],
    ['תזכור, אני מעדיפה הסברים קצרים', SHORT],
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
    ['I want you to remember that I prefer examples', 'Start with an example'],
    ['From now on, start with an example and explain it step by step', 'Start with an example; Explain step by step'],
  ])('%s', (message, kept) => expect(parseRememberRequest(message)).toBe(kept));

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
  ])('saves nothing from: %s', (message) => expect(parseRememberRequest(message)).toBeNull());

  // Each message also asks for something that is saved, so only the wording can leak.
  it.each([
    'תזכור שאני דנה כהן ואני מעדיפה דוגמאות',
    'תזכור שאני מעדיף דוגמאות והמספר שלי 050-123-4567',
    'תזכור שאני עם הפרעות קשב ואני צריך דוגמאות',
    'תזכור שאני אוטיסט בן 12 מכיתה ט2 ומעדיף דוגמאות, אני מעדיף דוגמאות',
    'תזכור שאני לומד בתיכון המומצא ואני אוהב דוגמאות',
  ])('keeps only the preference from: %s', (message) =>
    expect(parseRememberRequest(message)).toBe(EXAMPLE));
  it.each([
    'remember that I am Dana Cohen and I like examples',
    'remember I go to Lincoln High and I like examples',
    'my mom died, remember I like examples',
    'remember my insta is danac and I like examples',
  ])('keeps only the preference, or nothing, from: %s', (message) =>
    expect([null, 'Start with an example']).toContain(parseRememberRequest(message)));
});
