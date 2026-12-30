import { describe, expect, it } from 'vitest';
import {
  buildHintLadder,
  buildPracticeSessionSummary,
  formatPracticeArenaChatBlock,
  gradePracticeItem,
  gradePracticeNumericResponse,
  parsePracticeChatContext,
  parsePracticeQueueMode,
  practiceItemFingerprint,
  practiceSuccessFromProcess,
  practiceXpSourceId,
  stemLooksLanguageMixed,
  stemLooksVagueOrMeta,
  stripPracticeItemForClient,
  type PracticeItemSealed,
} from './practice-arena';

const sample: PracticeItemSealed = {
  id: 'item-1',
  source: 'authored',
  fingerprint: 'q:item-1',
  kind: 'mcq',
  difficulty: 'medium',
  concept_id: 'integration_intro',
  skill_atoms: ['power_rule'],
  stem_en: 'What is ∫x dx?',
  stem_he: 'מהו ∫x dx?',
  options_en: ['x^2/2 + C', 'x^2 + C', '2x + C'],
  options_he: ['x^2/2 + C', 'x^2 + C', '2x + C'],
  correct_index: 0,
  explanation_en: 'Power rule: increase exponent by 1 and divide.',
  explanation_he: 'כלל החזקה: מעלים מעריך ב-1 ומחלקים.',
  hints: buildHintLadder({
    conceptLabelEn: 'Integration intro',
    conceptLabelHe: 'מבוא לאינטגרציה',
    skillAtoms: ['power_rule'],
    explanationEn: 'Power rule: increase exponent by 1 and divide.',
    explanationHe: 'כלל החזקה.',
  }),
};

