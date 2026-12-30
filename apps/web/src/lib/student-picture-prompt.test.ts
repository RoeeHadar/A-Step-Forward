/** Made-up students: what each chat is told about them. */
import { describe, expect, it } from 'vitest';
import type { LearnerProfileRow } from './neon-db';
import { buildStudentPicture, type AnswerRecord, type StudentPictureInput } from './student-picture';
import { buildStudentBlock, type StudentBlockOptions } from './student-picture-prompt';

const NOW = new Date('2026-12-30T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

function profile(over: Partial<LearnerProfileRow> = {}): LearnerProfileRow {
  return {
    learner_id: 'made-up',
    goal: 'bagrut_math_5',
    grade_level: '12',
    points_group: '5pt',
    subjects: ['math'],
    hours_per_week: 6,
    preferred_style: null,
    attention_span: null,
    self_scores: null,
    background_notes: null,
    next_test_name: null,
    next_test_date: '2027-01-20',
    final_goal_date: null,
    mental_state: null,
    personality_profile: { goal_key: 'bagrut_math_5' },
    weak_concepts: null,
    strong_concepts: null,
    wellbeing_plan_bias: null,
    created_at: daysAgo(30),
    updated_at: daysAgo(1),
    ...over,
  };
}

function answers(conceptId: string, pattern: string, over: Partial<AnswerRecord> = {}): AnswerRecord[] {
  return [...pattern].map((c, i) => ({
    conceptId,
    correct: c === 'y',
    at: new Date(NOW.getTime() - 3 * 86_400_000 + i * 60_000).toISOString(),
    source: 'practice',
    questionId: null,
    hintsUsed: 0,
    gaveUp: false,
    ...over,
  }));
}

function block(input: Partial<StudentPictureInput> = {}, opts: Partial<StudentBlockOptions> = {}) {
  const picture = buildStudentPicture({
    profile: profile(),
    mastery: [],
    answers: [],
    activeWeekConceptIds: [],
    now: NOW,
    ...input,
  });
  return buildStudentBlock(picture, { agent: 'tutor', locale: 'he', now: NOW, ...opts });
}
const line = (text: string, start: string) => text.split('\n').find((l) => l.startsWith(start));

describe('buildStudentBlock', () => {
  it('5 units, weak in limits, asking about limits', () => {
    const text = block(
      {
        answers: [
          ...answers('limits', 'nnynn', { hintsUsed: 1 }),
          ...answers('derivatives_intro', 'yyyyy'),
        ],
        activeWeekConceptIds: ['limits'],
      },
      { questionTopics: ['limits'] },
    );
    expect(line(text, '- Studying for')).toContain('בגרות מתמטיקה 5 יח׳');
    expect(line(text, '- Next exam')).toBe('- Next exam: in 21 days.');
    expect(line(text, '- THIS QUESTION')).toMatch(/גבול.*\(1 of the last 5 right\): they struggle here/);
    expect(line(text, '- THIS QUESTION')).toContain('Last mistake here: 2 days ago, even after a hint.');
    expect(line(text, '- Strong')).toMatch(/נגזר.*\(5 of the last 5 right\)/);
    // Already said about this question; not repeated.
    expect(line(text, '- Weak')).toBeUndefined();
    expect(line(text, '- After a hint')).toContain('1 of 5 right, so a hint alone is often not enough');
  });

  it.each([
    ['nnnyy', /, improving: the latest 2 are right\)/],
    ['yyynn', /, slipping: the latest 2 are wrong\)/],
  ])('says which way the latest answers go: %s', (pattern, said) => {
    expect(block({ answers: answers('limits', pattern) })).toMatch(said);
  });

  it.each(['nnnny', 'nyyy', 'yynyy', 'yyyyy', 'nnn', 'nynyn'])('claims no change from %s', (pattern) => {
    expect(block({ answers: answers('limits', pattern) })).not.toMatch(/improving|slipping/);
  });

  it('two students asking the same question get different instructions', () => {
    const ask = { questionTopics: ['derivatives_intro'] };
    const weak = block({ answers: answers('derivatives_intro', 'nnnn') }, ask);
    const strong = block({ answers: answers('derivatives_intro', 'yyyy') }, ask);
    expect(line(weak, '- THIS QUESTION')).toContain('smaller steps');
    expect(line(strong, '- THIS QUESTION')).toContain('go to the hard part');
  });

  it('a weak topic that the question builds on is named', () => {
    const text = block(
      { answers: answers('limits', 'nnnn') },
      { questionTopics: ['derivatives_intro'], prerequisites: ['limits'] },
    );
    expect(line(text, '- It builds on')).toMatch(/גבול/);
  });

  it('few answers are never written as a fact', () => {
    const input = { answers: answers('limits', 'nn') };
    const elsewhere = block(input);
    expect(line(elsewhere, '- Weak')).toBeUndefined();
    expect(line(elsewhere, '- Maybe weak')).toMatch(/גבול.*Never state this as a fact/);
    const asked = block(input, { questionTopics: ['limits'] });
    expect(line(asked, '- THIS QUESTION')).toContain('not clear yet how they do here');
    expect(asked).not.toContain('struggle');
  });

  it('3 units', () => {
    const text = block({
      profile: profile({ goal: 'bagrut_math_3', points_group: '3pt', personality_profile: { goal_key: 'bagrut_math_3' } }),
    });
    expect(line(text, '- Studying for')).toContain('3 יח׳');
    expect(text).not.toContain('5 יח');
  });

  it('a new student: no strengths or weaknesses, one question to find the start', () => {
    const text = block({
      // A sign-up guess, not an answer.
      mastery: [{ conceptId: 'limits', score: 0.1, dataPoints: 1, lastActivity: daysAgo(1) }],
    }, { questionTopics: ['limits'] });
    // The first point may also be a real answer, or a read may have failed.
    expect(line(text, '- THIS QUESTION')).toContain('no answers to go by here');
    expect(text).toContain('no graded answers to go by');
    expect(text).not.toMatch(/^- (Weak|Strong|Maybe weak)/m);
  });

  it('nothing known: no block', () => {
    expect(block({ profile: null })).toBe('');
  });

  it('many lesson answers, known only as an average, are not called few', () => {
    const text = block({
      mastery: [{ conceptId: 'limits', score: 0.35, dataPoints: 31, lastActivity: daysAgo(1) }],
    });
    expect(line(text, '- Maybe weak')).toMatch(/not certain: [^\n]*גבול/);
    expect(text).not.toContain('few');
  });

  it.each([
    ['2026-12-30T21:59:00Z', 'in 21 days'],
    ['2027-01-18T22:30:00Z', 'tomorrow'],
    ['2027-01-19T21:30:00Z', 'tomorrow'],
    ['2027-01-19T22:30:00Z', 'today'],
  ])('counts days to the exam by the date in Israel: %s', (at, says) => {
    // The picture's own date check is UTC; the block is what is tested here.
    const picture = buildStudentPicture({
      profile: profile(), mastery: [], answers: [], activeWeekConceptIds: [], now: NOW,
    });
    const text = buildStudentBlock(picture, { agent: 'tutor', locale: 'he', now: new Date(at) });
    expect(line(text, '- Next exam')).toBe(`- Next exam: ${says}.`);
  });

  it('says nothing about solved examples when only a hint is allowed', () => {
    const input = { answers: answers('limits', 'nnynn', { hintsUsed: 1 }) };
    expect(block(input)).toContain('similar solved example');
    expect(block(input, { hintsOnly: true })).not.toContain('solved example');
  });

  it('high exam stress shapes the tone and the rating is not given', () => {
    const text = block({ profile: profile({ mental_state: { anxiety: 8 } }) });
    expect(text).toContain('Exams stress them');
    expect(text).not.toContain('8');
    expect(block({ profile: profile({ mental_state: { anxiety: 4 } }) })).not.toContain('Exams stress');
  });

  it('uses English topic names for English replies, in every chat', () => {
    const agents = ['tutor', 'coach', 'mentor', 'reviewer'] as const;
    const texts = agents.map((agent) =>
      block({ answers: answers('limits', 'nnnn') }, { agent, locale: 'en' }),
    );
    for (const t of texts) expect(t).toContain('Let this shape the answer');
    for (const t of texts) expect(t).not.toMatch(/[\u0590-\u05FF]/);
  });

  it('stays short for a student with a long history', () => {
    const topics = buildStudentPicture({
      profile: profile(), mastery: [], answers: [], activeWeekConceptIds: [], now: NOW,
    }).scope;
    const many = topics.flatMap((id, i) => answers(id, ['nnnnn', 'yyyyy', 'nn'][i % 3]!, { hintsUsed: 1 }));
    const text = block({ answers: many, activeWeekConceptIds: topics.slice(0, 8) }, {
      questionTopics: topics.slice(0, 3), prerequisites: topics.slice(3, 9),
    });
    expect(text.length).toBeLessThan(3_000);
  });
});
