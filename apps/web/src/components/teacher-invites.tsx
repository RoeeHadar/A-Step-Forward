'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@asf/ui/button';
import { Input } from '@asf/ui/input';
import { useI18n } from '@/providers/i18n-provider';

interface SearchHit {
  clerk_user_id: string;
  username: string;
  real_name: string;
  goal?: string | null;
  plan_summary?: string | null;
}

/** Inviting a student, and what the teacher says about themselves. */
export function TeacherInvites({ aboutMe }: { aboutMe: string | null }) {
  const { locale } = useI18n();
  const isHe = locale === 'he';
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [about, setAbout] = useState(aboutMe ?? '');
  const [savingAbout, setSavingAbout] = useState(false);

  async function search() {
    setMsg(null);
    const res = await fetch(`/api/social/teacher-invite?q=${encodeURIComponent(q)}`);
    const data = (await res.json()) as {
      results?: SearchHit[];
      error?: string;
    };
    if (!res.ok) {
      setMsg(data.error ?? 'Search failed');
      return;
    }
    setHits(data.results ?? []);
  }

  async function invite(studentId: string) {
    setMsg(null);
    const res = await fetch('/api/social/teacher-invite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ student_id: studentId }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setMsg(data.error ?? 'Invite failed');
      return;
    }
    setMsg(isHe ? 'הבקשה נשלחה לתלמיד' : 'Invite sent to student');
    setHits([]);
  }

  async function saveAbout() {
    setSavingAbout(true);
    await fetch('/api/educator/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ about_me: about }),
    });
    setSavingAbout(false);
    setMsg(isHe ? 'הפרופיל נשמר' : 'Profile saved');
  }

  return (
    <div id="invite" className="grid items-start gap-6 lg:grid-cols-2" dir={isHe ? 'rtl' : 'ltr'}>
      <section className="panel space-y-3 rounded-2xl p-5">
        <h2 className="text-xl font-bold">{isHe ? 'הזמנת תלמיד' : 'Invite a student'}</h2>
        <div className="flex flex-wrap gap-2">
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={isHe ? 'שם משתמש או שם מלא' : 'Username or real name'}
            className="max-w-sm"
          />
          <Button type="button" onClick={() => void search()}>
            {isHe ? 'חיפוש' : 'Search'}
          </Button>
        </div>
        {hits.length > 0 ? (
          <ul className="space-y-2">
            {hits.map((h) => (
              <li
                key={h.clerk_user_id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {h.real_name}{' '}
                    <span className="font-mono text-muted-foreground">@{h.username}</span>
                  </p>
                  {h.plan_summary || h.goal ? (
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {h.plan_summary || h.goal}
                    </p>
                  ) : (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {isHe ? 'אין סיכום תוכנית עדיין' : 'No plan summary yet'}
                    </p>
                  )}
                </div>
                <Button type="button" size="sm" onClick={() => void invite(h.clerk_user_id)}>
                  {isHe ? 'שלח בקשה' : 'Invite'}
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {msg ? <p className="text-sm text-muted-foreground">{msg}</p> : null}
      </section>

      <section className="panel space-y-3 rounded-2xl p-5">
        <h2 className="text-xl font-bold">
          {isHe ? 'אודותיי (פרופיל מורה)' : 'About me (teacher profile)'}
        </h2>
        <textarea
          value={about}
          onChange={(e) => setAbout(e.target.value)}
          rows={4}
          className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
        />
        <Button type="button" onClick={() => void saveAbout()} disabled={savingAbout}>
          {savingAbout ? (isHe ? 'שומר…' : 'Saving…') : isHe ? 'שמור' : 'Save'}
        </Button>
        <p>
          <Link href="/educator/profile" className="text-sm text-primary hover:underline">
            {isHe ? 'תצוגת פרופיל ציבורית' : 'Public profile view'}
          </Link>
        </p>
      </section>
    </div>
  );
}
