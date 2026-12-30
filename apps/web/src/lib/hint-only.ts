/**
 * Does the learner want a hint, and not the solution?
 *
 * The message is read clause by clause. A request for a hint, or a refusal of
 * the solution, counts until the learner asks for the solution later on.
 * Text that belongs to a pasted exercise is not read as a request.
 */

const ANSWER = 'ה?(?:פתרון|פתרונות|תשובה|תשובות)';
const WORDS = '(?: \\S{1,30}){0,3}';

const any = (...parts: string[]) => new RegExp(parts.join('|'));
const anyGlobal = (...parts: string[]) => new RegExp(parts.join('|'), 'g');

const HINT = /(?:^|[^א-ת])[הלובמ]{0,2}(?:רמז(?:ים|ון)?|הינט)(?![א-ת])|\bhints?\b|(?:^| )(?:רק|(?:תן|תני|תנו) לי) כיוון(?= איך| בלי|$)|(?:^| )רק תכוו(?:ן|ני|נו) אות/;

/** Hints the learner refuses, already has, or only talks about. */
const HINT_NOT_ASKED = anyGlobal(
  '(?:^| )(?:לא (?:רוצה|רוצים|צריך|צריכה|צריכים)|לא|אל ת\\S{1,6}|בלי|במקום|די|מספיק|נמאס לי|אין לי זמן|תפסיק\\S?)(?: (?:רק|עוד|סתם|שום|לתת|לקבל|לי|עם|את))* \\S{0,2}רמז(?:ים)?',
  '(?:^| )(?:נתת|נתתם|קיבלתי|קיבלנו|ראיתי|קראתי|יש לי|ניסיתי עם|אחרי)(?: (?!אפשר|תן|תני|צריך|רוצה)\\S{1,12}){0,2} \\S{0,2}רמז(?:ים)?',
  'הרמז(?:ים)? (?:לא|היה|הזה|הקודם|שלך|שנתת|הראשון)',
  'רמז(?:ים)? לא (?:עזר|מספיק|עוזר|יעזור)\\S{0,3}',
  '(?:בעזרת|לפי|על פי|עם|בלי) הרמז(?:ים)?',
  '(?:בספר|בשאלה|בתרגיל|בדף) יש רמז',
  '(?:השתמש\\S{0,2} ב|משמעות (?:של )?ה)רמז',
  'האם יש רמז [בש]\\S{0,30}',
  "\\b(?:no(?: more)?|enough|skip|forget|use|using|based on|according to|with the|without|instead of|stop|not|(?:don't|do not) (?:want|need|give))(?: (?:me|us|a|an|any|need|for|with|just|only|another|more|small|giving|using|the)){0,4} hints?\\b",
  '\\b(?:already|i\'ve had|gave|given|got|saw|read|used|tried|after|even with)(?: (?!can|could|give|need|want)\\S{1,12}){0,3} hints?\\b',
  '(?<!\\b(?:can|could|may|might|do) )\\bi (?:have|had|get|understand)(?: \\S{1,12}){0,2} hints?\\b',
  "\\bhints? (?:is|are|was|were|did|do|does|has|have|you (?:gave|sent|wrote)|\\d+ mean)(?:n't)?\\b",
);

