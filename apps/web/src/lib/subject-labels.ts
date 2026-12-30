/** Human-readable labels for Learning Database subject slugs. */
export const SUBJECT_LABELS: Record<string, { en: string; he: string;  }> = {
  // ── Bagrut math ──
  high_school_math_3pt: { en: 'Math — 3 Points', he: 'מתמטיקה 3 יח"ל' },
  high_school_math_4pt: { en: 'Math — 4 Points', he: 'מתמטיקה 4 יח"ל' },
  high_school_math_5pt: { en: 'Math — 5 Points', he: 'מתמטיקה 5 יח"ל' },
  'hs-math-3': { en: 'Math — 3 Points', he: 'מתמטיקה 3 יחידות' },
  'math-hs-3': { en: 'Math — 3 Points', he: 'מתמטיקה 3 יחידות' },
  hs_math_3: { en: 'Math — 3 Points', he: 'מתמטיקה 3 יחידות' },
  math_3: { en: 'Math — 3 Points', he: 'מתמטיקה 3 יחידות' },
  'math-3': { en: 'Math — 3 Points', he: 'מתמטיקה 3 יחידות' },
  math_4: { en: 'Math — 4 Points', he: 'מתמטיקה 4 יחידות' },
  'math-4': { en: 'Math — 4 Points', he: 'מתמטיקה 4 יחידות' },
  math_5: { en: 'Math — 5 Points', he: 'מתמטיקה 5 יחידות' },
  'math-5': { en: 'Math — 5 Points', he: 'מתמטיקה 5 יחידות' },
  'hs-math-4': { en: 'Math — 4 Points', he: 'מתמטיקה 4 יחידות' },
  hs_math_4: { en: 'Math — 4 Points', he: 'מתמטיקה 4 יחידות' },
  'hs-math-5': { en: 'Math — 5 Points', he: 'מתמטיקה 5 יחידות' },
  hs_math_5: { en: 'Math — 5 Points', he: 'מתמטיקה 5 יחידות' },
  high_school_math_3_points: { en: 'Math — 3 Points', he: 'מתמטיקה 3 יחידות' },
  high_school_math_4_points: { en: 'Math — 4 Points', he: 'מתמטיקה 4 יחידות' },
  high_school_math_5_points: { en: 'Math — 5 Points', he: 'מתמטיקה 5 יחידות' },
  // ── Bagrut physics ──
  hs_physics: { en: 'Bagrut Physics — 5 Units', he: 'פיזיקה (בגרות)' },
  high_school_physics: { en: 'Bagrut Physics — 5 Units', he: 'פיזיקה (בגרות)' },
  physics_h1: { en: 'Physics', he: 'פיזיקה' },
  'physics-h1': { en: 'Physics', he: 'פיזיקה' },
  physics_hs: { en: 'Physics', he: 'פיזיקה' },
  'physics-hs': { en: 'Physics', he: 'פיזיקה' },
  'high-school-physics': { en: 'Physics', he: 'פיזיקה' },
  hs_physics_5: { en: 'Physics — 5pt', he: 'פיזיקה — 5 יח״ל' },
  'hs-physics-5': { en: 'Physics — 5pt', he: 'פיזיקה — 5 יח״ל' },
  physics_high_school: { en: 'Physics', he: 'פיזיקה' },
  // ── University physics ──
  university_physics_1: { en: 'Physics 1 — Mechanics', he: 'פיזיקה 1 (אוניברסיטה)' },
  university_physics_2: { en: 'Physics 2 — E&M', he: 'פיזיקה 2 (אוניברסיטה)' },
  physics_1: { en: 'Physics 1', he: 'פיזיקה 1' },
  physics_2: { en: 'Physics 2', he: 'פיזיקה 2' },
  // ── University math ──
  calculus_1: { en: 'Calculus 1', he: 'חשבון דיפרנציאלי 1' },
  calculus_2: { en: 'Calculus 2', he: 'חשבון דיפרנציאלי 2' },
  calculus: { en: 'Calculus 1', he: 'חשבון דיפרנציאלי 1' },
  linear_algebra: { en: 'Linear Algebra', he: 'אלגברה לינארית' },
  statistics_probability: { en: 'Statistics & Probability', he: 'סטטיסטיקה והסתברות' },
  // ── מכינה ──
  makhina: { en: 'Math Preparation', he: 'מכינה מתמטיקה' },
  makhina_physics: { en: 'Physics Preparation', he: 'מכינה פיזיקה' },
  university_prep: { en: 'University Prep (מכינה)', he: 'מכינה אקדמית' },
  // ── Legacy / misc ──
  math: { en: 'Mathematics', he: 'מתמטיקה' },
  physics: { en: 'Physics', he: 'פיזיקה' },
  math_pre_university: { en: 'Math Pre-University', he: 'מתמטיקה לפני אוניברסיטה' },
  physics_pre_university: { en: 'Physics Pre-University', he: 'פיזיקה לפני אוניברסיטה' },
  physics_middle_school: { en: 'Physics — Middle School', he: 'פיזיקה — חטיבה' },
  middle_school_math_7th_grade: { en: 'Middle School Math — 7th', he: 'מתמטיקה — כיתה ז׳' },
  middle_school_math_8th_grade: { en: 'Middle School Math — 8th', he: 'מתמטיקה — כיתה ח׳' },
  middle_school_math_9th_grade: { en: 'Middle School Math — 9th', he: 'מתמטיקה — כיתה ט׳' },
  chemistry: { en: 'Chemistry', he: 'כימיה' },
  cs: { en: 'Computer Science', he: 'מדעי המחשב' },
  english: { en: 'English', he: 'אנגלית' },
};

function normalizeSubjectSlug(slug: string): string {
  return slug.trim().toLowerCase().replace(/-/g, '_');
}

export function subjectLabel(slug: string, locale: 'en' | 'he' = 'en'): string {
  const normalized = normalizeSubjectSlug(slug);
  const entry = SUBJECT_LABELS[normalized] ?? SUBJECT_LABELS[slug];
  if (!entry) return slug.replace(/_/g, ' ');
  return locale === 'he' ? entry.he : entry.en;
}

/** Alias for subjectLabel — preferred name in new code. */
export function getSubjectLabel(subject: string, locale: 'he' | 'en'): string {
  return subjectLabel(subject, locale);
}


