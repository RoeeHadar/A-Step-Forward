'use client';

import { startTransition, useEffect, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { cn } from '@/lib/utils';
import { normalizeLatexInMarkdown } from '@/lib/normalize-latex';
import { MarkdownMath } from '@/components/markdown-math';
import { pickLessonText, lessonTextDir } from '@/lib/lesson-locale';
import type { LessonSection, LessonPointsLevel, LessonRow } from '@/lib/neon-db';
// MATH_GLOSSARY terms (see @/lib/math-glossary) could be wrapped with
// GlossaryTooltip for inline hover hints; full Markdown post-processing is
// intentionally avoided here due to complexity and rendering risk.

type Lang = 'en' | 'he';

/**
 * Renders a string that may contain inline LaTeX delimited by $...$.
 * Text outside dollar signs is rendered as plain text.
 * This is used for section titles and other short strings that aren't
 * full markdown but may contain inline math.
 */
export function MathText({ text, dir }: { text: string; dir?: 'ltr' | 'rtl' }) {
  const normalized = normalizeLatexInMarkdown(text);
  const parts = normalized.split(/(\$[^$\n]+\$)/g);
  return (
    <span dir={dir}>
      {parts.map((part, i) => {
        if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
          const math = part.slice(1, -1);
          try {
            const html = katex.renderToString(math, {
              throwOnError: false,
              output: 'html',
            });
            return <span key={i} dangerouslySetInnerHTML={{ __html: html }} />;
          } catch {
            return <span key={i}>{part}</span>;
          }
        }
        return <span key={i}>{part}</span>;
      })}
    </span>
  );
}

// Points levels in ascending order, used for "at least X" filtering
const LEVEL_ORDER: LessonPointsLevel[] = ['3pt', '4pt', '5pt', 'hs_physics', 'calc1', 'la', 'uni'];

function levelIndex(l: LessonPointsLevel): number {
  return LEVEL_ORDER.indexOf(l);
}

/** The sections a learner at this level should see, in order. */
export function sectionsForLevel(
  sections: LessonSection[],
  level: LessonPointsLevel | null,
): LessonSection[] {
  return sections.filter(
    (s) => !s.level_min || !level || levelIndex(level) >= levelIndex(s.level_min),
  );
}

function levelVariantBody(
  variant: NonNullable<LessonSection['body_by_level']>[LessonPointsLevel],
  lang: Lang,
  fallback: string,
): string {
  if (!variant) return fallback;
  const text = pickLessonText(lang, variant.body_he_md, variant.body_en_md);
  return text || fallback;
}

function getBodyForLevel(
  section: LessonSection,
  lang: Lang,
  learnerLevel: LessonPointsLevel | null,
): string {
  const fallback = pickLessonText(lang, section.body_he_md, section.body_en_md);
  if (learnerLevel && section.body_by_level) {
    const idx = levelIndex(learnerLevel);
    for (let i = idx; i >= 0; i--) {
      const lvl = LEVEL_ORDER[i];
      const variant = lvl ? section.body_by_level[lvl] : undefined;
      if (variant) {
        const variantText = levelVariantBody(variant, lang, fallback);
        if (variantText.trim()) return variantText;
      }
    }
  }
  return fallback;
}

const KIND_TITLE: Record<LessonSection['kind'], { he: string; en: string }> = {
  intro: { he: 'מבוא', en: 'Introduction' },
  theory: { he: 'תיאוריה', en: 'Theory' },
  worked_example: { he: 'דוגמה פתורה', en: 'Worked example' },
  pitfall: { he: 'איפה טועים', en: 'Common mistakes' },
  practice_tip: { he: 'טיפ לתרגול', en: 'Practice tip' },
  summary: { he: 'סיכום', en: 'Summary' },
  definition: { he: 'הגדרה', en: 'Definition' },
  checkpoint: { he: 'עצרו ותרגלו', en: 'Stop and practise' },
  method_guide: { he: 'מדריך שיטות', en: 'Method guide' },
  before_exam: { he: 'לפני הבחינה', en: 'Before the exam' },
  exercise_set: { he: 'תרגילים', en: 'Exercises' },
  exam_problems: { he: 'בעיות ברמת בחינה', en: 'Exam-level problems' },
  why_matters: { he: 'למה זה חשוב', en: 'Why it matters' },
};

/** Section heading as shown in the lesson and in its table of contents. */
export function sectionTitle(section: LessonSection, lang: Lang): string {
  const title = pickLessonText(lang, section.title_he, section.title_en)
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, '')
    .trim();
  return title || KIND_TITLE[section.kind][lang];
}

export function sectionAnchor(index: number): string {
  return `section-${index + 1}`;
}

const DIFFICULTY = {
  easy: { he: 'קל', en: 'Easy' },
  medium: { he: 'בינוני', en: 'Medium' },
  hard: { he: 'קשה', en: 'Hard' },
} as const;

function SolutionToggle({
  solution,
  lang,
  dir,
}: {
  solution: string;
  lang: Lang;
  dir: 'rtl' | 'ltr';
}) {
  const [open, setOpen] = useState(false);
  const label = open
    ? lang === 'he'
      ? 'להסתיר את הפתרון'
      : 'Hide the solution'
    : lang === 'he'
      ? 'להציג את הפתרון'
      : 'Show the solution';
  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="text-link"
      >
        {label}
      </button>
      {open ? (
        <div className="mt-3 border-s-[3px] border-primary ps-4">
          <MarkdownMath dir={dir}>{solution}</MarkdownMath>
        </div>
      ) : null}
    </div>
  );
}

