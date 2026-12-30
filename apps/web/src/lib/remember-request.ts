/**
 * "Remember that…", "from now on…": how the student asks every chat to teach.
 *
 * A message is saved only when all of it is understood: an opening, then one or
 * more preferences from the lists below, and nothing else. "Stop giving me
 * examples" or "examples confuse me" has a word that is not on the lists, so it
 * can never be stored as "give examples". What is stored is one of these fixed
 * lines, never the student's own words. The chat still answers every message,
 * and the student can write anything they like on /settings/persona.
 */
const MAX_CHARS = 200;

const LINES = {
  example: { he: 'להתחיל מדוגמה', en: 'Start with an example' },
  short: { he: 'הסברים קצרים', en: 'Short explanations' },
  detailed: { he: 'הסברים מפורטים', en: 'Detailed explanations' },
  steps: { he: 'להסביר צעד אחר צעד', en: 'Explain step by step' },
  picture: { he: 'להסביר בעזרת ציור או גרף', en: 'Explain with a drawing or a graph' },
  simple: { he: 'להסביר במילים פשוטות', en: 'Explain in simple words' },
  slow: { he: 'להסביר לאט', en: 'Explain slowly' },
  hint: { he: 'לתת רמז לפני הפתרון', en: 'Give a hint before the solution' },
};
type Kind = keyof typeof LINES;

/**
 * How a preference is worded: a thing the student gets ("short answers"), a
 * means ("with graphs"), or a way of explaining ("slowly").
 */
type Wording = 'thing' | 'means' | 'way';

interface Opening {
  re: RegExp;
  /**
   * What may follow. "I need" goes only with things they get: "I need to answer
   * slowly" and "I learn slowly" are about the student, not about the tutor.
   */
  takes: (kind: Kind, wording: Wording) => boolean;
  /** Not after "and", where it is still about "I": "I need a hint and to write in steps". */
  onlyFirst?: boolean;
}
interface Grammar {
  /** "Remember that". */
  remember: RegExp;
  /** "From now on". A bare "short answers" is enough after it. */
  fromNow: RegExp;
  intros: Opening[];
  and: RegExp;
  end: RegExp;
  what: Array<[Kind, Wording, RegExp]>;
}
/** Matches only at the start, and only whole words. */
const at = (s: string) => new RegExp(`^(?:${s})(?!\\p{L})`, 'iu');
const anything = () => true;
const things: Opening['takes'] = (_kind, wording) => wording === 'thing';
const means: Opening['takes'] = (_kind, wording) => wording === 'means';
const firstThing: Opening['takes'] = (kind) => kind === 'example' || kind === 'hint';

const HE_ANSWER = '(?:הסברים|הסבר|תשובות|תשובה)';
const HE_WITH = '(?:עם|בעזרת|דרך|על ידי)';
const HE_EXAMPLE = '(?:דוגמה|דוגמא|דוגמאות|דוגמות)(?: קודם| פתורה| פתורות| לפני (?:ה?הסבר|הכלל|התאוריה|התיאוריה))?';
const HE_YOU =
  '(?:תסביר[יו]?|תן|תני|תנו|תיתן|תתן|תיתני|תתני|תתחיל[יו]?|תענ[הי]|תשתמש[יו]?|תכתו?ב[יו]?)';
