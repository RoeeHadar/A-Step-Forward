import { describe, expect, it } from 'vitest';
import kg from './kg-data.json';
import lessonsIndex from './lessons-index.generated.json';
import { getMockExamById, mockExamIndex } from './mock-exam-catalog';
import topics from './mock-exam-topics.json';

const known = new Set([...kg.concepts.map((c) => c.id), ...lessonsIndex.map((l) => l.id)]);

describe('the topic of each full-exam question', () => {
  it.each(mockExamIndex.map((e) => e.id))('is a real topic, for a real question: %s', (id) => {
    const ofExam: Record<string, string> = (topics as Record<string, Record<string, string>>)[id]!;
    const ids = getMockExamById(id)!.sections.flatMap((s) => s.questions.map((q) => q.id));
    expect(Object.keys(ofExam).filter((q) => !ids.includes(q))).toEqual([]);
    expect(Object.values(ofExam).filter((t) => !known.has(t))).toEqual([]);
    // Questions outside the level's programme have none, and are being replaced.
    expect(ids.filter((q) => !ofExam[q])).toEqual(id === 'math_5pt_mock_1' ? ['s3q1'] : []);
  });
});
