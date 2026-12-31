/**
 * Which of the five ways of thinking a question asks for, from its topic and
 * its text in English or Hebrew. The signs are Roee's: change and graphs, geometry, letters
 * in place of numbers, plain numbers, and reading. A question that shows two
 * signs, or none, says nothing about the student, so it gets null.
 */
import kg from '@/lib/kg-data.json';
import { catalogDedupeKey } from '@/lib/concept-aliases';
import type { ViewKind } from '@/lib/lesson-steps';

const school = new Set(
  (kg as { concepts: Array<{ id: string; subject: string }> }).concepts
    .filter((c) => c.subject === 'math' && !/^(uni|la)_/.test(c.id))
    .map((c) => c.id),
);

const GEOMETRY =
  /^(geometry|triangles|quadrilaterals|circles|3d_solids|trigonometry_plane|trigonometry_sine_cosine)/;
/** Topics on how one thing changes with another. */
const CHANGE = /^(derivatives|function_analysis|optimization)/;
/** Using a derivative rule is algebra. It does not show that the change was understood. */
const RULE = /\b(differentiate|complete|chain rule|product rule|quotient rule|derivatives? of)\b|\\frac\{d\}\{dx\}|\\dfrac\{d\}|[a-z]'\(|נגזרתה?(?: השנייה)? (?:של|לפי)|גזרו|גזור|גזירת|כלל השרשרת|כלל המכפלה|כלל המנה/i;

const GRAPH =
  /\b(graphs?|curve|sketch|slopes?|steep|tangent line|increasing|decreasing|rises?|falls?|asymptotes?)\b|גרף|הגרפ|סקיצ|סרטט|שרטט|שיפוע|משיק|תלול|(?:פונקציה|פונקציות|מתי|היכן) (?:עולה|יורדת?|עולות|יורדות)|אסימפטוט/i;
const DRAWING =
  /\b(triangles?|rectangles?|circles?|radius|polygon|parallelogram|rhombus|trapezoid|cube|cylinder|cone)\b|משולש|מלבן|מעגל|עיגול|רדיוס|מצולע|מקבילית|מעוין|טרפז|גליל|חרוט/i;
const READING =
  /\b(explain|in (your own |plain |simple )?words|in one sentence|describe|what does .* mean|why (is|does|do|are|can))\b|הסביר|הסבר|במילים|במשפט אחד|תארו|מדוע|למה(?! שוו)/i;
const TRUE_FALSE = /^\W*(true or false|true\/false|נכון ?(?:או|\/))/i;
/** Not "ratio" alone: every geometric sequence has one, and it is a number. */
const RATIO = /\b(ratio (between|of)|proportional|parameter|in terms of)\b|היחס בין|יחס ישר|פרמטר|באמצעות/i;

/** The formulas in a text, with nothing left in them that only looks like a letter. */
function formulas(text: string): string[] {
  return [...text.matchAll(/\$\$?([^$]+)\$\$?/g)].map((m) =>
    m[1]!
      .replace(/\\(?:text|mathrm|operatorname|hspace|begin|end)\{[^}]*\}/g, ' ')
      .replace(/_(\{[^}]*\}|\w)/g, '')
      .replace(/\\(?:alpha|beta|gamma|theta|mu|sigma|lambda|varphi|phi)\b/g, ' x ')
      .replace(/\\[a-zA-Z]+/g, ' '),
  );
}

export function questionForm(conceptId: string, stem: string): ViewKind | null {
  const id = catalogDedupeKey(conceptId).replace(/__\w+$/, '');
  if (!school.has(id) && !school.has(conceptId.replace(/__\w+$/, ''))) return null;
  if (!stem.trim()) return null;
  const maths = formulas(stem);
  // "3a", "x+k". Not "a = 5", "P(A)", or "for any integer k".
  const parameter =
    RATIO.test(stem) ||
    (!/\binteger\b|שלם/i.test(stem) &&
      maths.some((f) => f.trim().length > 1 && /[abkmpq]/.test(f) && !/[abkmpq]\s*=\s*-?[\d.]/.test(f) && !/[A-Z]/.test(f)));

  const signs = new Set<ViewKind>();
  if (GRAPH.test(stem) || (CHANGE.test(id) && !RULE.test(stem))) signs.add('graph');
  if (GEOMETRY.test(id) || DRAWING.test(stem)) signs.add('drawing');
  if (parameter) signs.add('life');
  if (maths.length <= 1 && READING.test(stem)) signs.add('words');
  if (maths.length === 0 && !/\d/.test(stem) && TRUE_FALSE.test(stem)) signs.add('words');
  if (signs.size > 0) return signs.size === 1 ? [...signs][0]! : null;

  const numbers = (stem.match(/\d+(\.\d+)?/g) ?? []).length;
  const letters = maths.some((f) => /[a-zA-Z]/.test(f));
  return numbers >= 2 && !letters && !TRUE_FALSE.test(stem) && !/\border\b|\bmatch\b|סדרו|הסדר |התאימו/i.test(stem)
    ? 'numbers'
    : null;
}
