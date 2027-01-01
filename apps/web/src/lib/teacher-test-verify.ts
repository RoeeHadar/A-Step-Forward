/**
 * Solves the questions of a teacher's test again, without their solutions, and
 * compares. Like the writing, it answers between tags: asked for JSON with
 * formulas in it, the main model broke the format and its answer was lost.
 */
import 'server-only';
import { llmComplete, resolveModelChain } from '@/lib/llm-provider';
import type { TestQuestion } from '@/lib/teacher-test';
import { bestModel, REQUEST_TOKENS, roughTokens } from '@/lib/teacher-test-model';
import { solvedParts, type Solved } from '@/lib/teacher-test-steps';
import { attr, tag, tags } from '@/lib/teacher-test-text';

const CAREFUL = `Before you calculate, write down for yourself which way every velocity, acceleration, force, field and current points, and choose a positive direction. Something that slows down accelerates against its velocity, whichever way it moves. Fields and forces that point the same way add up; opposite ones are subtracted. When you have a result, check that its sign and size make sense, and work it out once more another way.`;

const CHOOSE_PROMPT = `You are a careful mathematician and physicist checking test questions before students get them.
Solve each question yourself from its data before you look at its options. Then compare your result with every option.
${CAREFUL}
<answer> is the number of the one option that is right. It is 0 if no option is right, if more than one is, if data is missing, or if the question can reasonably be read in two ways that change the answer.
A statement is "right" only if it is always true under the usual conventions of high-school teaching; do not reject it for exotic exceptions.

Return only this, once for each question, with its number:
<q n="1"><work>your result, short</work><answer>0</answer></q>`;

const SOLVE_PROMPT = `You are a careful mathematician and physicist checking exam questions before students get them.
Solve every part of every question yourself. Substitute your results back into the original conditions, and check boundary and excluded values.
If a part cannot be solved from the data given, contradicts it, or has more than one reasonable reading that changes the result, its answer is: unsolvable.
${CAREFUL}

Return only this, once for each question, with its number and a <part> for each of its labels:
<q n="1"><part label="...">the final result, exact; for a proof, its key step; for an explanation, the claim and the reason in one or two sentences</part></q>`;

/** For a question with parts that has only results so far: this solve becomes its solution. */
const WORK_PROMPT = `You write the official solution of an exam question for teachers and students in Israel. Students are marked by it. You did not write the question, so read it as a student would.
Solve every part yourself. Substitute your results back into the original conditions, and check boundary and excluded values.
If a part cannot be solved from the data given, contradicts it, or has more than one reasonable reading that changes the result, or rests on something that is false in physics or mathematics, its only step is: unsolvable. A claim that students are asked to judge may be false: that is no fault of the question.
${CAREFUL}

Write each part in 1 to 4 short steps. Each step earns points: an equation with its numbers and what it gives, or one idea of an explanation. Never a step that only repeats a result. The last step ends with the final result and its unit. The points of the steps add up to the points of the part. Write in the language of the question, as in a textbook (in Hebrew: חישבנו or נחשב, "גוף שמסתו"), with every formula between single dollars in LaTeX that KaTeX can show, and no Hebrew inside a formula. Only the final, clean version.

Return only this, once for each question, with its number and a <part> for each of its labels. It is not JSON: write a backslash once.
<q n="1"><part label="..."><step points="3">...</step></part></q>`;

const COMPARE_PROMPT = `You compare two solutions of the same exam questions. "independent" was worked out separately. "key" is the official solution that students are marked by.

For each part, compare the final results only. Equivalent forms are equal (0.5 and 1/2, x>2 and (2,∞), a rounded value and its exact form). Different wording or method does not matter, nor whether an interval of increase or decrease includes a turning point at its end. Including a point where the function is undefined is still a difference. Results differ when an interval, endpoint, excluded value, sign, direction, factor or unit differs. Two explanations are the same when they make the same claim for the same main reason, also when one says more.
<match> is yes only if every part of the question has the same final result in both. It is no if a part is missing from the key, is unsolvable, or if the key contradicts itself.

Return only this, once for each question, with its number:
<q n="1"><differences>by part, or none</differences><match>yes or no</match></q>`;

