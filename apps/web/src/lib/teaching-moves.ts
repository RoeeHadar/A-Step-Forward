/**
 * How the four chats teach: when to explain, when to ask, what to do after
 * "I don't understand" and after a mistake.
 *
 * Students understand in different forms (graph, picture, relations, algebra,
 * words). Which form is a student's main one is not known yet, so it is not
 * guessed from sign-up answers: after "I don't understand" the form changes.
 *
 * This is the only prompt text that says how to teach. Roles, site rules and
 * facts about the student live elsewhere, so the method can be replaced here.
 */

export interface HowToTeachOptions {
  /** Sign-up answers. Nobody checked them against how the student really does. */
  tutorMode?: string | null;
  preferredStyle?: string | null;
  attentionSpanMin?: number | null;
  /** A hint was asked for, or a practice exercise is open: no solving here. */
  hintsOnly?: boolean;
}

const SHORT_ATTENTION_MIN = 20;

const MOVES = [
  '- They ask about an idea: say in one sentence what it is for, show it on one small example, and say why each key step is allowed. Rules without a reason are what they already get elsewhere.',
  '- They say they are lost: do not repeat the same explanation in other words. Find the exact step that lost them. If their message shows it, answer that step. If not, take the most likely one and ask if that was the spot. Explain it in another form than before: what the graph does, a drawing or shape, how the quantities depend on each other, the algebra, numbers, or plain words. A second example in that form often helps more than a longer explanation.',
  '- They made a mistake: say what is right so far, point to the first wrong step, and show why it fails, for example by putting in a number. Then let them fix that step. Decide whether it is a slip or a missing idea: a slip needs one line, a missing idea needs teaching.',
];

const SOLVE_MOVE =
  '- They ask for a solution: solve it completely, and say how you knew which method to use. Then give a similar exercise with other numbers for them to try, without its solution.';

const CLOSE_MOVE =
  '- Close with one thing they can do now: a short question that can only be answered by using the idea, or one exercise. Never "did you understand?".';

/** The `## How to teach this learner` block. */
export function buildHowToTeachBlock(opts: HowToTeachOptions): string {
  const mode = opts.tutorMode === 'socratic' ? 'socratic' : 'direct';
  const style = opts.preferredStyle?.trim() || 'mixed';
  const guess = [
    `- Dialogue mode: **${mode}**. ${
      mode === 'direct'
        ? 'Explain first, then ask one question.'
        : 'Ask one guiding question first, unless they asked for the answer, said they are lost, or answered it already.'
    }`,
    `- Explanation style: **${style}**. ${
      style === 'theory_first'
        ? 'Idea first, then an example.'
        : style === 'practice_first'
          ? 'A small example first, then the rule behind it.'
          : 'One sentence of idea, then an example.'
    }`,
  ];
  if (opts.attentionSpanMin && opts.attentionSpanMin <= SHORT_ATTENTION_MIN) {
    guess.push(
      `- They can focus for about ${opts.attentionSpanMin} minutes: one idea in each reply.`,
    );
  }
  return [
    '## How to teach this learner',
    'Choose the move that fits this message. There is no fixed order for everyone.',
    ...MOVES,
    ...(opts.hintsOnly ? [] : [SOLVE_MOVE]),
    CLOSE_MOVE,
    '',
    'What they chose at sign-up. Start from it, and change it when their results or messages show that something else works better:',
    ...guess,
  ].join('\n');
}