const HE_TO = '(?:להסביר|לתת|להתחיל|לענות|להשתמש|לכתוב)';
const HE_HOW = '(?: לי| תמיד| קודם| הכול| הכל| את זה| דברים)*';
const HE_I = '(?:ש|כי )?אני (?:תמיד |ממש |מאוד |הכי )?';
const HE: Grammar = {
  remember: at('(?:(?:בבקשה|אז|היי|הי),? )?(?:אני רוצה ש)?ת?(?:זכור|זכרי|זכרו)(?: לך| בבקשה| תמיד)*'),
  fromNow: at('(?:בבקשה,? )?(?:(?:מעכשיו|מהיום|מעתה)(?: והלאה| ואילך)?|מכאן (?:והלאה|ואילך))(?: בבקשה| תמיד)*'),
  intros: [
    { re: at(`${HE_I}(?:מעדיפה|מעדיף|אוהבת?)(?: יותר| מאוד)* להתחיל`), takes: firstThing },
    { re: at(`${HE_I}(?:מעדיפה|מעדיף|אוהבת?|רוצה)(?: יותר| מאוד)* ש${HE_YOU}${HE_HOW}`), takes: anything },
    {
      re: at(`${HE_I}(?:מעדיפה|מעדיף|אוהבת?|צריכה|צריך|רוצה)(?: יותר| מאוד)*(?: לקבל| לראות)?`),
      takes: things,
    },
    {
      re: at(`${HE_I}(?:מבינה|מבין|לומדת?)(?: יותר| הכי| טוב)*|(?:ש|כי )?(?:קל|נוח) לי(?: יותר)? (?:להבין|ללמוד)`),
      takes: means,
    },
    { re: at(`(?:ש|כי )?(?:צריך|כדאי|עדיף) (?:${HE_TO} לי|ש${HE_YOU})${HE_HOW}`), takes: anything },
    { re: at(`ש?${HE_YOU}${HE_HOW}`), takes: anything },
    { re: at(`${HE_TO}${HE_HOW}`), takes: anything, onlyFirst: true },
  ],
  and: /^(?:, ?ו?| ו(?=\p{L}))/u,
  end: /^(?: בבקשה| תודה|, תודה)*$/u,
  what: [
    ['example', 'means', at(`${HE_WITH} ${HE_EXAMPLE}|מתוך ${HE_EXAMPLE}`)],
    ['example', 'thing', at(`[במ]?${HE_EXAMPLE}`)],
    ['short', 'thing', at(`${HE_ANSWER} (?:יותר )?(?:קצרים|קצרות|קצרה|קצר)`)],
    ['short', 'way', at(`ב${HE_ANSWER} (?:קצרים|קצרות|קצרה|קצר)|בקצרה|יותר קצר|קצר`)],
    ['detailed', 'thing', at(`${HE_ANSWER} (?:יותר )?(?:ארוכים|ארוכות|ארוכה|ארוך|מפורטים|מפורטות|מפורטת|מפורט)`)],
    ['detailed', 'way', at('בפירוט|יותר מפורט')],
    ['steps', 'way', at('(?:צעד|שלב) (?:אחר|אחרי) (?:צעד|שלב)|ב?(?:צעדים|שלבים)(?: קטנים| קצרים)?')],
    // Drawing can be a hobby and a graph the topic, so they need the "with".
    ['picture', 'means', at(`${HE_WITH} (?:ציורים|ציור|שרטוטים|שרטוט|תמונות|תמונה|גרפים|גרף)|ויזואלית|בצורה ויזואלית`)],
    ['simple', 'thing', at('(?:הסברים|הסבר) (?:יותר )?(?:פשוטים|פשוט)')],
    ['simple', 'way', at('במילים (?:יותר )?פשוטות(?: יותר)?|בשפה (?:יותר )?פשוטה|בפשטות|יותר פשוט')],
    ['slow', 'way', at('(?:יותר )?לאט(?: לאט)?(?: יותר)?')],
    ['hint', 'thing', at('(?:עם |ב)?(?:רמזים|רמז)(?: קודם| לפני (?:ה?פתרון|ה?תשובה))?')],
  ],
};
/** The one opposite that is on the lists: long explanations are hard for them. */
const HE_NOT_LONG =
  /^(?:ש|כי )?(?:קשה לי עם |אין לי סבלנות ל|אני לא (?:אוהבת? |מבינה |מבין ))(?:הסברים ארוכים|תשובות ארוכות)$/u;

