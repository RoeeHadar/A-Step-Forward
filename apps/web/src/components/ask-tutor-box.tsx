'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/providers/i18n-provider';
import { saveChatDraft } from '@/lib/chat-draft';

/** One-line question that opens the tutor with the text already in the box. */
export function AskTutorBox() {
  const { locale } = useI18n();
  const isHe = locale === 'he';
  const router = useRouter();
  const [question, setQuestion] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    saveChatDraft(question);
    router.push('/app/chat/tutor');
  }

  return (
    <form
      onSubmit={submit}
      className="flex rounded-md border border-border-bright bg-card focus-within:border-primary"
    >
      <input
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        aria-label={isHe ? 'שאלה למורה' : 'Question for the tutor'}
        placeholder={isHe ? 'איפה נתקעת?' : 'Where are you stuck?'}
        className="min-w-0 flex-1 bg-transparent px-3 py-2.5 outline-none placeholder:text-muted-foreground"
      />
      <button type="submit" className="px-4 font-bold text-primary hover:underline">
        {isHe ? 'שליחה' : 'Send'}
      </button>
    </form>
  );
}
