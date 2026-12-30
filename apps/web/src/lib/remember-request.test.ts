import { describe, expect, it } from 'vitest';
import { parseRememberRequest } from './remember-request';

describe('parseRememberRequest', () => {
  it.each([
    ['תזכור שאני מעדיף להתחיל מדוגמה.', 'אני מעדיף להתחיל מדוגמה'],
    ['בבקשה תזכרי שיש לי הפרעת קשב', 'יש לי הפרעת קשב'],
    ['מעכשיו תסביר לי בצעדים קצרים', 'מעכשיו תסביר לי בצעדים קצרים'],
    ['Please remember that I like short answers', 'I like short answers'],
    ['From now on, start with an example', 'From now on, start with an example'],
  ])('keeps %s', (message, kept) => expect(parseRememberRequest(message)).toBe(kept));

  it.each([
    'תזכור שהנגזרת של x^2 היא 2x',
    'תזכור ש-x גדול מאפס',
    'remember that x > 0 and solve',
    'אתה תזכור שאני מעדיף דוגמאות?',
    'אני לא מצליח לזכור שיטות אינטגרציה',
    'תזכיר לי מה זה נגזרת',
    'תזכור שקוראים לי דנה כהן',
    'תזכור שאני לומד בתיכון המומצא',
    'remember that my phone is 0500000000',
    'מה זה נגזרת',
    'תזכור שלום',
    `תזכור ש${'אני מעדיף דוגמאות '.repeat(20)}`,
  ])('leaves alone: %s', (message) => expect(parseRememberRequest(message)).toBeNull());
});
