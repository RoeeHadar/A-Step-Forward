/**
 * What the chats are told about how to explain to this student: the form to use,
 * never the name of a type, and never where it comes from. The student must not
 * learn how the site sees them.
 */
import { leadingWay, type StudentWays, type Way } from '@/lib/student-ways';

const FORM: Record<Way, string> = {
  graph: 'a graph or how one thing changes with another, zooming in on one point',
  drawing: 'a drawing of shapes, lengths or areas, described so they can sketch it',
  life: 'a real thing with the same relation, like the slope of a mountain',
  numbers: 'several examples with plain numbers, until the general rule shows',
  words: 'plain words first, little calculation, then let them say the rule',
};

const FORM_EN =
  /\b(graph(s|ical|ically|ing)?|visual(s|ly)?|diagrams?|drawings?|pictures?|sketch(es|ing)?|real[- ](life|world)|analog(y|ies)|verbal(ly)?|(in|with|through) (plain |simple )?words|(numeric(al)?|number) examples?|examples? with (plain )?numbers)\b/i;
const FORM_HE =
  /גרף|גרפי|חזותי|ויזואלי|ציור|תרשימ|תרשים|חיי היום|מהחיים|מילולי|במילים|דוגמ\S+ (מספרי|עם מספרים)/;
/** Words for what suits a person. "Thinks", "understood" and "works" are also in every mistake. */
const SUITS_EN =
  /\b(best|better(?! at)|prefers?|preference|easier|helps|helped|suits?|likes|loves|enjoys|responds|clicks|clicked|learner|thinker|style|learns (with|by|through|from|via|visually|verbally|graphically)|start(ing)? (from|with)|explain(ed)? (with|by|through|via|using))\b/i;
const SUITS_HE =
  /עזר(?!ה|ת)|עזרה (לו|לה|לי|לך)(?![א-ת])|עוזר|מסתדרת? טוב|(מבין|מבינה) דרך|קל (לו |לה |לי |לך )?יותר|הכי טוב|טוב יותר|מעדיפ|מעדיף|אוהב|מתאימ|מתאים|טיפוס|סגנון|תלמידה? (גרפי|חזותי|ויזואלי|מילולי)|לומדת? (דרך|עם|באמצעות|חזותי|ויזואלי|מילולי|גרפי)|הסבר(ים)? (ב|עם|דרך|גרפי|חזותי|ויזואלי|מילולי)|להתחיל (מ|עם|ב)|להסביר (לו |לה )?(ב|עם|דרך)/;
/** A sentence on what they cannot do yet is about the maths, and has to be kept. */
const TROUBLE =
  /\b(cannot|can't|could not|struggles?|wrong|mistakes?|confuse[sd]?|does not know)\b|קשה ל|מתקש|לא יודע|לא הצליח|טועה|טעה|טעתה|הלא נכון|עזרה ב|מתבלבל/i;

/**
 * Whether a text says which form of explanation suits this student. Students can
 * read their notes, so such a note is not saved unless they said it themselves.
 * A list of words is never complete: the line in the prompt is the other half.
 */
export function tellsHowTheyLearn(text: string): boolean {
  return text
    .split(/[.!?\n;]+/)
    .some((s) => !TROUBLE.test(s) && (FORM_EN.test(s) || FORM_HE.test(s)) && (SUITS_EN.test(s) || SUITS_HE.test(s)));
}

/** The same, said by the student about themselves: "it is easier for me with graphs". */
export function saysHowTheyLearn(message: string): boolean {
  return /\b(I|me|my)\b|(?<![א-ת])(אני|לי|אותי|שלי)(?![א-ת])/.test(message) && tellsHowTheyLearn(message);
}

/** The block for the system prompt, or '' when there is no guess yet. */
export function buildWaysBlock(ways: StudentWays): string {
  const main = leadingWay(ways);
  if (!main) return '';
  const { understand } = ways;
  const second = [understand.main, understand.second].find((w) => w && w !== main);
  return [
    '## Form of explanation to try first',
    `- Start from ${FORM[main]}.${second ? ` If it does not land, try ${FORM[second]}.` : ''}`,
    '- This is a guess about form only. What they ask for now, and what they asked you to remember, come first. It never allows showing more of a solution.',
    '- Do not mention this, call them a type of learner or save it in a note. If they ask, say truthfully that you adapt to what has worked for them, and ask what helps.',
  ].join('\n');
}
