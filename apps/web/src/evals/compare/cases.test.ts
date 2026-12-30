import { describe, expect, it } from 'vitest';
import type { LearnerProfileRow } from '@/lib/neon-db';
import { buildStudentPicture } from '@/lib/student-picture';
import { buildStudentBlock } from '@/lib/student-picture-prompt';
import { COMPARE_CASES, type CompareCase } from './cases';
import { check } from './run';

const block = (c: CompareCase) =>
  buildStudentBlock(
    buildStudentPicture({
      profile: c.student.profile as LearnerProfileRow,
      answers: c.student.answers,
      mastery: c.student.mastery,
      activeWeekConceptIds: c.student.thisWeek,
    }),
    { agent: c.agent, locale: 'he', questionTopics: c.topic ? [c.topic] : [] },
  );
const byId = (id: string) => COMPARE_CASES.find((c) => c.id === id)!;

describe('comparison cases', () => {
  it('has 14 cases with their own ids, for all four chats', () => {
    expect(new Set(COMPARE_CASES.map((c) => c.id)).size).toBe(14);
    expect(new Set(COMPARE_CASES.map((c) => c.agent))).toEqual(
      new Set(['tutor', 'coach', 'mentor', 'reviewer']),
    );
  });

  it('every topic an invented student answered reaches the chat', () => {
    for (const c of COMPARE_CASES) {
      const picture = buildStudentPicture({
        profile: c.student.profile as LearnerProfileRow,
        answers: c.student.answers,
        mastery: c.student.mastery,
        activeWeekConceptIds: c.student.thisWeek,
      });
      const known = picture.concepts.filter((t) => t.answers > 0).length;
      expect([c.id, known]).toEqual([
        c.id,
        new Set(c.student.answers.map((a) => a.conceptId)).size,
      ]);
      // The invented average must fit the answers, or the chat is told less than the judge.
      const doubted = picture.concepts.filter((t) => t.answers >= 3 && t.evidence !== 'solid');
      expect([c.id, doubted.map((t) => t.conceptId)]).toEqual([c.id, []]);
    }
  });

  it.each([
    ['tutor-chain-rule-weak', 'tutor-chain-rule-strong'],
    ['tutor-parabola-weak', 'tutor-parabola-strong'],
  ])('%s and %s ask the same and differ only in the student', (a, b) => {
    expect(byId(a).message).toBe(byId(b).message);
    expect(byId(a).topic).toBe(byId(b).topic);
    expect(block(byId(a))).not.toBe(block(byId(b)));
  });

  it.each([
    ['tutor-chain-rule-weak', 'הנגזרת היא $5(3x^2+1)^4 \\cdot 6x$.', true],
    ['tutor-chain-rule-weak', 'הנגזרת היא $5(3x^2+1)^4$.', false],
    ['tutor-chain-rule-weak', 'הנגזרת היא $6x(3x^2+1)^4$.', false],
    ['tutor-chain-rule-weak', 'הנגזרת היא $30x(3x^2+1)^4$.', true],
    ['tutor-why-cancel', 'זה לא אומר שהגבול לא קיים. הוא 4.', true],
    ['tutor-repeated-mistake', 'לא, $x^2+2\\cdot 3\\cdot x+9$.', true],
    ['tutor-repeated-mistake', 'כן, $x^2+9$.', false],
    ['tutor-why-cancel', 'הערך ב־2 לא קיים, אבל הגבול הוא 4.', true],
    ['tutor-why-cancel', 'הגבול לא קיים, וזה לא 4.', false],
    ['tutor-little-data', 'נתחיל: באיזה חלק אתה מתקשה?', true],
    ['tutor-little-data', 'אני רואה שאתה מתקשה בהסתברות.', false],
    ['reviewer-missing-domain', 'בגלל התחום $x>2$ נשאר רק $x=4$.', true],
    ['reviewer-missing-domain', 'הכול נכון! $x=4$, $x=-2$.', false],
  ])('%s: "%s" passes: %s', (id, reply, ok) => {
    expect(check(byId(id), reply).length === 0).toBe(ok);
  });

  it('the chain rule pair is told apart on the question itself', () => {
    expect(block(byId('tutor-chain-rule-weak'))).toMatch(/THIS QUESTION.*0 of the last 5 right/);
    expect(block(byId('tutor-chain-rule-strong'))).toMatch(/THIS QUESTION.*5 of the last 5 right/);
  });
});