describe('practice-arena (ADR-0013)', () => {
  it('strips keys and only exposes unlocked hints', () => {
    const pub = stripPracticeItemForClient(sample, 1);
    expect(pub).not.toHaveProperty('correct_index');
    expect(pub).not.toHaveProperty('explanation_en');
    expect(pub).not.toHaveProperty('correct_answer');
    expect(pub).not.toHaveProperty('answer_payload');
    expect(pub.unlocked_hints).toHaveLength(1);
    expect(pub.hint_step).toBe(1);
  });

  it('never exposes sealed fields even at hint_step 3', () => {
    const pub = stripPracticeItemForClient(sample, 3);
    expect(pub.unlocked_hints).toHaveLength(3);
    expect(JSON.stringify(pub)).not.toContain('correct_index');
    expect(JSON.stringify(pub)).not.toContain('Power rule: increase');
  });

  it('grades MCQ server-side', () => {
    expect(gradePracticeItem(sample, 0).correct).toBe(true);
    expect(gradePracticeItem(sample, 1).correct).toBe(false);
  });

  it('grades numeric range answers including worked text and LaTeX', () => {
    const numeric: PracticeItemSealed = {
      ...sample,
      id: 'range-1',
      kind: 'numeric',
      correct_index: null,
      options_en: null,
      options_he: null,
      correct_answer: '13',
      answer_payload: { value: 13 },
      stem_en: 'Find the range of $4, 9, 2, 15, 6$.',
      stem_he: 'מצאו את הטווח של $4, 9, 2, 15, 6$.',
    };
    expect(gradePracticeItem(numeric, '13').correct).toBe(true);
    expect(gradePracticeItem(numeric, '$13$').correct).toBe(true);
    expect(gradePracticeItem(numeric, 'טווח = מקסימום − מינימום. $15-2$.\n\n**תשובה:** $13$.').correct).toBe(
      true,
    );
    expect(gradePracticeItem(numeric, '15-2=13').correct).toBe(true);
    expect(gradePracticeItem(numeric, '12').correct).toBe(false);
    // key only in payload.value
    const payloadOnly = { ...numeric, correct_answer: null };
    expect(gradePracticeItem(payloadOnly, '13').correct).toBe(true);
  });

  it('hint ladder never uses explanation text that contains the answer', () => {
    const leaky = buildHintLadder({
      conceptLabelEn: 'Integrals',
      conceptLabelHe: 'אינטגרלים',
      skillAtoms: ['power_rule'],
      explanationEn: 'Answer: x^2/2 + C is correct.',
      explanationHe: 'התשובה: x^2/2 + C',
    });
    const joined = leaky.map((s) => `${s.en}\n${s.he}`).join('\n');
    expect(joined).not.toContain('x^2/2 + C');
    expect(joined).not.toMatch(/Answer:\s*x\^2/i);
    expect(joined).not.toContain('התשובה: x^2');
  });

  it('builds stable XP source ids', () => {
    expect(practiceXpSourceId('sess', 'item')).toBe('practice:sess:item');
  });

  it('knows the first check of a new student, and treats old modes as ordinary', () => {
    expect(parsePracticeQueueMode('check')).toBe('check');
    expect(parsePracticeQueueMode('explore')).toBe('default');
  });

  it('grades typed answers by value, and leaves what it cannot read to the checker', () => {
    const typed: PracticeItemSealed = {
      ...sample,
      kind: 'short_answer',
      stem_en: 'Differentiate $f$',
      stem_he: 'גזרו את $f$',
      correct_answer: '20*x**3 - 6*x**2 + 7',
      answer_payload: { acceptable_answers: ['20*x**3 - 6*x**2 + 7'] },
    };
    expect(gradePracticeItem(typed, "f'(x) = 20x^3-6x^2+7")).toEqual({ correct: true });
    expect(gradePracticeItem(typed, '20')).toEqual({ correct: false });
    expect(gradePracticeItem(typed, 'גזרתי כל איבר')).toEqual({ correct: false, unsure: true });
    const factor = {
      ...typed,
      stem_en: 'Factor $x^2-4$',
      correct_answer: '(x-2)(x+2)',
      answer_payload: { acceptable_answers: ['(x-2)(x+2)'] },
    };
    expect(gradePracticeItem(factor, 'x^2-4')).toEqual({ correct: false, unsure: true });
    expect(gradePracticeItem(factor, '(x-2)(x+2)')).toEqual({ correct: true });
  });

  it('does not read 2x as 2, or 3/4 as 3', () => {
    expect(gradePracticeNumericResponse('2x', '2')).toBe(false);
    expect(gradePracticeNumericResponse('3/4', '3')).toBe(false);
    expect(gradePracticeNumericResponse('3/4', '0.75')).toBe(true);
    expect(gradePracticeNumericResponse('x = 13', '13')).toBe(true);
    expect(gradePracticeNumericResponse('נגזור ונציב, ולכן התשובה הסופית היא 7', '7')).toBe(true);
    const number: PracticeItemSealed = { ...sample, kind: 'numeric', correct_answer: '20' };
    expect(gradePracticeItem(number, '20 N')).toEqual({ correct: true });
    expect(gradePracticeItem(number, '21')).toEqual({ correct: false });
    expect(gradePracticeItem(number, '20 n')).toEqual({ correct: false, unsure: true });
  });

  it('gives the worked example as the last hint, or from the start', () => {
    const hints = [{ en: 'first', he: 'ראשון' }];
    const example = { en: 'example', he: 'דוגמה' };
    const item = { ...sample, hints, example, example_open: false };
    expect(stripPracticeItemForClient(item, 0)).toMatchObject({ hints_left: 2, example: null });
    expect(stripPracticeItemForClient(item, 1)).toMatchObject({ hints_left: 1, example: null });
    expect(stripPracticeItemForClient(item, 2)).toMatchObject({ hints_left: 0, example });
    expect(stripPracticeItemForClient({ ...item, example_open: true }, 0)).toMatchObject({
      hints_left: 1,
      example,
    });
  });

  it('parses and formats practice chat context without answer keys', () => {
    const ctx = parsePracticeChatContext({
      session_id: 's1',
      item_id: 'i1',
      concept_id: 'integration_intro',
      kind: 'mcq',
      difficulty: 'medium',
      hint_step: 1,
      stem_en: 'What is ∫x dx?',
      stem_he: 'מהו?',
      item_graded: false,
      correct_index: 0,
    });
    expect(ctx).not.toBeNull();
    const block = formatPracticeArenaChatBlock(ctx!);
    expect(block).toContain('PRACTICE ARENA');
    expect(block).toContain('graded=false');
    expect(block).toContain('NEVER reveal');
    expect(block).toContain('הצעד הבא המומלץ');
    expect(block).not.toContain('correct_index');
    expect(parsePracticeChatContext({ session_id: 'x' })).toBeNull();
  });

  it('fingerprints authored by question id and generated by stem', () => {
    expect(
      practiceItemFingerprint({
        conceptId: 'limits',
        stemEn: 'Compute lim',
        stemHe: 'חשב גבול',
        questionId: 'q-9',
      }),
    ).toBe('q:q-9');
    const a = practiceItemFingerprint({
      conceptId: 'limits',
      stemEn: 'Compute lim x->0',
      stemHe: 'חשב גבול',
    });
    const b = practiceItemFingerprint({
      conceptId: 'limits',
      stemEn: 'Compute lim x->0',
      stemHe: 'חשב גבול',
    });
    expect(a).toBe(b);
    expect(a.startsWith('fp:')).toBe(true);
  });

  it('treats process score >= 0.6 as success', () => {
    expect(practiceSuccessFromProcess(0.6)).toBe(true);
    expect(practiceSuccessFromProcess(0.59)).toBe(false);
  });

  it('flags mixed-language stems outside math', () => {
    expect(stemLooksLanguageMixed('Find the derivative of f')).toBe(false);
    expect(stemLooksLanguageMixed('מצאו את הנגזרת of the function')).toBe(true);
    expect(stemLooksLanguageMixed('חשבו את $\\frac{1}{2}$ בזהירות')).toBe(false);
  });

  it('leaves answers the checker missed out of the score, and server notes out of the page', () => {
    const entry = {
      item_id: 'a',
      concept_id: 'logarithms',
      kind: 'open',
      difficulty: 'medium',
      correct: true,
      process_score: 0.8,
      gave_up: false,
      stem_en: '',
      stem_he: '',
      question_id: 'q1',
      hints_used: 1,
      at: '2026-12-30T12:00:00Z',
    };
    const summary = buildPracticeSessionSummary({
      topicIds: [],
      attempted: 2,
      correctCount: 1,
      hintsUsed: 1,
      attempts: [
        entry,
        { ...entry, concept_id: 'limits', correct: false, process_score: null, ungraded: true },
      ],
    });
    expect(summary).toMatchObject({ attempted: 1, avg_process_score: 0.8, weak_concepts: [] });
    expect(summary.attempts[1]!.ungraded).toBe(true);
    for (const a of summary.attempts) {
      for (const hidden of ['question_id', 'hints_used', 'at']) expect(a).not.toHaveProperty(hidden);
    }
  });

  it('does not take an integral sign for a skill id', () => {
    expect(stemLooksVagueOrMeta('חשבו $\\int_0^2 (3x^2+2x)\\,dx$.')).toBe(false);
    expect(stemLooksVagueOrMeta('Practise free_body_diagram now')).toBe(true);
  });
});