const ANSWER_TOKENS = 6000;

/** What came back for each question, null for one that is missing. */
async function ask(system: string, asked: object[], models: string[], maxTokens = ANSWER_TOKENS) {
  const content = JSON.stringify(asked.map((q, i) => ({ q: i + 1, ...q })));
  const room = REQUEST_TOKENS - roughTokens(system + content);
  const reply = await llmComplete({
    system,
    messages: [{ role: 'user', content }],
    maxTokens: Math.max(1500, Math.min(maxTokens, room)),
    reasoningEffort: maxTokens === ANSWER_TOKENS ? 'high' : 'low',
    temperature: 0.1,
    timeoutMs: 45_000,
    models,
  });
  const got = tags(reply?.content ?? '', 'q');
  return asked.map((_, i) => got.find((q) => Number(attr(q.attrs, 'n')) === i + 1)?.body ?? null);
}

/** Questions with options. Code compares, not the model. */
async function verifyChoices(questions: TestQuestion[]): Promise<Array<boolean | null>> {
  if (questions.length === 0) return [];
  const got = await ask(
    CHOOSE_PROMPT,
    questions.map((q) => ({
      question: q.stem,
      options: Object.fromEntries((q.options ?? []).map((o, n) => [n + 1, o])),
    })),
    bestModel(),
  );
  return questions.map((q, i) => {
    const answer = /^\d+/.exec(tag(got[i] ?? '', 'answer'))?.[0];
    return answer === undefined ? null : Number(answer) - 1 === q.correct;
  });
}

export interface Verdict {
  /** Null where the check did not work, which says nothing about the question. */
  checked: boolean | null;
  /** The full solution in steps, for a question with parts the AI wrote. */
  solved?: Solved & { other?: string };
}

/** Questions that are answered in writing. */
async function verifySolutions(questions: TestQuestion[]): Promise<Verdict[]> {
  if (questions.length === 0) return [];
  const work = questions.every((q) => q.source === 'ai' && q.parts.length > 1);
  const solved = await ask(
    work ? WORK_PROMPT : SOLVE_PROMPT,
    questions.map((q) => ({
      stem: q.stem,
      parts: q.parts.map((p) => ({
        label: p.label,
        task: p.body || undefined,
        points: work ? p.points : undefined,
      })),
    })),
    bestModel(),
  );
  const full = questions.map((q, i) =>
    work && solved[i]
      ? (solvedParts(solved[i], q.parts, /[א-ת]/.test(q.parts[0]!.label) ? 'he' : 'en') ??
        undefined)
      : undefined,
  );
  const ready = questions.flatMap((q, i) => (solved[i] ? [{ q, independent: solved[i] }] : []));
  if (ready.length === 0) return questions.map(() => ({ checked: null }));
  const compared = await ask(
    COMPARE_PROMPT,
    ready.map(({ q, independent }) => ({ independent, key: q.solution })),
    // Two results side by side are easy to compare, and the smaller model has its own limits.
    resolveModelChain('cheap'),
    2500,
  );
  const matches = new Map(ready.map(({ q }, i) => [q, tag(compared[i] ?? '', 'match')]));
  return questions.map((q, i) => {
    const match = matches.get(q)?.toLowerCase();
    return {
      // Results that agree are not yet a solution that students can be marked by.
      checked: match === 'yes' ? (work && !full[i] ? null : true) : match === 'no' ? false : null,
      // The teacher sees both when they differ.
      solved: full[i] && { ...full[i], ...(match === 'no' ? { other: q.solution } : {}) },
    };
  });
}

export async function verifyQuestions(questions: TestQuestion[]): Promise<Verdict[]> {
  const choices = questions.filter((q) => q.options);
  const written = questions.filter((q) => !q.options);
  const [picked, solved] = await Promise.all([verifyChoices(choices), verifySolutions(written)]);
  const byId = new Map([
    ...choices.map((q, i): [string, Verdict] => [q.id, { checked: picked[i] ?? null }]),
    ...written.map((q, i): [string, Verdict] => [q.id, solved[i]!]),
  ]);
  return questions.map((q) => byId.get(q.id)!);
}
