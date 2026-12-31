'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useI18n } from '@/providers/i18n-provider';

export function TeacherChip({ realName, username }: { realName: string; username: string }) {
  const { locale } = useI18n();
  const isHe = locale === 'he';
  const [busy, setBusy] = useState(false);

  async function disconnect() {
    if (!window.confirm(isHe ? 'לבטל את החיבור למורה?' : 'Disconnect from your teacher?')) {
      return;
    }
    setBusy(true);
    await fetch('/api/social/teacher-link/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    setBusy(false);
    window.location.reload();
  }

  return (
    <div>
      <p>
        <Link href={`/u/${username}`} className="underline underline-offset-4 hover:text-primary">
          {isHe ? `מורה: ${realName}` : `Teacher: ${realName}`}
        </Link>{' '}
        <button
          type="button"
          disabled={busy}
          onClick={() => void disconnect()}
          className="ms-2 text-sm text-muted-foreground hover:text-foreground hover:underline disabled:opacity-50"
        >
          {isHe ? 'ניתוק' : 'Disconnect'}
        </button>
      </p>
      <p className="text-sm text-muted-foreground">
        {isHe
          ? 'המורה רואה את ההתקדמות, התשובות, המשימות והמבחנים שלך, ולא את השיחות שלך באתר.'
          : 'Your teacher sees your progress, answers, tasks and tests, not your chats on the site.'}
      </p>
    </div>
  );
}
