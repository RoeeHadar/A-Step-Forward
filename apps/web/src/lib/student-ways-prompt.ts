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
