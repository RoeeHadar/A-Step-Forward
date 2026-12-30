import { describe, expect, it } from 'vitest';
import { buildChatMemory, buildChatMemoryBlock, saysNotUnderstood, stillUnclear, type PastMessage } from './chat-memory';
import type { StudentPicture } from './student-picture';

const NOW = new Date('2026-12-30T12:00:00Z');
const msg = (daysAgo: number, content: string, sessionId: string | null = 'a', minute = 0): PastMessage => ({
  content, sessionId, at: new Date(NOW.getTime() - daysAgo * 86_400_000 + minute * 60_000).toISOString(),
});
const stuck = [msg(4, 'מה זה נגזרת?'), msg(4, 'לא הבנתי', 'a', 1), msg(4, 'עדיין לא הבנתי', 'a', 2)];
const picture = (over: object) =>
  ({ concepts: [{ conceptId: topic, standing: 'building', recent: [], lastAnswerAt: null, ...over }] }) as unknown as StudentPicture;
const topic = buildChatMemory([stuck[0]!]).topics[0]!.conceptId;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

describe('saysNotUnderstood', () => {
  it.each(['לא הבנתי', 'אני עדיין לא ממש מבינה', 'תסביר לי שוב', "I still don't understand", 'explain it again'])(
    'yes: %s', (m) => expect(saysNotUnderstood(m)).toBe(true));
  it.each(['הבנתי, תודה', 'מה זה נגזרת', 'תסביר לי מה זה גבול', 'I understand now', 'I get it'])(
    'no: %s', (m) => expect(saysNotUnderstood(m)).toBe(false));
});

describe('buildChatMemory', () => {
  it('a follow-up counts for the topic before it, only in the same chat', () => {
    const m = buildChatMemory([...stuck, msg(1, 'לא הבנתי', 'b')]);
    expect(m.topics).toHaveLength(1);
    expect(m.topics[0]).toMatchObject({ asked: 3, chats: 1, notUnderstood: 2, lastAt: stuck[2]!.at });
    expect(m.lastChat).toEqual({ at: stuck[2]!.at, conceptIds: [topic] });
  });

  it('does not depend on the order the rows arrive in', () => {
    expect(buildChatMemory([...stuck].reverse())).toEqual(buildChatMemory(stuck));
  });

  it.each([
    ['מה זה גבול?', ['math'], 'limits_intro'],
    ['איך גוזרים פונקציה מורכבת', ['math'], 'derivatives_intro'],
    ['מה זה נגזרת?', ['physics'], undefined],
    ['משפט הסינוסים', ['math'], 'trigonometry_plane_sine_cosine_law'],
  ])('%s with %s', (text, subjects, id) =>
    expect(buildChatMemory([msg(1, text)], subjects).topics[0]?.conceptId).toBe(id));

  it('counts chats, and has nothing without a topic', () => {
    expect(buildChatMemory([stuck[0]!, msg(2, 'עוד על נגזרת', 'b')]).topics[0]!.chats).toBe(2);
    expect(buildChatMemory([msg(1, 'היי, מה שלומך?')])).toEqual({ topics: [], lastChat: null });
  });
});

describe('stillUnclear', () => {
  const memory = buildChatMemory(stuck);
  it.each([
    ['no answers yet', null, 1],
    ['a right answer since', picture({ recent: [false, true], lastAnswerAt: daysAgo(1) }), 0],
    ['a wrong answer since', picture({ recent: [true, false], lastAnswerAt: daysAgo(1) }), 1],
    ['a right answer from before', picture({ recent: [true], lastAnswerAt: daysAgo(9) }), 1],
  ])('%s', (_name, p, count) => expect(stillUnclear(memory, p)).toHaveLength(count));

  it('once is not enough', () => {
    expect(stillUnclear(buildChatMemory(stuck.slice(0, 2)), null)).toEqual([]);
  });
});

describe('buildChatMemoryBlock', () => {
  it('names the topic, the count and the date, and repeats no message', () => {
    const block = buildChatMemoryBlock(buildChatMemory(stuck), { picture: { concepts: [] } as unknown as StudentPicture, locale: 'he', now: NOW });
    expect(block).toMatch(/Last chat with a topic, 3 days ago: [^\n]*נגזר/);
    expect(block).toMatch(/did not understand 2 times, last 3 days ago/);
    expect(block).not.toContain('הבנתי');
  });

  it('claims nothing is unclear when the answers could not be read', () => {
    const block = buildChatMemoryBlock(buildChatMemory(stuck), { picture: null, locale: 'he', now: NOW });
    expect(block).toContain('Last chat with a topic');
    expect(block).not.toContain('did not understand');
  });

  it('is empty when there was no earlier chat on a topic', () => {
    expect(buildChatMemoryBlock({ topics: [], lastChat: null }, { picture: null, locale: 'he' })).toBe('');
  });

  it('80 long messages take under a second', () => {
    const many = Array.from({ length: 80 }, (_, i) => msg(i, `תסביר לי נגזרת וגבולות ${'מילה '.repeat(80)}`, `s${i}`));
    buildChatMemory(many.slice(0, 1));
    const start = performance.now();
    buildChatMemory(many);
    const ms = performance.now() - start;
    console.info(`80 messages: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(1000);
  });
});
