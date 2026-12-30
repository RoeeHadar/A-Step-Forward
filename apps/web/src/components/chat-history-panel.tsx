'use client';

import { useCallback, useEffect, useState } from 'react';
import { cn } from '@asf/ui';
import type { AgentName } from '@asf/schemas/agents';

export interface ChatSessionRow {
  session_id: string | null;
  agent: string;
  started_at: string;
  last_at: string;
  turn_count: number;
  preview: string;
}

type Lang = 'he' | 'en';

const STR = {
  en: {
    title: 'Past conversations',
    empty: 'Your conversations will be kept here.',
    turns: (n: number) => `${n} messages`,
    newChat: 'New conversation',
  },
  he: {
    title: 'שיחות קודמות',
    empty: 'השיחות שלכם יישמרו כאן.',
    turns: (n: number) => `${n} הודעות`,
    newChat: 'שיחה חדשה',
  },
};

export function ChatHistoryPanel({
  agent,
  locale,
  activeSessionId,
  activeHasMessages = false,
  onSelectSession,
  onNewChat,
  className,
}: {
  agent: AgentName;
  locale: Lang;
  activeSessionId: string | null;
  /** Hide sidebar empty copy while the active thread already has turns. */
  activeHasMessages?: boolean;
  onSelectSession: (sessionId: string | null) => void;
  onNewChat: () => void;
  className?: string;
}) {
  const t = STR[locale];
  const [sessions, setSessions] = useState<ChatSessionRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/chat/history?mode=sessions&agent=${encodeURIComponent(agent)}&limit=20`,
      );
      if (res.ok) {
        const data = (await res.json()) as { sessions: ChatSessionRow[] };
        setSessions(data.sessions ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [agent]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <aside
      className={cn(
        'flex flex-col',
        className,
      )}
      dir={locale === 'he' ? 'rtl' : 'ltr'}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
        <h2 className="font-semibold">{t.title}</h2>
        <button
          type="button"
          onClick={onNewChat}
          className="text-link text-sm"
        >
          {t.newChat}
        </button>
      </div>
      <div className="max-h-24 flex-1 overflow-y-auto pt-2 lg:max-h-none">
        {loading ? (
          <p className="py-2 text-sm text-muted-foreground">…</p>
        ) : sessions.length === 0 && !activeHasMessages ? (
          <p className="py-2 text-sm text-muted-foreground">{t.empty}</p>
        ) : sessions.length === 0 ? null : (
          <ul className="space-y-1">
            {sessions.map((s) => {
              const sid = s.session_id;
              const active = sid === activeSessionId || (!sid && !activeSessionId);
              return (
                <li key={`${s.agent}-${sid ?? s.started_at}`}>
                  <button
                    type="button"
                    onClick={() => onSelectSession(sid)}
                    className={cn(
                      'w-full rounded-md px-2 py-2 text-start text-sm transition-colors',
                      active
                        ? 'bg-mark text-mark-foreground'
                        : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
                    )}
                  >
                    <div className="flex items-center gap-1.5 font-medium">
                      <span className="truncate">
                        {s.preview?.trim() || (locale === 'he' ? 'שיחה' : 'Chat')}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {new Date(s.last_at).toLocaleDateString(locale === 'he' ? 'he-IL' : 'en-IL')}, {t.turns(s.turn_count)}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
