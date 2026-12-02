import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getMessages } from '@/i18n/messages';
import { SUBJECT_LABELS, subjectLabel } from '@/lib/subject-labels';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../../../');
const LESSONS = join(REPO, 'scripts/seed_data/lessons');
const LPC = join(REPO, 'apps/web/src/components/lesson-page-client.tsx');

function seedSubjectSlugs(): string[] {
  const slugs = new Set<string>();
  for (const name of readdirSync(LESSONS).filter((n) => n.endsWith('.json'))) {
    const data = JSON.parse(readFileSync(join(LESSONS, name), 'utf8')) as { subject?: unknown };
    if (typeof data.subject === 'string' && data.subject.trim()) slugs.add(data.subject);
  }
  return [...slugs].sort();
}

describe('AS-244 Hebrew tag and subject labels', () => {
  it("keeps the English tag byte-identical and gives Hebrew a string without Latin 'AI-authored'", () => {
    expect(getMessages('en').learn.aiAuthored).toBe('AI-authored · {author}');
    const he = getMessages('he').learn.aiAuthored;
    expect(he, 'he aiAuthored key must exist').toBeTruthy();
    expect(he).not.toMatch(/AI-authored/);
    const src = readFileSync(LPC, 'utf8');
    expect(src).toContain('learn.aiAuthored');
    expect(src).not.toMatch(/AI-authored · \{data\.lesson\.author\}/);
    const renderedHe = he.replace('{author}', 'Ada');
    expect(renderedHe).not.toMatch(/AI-authored/);
    expect('AI-authored · {author}'.replace('{author}', 'Ada')).toBe('AI-authored · Ada');
  });

  it('resolves every seed subject slug and statistical_inference via SUBJECT_LABELS', () => {
    const entry = SUBJECT_LABELS.statistical_inference;
    if (!entry) {
      throw new Error('statistical_inference must be in SUBJECT_LABELS');
    }
    expect(entry.he).toBeTruthy();
    expect(entry.en).toBeTruthy();
    expect(entry.icon).toBeTruthy();
    expect(subjectLabel('statistical_inference', 'he')).toBe(entry.he);
    expect(subjectLabel('statistical_inference', 'he')).not.toBe('statistical inference');

    const slugs = seedSubjectSlugs();
    expect(slugs.length).toBeGreaterThan(0);
    const missing: string[] = [];
    for (const slug of slugs) {
      const norm = slug.trim().toLowerCase().replace(/-/g, '_');
      const hit = SUBJECT_LABELS[slug] ?? SUBJECT_LABELS[norm];
      if (!hit) missing.push(slug);
      else {
        expect(subjectLabel(slug, 'he')).toBe(hit.he);
        expect(subjectLabel(slug, 'he')).not.toBe(slug.replace(/_/g, ' '));
      }
    }
    expect(missing, `seed slugs missing from SUBJECT_LABELS: ${missing.join(', ')}`).toEqual([]);
  });
});