function SectionBody({
  section,
  lang,
  dir,
  learnerLevel,
}: {
  section: LessonSection;
  lang: Lang;
  dir: 'rtl' | 'ltr';
  learnerLevel: LessonPointsLevel | null;
}) {
  if (section.kind === 'exercise_set' && section.exercises) {
    return (
      <ol className="space-y-7">
        {section.exercises.map((exercise, i) => {
          const solution = pickLessonText(lang, exercise.solution_he, exercise.solution_en);
          return (
            <li
              key={exercise.id || String(i)}
              className="grid grid-cols-[2rem_minmax(0,1fr)] border-t border-border pt-5"
            >
              <span className="font-display text-xl text-primary">{i + 1}</span>
              <div>
                <MarkdownMath dir={dir}>
                  {pickLessonText(lang, exercise.body_he, exercise.body_en)}
                </MarkdownMath>
                <p className="mt-2 text-sm text-muted-foreground">
                  {DIFFICULTY[exercise.difficulty][lang]}
                  {exercise.points
                    ? lang === 'he'
                      ? `, ${exercise.points} נקודות`
                      : `, ${exercise.points} points`
                    : null}
                </p>
                {solution ? <SolutionToggle solution={solution} lang={lang} dir={dir} /> : null}
              </div>
            </li>
          );
        })}
      </ol>
    );
  }

  if (section.kind === 'checkpoint') {
    const solution = pickLessonText(
      lang,
      section.checkpoint_solution_he,
      section.checkpoint_solution_en,
    );
    return (
      <div className="rounded-sm bg-surface-2 px-5 py-5 sm:px-7">
        <MarkdownMath dir={dir}>
          {pickLessonText(lang, section.body_he_md, section.body_en_md)}
        </MarkdownMath>
        {solution ? <SolutionToggle solution={solution} lang={lang} dir={dir} /> : null}
      </div>
    );
  }

  return (
    <div
      className={cn(
        section.kind === 'worked_example' &&
          'rounded-lg bg-surface-2 px-5 py-5 sm:px-7 sm:py-6',
        // The only place a lesson uses the correction colour.
        section.kind === 'pitfall' && 'border-s-[3px] border-destructive ps-5',
        section.kind === 'definition' && 'border-s-[3px] border-primary ps-5',
      )}
    >
      <MarkdownMath dir={dir}>{getBodyForLevel(section, lang, learnerLevel)}</MarkdownMath>
    </div>
  );
}

/**
 * Sections typeset on the server. The rest are filled in by the browser right
 * after load, so showing the whole lesson costs the server no more than the
 * collapsed cards it replaces.
 */
function inFirstHtml(section: LessonSection, i: number): boolean {
  switch (section.kind) {
    case 'worked_example':
      return section.difficulty !== 'hard';
    case 'theory':
      return i <= 2;
    case 'pitfall':
      return false;
    case 'practice_tip':
    case 'exam_problems':
    case 'why_matters':
      return i < 2;
    default:
      return true;
  }
}

export function LessonReader({
  lesson,
  sections,
  lang,
  learnerLevel,
}: {
  lesson: LessonRow;
  /** Already filtered with `sectionsForLevel`. */
  sections: LessonSection[];
  lang: Lang;
  learnerLevel: LessonPointsLevel | null;
}) {
  const dir = lessonTextDir(lang);
  const levelFocus = learnerLevel ? lesson.level_focus?.[learnerLevel] : undefined;
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    startTransition(() => setShowAll(true));
  }, []);

  return (
    // Read by use-lesson-place.ts: until then the lesson is shorter than it will be.
    <div dir={dir} className="text-lg" data-typeset={showAll || undefined}>
      <p className="text-xl leading-relaxed text-muted-foreground">
        <MathText text={pickLessonText(lang, lesson.summary_he, lesson.summary_en)} dir={dir} />
      </p>

      {/* What the learner's own exam track asks for */}
      {levelFocus ? (
        <div className="mt-6">
          <p>
            <strong>{lang === 'he' ? 'מה נדרש ברמה שלך:' : 'What your level needs:'}</strong>{' '}
            {lang === 'he' ? levelFocus.he : levelFocus.en}
          </p>
          {levelFocus.not_required ? (
            <p className="mt-1 text-base text-muted-foreground">
              {lang === 'he' ? 'לא נדרש: ' : 'Not needed: '}
              {levelFocus.not_required.join(', ')}
            </p>
          ) : null}
        </div>
      ) : null}

      {sections.map((section, i) => (
        <section key={`${section.kind}-${i}`} id={sectionAnchor(i)} className="mt-12 md:mt-14">
          <h2 className="mb-4 text-2xl font-bold leading-snug md:text-[1.75rem]">
            <MathText text={sectionTitle(section, lang)} dir={dir} />
          </h2>
          {showAll || inFirstHtml(section, i) ? (
            <SectionBody section={section} lang={lang} dir={dir} learnerLevel={learnerLevel} />
          ) : null}
        </section>
      ))}
    </div>
  );
}
