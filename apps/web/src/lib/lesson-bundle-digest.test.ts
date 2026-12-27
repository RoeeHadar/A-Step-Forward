import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import bundle from './lessons-bundle.generated.json';
import digest from './lessons-digest.generated.json';
import { CONCEPT_ID_ALIASES } from './concept-aliases';
import { getBundledLesson, mergeLessonWithBundle } from './lesson-bundle';
import { lessonNeedsBundle } from './lesson-bundle-digest';
import { sectionContentScore } from './lesson-content-score';
import type { LessonWithQuestions } from './neon-db';

// The generated JSON is typed by inference; the generator emits LessonWithQuestions.
const lessons = Object.entries(bundle as unknown as Record<string, LessonWithQuestions>);

/** Neon rows that are the same as, thinner than, or richer than the bundle. */
function variants(full: LessonWithQuestions): LessonWithQuestions[] {
  const { lesson, questions } = full;
  return [
    full,
    { lesson, questions: questions.slice(1) },
    { lesson, questions: [...questions, ...questions.slice(0, 1)] },
    { lesson: { ...lesson, title_he: '' }, questions },
    { lesson: { ...lesson, summary_he: `${lesson.summary_he} +` }, questions },
    { lesson: { ...lesson, sections: lesson.sections.slice(0, 1) }, questions },
    { lesson: { ...lesson, sections: lesson.sections.slice(0, -1) }, questions },
  ];
}

describe('lessons digest', () => {
  it('matches the bundle (rerun scripts/generate-lessons-artifacts.mjs if this fails)', () => {
    const expected = Object.fromEntries(
      lessons.map(([id, { lesson, questions }]) => [
        id,
        {
          score: sectionContentScore(lesson.sections),
          title_he: lesson.title_he?.length ?? 0,
          summary_he: lesson.summary_he?.length ?? 0,
          questions: questions.length,
        },
      ]),
    );
    expect(digest).toEqual(expected);
  });

  it('only skips the bundle when merging would return the Neon lesson unchanged', () => {
    const wrong: string[] = [];
    for (const [id, full] of lessons) {
      variants(full).forEach((fromDb, i) => {
        if (lessonNeedsBundle(fromDb, id)) return;
        const merged = mergeLessonWithBundle(fromDb, id);
        if (JSON.stringify(merged) !== JSON.stringify(fromDb)) wrong.push(`${id}#${i}`);
      });
    }
    expect(wrong).toEqual([]);
  });

  it('skips the bundle for an identical Neon row and loads it for a thinner one', () => {
    for (const [id, full] of lessons) {
      expect(lessonNeedsBundle(full, id)).toBe(false);
      expect(lessonNeedsBundle({ ...full, questions: full.questions.slice(1) }, id)).toBe(true);
    }
  });

  it('agrees with getBundledLesson on which ids have a fallback', () => {
    const ids = [...lessons.map(([id]) => id), ...Object.keys(CONCEPT_ID_ALIASES), 'nope', ''];
    const diffs = ids.filter((id) => lessonNeedsBundle(null, id) !== Boolean(getBundledLesson(id)));
    expect(diffs).toEqual([]);
  });
});

describe('pages and routes do not load the lesson bundle on server start', () => {
  const SRC = path.resolve(__dirname, '..');
  const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?from\s*)?['"]([^'"]+)['"]/gm;

  function resolve(from: string, spec: string): string | null {
    const base = spec.startsWith('@/')
      ? path.join(SRC, spec.slice(2))
      : spec.startsWith('.')
        ? path.resolve(path.dirname(from), spec)
        : null;
    if (!base) return null;
    return (
      ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
        .map((ext) => base + ext)
        .find((f) => fs.existsSync(f) && fs.statSync(f).isFile()) ?? null
    );
  }

  it('no page, layout or route reaches it through static imports', () => {
    const roots = fs
      .readdirSync(path.join(SRC, 'app'), { recursive: true, encoding: 'utf8' })
      .filter((f) => /(?:^|[\\/])(?:page|layout|route)\.tsx?$/.test(f))
      .map((f) => path.join(SRC, 'app', f));
    expect(roots.length).toBeGreaterThan(50);

    const seen = new Map<string, string | null>(roots.map((r) => [r, null]));
    const queue = [...roots];
    const offenders: string[] = [];
    for (let file = queue.shift(); file; file = queue.shift()) {
      if (file.endsWith('lessons-bundle.generated.json')) {
        const chain: string[] = [];
        for (let f: string | null | undefined = file; f; f = seen.get(f)) {
          chain.unshift(path.relative(SRC, f));
        }
        offenders.push(chain.join(' -> '));
      }
      if (file.endsWith('.json')) continue;
      for (const m of fs.readFileSync(file, 'utf8').matchAll(STATIC_IMPORT)) {
        const target = m[1] ? resolve(file, m[1]) : null;
        if (!target || seen.has(target)) continue;
        seen.set(target, file);
        queue.push(target);
      }
    }
    expect(offenders).toEqual([]);
  });
});
