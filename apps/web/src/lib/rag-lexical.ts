/**
 * AS-46: lexical-channel query builder for rag-retrieve.ts.
 *
 * websearch_to_tsquery('simple', q) ANDs every word, so natural questions almost never
 * match (AS-38: 29/30 he and 27/30 en answerable queries had 0 FTS hits). Instead we build
 * OR groups from sanitized lexemes:
 *   - tokens are [\p{L}\p{N}]+ only (lowercased), so the tsquery text can carry no operators,
 *     quotes or backslashes; each lexeme is still single-quoted for to_tsquery;
 *   - he/en stopwords and 1-char tokens are dropped (they would flood an OR query);
 *   - Hebrew: 'simple' does not split clitic prefixes (ו ה ב ל מ ש כ), so a word like
 *     "בכלל" also gets its stripped form "כלל" as an alternative inside the same group.
 * groups[i] is the to_tsquery text for one query word; tsquery = groups joined by ' | '.
 * Ranking (SQL): number of groups matched (coverage) DESC, then ts_rank_cd DESC.
 */
export type LexLang = 'en' | 'he';

export const LEX_MAX_GROUPS = 12;
/** Weight of word search next to meaning search; rag-eval.mjs uses the same value. */
export const LEX_WEIGHT_HYBRID = 0.25;

// Not 'mean': in a statistics question it is the topic.
const STOP_EN = new Set(
  'a an the of to in on for and or is are was be do does did i you we it this that what how why when which who where vs with by at as from my me can should use using means find not if into its than then there'.split(
    ' ',
  ),
);
const STOP_HE = new Set(
  ('של את על עם אם או גם כי מה איך למה מתי מי איזה איזו באיזה אני ' + '\u05d0\u05ea\u05d4' + ' זה זו זאת הוא היא יש אין לא כן כדי כש אבל רק עוד כל ומתי ומה לעשות').split(
    ' ',
  ),
);
const HE_PREFIX = 'והבלמשכ';
/** Vowel points and cantillation; they would split a word. Not the maqaf (05BE), which joins two. */
const NIQQUD = /[\u0591-\u05BD\u05BF-\u05C7]/g;

export interface LexQuery {
  /** One to_tsquery text per query word, e.g. "'בכלל' | 'כלל'". */
  groups: string[];
  /** Full OR query for to_tsquery('simple', …); '' when nothing survives. */
  tsquery: string;
}

export function buildLexQuery(query: string, lang: LexLang): LexQuery {
  const stop = lang === 'he' ? STOP_HE : STOP_EN;
  const seen = new Set<string>();
  const groups: string[] = [];
  for (const w of (query ?? '').toLowerCase().replace(NIQQUD, '').match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (w.length < 2 || stop.has(w) || seen.has(w)) continue;
    seen.add(w);
    const alts = [w];
    if (lang === 'he' && w.length >= 4 && HE_PREFIX.includes(w.charAt(0))) {
      alts.push(w.slice(1));
      if (w.length >= 5 && w.charAt(1) === 'ה') alts.push(w.slice(2));
    }
    groups.push(alts.map((a) => `'${a}'`).join(' | '));
    if (groups.length >= LEX_MAX_GROUPS) break;
  }
  return { groups, tsquery: groups.map((g) => (g.includes('|') ? `(${g})` : g)).join(' | ') };
}
