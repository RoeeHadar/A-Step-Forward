/** Checks what a teacher's forms send. Pure. */
import { z } from 'zod';
import { storableJson } from '@/lib/storable';
import { WAYS, type Way } from '@/lib/student-ways';
import { ASKS_AT_ONCE, hasParts, MAX_QUESTIONS, QUESTION_KINDS } from '@/lib/teacher-test';

const ids = z.array(z.string().min(1).max(200)).max(200);
const text = (max: number) => z.string().trim().max(max);

export const classRequest = z.object({
  name: text(80).min(1),
  student_ids: ids,
});

export const taskRequest = z
  .object({
    /** Made by the form, so that sending again after a lost answer gives one task. */
    id: z.string().uuid().optional(),
    student_ids: ids.min(1),
    kind: z.enum(['lesson', 'practice', 'own']),
    concept_id: text(200).optional(),
    items: z.union([z.literal(3), z.literal(6), z.literal(8)]).optional(),
    title: text(200).optional(),
    note: text(2000).optional(),
    due_at: z.string().datetime().optional(),
  })
  .refine((t) => (t.kind === 'own' ? !!t.title : !!t.concept_id), 'title or concept_id')
  .refine((t) => t.kind !== 'practice' || !!t.items, 'items');

export const replyRequest = z.object({
  student_id: z.string().min(1).max(200),
  /** The answer the teacher read. The student may have corrected it since. */
  answer: z.string().max(8000),
  text: text(4000).min(1),
});
export const answerRequest = z.object({ text: text(8000).min(1) });

const minutes = z.number().int().min(5).max(240);

const ask = z.object({
  kind: z.enum(QUESTION_KINDS),
  topic: text(200).min(1).nullable(),
  also: text(200).min(1).nullable().optional(),
  level: z.enum(['easy', 'exam', 'hard']),
  points: z.number().int().min(1).max(100),
  focus: text(300),
  slot: z
    .number()
    .int()
    .min(0)
    .max(MAX_QUESTIONS - 1)
    .optional(),
});

const question = z.object({
  id: text(100).min(1),
  topic: text(200).nullable(),
  stem: text(6000),
  parts: z
    .array(
      z.object({
        label: text(4).min(1),
        body: text(4000),
        points: z.number().min(0).max(100),
      }),
    )
    .min(1)
    .max(8)
    .refine((ps) => new Set(ps.map((p) => p.label)).size === ps.length, 'labels'),
  solution: text(12_000),
  rubric: text(6000),
  options: z.array(text(1000)).min(2).max(6).optional(),
  correct: z.number().int().min(0).max(5).optional(),
  source: z.enum(['site', 'lesson', 'ai', 'own']),
  checked: z.boolean().nullable(),
  other: text(12_000).optional(),
  approved: z.boolean().optional(),
  ask: ask.optional(),
});
const questions = z
  .array(question)
  .max(MAX_QUESTIONS)
  .refine((qs) => new Set(qs.map((q) => q.id)).size === qs.length, 'ids');

export const testRequest = z
  .object({
    /** Made by the form, so that sending again after a lost answer gives one draft. */
    id: z.string().uuid(),
    /** Empty for a test on paper. */
    student_ids: ids,
    per_student: z.boolean(),
    topics: z.array(text(200).min(1)).max(200),
    material: text(20_000).default(''),
    group: text(40).nullable(),
    lines: z
      .array(ask.omit({ slot: true }).extend({ count: z.number().int().min(1).max(MAX_QUESTIONS) }))
      .min(1)
      .max(MAX_QUESTIONS)
      .refine((ls) => ls.reduce((n, l) => n + l.count, 0) <= MAX_QUESTIONS, 'count'),
    lang: z.enum(['he', 'en']),
    minutes,
    due_at: z.string().datetime().nullable(),
    note: text(2000).default(''),
  })
  .refine((t) => t.topics.length > 0 || t.material.length >= 40, 'topics or material');

export const draftRequest = z.object({
  title: text(200).min(1),
  note: text(2000),
  minutes,
  due_at: z.string().datetime().nullable(),
  shared: questions,
  own: z.record(z.string().max(200), questions),
});

/** Everything else a teacher does with one test. */
export const testAction = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('questions'),
    student_id: z.string().max(200).nullable(),
    asks: z
      .array(ask)
      .min(1)
      .max(ASKS_AT_ONCE)
      .refine((as) => as.length === 1 || as.every((a) => !hasParts(a.kind)), 'one full'),
    /** In the test, or swapped away. */
    known: z.array(z.object({ id: text(100), stem: text(6000) })).max(80),
    /** What the last try gave back. */
    draft: question.optional(),
    edited: z.boolean().optional(),
  }),
  z.object({ action: z.literal('verify'), questions: z.array(question).min(1).max(ASKS_AT_ONCE) }),
  z.object({ action: z.literal('send') }),
  z.object({ action: z.literal('due'), due_at: z.string().datetime().nullable() }),
  z.object({
    action: z.literal('suggest'),
    student_id: z.string().max(200),
    question_id: text(100),
  }),
  z.object({
    action: z.literal('marks'),
    student_id: z.string().max(200),
    marks: z.record(
      z.string().max(100),
      z.object({ points: z.number().min(0).max(1000), note: text(4000) }),
    ),
  }),
  z.object({ action: z.literal('release') }),
]);

export const solveRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({
    action: z.enum(['save', 'submit']),
    answers: z.record(z.string().max(100), z.record(z.string().max(4), z.string().max(8000))),
  }),
]);

export const wayRequest = z.object({
  way: z.enum(WAYS as [Way, ...Way[]]),
  reason: text(500).min(1),
});

/** The body when it fits, or null. */
export async function readBody<T extends z.ZodTypeAny>(
  req: Request,
  schema: T,
): Promise<z.infer<T> | null> {
  const parsed = schema.safeParse(storableJson(await req.json().catch(() => null)));
  return parsed.success ? parsed.data : null;
}
