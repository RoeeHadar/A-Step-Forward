import { describe, expect, it } from 'vitest';
import {
  detectExplicitLanguageRequest,
  detectMessageLanguage,
  languageInstructionBlock,
  resolveResponseLanguage,
} from './chat-response-language';

describe('chat-response-language (ADR-0015)', () => {
  it('detects Hebrew vs English messages', () => {
    expect(detectMessageLanguage('מה החסר בממוצע?')).toBe('he');
    expect(detectMessageLanguage('What is the average?')).toBe('en');
    expect(detectMessageLanguage('123')).toBeNull();
  });

  it('detects explicit language requests', () => {
    expect(detectExplicitLanguageRequest('answer in english please')).toBe('en');
    expect(detectExplicitLanguageRequest('תענה בעברית')).toBe('he');
  });

  it('precedence: explicit > message > profile > UI', () => {
    expect(
      resolveResponseLanguage({
        message: 'תענה באנגלית מה זה נגזרת',
        profileLang: 'he',
        uiLocale: 'he',
      }),
    ).toBe('en');

    expect(
      resolveResponseLanguage({
        message: 'What is a derivative?',
        recentUserMessages: ['תענה בעברית'],
        profileLang: 'he',
        uiLocale: 'he',
      }),
    ).toBe('en');

    expect(
      resolveResponseLanguage({
        message: 'ok',
        recentUserMessages: ['מה לומדים הלאה'],
        profileLang: 'en',
        uiLocale: 'en',
      }),
    ).toBe('he');

    expect(
      resolveResponseLanguage({
        message: '?',
        profileLang: 'en',
        uiLocale: 'he',
      }),
    ).toBe('en');

    expect(
      resolveResponseLanguage({
        message: '?',
        profileLang: null,
        uiLocale: 'he',
      }),
    ).toBe('he');
  });

  it.each([
    'אל תענה לי באנגלית',
    'למה אתה עונה לי באנגלית?',
    'למה את עונה לי שוב באנגלית',
    'די עם האנגלית',
    'בלי אנגלית בבקשה',
    'למה אתה לא עונה לי בעברית?',
    'אתה לא עונה לי בעברית',
    'לא ענית לי בעברית',
    'אתה לא מדבר עברית נכונה',
    'זה לא עברית תקינה',
    'למה אתה כותב לי בעברית כל כך גרועה?',
    'למה התשובות בעברית לא ברורות?',
    'you are not answering in Hebrew',
    "why don't you answer in Hebrew?",
    'why is your Hebrew so bad?',
    'תפסיק לדבר איתי באנגלית',
    'אני רוצה שתפסיק לענות באנגלית',
    'אני מבקש שלא תענה באנגלית',
    'אפשר להפסיק עם התשובות באנגלית?',
    'תסביר בלי מילים באנגלית',
    'תסביר את זה בלי להשתמש באנגלית',
    'תפסיק לכתוב לי מונחים באנגלית',
    'please stop using English',
    'why is this in english',
    "I don't understand English",
    'hebrew please',
    'אל תערבב עברית ואנגלית',
    'אל תענה לי בעברית שבורה',
    'אל תדבר איתי בעברית של גוגל טרנסלייט',
    'stop writing broken Hebrew',
    "don't mix english and hebrew",
    'קיבלתי הסבר באנגלית ואני לא מבין אותו',
    'אם תענה באנגלית אני לא אבין',
    'אני לא רוצה שתענה לי באנגלית',
    'Given f(x), find all extreme points. איך?',
    'What does derivative mean? explain in Hebrew please',
    'I have a word problem, please explain in Hebrew',
    "Please don't answer in English",
    'why are you answering in English?',
  ])('reads "%s" as a request for Hebrew', (message) => {
    // The interface is set to English, so only the request itself can give Hebrew.
    expect(resolveResponseLanguage({ message, uiLocale: 'en' })).toBe('he');
  });

  it.each([
    'תענה באנגלית',
    'תסביר לי בבקשה באנגלית מה זה גבול',
    'לא הבנתי, תסביר באנגלית',
    'באנגלית בבקשה',
    'explain limits in English please',
    'אל תענה לי בעברית',
    'לא הבנתי כלום בעברית, אפשר באנגלית?',
    'מה פירוש המילה הזאת? תענה באנגלית',
    'אפשר לענות לי באנגלית?',
    'עדיף לי באנגלית',
    'אני רוצה שתענה לי באנגלית',
    'תסביר לי את הפתרון באנגלית',
    'אפשר לקבל תשובה באנגלית',
    'בוא נדבר באנגלית',
    'explain in English, not Hebrew',
    'Answer in English instead of Hebrew',
    'switch from Hebrew to English',
    "My Hebrew isn't great, please explain derivatives",
    "I can't read Hebrew",
    'דבר איתי אנגלית',
    "don't use hebrew",
    'why is the answer in Hebrew?',
    'how do you say derivative in Hebrew?',
  ])('still gives English for "%s"', (message) => {
    expect(resolveResponseLanguage({ message, uiLocale: 'he' })).toBe('en');
  });

  it.each([
    'איך אומרים נגזרת באנגלית?',
    'מה פירוש המילה derivative באנגלית?',
    'התרגיל בספר שלי כתוב באנגלית, איך פותרים אותו?',
    'רק סיימתי מבחן באנגלית, מה עכשיו במתמטיקה?',
    'אני רוצה 5 יחידות באנגלית ובמתמטיקה',
    'אפשר עזרה בתרגיל באנגלית?',
    'תסביר לי את התרגיל שהוא באנגלית',
  ])('a question about English is not a request for it: "%s"', (message) => {
    expect(resolveResponseLanguage({ message, uiLocale: 'he' })).toBe('he');
  });

  it.each([
    'x^2 - 5x + 6 = 0',
    'f(x)=ln(x)/x',
    '\\int x^2 dx',
    'lim x->inf (x^2+1)/(2x^2-3)',
    '$\\frac{\\sin x}{\\sqrt{x^2+1}}$',
    'sin(2x) + cos(x) = 0',
    'AB = 5 cm, BC = 12 cm',
  ])('a formula alone keeps the language of the chat: "%s"', (message) => {
    expect(resolveResponseLanguage({ message, uiLocale: 'he' })).toBe('he');
    expect(
      resolveResponseLanguage({
        message,
        recentUserMessages: ['Please explain how limits work'],
        uiLocale: 'he',
      }),
    ).toBe('en');
  });

  it.each([
    'תגזור את $\\frac{\\sin x}{\\sqrt{x^2+1}} \\cdot \\ln(\\cos(x))$',
    'תפתור: Find the derivative of the function and its extreme points',
    'מה זה chain rule בעצם',
    'Find the derivative of the function f(x) = x^2 ln x and its extreme points. איך פותרים',
  ])('Hebrew with formulas or English terms is Hebrew: "%s"', (message) => {
    expect(resolveResponseLanguage({ message, uiLocale: 'en' })).toBe('he');
  });

  it('a topic name in English does not turn a Hebrew chat into English', () => {
    const recentUserMessages = ['אפשר לתרגל איתי נגזרות?'];
    const ask = (message: string) =>
      resolveResponseLanguage({ message, recentUserMessages, uiLocale: 'he' });
    expect(ask('chain rule')).toBe('he');
    expect(ask('explain the chain rule')).toBe('en');
  });

  it('languageInstructionBlock mentions resolved language', () => {
    expect(languageInstructionBlock('he')).toContain('Hebrew');
    expect(languageInstructionBlock('en')).toContain('English');
  });
});
