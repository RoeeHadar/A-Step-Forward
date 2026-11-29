/**
 * AS-163: learner-facing Hebrew uses plural or neutral address (no masculine-singular imperatives,
 * X/י or X/ה slash-gender forms, singular 2nd-person pronouns/possessives/future/past). This is the
 * executable twin of items/AS-163/tools/census163.py (same lexicon): it scans the string literals of
 * every non-test web source file and the whole he message tree, minus the listed false positives.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { localizePersonaMarkdown } from '@/lib/localize-persona';
import { getMessages } from './messages';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HB = '\\u0590-\\u05FF';
const IMP =
  'נסה|המתן|שאל|שוחח|הוסף|שמור|צור|לחץ|בחר|הזן|כתוב|הקלד|היכנס|התחבר|חזור|שלח|ערוך|מחק|פתח|סגור|התחל|המשך|' +
  'הירשם|בדוק|ענה|קרא|השלם|רענן|בטל|אשר|צפה|תרגל|למד|השתמש|פנה|הגדר|עדכן|בנה|אפס|בקש|השאר|הראה|העתק|הסתר|תאר|ספר|דרג|פרט|הסבר|נווט|גלול|' +
  'חפש|הצג|סמן|הזכר|בוא|הזמן|עבור|עצור|עקוב|שתף|מצא|עשה|גמור|אתגר|ראה|קבע|הורד|הדבק|דלג|הצטרף|התנתק|נתק|זכור|שים|עזוב|תן|קח|הכנס|צלם|נהל|התאם|הקש|העלה|' +
  'גלוש|הגש|חשוף|סיים|עיין|תכנן'; // AS-169
const P2W =
  'שלך|אותך|אליך|עליך|ממך|איתך|בשבילך|לך|בך|אתה|תוכל|תרצה|תצטרך|תקבל|תראה|תמצא|תבחר|תגיע|תרגיש|תדע|תוכלי|' +
  'עברת|סיימת|הצלחת|ענית|בחרת|כתבת|למדת|ראית|הגעת|פתרת|שלחת|מילאת|עשית|אמרת|ניסית|שמרת|פתחת|הגשת|בחנת|טעית|צדקת|חשבת|הבנת|ביקשת|רצית|ויתרת|תרגלת|תגיד|היית';
const PATTERNS = [
  new RegExp(
    `(?<![${HB}])(?:(?:${IMP})(?:/י)?|(?:ש|כש|ו|ל)?(?:אתה|את/ה)|ת[${HB}]+/י|שאלת(?=:))(?![${HB}])`,
    'g',
  ),
  new RegExp(`(?<![${HB}])(?:ו|ש|וש|כש|ל|ב|כ|מ)?(?:${P2W})(?![${HB}/])`, 'g'),
  new RegExp(`(?<![${HB}])[${HB}]+/(?:י|ה|ת|ית|תה|ות|ים)(?![${HB}])`, 'g'),
  new RegExp(
    `המשיך כך|ברוך הבא|(?<![${HB}])(?:ו|ש|ל|ב|כ|מ|וש|כש)?[${HB}]*(?:תך|ינך|ותיך)(?![${HB}])`,
    'g',
  ),
];
const LIT = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`([^`]*)`|>([^<>{}\n]*)<|>([^<>{}\n]+)$/g;

/**
 * Files whose Hebrew is not user copy: model prompts and regexes. AS-165: educator/admin/teacher
 * surfaces (educator-*, admin-*, teacher-*, api/educator, lib/teacher-*) are scanned too.
 */
const SKIP_FILE =
  /lib\/(learner-chat-intent|chat-response-quality|agent-solver-verify|agent-communication-score|quiz-builder|agent-skills)\.ts$|app\/api\/chat\/route\.ts$/;
/**
 * Per-line false positives in otherwise learner-facing files: lines that build text for the MODEL
 * (system-prompt context), not text streamed to the learner. The file itself is scanned.
 * AS-164: the mask is strictly per line. Each entry hides exactly ONE line (the first one containing
 * it); a second occurrence, a neighbouring line, or an entry that no longer matches any line is
 * reported. (It used to be matched against the previous line too, so it hid the line after each
 * masked line, and the 'היעד שלך' entry also hid the same text at the learner-facing l.489.)
 */
