import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveChatDraft, takeChatDraft } from './chat-draft';

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

it('hands the question over once', () => {
  saveChatDraft('  למה מכפילים בנגזרת הפנימית?  ');
  expect(takeChatDraft()).toBe('למה מכפילים בנגזרת הפנימית?');
  expect(takeChatDraft()).toBeNull();
});

it('keeps nothing for an empty question', () => {
  saveChatDraft('   ');
  expect(takeChatDraft()).toBeNull();
});
