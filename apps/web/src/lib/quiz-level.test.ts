/** What the AI test writer is told about a student. The provider and the database are stand-ins. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LearnerProfileRow } from './neon-db';
import { buildStudentPicture, type AnswerRecord } from './student-picture';

const TOPIC = 'inequalities';
const fake = vi.hoisted(() => ({
  picture: null as unknown, difficulty: 'hard', prompt: '', parts: 3, profile: null as unknown,
}));
const profile = {
  goal: 'Pass Bagrut — Math 4pt', points_group: '4pt', subjects: ['math'],
  personality_profile: { goal_key: 'bagrut_math_4' },
} as unknown as LearnerProfileRow;

vi.mock('server-only', () => ({}));
vi.mock('@/lib/neon-db', () => ({
  // A sign-up guess: the old average called this student strong before any answer.
  getConceptMastery: async () => ({ inequalities: 0.9 }),
  getLearnerProfile: async () => fake.profile ?? profile,
  fetchLessonAgentHintsByConceptIds: async () => [],
  getCurrentPlan: async () => null,
}));
vi.mock('@/lib/student-picture-load', () => ({
  loadStudentPicture: async () => {
    if (!fake.picture) throw new Error('planted database failure');
    return fake.picture;
  },
}));
vi.mock('@/lib/quiz-answer-check', () => ({ checkQuizAnswers: async (q: unknown[]) => q.map(() => true) }));
vi.mock('@/lib/llm-provider', () => ({
  llmCompleteJson: async (req: { messages: Array<{ content: string }> }) => {
    fake.prompt = req.messages[0]!.content;
    const part = (label: string) => ({ label, body_en: 'solve', body_he: 'פתרו', points: 8 });
    return {
      model: 'm',
      json: {
        questions: [
          {
            kind: 'open', difficulty: fake.difficulty, concept_id: TOPIC, skill_atoms: [],
            stem_en: 'Solve x > 1', stem_he: 'פתרו x > 1', parts: ['א', 'ב', 'ג'].slice(0, fake.parts).map(part),
            total_points: 24, sample_solution_en: 's', sample_solution_he: 's', rubric_en: 'r', rubric_he: 'r',
          },
        ],
      },
    };
  },
}));

const { buildCustomQuiz } = await import('./quiz-builder');
const answers = (...right: boolean[]): AnswerRecord[] =>
  right.map((correct, i) => ({
    conceptId: TOPIC, correct, at: new Date(Date.now() - (9 - i) * 60_000).toISOString(), source: 'practice',
    questionId: `q${i}`, hintsUsed: 0, gaveUp: false, question: `Missed stem ${i}`,
  }));
const testFor = async (...right: boolean[]) => {
  fake.picture = buildStudentPicture({ profile, mastery: [], answers: answers(...right), activeWeekConceptIds: [] });
  const quiz = await buildCustomQuiz('u1', { topics: [TOPIC], time_limit_min: 22 });
  return { level: quiz?.questions[0]?.difficulty, prompt: fake.prompt };
};

beforeEach(() => {
  fake.difficulty = 'hard';
  fake.parts = 3;
  fake.profile = null;
});

describe('a test written by AI', () => {
  it('is as hard as the topic is steady, by real answers and not by a sign-up guess', async () => {
    expect((await testFor(true, true, true)).level).toBe('hard');
    expect((await testFor(true, true, false)).level).toBe('hard');
    expect((await testFor(false, false, true)).level).toBe('medium');
    expect((await testFor()).level).toBe('medium');
    // One right answer is not enough to call it steady.
    expect((await testFor(true)).level).toBe('medium');
  });

  it('gives the three kinds of student three different instructions', async () => {
    const lines = [];
    for (const right of [[true, true, true], [true, true, false], [false, false, true]]) {
      lines.push(/write_for: (.*)/.exec((await testFor(...right)).prompt)![1]);
    }
    expect(new Set(lines).size).toBe(3);
  });

  it('goes back to the skill they missed, and shows no right answers as missed', async () => {
    const { prompt } = await testFor(true, false, true);
    expect(prompt).toContain('missed_lately: Missed stem 1 (');
    expect((await testFor(true, true, true)).prompt).not.toContain('missed_lately');
  });

  it('is still written when the student picture cannot be read', async () => {
    fake.picture = null;
    const quiz = await buildCustomQuiz('u1', { topics: [TOPIC], time_limit_min: 22 });
    expect(quiz?.questions[0]?.difficulty).toBe('medium');
  });

  it('refuses an easy question', async () => {
    fake.difficulty = 'easy';
    expect((await testFor(false, false, false)).level).toBeUndefined();
  });

  it('takes a medium question with two parts at university only, as its instructions allow', async () => {
    fake.difficulty = 'medium';
    fake.parts = 2;
    expect((await testFor()).level).toBeUndefined();
    fake.profile = { ...profile, goal: 'Calculus 1', points_group: null, personality_profile: { goal_key: 'calculus1' } };
    expect((await testFor()).level).toBe('medium');
  });
});
