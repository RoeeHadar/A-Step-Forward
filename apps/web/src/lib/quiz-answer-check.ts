/**
 * Checks AI-written quiz solutions before a learner sees the question.
 *
 * The model that writes a question also writes the solution that grades are
 * based on, and that solution can be wrong. Here the questions are solved again
 * by a request that is never shown the solution, and a second request compares
 * the two. Costs 2 model requests per 2 questions.
 */
import 'server-only';
import { llmCompleteJson, resolveModelChain } from '@/lib/llm-provider';
import type { CustomQuizQuestion } from '@/lib/quiz-builder';
import { bestModel, REQUEST_TOKENS, roughTokens } from '@/lib/teacher-test-model';

/** Four hard questions in one request run into Groq's tokens-per-minute limit. */
const BATCH = 2;

const SOLVE_PROMPT = `You are a careful mathematician and physicist checking exam questions before students get them.
Solve every part of every question yourself. Substitute your results back into the original conditions, and check boundary and excluded values.
If a part cannot be solved from the data given, or has more than one reasonable reading that changes the result, its answer is "unsolvable".

Return ONLY JSON:
{"questions": [{"q": <number>, "parts": [{"label": "...", "answer": "<final result, exact; for a proof, its key step>"}]}]}`;

/** For teacher tests: a model that hurries gets signs and directions wrong. */
export const SIGNS_FIRST = `Before you calculate, write down for yourself which way every velocity, acceleration, force, field and current points, and choose a positive direction. Something that slows down accelerates against its velocity, whichever way it moves. Fields and forces that point the same way add up; opposite ones are subtracted. When you have a result, check that its sign and size make sense, and work it out once more another way.`;

const COMPARE_PROMPT = `You compare two solutions of the same exam questions. "independent" was worked out separately. "key_he" and "key_en" are the official solution that students are graded by, in Hebrew and English.

For each part, compare the final results only. Equivalent forms are equal (0.5 and 1/2, x>2 and (2,∞), a rounded value and its exact form). Different wording or method does not matter, nor whether an interval of increase or decrease includes a turning point at its end. Including a point where the function is undefined is still a difference. Results differ when an interval, endpoint, excluded value, sign, factor or unit differs.
"match" is true only if every part of the question has the same final result in the independent solution and in each key given. It is false if a part is missing from a key, is "unsolvable", or if a key contradicts itself or the other key.

Return ONLY JSON:
{"questions": [{"q": <number>, "differences": "<per part, or 'none'>", "match": true|false}]}`;

type Entry = { q?: unknown; parts?: unknown; match?: unknown };

function entries(json: { questions?: unknown } | undefined): Map<number, Entry> | null {
  if (!Array.isArray(json?.questions)) return null;
  return new Map(
    (json.questions as Entry[])
      .filter((e) => e && typeof e === 'object')
      .map((e) => [Number(e.q), e]),
  );
}

async function checkBatch(
  questions: CustomQuizQuestion[],
  careful = false,
): Promise<Array<boolean | null> | null> {
  // Writing the quiz has just used up most of the main model's minute, and the
  // smaller model has its own limits.
  const models = [...new Set(resolveModelChain('cheap'))];

  const system = careful ? `${SOLVE_PROMPT}\n\n${SIGNS_FIRST}` : SOLVE_PROMPT;
  const content = JSON.stringify(
    questions.map((q, i) => ({
      q: i + 1,
      stem: q.stem_en,
      parts: q.parts?.map((p) => ({ label: p.label, task: p.body_en })),
      options: q.options_en,
    })),
  );
  const solved = await llmCompleteJson<{ questions?: unknown }>({
    system,
    messages: [{ role: 'user', content }],
    maxTokens: careful
      ? Math.max(1500, Math.min(6000, REQUEST_TOKENS - roughTokens(system + content)))
      : 6000,
    reasoningEffort: careful ? 'high' : 'medium',
    temperature: 0.1,
    timeoutMs: 45_000,
    models: careful ? bestModel() : models,
  });
  const independent = entries(solved?.json);
  if (!independent) return null;

  const compared = await llmCompleteJson<{ questions?: unknown }>({
    system: COMPARE_PROMPT,
    messages: [
      {
        role: 'user',
        content: JSON.stringify(
          questions.map((q, i) => ({
            q: i + 1,
            independent: independent.get(i + 1)?.parts ?? 'unsolvable',
            key_he: q.sample_solution_he || undefined,
            key_en: q.sample_solution_en || undefined,
            key_option:
              q.kind === 'mcq' && q.correct_index != null
                ? q.options_en?.[q.correct_index]
                : undefined,
          })),
        ),
      },
    ],
    maxTokens: 2500,
    temperature: 0,
    timeoutMs: 30_000,
    models,
  });
  const verdicts = entries(compared?.json);
  if (!verdicts) return null;
  // Learners in either language are graded by their own copy of the solution.
  return questions.map((q, i) => {
    if (!q.sample_solution_he || !q.sample_solution_en) return false;
    const match = independent.has(i + 1) ? verdicts.get(i + 1)?.match : undefined;
    return typeof match === 'boolean' ? match : null;
  });
}

/**
 * Whether each question's solution agrees with a separate solve. `null` for a
 * question where that did not work, which says nothing about it.
 */
export async function checkEachAnswer(
  questions: CustomQuizQuestion[],
): Promise<Array<boolean | null>> {
  const out: Array<boolean | null> = [];
  for (let i = 0; i < questions.length; i += BATCH) {
    const batch = questions.slice(i, i + BATCH);
    out.push(...((await checkBatch(batch, true)) ?? batch.map(() => null)));
  }
  return out;
}

/**
 * Whether each question's solution agrees with a separate solve. A question that
 * could not be checked counts as not confirmed. `null` means none could be, which
 * says nothing about the questions.
 */
export async function checkQuizAnswers(
  questions: CustomQuizQuestion[],
): Promise<boolean[] | null> {
  const out: boolean[] = [];
  let ran = false;
  for (let i = 0; i < questions.length; i += BATCH) {
    const batch = questions.slice(i, i + BATCH);
    const result = await checkBatch(batch);
    if (result) ran = true;
    out.push(...batch.map((_, n) => result?.[n] === true));
  }
  return ran ? out : null;
}
