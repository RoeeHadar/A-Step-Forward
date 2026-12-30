import type { MockExamOpenQuestion, SeedMockExam } from './mock-exam-seed-types';

/**
 * The questions a full exam is scored on. "Answer 3 of 6" is scored on 3: the
 * answered ones first, then blanks up to the number asked for. Questions the
 * student was free to skip must not count as zero.
 */
export function countedQuestions(
  exam: Pick<SeedMockExam, 'sections' | 'max_score'>,
  answers: Record<string, string>,
): Array<{ sectionId: string; question: MockExamOpenQuestion }> {
  const answered = (q: MockExamOpenQuestion) => Boolean(String(answers[q.id] ?? '').trim());
  const answeredFirst = (a: MockExamOpenQuestion, b: MockExamOpenQuestion) =>
    Number(answered(b)) - Number(answered(a));

  let counted = exam.sections.flatMap((sec) =>
    [...sec.questions]
      .sort(answeredFirst)
      .slice(0, sec.choose)
      .map((question) => ({ sectionId: sec.id, question })),
  );
  // An exam worth more than its maximum lets the student skip across sections too.
  const max = exam.max_score;
  if (max != null) {
    let total = 0;
    counted = counted
      .sort((a, b) => answeredFirst(a.question, b.question))
      .filter(({ question }) => {
        if (total + question.points > max + 0.01) return false;
        total += question.points;
        return true;
      });
  }
  const order = exam.sections.flatMap((s) => s.questions.map((q) => q.id));
  return counted.sort((a, b) => order.indexOf(a.question.id) - order.indexOf(b.question.id));
}