const EN_ANSWER = '(?:explanations?|answers?|replies)';
const EN_VERB = '(?:explain|start|begin|use|give|answer|write|teach)(?: to me| me| it| things| everything)*';
const EN_WITH = '(?:with|using|from|through)';
const EN_EXAMPLE = '(?:an? |some )?(?:worked )?examples?(?: first| before the (?:rule|theory|explanation))?';
const EN_I = 'i (?:always |really |usually )?';
const EN: Grammar = {
  remember: at(
    '(?:(?:please|ok|hey|always),? )*(?:i want you to )?(?:always )?(?:remember|keep in mind)(?: please)?(?: that)?',
  ),
  fromNow: at('(?:please,? )?from now on(?:,? please)?(?:,? always)?'),
  intros: [
    { re: at(`${EN_I}(?:prefer|like|love|need|want) (?:it when )?(?:when )?you (?:to )?${EN_VERB}`), takes: anything },
    { re: at(`${EN_I}(?:prefer|like|love) to start`), takes: firstThing },
    { re: at(`${EN_I}(?:prefer|like|love|need|want)(?: to (?:get|see))?`), takes: things },
    {
      re: at(`(?:${EN_I}(?:learn|understand)(?: best| better| more)+|it(?:'s| is) (?:easier|better)(?: for me)?) when you ${EN_VERB}`),
      takes: anything,
    },
    { re: at(`${EN_I}(?:learn|understand)(?: best| better| more)+|it(?:'s| is) (?:easier|better) for me`), takes: means },
    { re: at(EN_VERB), takes: anything },
    { re: at(`to ${EN_VERB}`), takes: anything, onlyFirst: true },
  ],
  and: /^(?:, and |,? and |, )/,
  end: /^(?:,? (?:please|thanks|thank you))*$/,
  what: [
    ['example', 'means', at(`${EN_WITH} ${EN_EXAMPLE}`)],
    ['example', 'thing', at(EN_EXAMPLE)],
    ['short', 'thing', at(`(?:an? )?(?:short|shorter|brief) ${EN_ANSWER}`)],
    ['short', 'way', at('briefly')],
    ['detailed', 'thing', at(`(?:an? )?(?:long|longer|detailed|more detailed) ${EN_ANSWER}`)],
    ['detailed', 'way', at('in (?:more )?detail')],
    ['steps', 'way', at('step[ -]by[ -]step|(?:in )?(?:small|short) steps')],
    ['picture', 'means', at(`${EN_WITH} (?:an? |some )?(?:graphs?|pictures?|drawings?|diagrams?)|visually`)],
    ['simple', 'thing', at(`(?:an? )?(?:simple|simpler) ${EN_ANSWER}`)],
    ['simple', 'way', at('(?:in |with |using )?(?:simple|simpler) words|simply|more simply')],
    ['slow', 'way', at('slowly|more slowly|slower')],
    ['hint', 'thing', at('(?:with )?(?:an? |some )?hints?(?: first| before the (?:solution|answer))?')],
  ],
};

/** What is left of `from` after `re`, or null. */
function take(re: RegExp, from: string): string | null {
  const m = re.exec(from);
  return m ? from.slice(m[0].length) : null;
}

function read(text: string, g: Grammar): Kind[] {
  const fromNow = take(g.fromNow, text);
  let rest = (fromNow ?? take(g.remember, text))?.replace(/^[,: ]+/, '') ?? null;
  const kinds: Kind[] = [];
  // A bare "short answers" after "from now on"; a topic such as "graphs" would need a verb.
  let takes: Opening['takes'] | null =
    fromNow === null ? null : (kind, wording) => wording === 'thing' && kind !== 'example' && kind !== 'hint';
  while (rest) {
    const here: string = rest;
    const intro = g.intros.find((o) => !(o.onlyFirst && (kinds.length > 0 || fromNow !== null)) && o.re.test(here));
    if (intro) takes = intro.takes;
    if (!takes) return [];
    const said = intro ? take(intro.re, here)!.trimStart() : here;
    const allowed = takes;
    const found = g.what
      .filter(([kind, wording]) => allowed(kind, wording))
      .map(([kind, , re]) => ({ kind, left: take(re, said) }))
      .find((x) => x.left !== null);
    if (!found) return [];
    kinds.push(found.kind);
    if (g.end.test(found.left!)) return kinds;
    rest = take(g.and, found.left!);
  }
  return [];
}

/** The lines to keep. Empty for every message that is not fully understood. */
export function parseRememberRequest(message: string): string[] {
  if (message.length > MAX_CHARS) return [];
  const text = message
    .trim()
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[.!]+$/, '');
  const locale = /[\u0590-\u05FF]/.test(text) ? 'he' : 'en';
  const grammar = locale === 'he' ? HE : EN;
  const asked = take(HE.remember, text)?.replace(/^[,: ]+/, '');
  if (asked && HE_NOT_LONG.test(asked)) return [LINES.short.he];
  const kinds = [...new Set(read(text, grammar))];
  if (kinds.includes('short') && kinds.includes('detailed')) return [];
  return kinds.map((k) => LINES[k][locale]);
}

/** Lines that a newer request replaces. */
export function replacedBy(line: string): string[] {
  const pair = [Object.values(LINES.short), Object.values(LINES.detailed)];
  const i = pair.findIndex((p) => p.includes(line));
  return i < 0 ? [] : pair[1 - i]!;
}
