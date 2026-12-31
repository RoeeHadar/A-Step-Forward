/**
 * What the student's earlier chats tell the next one: which topics they asked
 * about, when, and where they said they did not understand.
 *
 * Worked out from their own stored messages, without AI. These are counts, not
 * a judgement of the student, and the messages themselves are never repeated.
 */
import 'server-only';
import { catalogDedupeKey } from '@/lib/concept-aliases';
import { topicNames } from '@/lib/student-picture';
import type { StudentPicture } from '@/lib/student-picture';
import { resolveConceptsTiered } from '@/lib/concept-resolver';

export interface PastMessage {
  content: string;
  /** Null for old messages that were stored without one. */
  sessionId: string | null;
  /** Any time `Date` can read. */
  at: string;
}

export interface ChatTopic {
  conceptId: string;
  /** Messages about it. A follow-up counts for the topic before it. */
  asked: number;
  chats: number;
  /** Messages that say the explanation was not understood. */
  notUnderstood: number;
  lastAt: string;
  lastNotUnderstoodAt: string | null;
}

export interface ChatMemory {
  /** Latest first. */
  topics: ChatTopic[];
  /** Topics of the latest earlier chat that had any. */
  lastChat: { at: string; conceptIds: string[] } | null;
}

const DAY_MS = 86_400_000;
/** An exercise can be pasted in; the topic is in its first lines. */
const READ_CHARS = 400;
const TOPICS_PER_MESSAGE = 2;
const MAX_LAST_TOPICS = 3;
const MAX_STUCK_TOPICS = 2;
/** Once can be a slip of the moment. */
const MIN_NOT_UNDERSTOOD = 2;

// JS word boundaries are ASCII-only, so Hebrew needs its own.
const NOT_UNDERSTOOD_RE =
  /(?<!\p{L})(?:(?:אני )?(?:עדיין |עדין |ממש |בכלל |כל כך )*לא (?:כל כך |ממש |בדיוק |באמת )?(?:הבנתי|מבין|מבינה|הצלחתי להבין|מצליח להבין|מצליחה להבין|ברור לי)|התבלבלתי|אני מבולבל(?:ת)?|תסביר\p{L}{0,2} (?:לי )?(?:את זה |שוב |עוד פעם |יותר )*(?:פשוט|לאט|שוב))(?!\p{L})|\bi (?:still |really )?(?:don'?t|do not|didn'?t) (?:really |quite )?(?:understand|get (?:it|this|that))\b|\bi'?m (?:still )?(?:confused|lost)\b|\bexplain (?:it |this |that )?(?:again|simpler|more simply)\b/iu;

export function saysNotUnderstood(message: string): boolean {
  return NOT_UNDERSTOOD_RE.test(message);
}

/** The everyday words for two topics, which the topic list only knows in longer phrases. */
const PLAIN_WORDS: Array<[RegExp, string]> = [
  [/נגזר|(?<!\p{L})[לה]?גוזר|(?<!\p{L})לגזור/u, 'derivatives_intro'],
  [/(?<!\p{L})[הבל]?גבול(?:ות)?(?!\p{L})/u, 'limits_intro'],
];

export function topicsOf(message: string, subjects: string[]): string[] {
  const text = message.slice(0, READ_CHARS);
  const found = resolveConceptsTiered(text, subjects).concepts.map((c) => c.id);
  if (found.length === 0 && (subjects.length === 0 || subjects.includes('math')))
    found.push(...PLAIN_WORDS.filter(([re]) => re.test(text)).map(([, id]) => id));
  // Two ids can be one topic, such as its school and university entries. Count it once.
  const byTopic = new Map(found.map((id) => [catalogDedupeKey(id), id] as const).reverse());
  return found.filter((id) => byTopic.get(catalogDedupeKey(id)) === id).slice(0, TOPICS_PER_MESSAGE);
}

const time = (iso: string) => Date.parse(iso) || 0;

