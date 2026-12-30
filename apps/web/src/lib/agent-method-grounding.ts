/**
 * Which method Tutor and Coach teach (ADR-0014).
 *
 * With a lesson: its method, so the chat and the site agree. Without one: the
 * standard school method. The chat must not turn a student away because no
 * lesson text was found.
 */
import type { LessonAgentHints, LessonWithQuestions } from '@/lib/neon-db';
import type { AuthoritativeSolve } from '@/lib/agent-solver-verify';

export interface MethodSourceInventory {
  conceptId: string | null;
  hasWorkedExample: boolean;
  hasKeyInsights: boolean;
  hasVerifySolve: boolean;
  /** Thin = no worked example AND no key insights AND no verify */
  thin: boolean;
  insightSnippets: string[];
  workedExampleTitles: string[];
}

export function isMathTeachingTurn(message: string): boolean {
  const t = message.trim();
  if (!t) return false;
  return /(?:חשב|מצא(?:ו)?|פתור|הסבר|הסבירו|גובה|שטח|הוכח|נגזר|אינטגרל|משווא|טרפז|משולש|מעגל|ממוצע|solve|find|compute|prove|explain|height|area|derivative|integral|equation|triangle|trapezoid|circle|mean|how (?:do|to)|איך (?:לחשב|למצוא|לפתור|מחשבים))/i.test(
    t,
  );
}

export function buildMethodSourceInventory(params: {
  conceptId?: string | null;
  lesson: LessonWithQuestions | null;
  hints?: LessonAgentHints | null;
  verify: AuthoritativeSolve | null;
}): MethodSourceInventory {
  const row = params.lesson?.lesson ?? null;
  const hints = params.hints ?? row?.agent_hints ?? null;
  const examples = (row?.sections ?? []).filter((s) => s.kind === 'worked_example');
  const insights = (hints?.key_insights ?? []).map((h) => h.trim()).filter(Boolean);
  const hasWorkedExample = examples.length > 0;
  const hasKeyInsights = insights.length > 0;
  const hasVerifySolve = params.verify != null;
  return {
    conceptId: params.conceptId ?? row?.concept_id ?? null,
    hasWorkedExample,
    hasKeyInsights,
    hasVerifySolve,
    thin: !hasWorkedExample && !hasKeyInsights && !hasVerifySolve,
    insightSnippets: insights.slice(0, 4),
    workedExampleTitles: examples
      .slice(0, 2)
      .map((e) => e.title_he || e.title_en)
      .filter(Boolean),
  };
}

/** What the lesson behind this question teaches, or how to teach without one. */
export function buildMethodBlock(inventory: MethodSourceInventory): string {
  const lines = ['## Method for this topic'];
  if (inventory.thin) {
    lines.push(
      '- No lesson of this site is shown for this question. Teach the standard method of Israeli schools at their level, as fully as if there were one. Do not mention this, and cite no lesson.',
    );
    return lines.join('\n');
  }
  if (inventory.hasWorkedExample || inventory.hasKeyInsights) {
    lines.push(
      `- Teach the method of the lesson \`concept:${inventory.conceptId}\`: it is what they see on the site. If they use another correct method, follow theirs.`,
    );
  }
  if (inventory.hasVerifySolve) {
    lines.push('- The checked numbers from `solver.verify_numeric` are right: your result must match them.');
  }
  if (inventory.insightSnippets.length) {
    lines.push('- Points this lesson makes. Use the one that fits their question, not all of them:');
    for (const s of inventory.insightSnippets) lines.push(`  - ${clipAtWord(s, 220)}`);
  }
  return lines.join('\n');
}

function clipAtWord(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, text.lastIndexOf(' ', max))}…`;
}

/**
 * Heuristic: math-heavy reply without any corpus citation.
 * Used for shadow logging / offline evals — not a hard stream block yet.
 */
export function lacksMethodCitation(reply: string): boolean {
  const r = reply.trim();
  if (r.length < 40) return false;
  const mathHeavy =
    /(\$|\\\\sqrt|√|גובה|שטח|משולש|טרפז|נוסח|derivative|integral|triangle|trapezoid|height|area)/i.test(
      r,
    );
  if (!mathHeavy) return false;
  const cited =
    /lesson:[a-z0-9_.:-]+|concept:[a-z0-9_.:-]+|\[\[ASF_CITE:|Sources:|מקורות:/i.test(r);
  return !cited;
}

/** Empty Socratic stall after a challenge (disease symptom). */
export const SOCRATIC_STALL_RE =
  /(?:איך אתה חושב|how do you think|מה אתה חושב ש|נסה לזכור את המבנה|try to remember the (?:geometric )?structure)/i;

export function looksLikeSocraticStall(reply: string): boolean {
  return SOCRATIC_STALL_RE.test(reply) && reply.trim().length < 420;
}

/**
 * Learner-visible recovery when the model stalled with an empty Socratic question.
 * Replaces the stall (does not append meta-prompt jargon).
 */
export function softRepairSocraticStall(
  reply: string,
  locale: 'he' | 'en' = 'he',
): { text: string; repaired: boolean } {
  if (!looksLikeSocraticStall(reply)) return { text: reply, repaired: false };
  const text =
    locale === 'en'
      ? 'Let us leave that approach. Say "continue" and I will explain it again from the start, in 2–3 clear steps.'
      : 'נעזוב את הדרך הקודמת. כתבו "המשך" ואסביר מההתחלה, בשניים או שלושה צעדים ברורים.';
  return { text, repaired: true };
}
