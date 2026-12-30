'use client';

import { useChat } from 'ai/react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MarkdownMath } from '@/components/markdown-math';
import { ChatHistoryPanel } from '@/components/chat-history-panel';
import { stripPlanMachineTags, shouldApplyPlanImmediately } from '@/lib/plan-actions';
import { normalizePlanChangeMessage } from '@/lib/plan-change-template';
import { stripAllMachineTags } from '@/lib/chat-cite-tags';
import { useRouter } from 'next/navigation';
import { Send, Loader2, X, RefreshCw } from 'lucide-react';
import { Button } from '@asf/ui/button';
import { Textarea } from '@asf/ui/textarea';
import { cn } from '@asf/ui';
import { agentDisplayNames, agentNameSchema, type AgentName } from '@asf/schemas/agents';
import { useI18n } from '@/providers/i18n-provider';
import { useChatUiStore } from '@/stores/ui-store';
import { takeChatDraft } from '@/lib/chat-draft';
import type { PracticeChatContext } from '@/lib/practice-arena';

const CONNECTING_DELAY_MS = 800;
const WARMUP_BANNER_DELAY_MS = 3000;

function formatCountdown(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function timerBadgeClass(remaining: number, total: number): string {
  if (total <= 0) return 'bg-muted text-muted-foreground';
  const ratio = remaining / total;
  if (ratio <= 0.15) return 'bg-destructive/15 text-destructive border-destructive/30';
  if (ratio <= 0.4) return 'bg-accent-amber/15 text-accent-amber border-accent-amber/30';
  return 'bg-primary/15 text-primary border-primary/30';
}

function chatSessionKey(agent: AgentName, practiceItemId?: string | null): string {
  if (practiceItemId) return `asf-chat-session-${agent}-practice-${practiceItemId}`;
  return `asf-chat-session-${agent}`;
}

function stripPlanTag(content: string): string {
  // Strip plan tags first (extractPlanUpdate needs them present), then strip
  // any remaining [[ASF_*]] families (MEMORY_NOTE, CITE, etc.) as a second
  // line of defence in case the streaming path missed a partial tag.
  return stripAllMachineTags(stripPlanMachineTags(content));
}

/** Bubble direction from message content (ADR-0015), not UI locale alone. */
function messageDir(content: string, uiHe: boolean): 'rtl' | 'ltr' {
  const hebrew = (content.match(/[\u0590-\u05FF]/g) ?? []).length;
  const latin = (content.match(/[A-Za-z]/g) ?? []).length;
  if (hebrew === 0 && latin === 0) return uiHe ? 'rtl' : 'ltr';
  if (hebrew >= latin * 0.4 && hebrew >= 2) return 'rtl';
  if (latin > hebrew) return 'ltr';
  return uiHe ? 'rtl' : 'ltr';
}

export function AgentChat({
  agent,
  topic,
  practiceContext = null,
  compact = false,
  showHistory = true,
}: {
  agent: string;
  topic?: string;
  practiceContext?: PracticeChatContext | null;
  compact?: boolean;
  showHistory?: boolean;
}) {
  const { messages: i18nMessages, locale } = useI18n();
  const router = useRouter();
  const isHe = locale === 'he';
  const parsed = agentNameSchema.safeParse(agent);
  const agentName: AgentName = parsed.success ? parsed.data : 'tutor';
  const bottomRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const setLastAgent = useChatUiStore((s) => s.setLastAgent);
  const hasAutoRetriedRef = useRef(false);
  const hasReceivedTokensRef = useRef(false);
  const userMessageCountRef = useRef(0);
  const messagesLenRef = useRef(0);
  const pendingPlanApplyRef = useRef(false);
  const [showConnecting, setShowConnecting] = useState(false);
  const [showWarmupBanner, setShowWarmupBanner] = useState(false);
  const searchParams = useSearchParams();
  const quickMode = searchParams.get('mode') === 'quick';
  const quickDuration = searchParams.get('duration') ?? '15';
  const totalQuickSeconds = useMemo(
    () => Math.max(1, Number.parseInt(quickDuration, 10) || 15) * 60,
    [quickDuration],
  );
  const [remainingSeconds, setRemainingSeconds] = useState(totalQuickSeconds);
  const [timeUp, setTimeUp] = useState(false);
  const [timeUpDismissed, setTimeUpDismissed] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [historyReady, setHistoryReady] = useState(false);
  const [chatKey, setChatKey] = useState(0);
  const [planApplyState, setPlanApplyState] = useState<
    'idle' | 'applying' | 'success' | 'failed'
  >('idle');
  useEffect(() => {
    if (!quickMode) return;
    setRemainingSeconds(totalQuickSeconds);
    setTimeUp(false);
    setTimeUpDismissed(false);

    const intervalId = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          setTimeUp(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [quickMode, totalQuickSeconds]);

  useEffect(() => {
    setLastAgent(agentName);
  }, [agentName, setLastAgent]);

  useEffect(() => {
    fetch('/api/warmup').catch(() => {});
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const storageKey = chatSessionKey(agentName, practiceContext?.item_id);
    let id = localStorage.getItem(storageKey);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(storageKey, id);
    }
    setSessionId(id);
    setHistoryReady(false);
  }, [agentName, practiceContext?.item_id]);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({
          agent: agentName,
          limit: '12',
          session_id: sessionId,
        });
        const res = await fetch(`/api/chat/history?${params}`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          messages: Array<{ id: string; role: string; content: string }>;
        };
        if (!cancelled && data.messages?.length) {
          setChatKey((k) => k + 1);
        }
      } finally {
        if (!cancelled) setHistoryReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [agentName, sessionId]);

  function startNewChat() {
    const id = crypto.randomUUID();
    localStorage.setItem(chatSessionKey(agentName, practiceContext?.item_id), id);
    setSessionId(id);
    setChatKey((k) => k + 1);
    setHistoryReady(true);
  }

  const topicFromUrl = searchParams.get('topic') ?? undefined;
  const studyTopic = topic ?? practiceContext?.concept_id ?? topicFromUrl;

  const { messages, input, handleInputChange, handleSubmit, isLoading, error, reload, setMessages, setInput, append, data } =
    useChat({
    api: '/api/chat',
    id: `${agentName}-${sessionId ?? 'pending'}-${chatKey}-${practiceContext?.item_id ?? 'n'}`,
    body: {
      agent: agentName,
      quickMode,
      quickDuration: quickMode ? quickDuration : undefined,
      sessionId,
      topic: studyTopic,
      practiceContext: practiceContext ?? undefined,
    },
    initialMessages: undefined,
    onError: () => {
      if (!hasAutoRetriedRef.current && userMessageCountRef.current <= 1) {
        hasAutoRetriedRef.current = true;
        window.setTimeout(() => reload(), 500);
      }
      setPlanApplyState('failed');
    },
    onFinish: (message) => {
      if (
        message.content.includes('לא הצלחתי לעדכן את התוכנית') ||
        message.content.includes('I could not update your plan') ||
        message.content.includes('לא עדכנתי את התוכנית עדיין') ||
        message.content.includes('I did not update the plan yet')
      ) {
        pendingPlanApplyRef.current = false;
        setPlanApplyState('failed');
        window.setTimeout(() => setPlanApplyState('idle'), 8000);
        return;
      }
      if (pendingPlanApplyRef.current) {
        pendingPlanApplyRef.current = false;
        setPlanApplyState('failed');
        window.setTimeout(() => setPlanApplyState('idle'), 8000);
        return;
      }
      setPlanApplyState((s) => (s === 'applying' ? 'idle' : s));
    },
  });

  // A question typed on the dashboard is waiting here, for the learner to send.
  useEffect(() => {
    if (compact || agentName !== 'tutor') return;
    const draft = takeChatDraft();
    if (draft) setInput(draft);
  }, [agentName, compact, setInput]);

  useEffect(() => {
    const el = chatInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const next = Math.min(el.scrollHeight, 320);
    el.style.height = `${Math.max(44, next)}px`;
  }, [input]);

  useEffect(() => {
    if (!data?.length) return;
    const last = data[data.length - 1] as { type?: string } | undefined;
    if (last?.type === 'plan_applying') {
      pendingPlanApplyRef.current = true;
      setPlanApplyState('applying');
    } else if (last?.type === 'plan_updated') {
      pendingPlanApplyRef.current = false;
      setPlanApplyState('success');
      router.refresh();
      window.setTimeout(() => setPlanApplyState('idle'), 6000);
    } else if (last?.type === 'plan_failed') {
      pendingPlanApplyRef.current = false;
      setPlanApplyState('failed');
      window.setTimeout(() => setPlanApplyState('idle'), 8000);
    }
  }, [data, router]);

  useEffect(() => {
    if (!historyReady || !sessionId) return;
    let cancelled = false;
    (async () => {
      const params = new URLSearchParams({
        agent: agentName,
        limit: '40',
        session_id: sessionId,
      });
      const res = await fetch(`/api/chat/history?${params}`);
      if (!res.ok || cancelled) return;
      // Do not clobber an in-flight or just-started local turn (ADR-0015).
      if (isLoading || messagesLenRef.current > 0 || userMessageCountRef.current > 0) return;
      const data = (await res.json()) as {
        messages: Array<{ id: string; role: string; content: string }>;
      };
      if (cancelled || !data.messages?.length) return;
      if (isLoading || messagesLenRef.current > 0 || userMessageCountRef.current > 0) return;
      setMessages(
        data.messages.map((m) => ({
          id: m.id,
          role: m.role as 'user' | 'assistant',
          content: m.role === 'assistant' ? stripPlanTag(m.content) : m.content,
        })),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [historyReady, sessionId, agentName, setMessages, chatKey, isLoading]);

  useEffect(() => {
    messagesLenRef.current = messages.length;
    userMessageCountRef.current = messages.filter((m) => m.role === 'user').length;
    const assistantContent = messages.find((m) => m.role === 'assistant')?.content;
    if (assistantContent) {
      hasReceivedTokensRef.current = true;
    }
  }, [messages]);

  useEffect(() => {
    if (!isLoading) {
      setShowConnecting(false);
      setShowWarmupBanner(false);
      return;
    }

    if (userMessageCountRef.current > 1) {
      setShowConnecting(false);
      setShowWarmupBanner(false);
      return;
    }

    hasReceivedTokensRef.current = false;
    setShowWarmupBanner(false);

    const connectTimer = window.setTimeout(() => setShowConnecting(true), CONNECTING_DELAY_MS);
    const warmupTimer = window.setTimeout(() => {
      if (!hasReceivedTokensRef.current) {
        setShowWarmupBanner(true);
      }
    }, WARMUP_BANNER_DELAY_MS);

    return () => {
      window.clearTimeout(connectTimer);
      window.clearTimeout(warmupTimer);
    };
  }, [isLoading]);

  useEffect(() => {
    const assistantContent = messages.find((m) => m.role === 'assistant')?.content;
    if (assistantContent && isLoading) {
      hasReceivedTokensRef.current = true;
      setShowWarmupBanner(false);
    }
  }, [messages, isLoading]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const statusMessage =
    showConnecting && isLoading ? i18nMessages.chat.connecting : i18nMessages.chat.thinking;

  const isPlanAgent = agentName === 'tutor' && !compact;

  function shouldShowPlanApplying(nextInput: string): boolean {
    if (!isPlanAgent) return false;
    return shouldApplyPlanImmediately(normalizePlanChangeMessage(nextInput));
  }

  function submitChat(e?: React.FormEvent) {
    e?.preventDefault();
    if (!input.trim() || isLoading || !sessionId) return;
    const wireInput = normalizePlanChangeMessage(input);
    if (shouldShowPlanApplying(wireInput)) {
      pendingPlanApplyRef.current = true;
      setPlanApplyState('applying');
    }
    setInput('');
    if (wireInput === input.trim()) {
      handleSubmit(e);
      return;
    }
    void append({ role: 'user', content: wireInput });
  }

  const hasChatContent = messages.length > 0 || isLoading;

  return (
    <div
      className={cn(
        'flex min-h-0 flex-col',
        compact ? 'h-full' : 'flex-1',
        showHistory && !compact ? 'lg:flex-row lg:gap-4' : '',
      )}
    >
      {showHistory && !compact ? (
        <ChatHistoryPanel
          agent={agentName}
          locale={locale === 'he' ? 'he' : 'en'}
          activeSessionId={sessionId}
          activeHasMessages={hasChatContent}
          onSelectSession={(sid) => {
            if (sid) {
              localStorage.setItem(chatSessionKey(agentName), sid);
              setSessionId(sid);
              setChatKey((k) => k + 1);
              setHistoryReady(true);
            }
          }}
          onNewChat={startNewChat}
          className="mb-3 w-full shrink-0 lg:mb-0 lg:flex lg:w-60"
        />
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col">
      <header className={cn('flex flex-wrap items-center gap-3', quickMode && 'mb-3')}>
        <h1 className="sr-only">
          {(i18nMessages.dashboard?.agentNames as Record<string, string>)?.[agentName] ?? agentDisplayNames[agentName]}
        </h1>
        {quickMode ? (
          <span
            className={cn(
              'rounded-md border px-2.5 py-0.5 text-xs font-semibold tabular-nums',
              timerBadgeClass(remainingSeconds, totalQuickSeconds),
            )}
            role="timer"
            aria-live="polite"
          >
            {isHe
              ? `${formatCountdown(remainingSeconds)} נותרו`
              : `${formatCountdown(remainingSeconds)} remaining`}
          </span>
        ) : null}
      </header>

      <div className="panel flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl">
        {quickMode && timeUp && !timeUpDismissed ? (
          <div
            className="flex flex-wrap items-center justify-between gap-3 border-b border-accent-amber/30 bg-accent-amber/10 px-4 py-3 text-sm"
            role="status"
          >
            <span className="font-medium text-foreground">
              {isHe ? 'הגיע הזמן לסיים — עשית עבודה טובה!' : "Time's up — great work!"}
            </span>
            <div className="flex items-center gap-2">
              <Link
                href="/app?completed=1"
                className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
              >
                {isHe ? 'חזרה לשבוע שלי' : 'Back to my week'}
              </Link>
              <button
                type="button"
                onClick={() => setTimeUpDismissed(true)}
                className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                aria-label={isHe ? 'סגור' : 'Dismiss'}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        ) : null}
        <div
          className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-6"
          role="log"
          aria-live="polite"
          aria-label="Chat messages"
        >
          {!hasChatContent ? (
            <p className="text-lg text-muted-foreground">{i18nMessages.chat.empty}</p>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                dir={messageDir(m.content, isHe)}
                className={
                  m.role === 'user'
                    ? 'ms-auto max-w-[85%] whitespace-pre-wrap rounded-md bg-surface-2 px-4 py-2.5'
                    : 'me-auto max-w-2xl py-1'
                }
              >
                {m.role === 'assistant' ? (
                  <MarkdownMath>{stripPlanTag(m.content)}</MarkdownMath>
                ) : (
                  m.content
                )}
              </div>
            ))
          )}
          {showWarmupBanner && isLoading ? (
            <div
              className="rounded-lg border border-primary/30 bg-primary/10 px-4 py-2 text-sm text-primary"
              role="status"
            >
              {i18nMessages.chat?.warmup ?? 'Waking the AI up… (first response takes up to 30s)'}
            </div>
          ) : null}
          {isPlanAgent && planApplyState === 'applying' ? (
            <div
              className="rounded-lg border border-accent-amber/40 bg-accent-amber/10 px-4 py-2 text-sm text-accent-amber"
              role="status"
            >
              {isHe
                ? 'מעדכן את המטרה והתוכנית השבועית — זה יכול לקחת כמה שניות…'
                : 'Updating your goal and weekly plan — this may take a few seconds…'}
            </div>
          ) : null}
          {isPlanAgent && planApplyState === 'success' ? (
            <div
              className="rounded-lg border border-primary/40 bg-primary/10 px-4 py-2 text-sm text-primary"
              role="status"
            >
              {isHe
                ? 'התוכנית עודכנה. השבוע שלך מתעדכן…'
                : 'Plan updated. Refreshing your week…'}
            </div>
          ) : null}
        {isPlanAgent && planApplyState === 'failed' ? (
            <div
              className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-destructive"
              role="alert"
            >
              {isHe
                ? 'לא הצלחנו לעדכן את התוכנית. נסו שוב בשיחה — תארו את המטרה והמועד, ואשרו כשהמורה יציג את השינוי.'
                : 'We could not update your plan. Try again in chat — describe the goal and date, then confirm when the tutor shows the change.'}
            </div>
          ) : null}
          {isLoading ? (
            <div className="flex items-center gap-2 text-muted-foreground" role="status">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              <span>{statusMessage}</span>
            </div>
          ) : null}
          <div ref={bottomRef} />
        </div>

        {error ? (
          <div
            className="flex items-center justify-between gap-3 border-t border-border px-4 py-2"
            role="alert"
            dir={isHe ? 'rtl' : 'ltr'}
          >
            <p className="text-sm text-destructive">{friendlyChatError(error, i18nMessages.chat)}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => reload()}
              className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10"
              aria-label={isHe ? 'נסה שוב' : 'Retry'}
            >
              <RefreshCw className="h-3.5 w-3.5 me-1.5" aria-hidden />
              {isHe ? 'נסה שוב' : 'Retry'}
            </Button>
          </div>
        ) : null}

        <form
          onSubmit={submitChat}
          className="flex items-end gap-2 border-t border-border p-3"
        >
          <label htmlFor="chat-input" className="sr-only">
            {i18nMessages.chat.messageLabel}
          </label>
          <Textarea
            ref={chatInputRef}
            id="chat-input"
            value={input}
            onChange={handleInputChange}
            placeholder={i18nMessages.chat.placeholder}
            rows={2}
            className="min-h-[44px] max-h-80 resize-none overflow-y-auto border-border bg-surface-1/50"
            disabled={isLoading}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitChat();
              }
            }}
          />
          <Button
            type="submit"
            size="icon"
            disabled={isLoading || !input.trim() || !sessionId}
            aria-label={i18nMessages.chat.sendAriaLabel}
          >
            <Send className="h-4 w-4 rtl:rotate-180" />
          </Button>
        </form>
      </div>
      </div>

      </div>
    </div>
  );
}

function friendlyChatError(
  error: unknown,
  chat: {
    signInRequired: string;
    networkError: string;
    genericError: string;
    rateLimited: string;
    timeout: string;
    contextTooLarge: string;
  },
): string {
  if (error instanceof Error && error.message) {
    const msg = error.message;
    if (/401|unauthor/i.test(msg)) return chat.signInRequired;
    if (/429|rate.?limit/i.test(msg)) return chat.rateLimited;
    if (/413|too large|context/i.test(msg)) return chat.contextTooLarge;
    if (/timeout|abort|timed out/i.test(msg)) return chat.timeout;
    if (/network|fetch|failed/i.test(msg)) return chat.networkError;
  }
  return chat.genericError;
}
