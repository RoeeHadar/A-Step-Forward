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

interface Grammar {
  /** "Remember that", "from now on". */
  open: RegExp;
  /** "I prefer", "explain to me". Needed once, optional after "and". */
  /** Openings after which a bare "short answers" is enough. */
  fromNow: RegExp;
  intro: RegExp;
  and: RegExp;
  end: RegExp;
  what: Array<[Kind, RegExp]>;
}
/** Matches only at the start, and only whole words. */
const at = (s: string) => new RegExp(`^(?:${s})(?!\\p{L})`, 'iu');

const HE_ANSWER = '(?:הסברים|הסבר|תשובות|תשובה)';
const HE_WITH = '(?:עם |בעזרת |דרך |על ידי )?';
const HE_YOU =
  '(?:תסביר[יו]?|תן|תני|תנו|תיתן|תתן|תיתני|תתני|תתחיל[יו]?|תענ[הי]|תשתמש[יו]?|תכתו?ב[יו]?)';
const HE_TO = '(?:להסביר|לתת|להתחיל|לענות|להשתמש|לכתוב)';
const HE_HOW = '(?: לי| תמיד| קודם| הכול| הכל| את זה| דברים)*';
const HE_HOW_THEY = '(?: יותר| הכי| מאוד| טוב)*';
const HE: Grammar = {
  open: at(
    '(?:(?:בבקשה|אז|היי|הי),? )?(?:(?:אני רוצה ש)?ת?(?:זכור|זכרי|זכרו)|(?:מעכשיו|מהיום|מעתה)(?: והלאה| ואילך)?|מכאן (?:והלאה|ואילך))(?: לך| לי| בבקשה| תמיד)*',
  ),
  fromNow: /^(?:בבקשה,? )?(?:מעכשיו|מהיום|מעתה|מכאן)/u,
  intro: at(
    [
      // "I need to answer in detail" is the student's own task, so after "I" only
      // what they get counts, or "that you explain".
      `(?:ש|כי )?אני (?:תמיד |ממש |מאוד |הכי )?(?:מעדיפה|מעדיף|אוהבת?|צריכה|צריך|רוצה)${HE_HOW_THEY}(?: לקבל| לראות| להתחיל| ש${HE_YOU}${HE_HOW})?`,
      `(?:ש|כי )?אני (?:תמיד |ממש |מאוד |הכי )?(?:מבינה|מבין|לומדת?)${HE_HOW_THEY}(?= (?:עם|בעזרת|דרך|על ידי|[במ]\\p{L}|ויזואלית|לאט|יותר|צעד|שלב))`,
      `(?:ש|כי )?(?:קל|נוח|עדיף) לי(?: יותר)?(?: ללמוד| להבין)?`,
      `(?:ש|כי )?(?:צריך|כדאי|עדיף) (?:${HE_TO} לי|ש${HE_YOU})${HE_HOW}`,
      `(?:${HE_TO}|ש?${HE_YOU})${HE_HOW}`,
    ].join('|'),
  ),
  and: /^(?:, ?ו?| ו(?=\p{L}))/u,
  end: /^(?: בבקשה| תודה|, תודה)*$/u,
  what: [
    ['example', at(`${HE_WITH}[במל]?ה?(?:דוגמה|דוגמא|דוגמאות|דוגמות)(?: קודם| פתורה| פתורות| לפני (?:ה?הסבר|הכלל|התאוריה|התיאוריה))?`)],
    ['short', at(`${HE_WITH}ב?${HE_ANSWER} (?:יותר )?(?:קצרים|קצרות|קצרה|קצר)|בקצרה|יותר קצר|קצר`)],
    ['detailed', at(`${HE_WITH}ב?${HE_ANSWER} (?:יותר )?(?:ארוכים|ארוכות|ארוכה|ארוך|מפורטים|מפורטות|מפורטת|מפורט)|בפירוט|יותר מפורט`)],
    ['steps', at('(?:צעד|שלב) (?:אחר|אחרי) (?:צעד|שלב)|ב?(?:צעדים|שלבים)(?: קטנים| קצרים)?')],
    ['picture', at(
      // Drawing can be a hobby and a graph the topic, so they need the "with".
      `(?:עם |בעזרת |דרך |על ידי |ב)(?:ציורים|ציור|שרטוטים|שרטוט|תמונות|תמונה|גרפים|גרף)|ויזואלית|בצורה ויזואלית`,
    )],
    ['simple', at('במילים (?:יותר )?פשוטות(?: יותר)?|בשפה (?:יותר )?פשוטה|(?:הסברים|הסבר) (?:יותר )?(?:פשוטים|פשוט)|בפשטות|יותר פשוט')],
    ['slow', at('(?:יותר )?לאט(?: לאט)?(?: יותר)?')],
    ['hint', at('(?:עם |ב)?(?:רמזים|רמז)(?: קודם| לפני (?:ה?פתרון|ה?תשובה))?')],
  ],
};
/** The one opposite that is on the lists: long explanations are hard for them. */
const HE_NOT_LONG = new RegExp(
  '^(?:ש|כי )?(?:קשה לי עם |אין לי סבלנות ל|אני לא (?:אוהבת? |מבינה |מבין ))(?:הסברים ארוכים|תשובות ארוכות)$',
  'u',
);

