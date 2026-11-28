import { describe, expect, it } from 'vitest';
import { classifyFetchError, classifyHttpStatus } from './llm-provider';
import { buildChatFailureMessage } from './learner-llm-errors';

describe('classifyHttpStatus', () => {
  it('maps 429 to rate_limited', () => {
    expect(classifyHttpStatus(429, 'groq').kind).toBe('rate_limited');
  });

  it('maps 413 to context_too_large', () => {
    expect(classifyHttpStatus(413, 'groq').kind).toBe('context_too_large');
  });

  it('maps 503 to provider_error', () => {
    expect(classifyHttpStatus(503, 'groq').kind).toBe('provider_error');
  });
});

describe('classifyFetchError', () => {
  it('maps AbortError to timeout', () => {
    const err = new DOMException('Aborted', 'AbortError');
    expect(classifyFetchError(err).kind).toBe('timeout');
  });
});

describe('buildChatFailureMessage', () => {
  it('returns Hebrew copy with reason and actions when locale is he', () => {
    const msg = buildChatFailureMessage({
      agent: 'tutor',
      locale: 'he',
      failure: { kind: 'context_too_large', status: 413, provider: 'groq' },
      messagePreview: 'מה הסטטוס שלי',
    });
    expect(msg).toContain('אני המורה שלכם');
    expect(msg).toContain('מה קרה');
    expect(msg).toContain('מה לעשות');
    expect(msg).not.toContain('קוד שגיאה');
    expect(msg).toContain('מה הסטטוס שלי');
  });

  // AS-159 r2 (Reviewer P1-2): the HE failure message addresses the learner in plural.
  it.each([
    ['not_configured', 'נסו שוב בעוד דקה, או עיינו ב-**/learn**.'],
    ['auth_failure', 'נסו שוב מאוחר יותר.'],
    ['rate_limited', 'המתינו דקה ושלחו שוב.'],
    ['timeout', 'רעננו ושלחו שוב — שאלה קצרה עוזרת.'],
    ['context_too_large', 'שלחו שוב — שאלה קצרה או שיחה חדשה.'],
    ['provider_error', 'נסו שוב בעוד רגע, או עיינו ב-**/learn**.'],
    ['empty_response', 'שלחו את השאלה שוב.'],
    ['network_error', 'בדקו את החיבור לאינטרנט ורעננו.'],
    ['stream_interrupted', 'שלחו את השאלה שוב.'],
    ['unknown', 'נסו שוב בעוד רגע.'],
  ] as const)('he %s: plural "what to do" line and closing line', (kind, action) => {
    const msg = buildChatFailureMessage({
      agent: 'tutor',
      locale: 'he',
      failure: { kind },
      messagePreview: 'שאלה',
    });
    expect(msg).toContain(`**מה לעשות:** ${action}`);
    expect(msg).toContain('שאלתם: *"שאלה"*');
    expect(msg).toContain('אם השאלה לא נשלחה, נסו שוב. אפשר גם לעיין ב-**/learn**.');
  });

  it('returns English copy when locale is en', () => {
    const msg = buildChatFailureMessage({
      agent: 'tutor',
      locale: 'en',
      failure: { kind: 'timeout', provider: 'groq' },
      messagePreview: 'Will I be ready?',
    });
    expect(msg).toContain("I'm your Tutor");
    expect(msg).toContain('took too long');
    expect(msg).toContain('What happened');
    expect(msg).toContain('Will I be ready?');
  });
});
