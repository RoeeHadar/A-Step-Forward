const KEY = 'asf-chat-draft';

/** Kept in the tab, not in the URL: addresses end up in server logs. */
export function saveChatDraft(text: string): void {
  const draft = text.trim();
  if (draft) sessionStorage.setItem(KEY, draft);
}

/** Returns the waiting question once, then forgets it. */
export function takeChatDraft(): string | null {
  const draft = sessionStorage.getItem(KEY);
  if (draft) sessionStorage.removeItem(KEY);
  return draft;
}