const PROMPT_ONLY_LINES: Record<string, string[]> = {
  'lib/learner-progress-briefing.ts': [
    "const goal = input.goalLabel || 'היעד שלך';", // trackLabelHe (l.212, first occurrence only): label inside the model's context pack
    'לא אומר שכבר סיימת את החומר', // trackLabelHe: context note for the model
    'אתה על: ${joinList(', // formatLearnerFacingStatusHe: prompt-pack line ("learner status paragraph")
    'יש לי את התוכנית וההתקדמות שלך. היעד:', // same prompt-pack block
    '"אתה כבר יש לך"', // hard-ban list: the garbage phrase is quoted for the model
  ],
};
/** Literal substrings that match the lexicon but are not address (nouns, prepositions, quoted words, model directives). */
const FALSE_POSITIVE = [
  'הזמן חופף', // noun: the time slot overlaps
  'נגמר הזמן', // noun: time is up
  'הגיע הזמן', // noun: it is time
  'זה הזמן', // noun
  'עם הזמן', // noun: over time
  'עבור מישהו אחר', // preposition: for
  'עבור תלמיד', // preposition: for
  'עבור ילד', // preposition: for
  'עבור מיומנות', // preposition: for
  'הצעד הראשון עבור', // preposition: for
  'לא נוסף הסבר', // noun: explanation
  'פתרון / הסבר', // noun: explanation
  'הסבר לי ישירות', // the learner's own voice (a style option they pick)
  'שיעור כתוב עדיין', // adjective: written
  'המשך / continue', // model rule quoting the word the learner types
  '«המשך»', // the quoted word the learner types
  'אמרו "המשך"', // the quoted word the learner types
  'still_collecting:', // directive to the model
  'אל תמציא XP', // directive to the model
  'הוראת תור', // directive to the model
  'אל תגיד שאינך', // directive to the model
  '(?<![', // RegExp source string
  'לחץ ממבחנים', // noun: stress
  'אין לי אפשרות', // tutor speaking about itself (first person), not address
  'הבודק האוטומטי לא סיים', // AS-169: past tense, 3rd person (the auto-grader did not finish)
];
const he = (s: string) => new RegExp(`[${HB}]`).test(s);
function hits(text: string): string[] {
  if (FALSE_POSITIVE.some((f) => text.includes(f))) return [];
  return PATTERNS.flatMap((p) => [...text.matchAll(p)].map((m) => m[0]));
}
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : walk(p);
    return /\.tsx?$/.test(e.name) && !/\.(test|spec)\./.test(e.name) ? [p] : [];
  });
}
function leaves(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (typeof v === 'function') {
    try {
      leaves((v as (...a: unknown[]) => unknown)(3, 3, 3, 3), out);
    } catch {
      /* needs real arguments: its literals are covered by the source scan */
    }
  } else if (v && typeof v === 'object') Object.values(v).forEach((x) => leaves(x, out));
  return out;
}

describe('AS-163: learner Hebrew uses plural or neutral address', () => {
  it('the whole he message tree has no singular / slash-gender address', () => {
    const bad = leaves(getMessages('he'))
      .filter(he)
      .flatMap((s) => hits(s).map((h) => `${h} | ${s.slice(0, 60)}`));
    expect(bad).toEqual([]);
  });

  it('string literals of every learner-facing source file have no singular / slash-gender address', () => {
    const bad: string[] = [];
    for (const f of walk(SRC)) {
      const rel = path.relative(SRC, f).split(path.sep).join('/');
      if (SKIP_FILE.test(rel)) continue;
      const promptOnly = PROMPT_ONLY_LINES[rel] ?? [];
      const used = new Set<string>();
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const mask = promptOnly.find((p) => !used.has(p) && line.includes(p));
          if (mask) {
            used.add(mask); // hides this one line only
            return;
          }
          if (!he(line) || /^\s*(\/\/|\*|\/\*)/.test(line)) return;
          for (const m of line.matchAll(LIT)) {
            const t = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '';
            if (he(t)) hits(t).forEach((h) => bad.push(`${rel}:${i + 1} ${h}`));
          }
        });
      for (const p of promptOnly)
        if (!used.has(p)) bad.push(`${rel}: stale PROMPT_ONLY_LINES entry (matches no line): ${p}`);
    }
    expect(bad).toEqual([]);
  });

  it('persona headings: new neutral Hebrew headings map to EN, and stored old slash headings still do', () => {
    const en = (h1: string, h2: string) =>
      localizePersonaMarkdown(`## ${h1}\n- a\n\n## ${h2}\n- b`, 'en');
    const pairs: Array<[string, string]> = [
      ['סגנון הדיבור שלי', 'סגנון ההסברים שלי'],
      ['איך אני מדבר/ת', 'איך אני אוהב/ת הסברים'],
    ];
    for (const [a, b] of pairs) {
      const out = en(a, b);
      expect(out).toContain('## How I talk');
      expect(out).toContain('## How I like explanations');
    }
    const heOut = localizePersonaMarkdown(
      '## How I talk\n- a\n\n## How I like explanations\n- b',
      'he',
    );
    expect(heOut).toContain('## סגנון הדיבור שלי');
    expect(heOut).toContain('## סגנון ההסברים שלי');
    expect(heOut).not.toMatch(/\/ת/);
  });
});
