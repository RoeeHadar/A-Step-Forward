export type CourseEntry = {
  slug: string;
  /** Exam-paper numbers, for the school-leaving exams only. */
  code?: string;
  name_he: string;
  name_en: string;
  note_he?: string;
  note_en?: string;
};

export type CourseGroup = {
  id: 'bagrut' | 'university' | 'makhina';
  title_he: string;
  title_en: string;
  note_he?: string;
  note_en?: string;
  courses: CourseEntry[];
};

/** The course catalogue, in the order learners look for it: by exam paper. */
export const COURSE_GROUPS: CourseGroup[] = [
  {
    id: 'bagrut',
    title_he: 'בגרות',
    title_en: 'Bagrut',
    note_he:
      'לא בטוחים באיזה מסלול אתם? שאלו את המורה בבית הספר. מסלול חדש (372, 472, 572) מ־2023, מסלול ישן (382, 482, 582) לבגרויות חוזרות.',
    note_en:
      'Not sure which track you are on? Ask your school teacher. The new track (372, 472, 572) runs from 2023; the old one (382, 482, 582) is for repeat exams.',
    courses: [
      {
        slug: 'high_school_math_5pt',
        code: '571, 572',
        name_he: 'מתמטיקה, 5 יחידות',
        name_en: 'Maths, 5 units',
        note_he: 'כולל אינדוקציה ומספרים מרוכבים',
        note_en: 'Includes induction and complex numbers',
      },
      {
        slug: 'high_school_math_4pt',
        code: '471, 472',
        name_he: 'מתמטיקה, 4 יחידות',
        name_en: 'Maths, 4 units',
        note_he: 'כולל בדיקת השערות. גם למי שעולה מ־3 יחידות',
        note_en: 'Includes hypothesis testing. Also for moving up from 3 units',
      },
      {
        slug: 'high_school_math_3pt',
        code: '372',
        name_he: 'מתמטיקה, 3 יחידות',
        name_en: 'Maths, 3 units',
        note_he: 'כולל תכנון לינארי, בלי חדו״א',
        note_en: 'Includes linear programming, no calculus',
      },
      {
        slug: 'hs_physics',
        code: '361, 371',
        name_he: 'פיזיקה, 5 יחידות',
        name_en: 'Physics, 5 units',
        note_he: 'מכניקה, חשמל, קרינה וחומר',
        note_en: 'Mechanics, electricity, radiation and matter',
      },
    ],
  },
  {
    id: 'university',
    title_he: 'אוניברסיטה, שנה א׳',
    title_en: 'University, first year',
    courses: [
      {
        slug: 'calculus_1',
        name_he: 'חשבון דיפרנציאלי 1',
        name_en: 'Calculus 1',
      },
      {
        slug: 'calculus_2',
        name_he: 'חשבון דיפרנציאלי 2',
        name_en: 'Calculus 2',
      },
      {
        slug: 'linear_algebra',
        name_he: 'אלגברה לינארית',
        name_en: 'Linear algebra',
      },
      {
        slug: 'statistics_probability',
        name_he: 'סטטיסטיקה והסתברות',
        name_en: 'Statistics and probability',
      },
      {
        slug: 'university_physics_1',
        name_he: 'פיזיקה 1, מכניקה',
        name_en: 'Physics 1, mechanics',
      },
      {
        slug: 'university_physics_2',
        name_he: 'פיזיקה 2, חשמל ומגנטיות',
        name_en: 'Physics 2, electricity and magnetism',
      },
    ],
  },
  {
    id: 'makhina',
    title_he: 'מכינה',
    title_en: 'Pre-university',
    courses: [
      {
        slug: 'makhina',
        name_he: 'מכינה במתמטיקה',
        name_en: 'Maths preparation',
        note_he: 'בסיס מתמטי לפני האוניברסיטה',
        note_en: 'The maths you need before university',
      },
      {
        slug: 'makhina_physics',
        name_he: 'מכינה בפיזיקה',
        name_en: 'Physics preparation',
        note_he: 'יסודות הפיזיקה לפני האוניברסיטה',
        note_en: 'The physics you need before university',
      },
    ],
  },
];