export function buildChatMemory(messages: PastMessage[], subjects: string[] = []): ChatMemory {
  const topics = new Map<string, ChatTopic & { seenIn: Set<string> }>();
  const chats = new Map<string, { at: string; ids: string[]; current: string[] }>();

  for (const m of [...messages].sort((a, b) => time(a.at) - time(b.at))) {
    // Without a chat id, messages of one day are taken as one chat.
    const chatId = m.sessionId ?? `day:${m.at.slice(0, 10)}`;
    const chat = chats.get(chatId) ?? { at: m.at, ids: [], current: [] };
    chats.set(chatId, chat);
    chat.at = m.at;

    const found = topicsOf(m.content, subjects);
    if (found.length > 0) chat.current = found;
    const notUnderstood = saysNotUnderstood(m.content);

    for (const id of chat.current) {
      const key = catalogDedupeKey(id);
      const t = topics.get(key) ?? {
        conceptId: id,
        asked: 0,
        chats: 0,
        notUnderstood: 0,
        lastAt: m.at,
        lastNotUnderstoodAt: null,
        seenIn: new Set<string>(),
      };
      topics.set(key, t);
      t.asked += 1;
      t.lastAt = m.at;
      t.seenIn.add(chatId);
      if (notUnderstood) {
        t.notUnderstood += 1;
        t.lastNotUnderstoodAt = m.at;
      }
      // Latest topic first.
      chat.ids = [t.conceptId, ...chat.ids.filter((x) => x !== t.conceptId)];
    }
  }

  const last = [...chats.values()]
    .filter((c) => c.ids.length > 0)
    .sort((a, b) => time(b.at) - time(a.at))[0];
  return {
    topics: [...topics.values()]
      .map(({ seenIn, ...t }) => ({ ...t, chats: seenIn.size }))
      .sort((a, b) => time(b.lastAt) - time(a.lastAt)),
    lastChat: last ? { at: last.at, conceptIds: last.ids.slice(0, MAX_LAST_TOPICS) } : null,
  };
}

/**
 * Topics they said they did not understand at least twice, unless they have
 * answered well on the topic since: a right answer weighs more than a remark.
 * The picture never shows a topic that does not belong to them, so later answers
 * on it cannot be seen and nothing is claimed about it.
 */
export function stillUnclear(
  memory: ChatMemory,
  picture: StudentPicture,
  belongs: (conceptId: string) => boolean,
): ChatTopic[] {
  const byTopic = new Map(picture.concepts.map((c) => [catalogDedupeKey(c.conceptId), c]));
  return memory.topics.filter((t) => {
    // Either name of one topic will do: "integrals" finds its university entry first.
    if (![t.conceptId, catalogDedupeKey(t.conceptId)].some(belongs)) return false;
    if (t.notUnderstood < MIN_NOT_UNDERSTOOD || !t.lastNotUnderstoodAt) return false;
    const c = byTopic.get(catalogDedupeKey(t.conceptId));
    const answeredSince = c?.lastAnswerAt && time(c.lastAnswerAt) > time(t.lastNotUnderstoodAt);
    return !(answeredSince && (c.standing === 'strong' || c.recent.at(-1) === true));
  });
}

function ago(iso: string, now: number): string {
  const days = Math.floor((now - time(iso)) / DAY_MS);
  return days <= 0 ? 'in the last day' : days === 1 ? '1 day ago' : `${days} days ago`;
}

/** The block for the system prompt, or '' when earlier chats had no topic. */
export function buildChatMemoryBlock(
  memory: ChatMemory,
  opts: {
    picture: StudentPicture | null;
    belongs: (conceptId: string) => boolean;
    locale: 'he' | 'en';
    now?: Date;
  },
): string {
  if (!memory.lastChat) return '';
  const now = (opts.now ?? new Date()).getTime();
  const name = (id: string) => topicNames(id)[opts.locale];
  // Without the answers there is no telling whether it is still unclear.
  const unclear = opts.picture
    ? stillUnclear(memory, opts.picture, opts.belongs).slice(0, MAX_STUCK_TOPICS)
    : [];
  return [
    '## From earlier chats (counted from their own messages)',
    `- Last chat with a topic, ${ago(memory.lastChat.at, now)}: ${memory.lastChat.conceptIds.map(name).join('; ')}.`,
    ...unclear.map(
      (t) =>
        `- ${name(t.conceptId)}: said they did not understand ${t.notUnderstood} times, last ${ago(t.lastNotUnderstoodAt!, now)}.`,
    ),
    '- Use this only when the current question is on one of these topics: go on from there, and explain an unclear one in a different way. Otherwise do not bring it up. This is all that is kept from earlier chats: never claim to remember more.',
  ].join('\n');
}
