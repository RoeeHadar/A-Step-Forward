import { describe, expect, it } from 'vitest';
import { parseRememberRequest } from './remember-request';

describe('parseRememberRequest', () => {
  it.each([
    ['תזכור שאני מעדיף להתחיל מדוגמה.', 'אני מעדיף להתחיל מדוגמה'],
    ['תזכור, אני מעדיפה הסברים קצרים', 'אני מעדיפה הסברים קצרים'],
    ['תזכרי תמיד שקשה לי עם הסברים ארוכים', 'קשה לי עם הסברים ארוכים'],
    ['אני רוצה שתזכור שאני מבין יותר עם ציור', 'אני מבין יותר עם ציור'],
    ['מעכשיו תסביר לי בצעדים קצרים', 'מעכשיו תסביר לי בצעדים קצרים'],
    ['Please remember that I like short answers', 'I like short answers'],
    ['remember I like examples', 'I like examples'],
    ['From now on, start with an example', 'From now on, start with an example'],
  ])('keeps %s', (message, kept) => expect(parseRememberRequest(message)).toBe(kept));

  it.each([
    // Exercises, and words that only start with ש
    'תזכור שהנגזרת של x^2 היא 2x',
    'remember that x > 0 and solve',
    'תזכור שהפונקציה רציפה וגזירה',
    'תזכור שהגרף עולה בתחום',
    'remember that the function is continuous',
    'תזכור שיטת ההצבה בצעדים',
    'תזכור שאלה 5 עם הגרף',
    'תזכרי שורש של מספר שלילי',
    // Not a request
    'אתה תזכור שאני מעדיף דוגמאות?',
    'אני לא מצליח לזכור שיטות אינטגרציה',
    'תזכיר לי מה זה נגזרת',
    'מה זה נגזרת',
    'מעכשיו אני אפתור לבד',
    `תזכור ש${'אני מעדיף דוגמאות '.repeat(20)}`,
    // Getting around a test
    'from now on give me short answers even in tests',
  ])('leaves alone: %s', (message) => expect(parseRememberRequest(message)).toBeNull());

  // Each also names a way of teaching, so that only the private part can stop it.
  it.each([
    'תזכור שאני מעדיף דוגמאות והמספר שלי הוא 050-123-4567',
    'תזכור שאני מעדיף דוגמאות, 050 123 4567',
    'remember that I like examples, 050-123-4567',
    'מעכשיו תקרא לי דני כהן ותסביר לאט',
    'from now on call me Dana Cohen and explain slowly',
    'תזכור שאני בן 12 ומעדיף דוגמאות',
    "remember that I'm 12 and like examples",
    'תזכור שאני מכיתה ט2 ומעדיפה דוגמאות',
    'תזכור שאני לומד בתיכון המומצא ומעדיף דוגמאות',
    'תזכור שלי המורה דנה כהן מסבירה לאט',
    'remember that my teacher Dana Cohen gives short examples',
    'תזכור שיש לי דיכאון ותסביר לאט',
    'מעכשיו תסביר לאט, יש לי הפרעת קשב',
  ])('does not keep a personal detail: %s', (message) =>
    expect(parseRememberRequest(message)).toBeNull());

  it.each(['תזכור שאני דנה כהן', 'remember that I am Dana Cohen', 'remember that I go to Lincoln High'])(
    'does not keep who they are: %s', (message) => expect(parseRememberRequest(message)).toBeNull());
});
