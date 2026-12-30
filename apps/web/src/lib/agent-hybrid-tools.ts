/**
 * Hybrid tool packs for Coach / Tutor (ADR-0014).
 * Authoritative server results labeled as tool outputs — no LLM tools API.
 */
import type { DueReviewItem } from '@/lib/neon-db';
import type { LessonSection, LessonWithQuestions, LearnerAgentNote } from '@/lib/neon-db';
import {
  trySolveAuthoritative,
  type AuthoritativeSolve,
  type MeanMissingSolve,
} from '@/lib/agent-solver-verify';

export interface WeakAtomPathNode {
  concept_id: string;
  name?: string;
  name_he?: string | null;
  weak_atoms: Array<{ atom: string; mastery: number }>;
}

export type HybridToolId =
  | 'get_due_queue'
  | 'get_weak_atoms'
  | 'memory.expand'
  | 'curriculum.get_worked_example'
  | 'solver.verify_numeric';

export interface HybridToolPack {
  /** Markdown block for system prompt */
  block: string;
  toolsUsed: HybridToolId[];
  /** Deterministic expected final when verify tool ran */
  verifyExpected: AuthoritativeSolve | null;
}

function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
}

/** Room for worked examples in one prompt. */
const EXAMPLE_CHARS = 1_100;

/**
 * As much of a worked example as fits, ending where a step or a sentence ends.
 * Half a formula is worse than none: the model copies it.
 */
function workedExampleSnippet(section: LessonSection, locale: 'he' | 'en', max: number): string {
  const title = locale === 'he' ? section.title_he || section.title_en : section.title_en;
  const body = locale === 'he' ? section.body_he_md || section.body_en_md : section.body_en_md;
  const text = `${title}: ${body}`.replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const step = head.lastIndexOf(' ### ');
  const end = step > max / 3 ? step : lastSentenceEnd(head);
  return end > 0 ? `${head.slice(0, end).trim()} (the lesson goes on)` : '';
}

/** Where the last whole sentence ends, outside a formula. 0 when there is none. */
function lastSentenceEnd(text: string): number {
  for (let i = text.length - 1; i > 0; i--) {
    if (!/[.!?:]/.test(text[i]!) || !/\s/.test(text[i + 1] ?? '')) continue;
    if ((text.slice(0, i).match(/\$/g)?.length ?? 0) % 2 === 0) return i + 1;
  }
  return 0;
}

export function formatDueQueueToolResult(due: DueReviewItem[], max = 5): string {
  if (due.length === 0) return '';
  return due
    .slice(0, max)
    .map(
      (d) =>
        `- ${d.concept_name} [\`concept:${d.concept_id}\`] atom=${d.atom_id} last=${Math.round(d.last_score * 100)}%`,
    )
    .join('\n');
}

export function formatWeakAtomsToolResult(
  path: WeakAtomPathNode[],
  blocking: Array<{ atom: string }> = [],
  maxNodes = 4,
): string {
  const lines: string[] = [];
  for (const node of path.slice(0, maxNodes)) {
    if (!node.weak_atoms?.length) continue;
    const atoms = node.weak_atoms
      .slice(0, 3)
      .map((a) => `${a.atom} (${Math.round(a.mastery * 100)}%)`)
      .join(', ');
    const label = node.name_he || node.name || node.concept_id;
    lines.push(`- [\`concept:${node.concept_id}\`] ${label}: ${atoms}`);
  }
  if (blocking.length) {
    lines.push(`- blocking: ${blocking.slice(0, 3).map((b) => b.atom).join(', ')}`);
  }
  return lines.join('\n');
}

export function formatWorkedExampleToolResult(
  lesson: LessonWithQuestions | null,
  locale: 'he' | 'en' = 'he',
): string {
  if (!lesson?.lesson) return '';
  const row = lesson.lesson;
  const examples = (row.sections ?? []).filter((s: LessonSection) => s.kind === 'worked_example');
  if (examples.length === 0) {
    const hints = row.agent_hints?.key_insights?.slice(0, 3) ?? [];
    if (hints.length) {
      return [
        `- lesson \`concept:${row.concept_id}\`, main points:`,
        ...hints.map((h: string) => `  - ${clip(h, 160)}`),
      ].join('\n');
    }
    return '';
  }
  const lines = [
    `- lesson \`concept:${row.concept_id}\`: ${locale === 'he' ? row.title_he || row.title_en : row.title_en}`,
  ];
  let room = EXAMPLE_CHARS;
  for (const ex of examples.slice(0, 2)) {
    const text = workedExampleSnippet(ex, locale, room);
    if (!text) break;
    lines.push(`  - ${text}`);
    room -= text.length;
    if (room < 300) break;
  }
  return lines.length > 1 ? lines.join('\n') : '';
}

