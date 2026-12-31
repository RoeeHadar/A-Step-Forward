/**
 * Unit tests for applyMemoryTagsFromAssistant (note-parser hardening).
 * All DB calls are mocked so no network required.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

// Mock server-only guard
vi.mock('server-only', () => ({}));

// Mock neon-db — we test that appendAgentNote is called with the right args.
const mockAppendAgentNote = vi.fn().mockResolvedValue('mock-id');
vi.mock('@/lib/neon-db', () => ({
  appendAgentNote: (...args: unknown[]) => mockAppendAgentNote(...args),
}));

// Mock chat-safety — default: no violations
const mockRuleClassify = vi.fn().mockReturnValue(null);
vi.mock('@/lib/chat-safety', () => ({
  ruleClassify: (...args: unknown[]) => mockRuleClassify(...args),
}));

import { applyMemoryTagsFromAssistant, stripMemoryMachineTags } from './chat-memory-persist';

const LEARNER = 'user_test123';
const AGENT = 'tutor';

function tag(payload: object): string {
  return `[[ASF_MEMORY_NOTE:${JSON.stringify(payload)}]]`;
}

describe('applyMemoryTagsFromAssistant', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('persists a well-formed note', async () => {
    const content = tag({ kind: 'preference', content: 'Likes worked examples first.', importance: 4 });
    const n = await applyMemoryTagsFromAssistant(LEARNER, AGENT, content);
    expect(n).toBe(1);
    expect(mockAppendAgentNote).toHaveBeenCalledWith(LEARNER, AGENT, {
      kind: 'preference',
      content: 'Likes worked examples first.',
      importance: 4,
      related_concept_id: null,
    });
  });

  it.each([
    'Understands best through graphs.',
    'Prefers visual explanations',
    'A verbal learner',
    'Drawings helped a lot here',
    'Learns visually.',
    'Best explained with a graph.',
    'Start from a graph next time.',
    'Number examples suit them',
    'מבין הכי טוב דרך גרפים',
    'מעדיפה הסברים במילים',
    'הגרף עזר לו מאוד',
    'הציור עזר לה להבין',
    'קל לו יותר עם גרפים',
    'טיפוס חזותי',
    'תלמיד גרפי',
    'כדאי להתחיל מגרף',
    'מסתדר טוב עם גרפים',
    'מבין דרך דוגמאות מספריות',
  ])('does not save how they learn, which they could read: %s', async (note) => {
    const save = (userMessage: string) =>
      applyMemoryTagsFromAssistant(LEARNER, AGENT, tag({ content: note }), { userMessage });
    expect(await save('איך משרטטים גרף של פרבולה?')).toBe(0);
    expect(await save('How do I find the number of solutions?')).toBe(0);
    expect(await save('איזה גרף מתאים לפונקציה?')).toBe(0);
    expect(await save('Which graph best matches y=x^2?')).toBe(0);
    expect(await save('קל לי יותר עם גרפים')).toBe(1);
  });

  it.each([
    'Does not understand graphs of parabolas yet.',
    'Thinks when a number is squared it always grows.',
    'Understood how to read the slope from the graph.',
    'Needs more work with negative numbers.',
    'Needs to get better at graphs.',
    'Wants more help with complex numbers.',
    'Solved the graph question with no help.',
    'חושב שהגרף של פרבולה הוא ישר',
    'חושבת שמספר שלילי בריבוע הוא שלילי',
    'לא מבין למה הגרף יורד',
    'מבינה עכשיו איך לקרוא גרף',
    'הבינה איך מוצאים מספר פתרונות',
    'לומדת למבחן על גרפים ביום ראשון',
    'לא מבחינה בין שיפוע לגובה של גרף',
    'צריך עזרה בגרפים',
    'מתקשה בקריאת גרפים וצריכה עזרה',
    'טועה בסימן השיפוע בגרף, צריך עזרה',
    'פתרה גרף של פרבולה בלי עזרה',
    'זקוקה לעזרה בשאלות מילוליות',
    'ביקש עזרה בשרטוט גרף',
    'קשה לה להסביר במילים מהו גבול',
    'לא הצליח להסביר בעזרת גרף מהי נגזרת',
    'Cannot explain with words what a derivative is.',
    'Does best on algebra, struggles with graphs.',
    'לא יודע איך להתחיל בשאלות גרפים',
  ])('still saves a mistake, a win or a plan: %s', async (note) => {
    expect(await applyMemoryTagsFromAssistant(LEARNER, AGENT, tag({ content: note }))).toBe(1);
  });

  it('keeps a plan that names a form', async () => {
    const plan = tag({ kind: 'plan', content: 'רוצה להתחיל בגרפים לקראת המבחן' });
    expect(await applyMemoryTagsFromAssistant(LEARNER, AGENT, plan)).toBe(1);
  });

  it('drops a tag with malformed JSON — no throw', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const content = '[[ASF_MEMORY_NOTE:{bad json}]]';
    const n = await applyMemoryTagsFromAssistant(LEARNER, AGENT, content);
    expect(n).toBe(0);
    expect(mockAppendAgentNote).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('[ASF_MEMORY_TAG_SKIP]'),
      expect.objectContaining({ agent: AGENT }),
    );
    warnSpy.mockRestore();
  });

  it('does not quote a malformed note in the log', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await applyMemoryTagsFromAssistant(LEARNER, AGENT, '[[ASF_MEMORY_NOTE:{"content": zq7x failed}]]');
    const logged = JSON.stringify(warnSpy.mock.calls);
    warnSpy.mockRestore();
    expect(logged).toContain('[ASF_MEMORY_TAG_SKIP] parse or write error');
    expect(logged).toContain('SyntaxError');
    expect(logged).not.toContain('zq7x');
  });

  it('drops a tag with empty content', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const content = tag({ kind: 'observation', content: '' });
    const n = await applyMemoryTagsFromAssistant(LEARNER, AGENT, content);
    expect(n).toBe(0);
    expect(mockAppendAgentNote).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('clamps content to 600 chars', async () => {
    const longContent = 'x'.repeat(800);
    const content = tag({ kind: 'observation', content: longContent });
    await applyMemoryTagsFromAssistant(LEARNER, AGENT, content);
    expect(mockAppendAgentNote).toHaveBeenCalledWith(
      LEARNER,
      AGENT,
      expect.objectContaining({ content: 'x'.repeat(600) }),
    );
  });

  it('strips machine tags embedded in note content', async () => {
    // Use a machine tag whose body has no `}` so the outer MEMORY_NOTE regex parses correctly.
    const dirty = 'Great progress [[ASF_CITE:derivatives_intro]] done!';
    const content = tag({ kind: 'win', content: dirty, importance: 4 });
    await applyMemoryTagsFromAssistant(LEARNER, AGENT, content);
    expect(mockAppendAgentNote).toHaveBeenCalledWith(
      LEARNER,
      AGENT,
      expect.objectContaining({ content: 'Great progress  done!' }),
    );
  });

  it('coerces an unknown kind to observation instead of dropping the note', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const content = tag({ kind: 'classified_info', content: 'Some content.' });
    const n = await applyMemoryTagsFromAssistant(LEARNER, AGENT, content);
    expect(n).toBe(1);
    expect(mockAppendAgentNote).toHaveBeenCalledWith(
      LEARNER,
      AGENT,
      expect.objectContaining({ kind: 'observation', content: 'Some content.' }),
    );
    // The kind is free text from the model, so it stays out of the log.
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('[ASF_MEMORY_TAG_COERCE]'),
      { agent: AGENT },
    );
    warnSpy.mockRestore();
  });

  it('clamps out-of-range importance to 1–5', async () => {
    await applyMemoryTagsFromAssistant(
      LEARNER,
      AGENT,
      tag({ kind: 'observation', content: 'Test.', importance: 99 }),
    );
    expect(mockAppendAgentNote).toHaveBeenCalledWith(
      LEARNER,
      AGENT,
      expect.objectContaining({ importance: 5 }),
    );

    vi.clearAllMocks();
    await applyMemoryTagsFromAssistant(
      LEARNER,
      AGENT,
      tag({ kind: 'observation', content: 'Test.', importance: -5 }),
    );
    expect(mockAppendAgentNote).toHaveBeenCalledWith(
      LEARNER,
      AGENT,
      expect.objectContaining({ importance: 1 }),
    );
  });

  it('defaults to importance 3 when field is missing', async () => {
    const content = tag({ kind: 'observation', content: 'Observed something.' });
    await applyMemoryTagsFromAssistant(LEARNER, AGENT, content);
    expect(mockAppendAgentNote).toHaveBeenCalledWith(
      LEARNER,
      AGENT,
      expect.objectContaining({ importance: 3 }),
    );
  });

  it('drops a tag that fails the safety classifier', async () => {
    mockRuleClassify.mockReturnValueOnce('blocked_topic');
    const content = tag({ kind: 'observation', content: 'Something unsafe.' });
    const n = await applyMemoryTagsFromAssistant(LEARNER, AGENT, content);
    expect(n).toBe(0);
    expect(mockAppendAgentNote).not.toHaveBeenCalled();
  });

  it('processes multiple tags in one message, skipping invalid ones', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // Use `{broken json}` — the regex matches (starts with `{`) but JSON.parse fails.
    const message = [
      tag({ kind: 'preference', content: 'Good note.', importance: 3 }),
      '[[ASF_MEMORY_NOTE:{broken json here}]]',
      tag({ kind: 'win', content: 'Another good note.', importance: 4 }),
    ].join(' Some text in between. ');
    const n = await applyMemoryTagsFromAssistant(LEARNER, AGENT, message);
    expect(n).toBe(2);
    expect(mockAppendAgentNote).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });
});

describe('stripMemoryMachineTags', () => {
  it('removes ASF_MEMORY_NOTE tags from text', () => {
    const text = `Good job! ${tag({ kind: 'win', content: 'First derivation.' })} Keep going.`;
    expect(stripMemoryMachineTags(text)).toBe('Good job!  Keep going.');
  });

  it('leaves non-memory tags untouched', () => {
    const text = 'Some text [[ASF_PLAN_UPDATE:{}]] here.';
    expect(stripMemoryMachineTags(text)).toBe(text);
  });
});
