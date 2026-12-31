/** The points suggested to a teacher for one answer. The teacher decides; the student never sees these. */
import 'server-only';
import { gradeOpenItemProcess } from '@/lib/process-grader';
import {
  answerText,
  questionPoints,
  questionText,
  type Lang,
  type Suggestion,
  type TestAnswers,
  type TestQuestion,
} from '@/lib/teacher-test';

export async function suggestPoints(
  q: TestQuestion,
  answers: TestAnswers,
  lang: Lang,
): Promise<Suggestion> {
  const graded = await gradeOpenItemProcess({
    item_id: q.id,
    stem: questionText(q, lang),
    response: answerText(q, answers, lang),
    rubric: q.rubric,
    model_answer: q.solution,
    concept_id: q.topic,
    points_available: questionPoints(q),
    ...(q.parts.length > 1 ? { part_points: q.parts } : {}),
    locale: lang,
  });
  return {
    points: graded.parts
      ? graded.points_earned
      : Math.min(questionPoints(q), Math.round(graded.points_earned * 2) / 2),
    good: graded.strengths,
    missing: graded.steps_skipped,
    why: graded.logic,
    next: graded.next_fix,
    ...(graded.parts ? { parts: graded.parts } : {}),
    ...(graded.status === 'graded' ? {} : { failed: true }),
  };
}