/** "Don't tell me the answer", "don't solve it for me". */
const NO_REVEAL = any(
  `(?:^| )(?:אל|בלי|מבלי|לא רוצה|לא רוצים|לא צריך|לא צריכה)(?: ש| ל| )?(?:תגל|לגל|גל|תרא|להרא|לרא|הרא|תביא|להביא|תית|תתנ|תתן|לתת|תת|תגיד|להגיד|הגיד|תכתו|לכתו|כתו|תספר|לספר|ספר)\\S{0,4}${WORDS} ${ANSWER}`,
  '(?:^| )אל תגל\\S{0,2}(?: לי| לנו)?$',
  `(?:לא רוצה|לא רוצים|לא צריך|לא צריכה)(?: את)? ${ANSWER}`,
  'בלי ה(?:פתרון|תשובה)',
  `^(?:רק )?בלי ${ANSWER}(?: ה?מלאה?| ה?סופית?)?(?: בבקשה)?$`,
  // "Don't solve" followed by anything else ("… in one step") limits how, not whether.
  `(?:^| )(?:אל|לא רוצה ש|לא רוצים ש) ?תפת(?:ור|רי|רו|ורי|ורו)(?: (?:לי|לנו|במקומי|בשבילי|עדיין|עכשיו|בבקשה|כלום|הכו?ל|אותה|אותו|עד הסוף|לגמרי|לפני ש.*|את(?: (?!ב|עם )\\S{1,20}){1,3}))*$`,
  'בלי לפתור (?:לי|לנו|במקומי|בשבילי)',
  "\\b(?:don't|do not) (?:tell|give|show|reveal|write|want|need)(?: \\S{1,30}){0,4} (?:answer|solution)\\b",
  '\\bwithout (?:telling|giving|showing|revealing)(?: \\S{1,30}){0,4} (?:answer|solution)\\b',
  "\\b(?:don't|do not) solve(?: (?:it|this|that|everything|all|for (?:me|us)|yet|please|completely|fully|entirely|before i .*|(?:the|my|this)(?: (?!in|with|by|so|for|like)\\w{1,20}){1,3}))*$",
  '^not the (?:\\S{1,12} )?(?:answer|solution)\\b',
  '\\bno spoilers?\\b|ספוילר',
  // Not "no solution" alone: that can be the answer to an equation.
  '^(?:please,? no (?:full |complete )?|no (?:full|complete) )(?:solution|answer)s?(?:,? (?:please|yet|just)(?: .*)?)?$',
  '^no (?:solution|answer)s?,? (?:please|yet|just)\\b',
  '\\bno need for (?:the |a )?(?:full |complete )?(?:solution|answer)\\b',
  '(?:^| )אין (?:לי )?צורך בפתרון',
);

/** Refuses only one form of the solution, or asks why it was not given. */
const LIMITED_REFUSAL = any(
  `(?:^| )רק (?:את )?${ANSWER}`,
  '(?:^| )(?:בלבד|(?:בלי|ללא) (?:הסבר|דרך|נימוק)|קצרה?|ארוכה?|למה|מדוע|אם)(?= |$)',
  `${ANSWER} הז(?:ה|ו|את)`,
  '(?:^| )(?:מהר|שוב|לפני (?:ה?הסבר|שתסביר\\S?)|תפתו?ר\\S? (?:לי )?רק)(?= |$)',
  '\\b(?:too (?:fast|quick(?:ly)?)|again|solve only|before (?:you explain|explaining))\\b',
  '(?:^| )(?:בנוסח|באמצעות|בעזרת|בשיטת|בדרך)',
  "\\b(?:just|only) (?:the|an?) (?:\\S{1,12} )?(?:answer|solution)|(?:answer|solution) (?:only|alone)",
  "\\b(?:without expl\\w{1,12}|short|long|with the|with a|using|by \\w{3,30}ing|why|if|you (?:don't|do not))\\b",
);

const SOLUTION_ASKED = any(
  `(?:^| )(?:תרא|הרא|תן|תני|תגיד|תגלה|תגלי|רוצה|צריך|צריכה|תכתוב|תנו לי)\\S{0,2}${WORDS} ${ANSWER}`,
  `^(?:את )?${ANSWER}(?: ה?מלאה?| ה?סופית?)?$`,
  '(?:^| )תפתר?ו?(?:ר|רי|רו|י|ו)(?= |$)',
  '^(?:פתור|פתרי)(?: לי)?(?: את זה| אותה| אותו)?$',
  '\\b(?:show|(?:give|tell) (?:me|us)|i want|i need)(?: \\S{1,30}){0,3} (?:answer|solution)\\b',
  '^(?:the )?(?:full )?(?:answer|solution)$',
  `^(?:אז )?מה ${ANSWER}`,
  "^what(?:'s| is) the (?:answer|solution)\\b",
  '^(?:please )?solve (?:it|this)\\b',
);