export function formatMemoryExpandToolResult(
  notes: LearnerAgentNote[],
  conceptId?: string | null,
): string {
  const filtered = conceptId
    ? notes.filter((n) => !n.related_concept_id || n.related_concept_id === conceptId)
    : notes;
  if (filtered.length === 0) return '';
  return filtered
    .slice(0, 6)
    .map((n) => `- [${n.kind}|imp=${n.importance}] ${clip(n.content, 160)}`)
    .join('\n');
}

export function formatVerifyNumericToolResult(solve: AuthoritativeSolve | null): string {
  if (!solve) return '';
  if (solve.kind === 'isosceles_trapezoid') {
    return [
      `- pattern: isosceles_trapezoid_height_area`,
      `- bases=${solve.baseShort},${solve.baseLong}; leg=${solve.leg}`,
      `- CANONICAL METHOD (mandatory): drop perpendiculars from the short base onto the long base.`,
      `- Each side overhang = (|long−short|)/2 = ${solve.overhang}. Right triangles have legs (overhang, height) and hypotenuse = trap leg.`,
      `- NEVER invent an "upper isosceles triangle" whose base is the short trap base and whose sides are the trap legs.`,
      `- height = √(leg² − overhang²) = $${solve.height}$`,
      `- area = ½(short+long)·height = $${solve.area}$`,
      `- AUTHORITATIVE expected primary final: $${solve.expected}$`,
    ].join('\n');
  }
  const mean = solve as MeanMissingSolve;
  return [
    `- pattern: missing_value_for_target_mean`,
    `- n=${mean.n}, known=${mean.knownValues.join('+')}=${mean.knownSum}, target_mean=${mean.targetMean}`,
    `- AUTHORITATIVE expected final: $${mean.expected}$`,
    `- Formula: x = target_mean * n − known_sum (never n−1).`,
  ].join('\n');
}

/** The block with the results that say something, or '' when none does. */
function resultsBlock(results: Array<[HybridToolId, string]>): string {
  const parts = results
    .filter(([, text]) => text)
    .map(([id, text]) => `### ${id}\n${text}`);
  return parts.length ? ['## Lesson and checked results', ...parts].join('\n\n') : '';
}

interface SolverPackParams {
  lesson: LessonWithQuestions | null;
  expandNotes: LearnerAgentNote[];
  expand: boolean;
  userMessage: string;
  locale?: 'he' | 'en';
  conceptId?: string | null;
}

function buildPack(
  first: Array<[HybridToolId, string]>,
  params: SolverPackParams,
): HybridToolPack {
  const verifyExpected = trySolveAuthoritative(params.userMessage);
  const results: Array<[HybridToolId, string]> = [
    ...first,
    ...(params.expand
      ? ([
          ['memory.expand', formatMemoryExpandToolResult(params.expandNotes, params.conceptId)],
        ] as Array<[HybridToolId, string]>)
      : []),
    [
      'curriculum.get_worked_example',
      formatWorkedExampleToolResult(params.lesson, params.locale ?? 'he'),
    ],
    ['solver.verify_numeric', formatVerifyNumericToolResult(verifyExpected)],
  ];
  return { block: resultsBlock(results), toolsUsed: results.map(([id]) => id), verifyExpected };
}

/** Coach: what is due, weak skills, the lesson's example and checked numbers. */
export function buildCoachHybridToolPack(
  params: SolverPackParams & {
    due: DueReviewItem[];
    pathNodes: WeakAtomPathNode[];
    blockingAtoms?: Array<{ atom: string }>;
  },
): HybridToolPack {
  return buildPack(
    [
      ['get_due_queue', formatDueQueueToolResult(params.due)],
      ['get_weak_atoms', formatWeakAtomsToolResult(params.pathNodes, params.blockingAtoms ?? [])],
    ],
    params,
  );
}

/** Tutor: the lesson's example and checked numbers. */
export function buildTutorSolverToolPack(params: SolverPackParams): HybridToolPack {
  return buildPack([], params);
}
