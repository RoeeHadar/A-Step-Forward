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

const FORMS =
  '(?:graph|visual|diagram|drawing|picture|sketch|real[- ]?(?:life|world)|analog|relational|verbal|words|number|numeric|גרפ|גרף|חזותי|ויזואלי|ציור|תרשים|חיי היום|מהחיים|יחסי|מילולי|מילים|מספר)';
const HE_START = '(?<![א-ת])[בלהמושכ]{0,2}';
/** "prefers graphs", "learns best with drawings", "a visual learner". Not "confused by graphs". */
const HOW_THEY_LEARN = [
  `\\b(?:prefer|like|enjoy|respond|favou?r)\\w*\\b.{0,40}\\b${FORMS}`,
  `\\b(?:learn|understand|understood|grasp|got it|think|work|help|click)\\w*\\b.{0,30}\\b(?:best|better|well|more|through|via|with|using|when|from|by|in)\\b.{0,30}\\b${FORMS}`,
  `\\b${FORMS}\\w*\\b.{0,30}\\b(?:learner|thinker|style|explanation|work|help|click)`,
  `(?:מעדיפ|מעדיף|אוהב|לומד|מבינ|מבין|הבינ|קולט|חושב).{0,40}${HE_START}${FORMS}`,
  `${FORMS}.{0,30}(?:עוזר|עובד|מתאים|מתאימ|הסבר)`,
  `(?:הסבר|לומד|סגנון).{0,15}${FORMS}`,
].map((p) => new RegExp(p, 'i'));

/**
 * Whether a note says which form of explanation suits this student. Students can
 * read their notes, so such a note is not saved unless they brought it up.
 */
export function tellsHowTheyLearn(text: string): boolean {
  return HOW_THEY_LEARN.some((re) => re.test(text));
}
const FORM_WORD = new RegExp(FORMS, 'i');
export const mentionsForm = (text: string): boolean => FORM_WORD.test(text);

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