/** Asks for the method. A learner who refused the answer can still want this. */
const METHOD_ASKED = any(
  `(?:^| )(?:תרא|הרא|תסביר)\\S{0,2}${WORDS} (?:ה(?:דרך|שלבים)|איך (?:לפתור|פותרים))`,
  'שלב אחר שלב|\\bstep by step\\b',
  '^(?:please )?solve the \\w{1,20}(?: please)?$',
  '\\b(?:show|explain)(?: \\S{1,30}){0,3} (?:steps|solve)\\b',
);

const NEGATED = /(?:^| )(?:לא|אל|בלי|מבלי|במקום)(?= )|n't\b|\b(?:not|without|never)\b/;
const HINT_ALONE = /(?:^| )(?:רק|רמזון)(?= |$)|\b(?:just|only)\b/;

const QUESTION_LABEL = /(?:^| )[לבה]{0,2}(?:שאלה|תרגיל|בעיה)$|\b(?:question|exercise|problem)$/;

/**
 * An exercise can come with its own hint: "Solve … (hint: factor)". Such a hint
 * follows other text and says something; "give me a hint: how do I…" is a request.
 */
function dropPrintedHints(text: string): string {
  const t = text.replace(/\( ?(?:רמז|hint) ?\d{0,2} ?:[^()]{0,500}\)?/g, ' ');
  const label = /[.!?\n,;] ?(?:רמז|hint) ?\d{0,2} ?:/.exec(t);
  if (!label) return t;
  const before = t.slice(0, label.index);
  const rest = t.slice(label.index + label[0].length);
  if (!before.trim() || HINT.test(before) || /^\s*(?:$|(?:how|what|where)\b|(?:איך|מה|איפה) )/.test(rest)) {
    return t;
  }
  const end = rest.search(/[.!?\n]/);
  return `${before}${end < 0 ? '' : rest.slice(end)}`;
}

export function wantsHintOnly(message: string): boolean {
  const text = dropPrintedHints(
    message
      .toLowerCase()
      .replace(/[\u2018\u2019\u02BC`´]/g, "'")
      .replace(/\bdont\b/g, "don't")
      .replace(/[^\S\n]+/g, ' '),
  )
    .replace(/(^| )(?:ואז|ואחר כך|ואחרי זה|אחר כך|אבל|עכשיו|וגם|and then|then|but|now|and)(?= |$)/g, '$1,')
    .replace(/(פתרון|תשובה|answer|solution) (?=(?:רק|just|only) )/g, '$1,');

  let wants: 'hint' | 'no_reveal' | null = null;
  let hintAlone = false;
  let inExercise = false;
  const parts = text.split(/([,.!?:;\n–—]+)/);
  for (let i = 0; i < parts.length; i += 2) {
    const clause = parts[i]!.trim();
    if (NO_REVEAL.test(clause) && !LIMITED_REFUSAL.test(clause)) {
      wants = 'no_reveal';
    } else if (HINT.test(clause.replace(HINT_NOT_ASKED, ' '))) {
      wants ??= 'hint';
      hintAlone ||= HINT_ALONE.test(clause);
    } else if (wants && !inExercise && !NEGATED.test(clause)) {
      const method = wants === 'hint' && !hintAlone && !parts[i + 1]?.includes(':') && METHOD_ASKED.test(clause);
      if (method || SOLUTION_ASKED.test(clause)) wants = null;
    }
    if (parts[i + 1]?.includes(':') && (wants || QUESTION_LABEL.test(clause))) inExercise = true;
  }
  return wants !== null;
}

export const HINT_ONLY_TURN_INSTRUCTION = `## THIS TURN — hint only (mandatory)
The learner asked for a hint, not the solution. This overrides every other block, including direct mode and method steps.
- Give exactly one hint: the idea or the first move for their question. Then ask them to try it.
- Never state the final answer, the roots, the factored form, or an intermediate result that gives the answer away.
- Do not solve their exercise. If an example helps, use different numbers.
- Keep it to 2–3 short sentences. Offer another hint, not the solution.`;