const EN_ANSWER = '(?:explanations?|answers?|replies)';
const EN_VERB =
  '(?:to )?(?:explain|start|begin|use|give|answer|write|teach)(?: to me| me| it| things| everything)*';
const EN_WITH = '(?:with |using |from |through )';
const EN: Grammar = {
  open: at(
    "(?:(?:please|ok|hey|always),? )*(?:(?:i want you to )?(?:always )?(?:remember|keep in mind)(?: please)?(?: that)?|from now on(?:,? please)?(?:,? always)?)",
  ),
  fromNow: /^(?:please,? )?from now on/,
  intro: at(
    [
      `i (?:always |really |usually )?(?:prefer|like|love|need|want)(?: best| better| more)*(?: to (?:get|see|have)| when you ${EN_VERB}| you ${EN_VERB})?`,
      `i (?:always |really |usually )?(?:learn|understand)(?: best| better| more)*(?= (?:with|using|from|through|visually|slowly|step|in) | visually| slowly| step| when)(?: when you ${EN_VERB})?`,
      `it(?:'s| is) (?:easier|better)(?: for me)?(?: when you ${EN_VERB})?`,
      EN_VERB,
    ].join('|'),
  ),
  and: /^(?:, and |,? and |, )/,
  end: /^(?:,? (?:please|thanks|thank you))*$/,
  what: [
    ['example', at(`${EN_WITH}?(?:an? |some )?(?:worked )?examples?(?: first| before the (?:rule|theory|explanation))?`)],
    ['short', at(`${EN_WITH}?(?:an? )?(?:short|shorter|brief) ${EN_ANSWER}|briefly`)],
    ['detailed', at(`${EN_WITH}?(?:an? )?(?:long|longer|detailed|more detailed) ${EN_ANSWER}|in (?:more )?detail`)],
    ['steps', at('step[ -]by[ -]step|(?:in )?(?:small|short) steps')],
    ['picture', at(`${EN_WITH}(?:an? |some )?(?:graphs?|pictures?|drawings?|diagrams?)|visually`)],
    ['simple', at(`(?:in |with |using )?(?:simple|simpler) words|(?:an? )?(?:simple|simpler) ${EN_ANSWER}|simply|more simply`)],
    ['slow', at('slowly|more slowly|slower')],
    ['hint', at(`${EN_WITH}?(?:an? |some )?hints?(?: first| before the (?:solution|answer))?`)],
  ],
};

function read(text: string, g: Grammar): Kind[] {
  const take = (re: RegExp, from: string) => {
    const m = re.exec(from);
    return m ? from.slice(m[0].length) : null;
  };
  const kinds: Kind[] = [];
  let rest = take(g.open, text)?.replace(/^[,: ]+/, '') ?? null;
  while (rest) {
    const afterIntro = take(g.intro, rest);
    const bare = kinds.length === 0 && afterIntro === null;
    if (bare && !g.fromNow.test(text)) return [];
    const said: string = (afterIntro ?? rest).trimStart();
    const found = g.what.map(([kind, re]) => ({ kind, left: take(re, said) })).find((x) => x.left !== null);
    // "From now on, short answers" needs no verb; a topic ("graphs") would.
    if (!found || (bare && !['short', 'detailed', 'simple'].includes(found.kind))) return [];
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
  const opened = grammar.open.exec(text);
  if (locale === 'he' && opened && HE_NOT_LONG.test(text.slice(opened[0].length).replace(/^[,: ]+/, '')))
    return [LINES.short.he];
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
