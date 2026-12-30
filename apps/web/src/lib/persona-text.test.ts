import { describe, expect, it } from 'vitest';
import {
  addPersonaLine,
  askedLines,
  fitPersona,
  PERSONA_ASKED_SECTION as ASKED,
  PERSONA_MAX_CHARS as MAX,
  personaForChat,
  withAskedLines,
} from './persona-text';

const RECENT = 'תצפיות אחרונות';
const DIAGNOSTIC = 'כיול אבחון';
const NOW = new Date('2026-12-30T10:00:00Z');
const add = (text: string, section: string, line: string) => addPersonaLine(text, section, line, NOW);
const full = () => {
  let text = '## איך אני לומד\n- דוגמה קודם';
  for (let i = 0; i < 90; i += 1) text = add(text, RECENT, `תצפית מומצאת מספר ${i} ${'א'.repeat(40)}`);
  return text;
};

describe('addPersonaLine', () => {
  it('keeps the new line and drops the oldest when the text is full', () => {
    const text = full();
    expect(text.length).toBeLessThanOrEqual(MAX);
    expect(text.length).toBeGreaterThan(MAX - 120);
    expect(text).toContain('מספר 89 ');
    expect(text).not.toContain('מספר 0 ');
    expect(text).toContain('- דוגמה קודם');
  });

  it('dates what happened, and a repeat moves to the end', () => {
    const text = ['א', 'ב', 'א'].reduce((t, l) => add(t, RECENT, l), '');
    expect(text).toBe(`## ${RECENT}\n- (2026-12-30) ב\n- (2026-12-30) א`);
  });

  it('the newer of two opposite requests replaces the other', () => {
    const text = ['הסברים קצרים', 'להסביר לאט', 'Detailed explanations'].reduce((x, l) => add(x, ASKED, l), '');
    expect(askedLines(text)).toEqual(['- להסביר לאט', '- Detailed explanations']);
  });

  it('uses the English section when the text has one', () => {
    expect(add('## What I asked to remember\n- short', ASKED, 'examples')).toBe(
      '## What I asked to remember\n- short\n- examples',
    );
  });

  it('a header of thousands of spaces is not slow', () => {
    const start = performance.now();
    fitPersona(`##${' '.repeat(3900)}\ra\rb\n${'x'.repeat(200)}`);
    personaForChat(`##${' '.repeat(3900)}\ra\rb`, 2500);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('a new sign-up test replaces the old one', () => {
    const text = add(add('', DIAGNOSTIC, 'חלש: גבולות'), DIAGNOSTIC, 'חלש: נגזרות');
    expect(text).toBe(`## ${DIAGNOSTIC}\n- חלש: נגזרות`);
  });

  it('puts requests first and keeps the latest eight', () => {
    let text = '## שלי\n- שורה';
    for (let i = 1; i <= 9; i += 1) text = add(text, ASKED, `בקשה ${i}`);
    expect(text.startsWith(`## ${ASKED}\n- בקשה 2\n`)).toBe(true);
    expect(askedLines(text)).toHaveLength(8);
  });

  it("does not cut the student's own text for an event, only for a request", () => {
    const own = `## שלי\n${Array.from({ length: 80 }, (_, i) => `- ${i} ${'ב'.repeat(44)}`).join('\n')}`;
    expect(own.length).toBeGreaterThan(MAX - 60);
    expect(add(own, RECENT, 'משהו '.repeat(20))).toBe(own);
    expect(add(own, ASKED, 'להתחיל מדוגמה')).toContain('- להתחיל מדוגמה');
  });
});

describe('fitPersona and withAskedLines', () => {
  it('cuts at whole lines and leaves a short text exactly as written', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `- line ${i} ${'x'.repeat(30)}`);
    const cut = fitPersona(lines.join('\n'));
    expect(cut.length).toBeLessThanOrEqual(MAX);
    expect(cut.split('\n').every((l) => lines.includes(l))).toBe(true);
    expect(fitPersona('a\n\n\n b ')).toBe('a\n\n\n b ');
    const start = performance.now();
    expect(fitPersona('- x\n'.repeat(100_000)).length).toBeGreaterThan(MAX - 10);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('puts requests back once, even in a full text', () => {
    const text = withAskedLines(`## ${ASKED}\n- שונה\n\n${full()}`, ['- מקורי']);
    expect(text.startsWith(`## ${ASKED}\n- מקורי\n\n`)).toBe(true);
    expect(text).not.toContain('שונה');
    expect(text.length).toBeLessThanOrEqual(MAX);
  });
});

describe('personaForChat', () => {
  const text = [
    `## ${DIAGNOSTIC}\n- חלש: גבולות`,
    `## ${RECENT}\n${Array.from({ length: 9 }, (_, i) => `- תצפית ${i}`).join('\n')}\n- שער שבוע 3: 55\n- המורה דנה כהן עדכן/ה את התוכנית: יותר תרגול`,
    '## איך אני לומד\n- דוגמה קודם',
    `## ${ASKED}\n- תשובות קצרות`,
  ].join('\n\n');

  it('requests, then how they learn, then the newest events', () => {
    const out = personaForChat(text, 2500);
    expect(out.split('\n').filter(Boolean)).toEqual([
      `### ${ASKED}`, '- תשובות קצרות',
      '### איך אני לומד', '- דוגמה קודם',
      `### ${RECENT}`, '- המורה עדכן/ה את התוכנית: יותר תרגול',
      '- תצפית 8', '- תצפית 7', '- תצפית 6', '- תצפית 5', '- תצפית 4',
    ]);
  });

  it('a short limit takes the oldest events, never the requests', () => {
    const out = personaForChat(text, 94);
    expect(out.length).toBeLessThanOrEqual(94);
    expect(out).toContain('- תשובות קצרות');
    expect(out).not.toContain('תצפית 4');
  });

  it('shortens one long paragraph instead of losing it', () => {
    const long = 'אני מעדיף הסברים קצרים. '.repeat(200).trim();
    for (const out of [personaForChat(`## שלי\n${long}`, 2500), personaForChat(long, 2500)]) {
      expect(out.length).toBeLessThanOrEqual(2500);
      expect(out.length).toBeGreaterThan(2450);
      expect(out).toMatch(/(אני|מעדיף|הסברים|קצרים\.)$/);
    }
    expect(fitPersona(long).length).toBeGreaterThan(MAX - 50);
  });

  it('is empty when there is only a sign-up test', () => {
    expect(personaForChat(`## ${DIAGNOSTIC}\n- חלש: גבולות`, 2500)).toBe('');
  });
});
