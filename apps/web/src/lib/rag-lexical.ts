/**
 * Word search over the lesson passages (kg_chunks): turns a student's question
 * into search terms, and ranks passages by them.
 *
 * Safe by construction: words are [\p{L}\p{N}]+ only, so the tsquery text can
 * carry no operators, quotes or backslashes of the student's. The only operator
 * inside a term is ours, ':*' (starts with).
 *
 * The passages are indexed as written ('simple'), and Hebrew glues "the", "in",
 * "to" to the word and changes its ending, so one word of the question becomes
 * a group of forms: גבול also finds הגבול, בגבולות.
 *
 * Imported by scripts/rag-eval.mjs, which runs in plain Node: no '@/' imports.
 */
export type LexLang = 'en' | 'he';

export const LEX_MAX_GROUPS = 12;
/** Weight of word search next to meaning search, once passages have embeddings. */
export const LEX_WEIGHT_HYBRID = 0.25;

// Not 'mean': in a statistics question it is the topic.
const STOP_EN = new Set(
  'a an the of to in on for and or is are was be do does did i you we it this that what how why when which who where vs with by at as from my me can should use using means find not if into its than then there still get got again explain show another please about have has must tell know understand'.split(
    ' ',
  ),
);
const STOP_HE = new Set(
  'של את על עם אם או גם כי מה איך למה מתי מי איזה איזו באיזה אני אתה זה זו זאת הוא היא יש אין לא כן כדי כש אבל רק עוד כל ומתי ומה לעשות שוב הבנתי מבין מבינה תסביר תסבירי להסביר אפשר בבקשה פה כאן ככה כזה בזה הזה הזאת עושים יודעים יודע צריך צריכה לי לנו אותו אותה שלו שלה שני שתי בין כמה ואז ואיך ולמה ולא זאתי מוצאים למצוא מחשבים לחשב משתמשים להשתמש'.split(
    ' ',
  ),
);
/** Vowel points and cantillation; they would split a word. Not the maqaf (05BE), which joins two. */
const NIQQUD = /[\u0591-\u05BD\u05BF-\u05C7]/g;

const HE_CLITICS = ['', 'ה', 'ב', 'ל', 'מ', 'ש', 'ו', 'כ', 'וה', 'שה', 'מה'];
const HE_ENDINGS = ['יות', 'ים', 'ות', 'ית', 'ה', 'ת', 'י'];

/**
 * Words students use for what the lessons call something else, by how they
 * start: "to differentiate" (גוזרים) against "derivative" (נגזרת).
 */
const FAMILIES: Record<LexLang, string[][]> = {
  he: [
    ['גזירה', 'נגזר', 'גוזר', 'לגזור', 'גזרו'],
    ['אינטגרל', 'אינטגרצי'],
    ['פירוק', 'לפרק', 'מפרק', 'פרקו'],
    ['חפיפ', 'חופפ'],
    ['דמיון', 'דומים'],
    ['התכנס', 'מתכנס'],
    ['הסתברות', 'סיכוי', 'הסתברויות'],
    ['מקסימ', 'מקסימום', 'קיצון'],
    ['אינסוף', 'לאינסוף'],
    ['ln', 'לוגריתמ', 'log', 'לוג'],
  ],
  en: [
    ['derivative', 'differentiat'],
    ['integral', 'integrat'],
    ['factor'],
    ['log', 'ln', 'logarithm'],
    ['chance', 'probabilit'],
  ],
};

const term = (w: string, startsWith = false) => `'${w}'${startsWith ? ':*' : ''}`;

function hebrewTerms(word: string): string[] {
  const bases = new Set<string>();
  for (const cut of [0, 1, 2]) {
    const rest = word.slice(cut);
    if (rest.length < 3 || !HE_CLITICS.includes(word.slice(0, cut))) continue;
    bases.add(rest);
    const ending = HE_ENDINGS.find((e) => rest.endsWith(e) && rest.length - e.length >= 3);
    if (ending) bases.add(rest.slice(0, -ending.length));
  }
  const out = [term(word)];
  for (const base of bases) {
    for (const clitic of HE_CLITICS) {
      // A short stem would match unrelated words, so it only takes known endings.
      if (base.length >= 4) out.push(term(clitic + base, true));
      else for (const end of ['', ...HE_ENDINGS]) out.push(term(clitic + base + end));
    }
  }
  return out;
}

function englishTerms(word: string): string[] {
  const stem = word.replace(/(?:ations?|ating|ated|ates?|ings?|ed|es|e|s)$/, '');
  return stem !== word && stem.length >= 4 ? [term(word), term(stem, true)] : [term(word)];
}

export interface LexQuery {
  /** One to_tsquery text per word of the question: its forms, joined by '|'. */
  groups: string[];
  /** Full OR query for to_tsquery('simple', …); '' when nothing survives. */
  tsquery: string;
}

export function buildLexQuery(query: string, lang: LexLang): LexQuery {
  const stop = lang === 'he' ? STOP_HE : STOP_EN;
  const seen = new Set<string>();
  const groups = new Set<string>();
  for (const w of (query ?? '').toLowerCase().replace(NIQQUD, '').match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (w.length < 2 || stop.has(w) || seen.has(w)) continue;
    seen.add(w);
    const terms = lang === 'he' && /[א-ת]/.test(w) ? hebrewTerms(w) : englishTerms(w);
    const bare = [w, w.slice(1)];
    const family = FAMILIES[lang].find((f) => f.some((start) => bare.some((b) => b.startsWith(start))));
    for (const start of family ?? []) {
      const clitics = lang === 'he' && /[א-ת]/.test(start) ? HE_CLITICS : [''];
      // 'log' would start 'logic', and 'לוג' nothing we want.
      for (const c of clitics) terms.push(term(c + start, start.length > 3));
    }
    groups.add([...new Set(terms)].join(' | '));
    if (groups.size >= LEX_MAX_GROUPS) break;
  }
  return { groups: [...groups], tsquery: [...groups].map((g) => `(${g})`).join(' | ') };
}

/** True when `text` holds a word that one of the group's terms matches. */
export function groupMatches(group: string, text: string): boolean {
  const words = text.toLowerCase().replace(NIQQUD, '').match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms = [...group.matchAll(/'([^']+)'(:\*)?/g)];
  return terms.some(([, t, prefix]) => words.some((w) => (prefix ? w.startsWith(t!) : w === t)));
}
