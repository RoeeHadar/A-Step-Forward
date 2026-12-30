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

/** Four hard questions in one request run into Groq's tokens-per-minute limit. */
const BATCH = 2;

const SOLVE_PROMPT = `You are a careful mathematician and physicist checking exam questions before students get them.
Solve every part of every question yourself. Substitute your results back into the original conditions, and check boundary and excluded values.
If a part cannot be solved from the data given, or has more than one reasonable reading that changes the result, its answer is "unsolvable".

Return ONLY JSON:
{"questions": [{"q": <number>, "parts": [{"label": "...", "answer": "<final result, exact; for a proof, its key step>"}]}]}`;

const COMPARE_PROMPT = `You compare two solutions of the same exam questions. "independent" was worked out separately. "key" is the official solution that students are graded by.

For each part, compare the final results only. Equivalent forms are equal (0.5 and 1/2, x>2 and (2,∞), a rounded value and its exact form). Different wording or method does not matter. Results differ when an interval, endpoint, excluded value, sign, factor or unit differs.
"match" is true only if every part of the question has the same final result in both. It is false if a part is missing from the key, is "unsolvable", or if the key contradicts itself.

Return ONLY JSON:
{"questions": [{"q": <number>, "differences": "<per part, or 'none'>", "match": true|false}]}`;

type Entry = { q?: unknown; parts?: unknown; match?: unknown };

function entries(json: { questions?: unknown } | undefined): Map<number, Entry> | null {
  if (!Array.isArray(json?.questions)) return null;
  return new Map(
    (json.questions as Entry[])
      .filter((e) => e && typeof e === 'object' && typeof e.q === 'number')
      .map((e) => [e.q as number, e]),
  );
}

async function checkBatch(questions: CustomQuizQuestion[]): Promise<boolean[] | null> {
  // Writing the quiz has just used up most of the main model's minute, and the
  // smaller model has its own limits.
  const models = [...new Set(resolveModelChain('cheap'))];

  const solved = await llmCompleteJson<{ questions?: unknown }>({
    system: SOLVE_PROMPT,
    messages: [
      {
        role: 'user',
        content: JSON.stringify(
          questions.map((q, i) => ({
            q: i + 1,
            stem: q.stem_en,
            parts: q.parts?.map((p) => ({ label: p.label, task: p.body_en })),
            options: q.options_en,
          })),
        ),
      },
    ],
    maxTokens: 6000,
    reasoningEffort: 'medium',
    temperature: 0.1,
    timeoutMs: 45_000,
    models,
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
            // The Hebrew text is what most learners read and are graded by.
            key: q.sample_solution_he || q.sample_solution_en,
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
  return questions.map((_, i) => verdicts.get(i + 1)?.match === true);
}

/**
 * Whether each question's solution agrees with a separate solve. `null` means the
 * check could not run, which says nothing about the questions.
 */
export async function checkQuizAnswers(
  questions: CustomQuizQuestion[],
): Promise<boolean[] | null> {
  const out: boolean[] = [];
  for (let i = 0; i < questions.length; i += BATCH) {
    const part = await checkBatch(questions.slice(i, i + BATCH));
    if (!part) return null;
    out.push(...part);
  }
  return out;
}
