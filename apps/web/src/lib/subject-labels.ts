/** Human-readable labels for Learning Database subject slugs. */
export const SUBJECT_LABELS: Record<string, { en: string; he: string; icon: string }> = {
  // ── Bagrut math ──
  high_school_math_3pt: { en: 'Math — 3 Points', he: 'מתמטיקה 3 יח"ל', icon: '📐' },
  high_school_math_4pt: { en: 'Math — 4 Points', he: 'מתמטיקה 4 יח"ל', icon: '📏' },
  high_school_math_5pt: { en: 'Math — 5 Points', he: 'מתמטיקה 5 יח"ל', icon: '🔢' },
  'hs-math-3': { en: 'Math — 3 Points', he: 'מתמטיקה 3 יחידות', icon: '📐' },
  'math-hs-3': { en: 'Math — 3 Points', he: 'מתמטיקה 3 יחידות', icon: '📐' },
  hs_math_3: { en: 'Math — 3 Points', he: 'מתמטיקה 3 יחידות', icon: '📐' },
  math_3: { en: 'Math — 3 Points', he: 'מתמטיקה 3 יחידות', icon: '📐' },
  'math-3': { en: 'Math — 3 Points', he: 'מתמטיקה 3 יחידות', icon: '📐' },
  math_4: { en: 'Math — 4 Points', he: 'מתמטיקה 4 יחידות', icon: '📏' },
  'math-4': { en: 'Math — 4 Points', he: 'מתמטיקה 4 יחידות', icon: '📏' },
  math_5: { en: 'Math — 5 Points', he: 'מתמטיקה 5 יחידות', icon: '🔢' },
  'math-5': { en: 'Math — 5 Points', he: 'מתמטיקה 5 יחידות', icon: '🔢' },
  'hs-math-4': { en: 'Math — 4 Points', he: 'מתמטיקה 4 יחידות', icon: '📏' },
  hs_math_4: { en: 'Math — 4 Points', he: 'מתמטיקה 4 יחידות', icon: '📏' },
  'hs-math-5': { en: 'Math — 5 Points', he: 'מתמטיקה 5 יחידות', icon: '🔢' },
  hs_math_5: { en: 'Math — 5 Points', he: 'מתמטיקה 5 יחידות', icon: '🔢' },
  high_school_math_3_points: { en: 'Math — 3 Points', he: 'מתמטיקה 3 יחידות', icon: '📐' },
  high_school_math_4_points: { en: 'Math — 4 Points', he: 'מתמטיקה 4 יחידות', icon: '📏' },
  high_school_math_5_points: { en: 'Math — 5 Points', he: 'מתמטיקה 5 יחידות', icon: '🔢' },
  // ── Bagrut physics ──
  hs_physics: { en: 'Bagrut Physics — 5 Units', he: 'פיזיקה (בגרות)', icon: '⚡' },
  high_school_physics: { en: 'Bagrut Physics — 5 Units', he: 'פיזיקה (בגרות)', icon: '⚡' },
  physics_h1: { en: 'Physics', he: 'פיזיקה', icon: '⚡' },
  'physics-h1': { en: 'Physics', he: 'פיזיקה', icon: '⚡' },
  physics_hs: { en: 'Physics', he: 'פיזיקה', icon: '⚡' },
  'physics-hs': { en: 'Physics', he: 'פיזיקה', icon: '⚡' },
  'high-school-physics': { en: 'Physics', he: 'פיזיקה', icon: '⚡' },
  hs_physics_5: { en: 'Physics — 5pt', he: 'פיזיקה — 5 יח״ל', icon: '⚡' },
  'hs-physics-5': { en: 'Physics — 5pt', he: 'פיזיקה — 5 יח״ל', icon: '⚡' },
  physics_high_school: { en: 'Physics', he: 'פיזיקה', icon: '⚡' },
  // ── University physics ──
  university_physics_1: { en: 'Physics 1 — Mechanics', he: 'פיזיקה 1 (אוניברסיטה)', icon: '⚙️' },
  university_physics_2: { en: 'Physics 2 — E&M', he: 'פיזיקה 2 (אוניברסיטה)', icon: '⚡' },
  physics_1: { en: 'Physics 1', he: 'פיזיקה 1', icon: '⚙️' },
  physics_2: { en: 'Physics 2', he: 'פיזיקה 2', icon: '⚡' },
  // ── University math ──
  calculus_1: { en: 'Calculus 1', he: 'חשבון דיפרנציאלי 1', icon: '∂' },
  calculus_2: { en: 'Calculus 2', he: 'חשבון דיפרנציאלי 2', icon: '∫' },
  calculus: { en: 'Calculus 1', he: 'חשבון דיפרנציאלי 1', icon: '∂' },
  linear_algebra: { en: 'Linear Algebra', he: 'אלגברה לינארית', icon: '📐' },
  statistics_probability: { en: 'Statistics & Probability', he: 'סטטיסטיקה והסתברות', icon: '📊' },
  statistics: { en: 'Statistics', he: 'סטטיסטיקה', icon: '📊' },
  statistical_inference: { en: 'Statistical Inference', he: 'הסקה סטטיסטית', icon: '📊' },
  // ── מכינה ──
  makhina: { en: 'Math Preparation', he: 'מכינה מתמטיקה', icon: '🎓' },
  makhina_physics: { en: 'Physics Preparation', he: 'מכינה פיזיקה', icon: '⚡' },
  university_prep: { en: 'University Prep (מכינה)', he: 'מכינה אקדמית', icon: '🎓' },
  // ── Legacy / misc ──
  math: { en: 'Mathematics', he: 'מתמטיקה', icon: '🔢' },
  physics: { en: 'Physics', he: 'פיזיקה', icon: '⚡' },
  math_pre_university: { en: 'Math Pre-University', he: 'מתמטיקה לפני אוניברסיטה', icon: '🧮' },
  physics_pre_university: { en: 'Physics Pre-University', he: 'פיזיקה לפני אוניברסיטה', icon: '⚡' },
  physics_middle_school: { en: 'Physics — Middle School', he: 'פיזיקה — חטיבה', icon: '🔬' },
  middle_school_math_7th_grade: { en: 'Middle School Math — 7th', he: 'מתמטיקה — כיתה ז׳', icon: '7' },
  middle_school_math_8th_grade: { en: 'Middle School Math — 8th', he: 'מתמטיקה — כיתה ח׳', icon: '8' },
  middle_school_math_9th_grade: { en: 'Middle School Math — 9th', he: 'מתמטיקה — כיתה ט׳', icon: '9' },
  chemistry: { en: 'Chemistry', he: 'כימיה', icon: '⚗️' },
  cs: { en: 'Computer Science', he: 'מדעי המחשב', icon: '💻' },
  english: { en: 'English', he: 'אנגלית', icon: '📖' },
};

function normalizeSubjectSlug(slug: string): string {
  return slug.trim().toLowerCase().replace(/-/g, '_');
}

export function subjectLabel(slug: string, locale: 'en' | 'he' = 'en'): string {
  const normalized = normalizeSubjectSlug(slug);
  const entry = SUBJECT_LABELS[normalized] ?? SUBJECT_LABELS[slug];
  if (!entry) {
    if (locale === 'he') return 'נושא';
    return slug.replace(/_/g, ' ');
  }
  return locale === 'he' ? entry.he : entry.en;
}

/** Alias for subjectLabel — preferred name in new code. */
export function getSubjectLabel(subject: string, locale: 'he' | 'en'): string {
  return subjectLabel(subject, locale);
}

export function subjectIcon(slug: string): string {
  const normalized = normalizeSubjectSlug(slug);
  return SUBJECT_LABELS[normalized]?.icon ?? SUBJECT_LABELS[slug]?.icon ?? '📚';
}

