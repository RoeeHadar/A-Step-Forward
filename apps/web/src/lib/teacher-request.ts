/** Checks what a teacher's forms send. Pure. */
import { z } from 'zod';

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

/** The body when it fits, or null. */
export async function readBody<T extends z.ZodTypeAny>(
  req: Request,
  schema: T,
): Promise<z.infer<T> | null> {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}
