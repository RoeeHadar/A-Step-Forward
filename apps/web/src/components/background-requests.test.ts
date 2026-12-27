/**
 * Runs the real components with their effects, a fake clock and a fake tab, and
 * counts the requests an open tab sends. Every request costs server CPU.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const effects: Array<() => void | (() => void)> = [];
const refresh = vi.fn();

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, () => {}],
  useEffect: (effect: () => void | (() => void)) => void effects.push(effect),
  useCallback: (fn: unknown) => fn,
  useRef: (current: unknown) => ({ current }),
  useId: () => 'id',
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }), usePathname: () => '/app' }));
vi.mock('@/providers/i18n-provider', async () => {
  const { getMessages } = await import('@/i18n/messages');
  return { useI18n: () => ({ locale: 'en', messages: getMessages('en') }) };
});
vi.mock('@asf/ui', () => ({ cn: () => '' }));
vi.mock('@asf/ui/button', () => ({ Button: 'button' }));
vi.mock('@/components/page-header', () => ({ PageHeader: 'div' }));
vi.mock('@/components/memory-overview', () => ({ MemoryOverview: 'div' }));
vi.mock('@/components/progress-dashboard', () => ({ ProgressDashboard: 'div' }));

const MINUTE = 60_000;
const tab = Object.assign(new EventTarget(), { visibilityState: 'visible' });
const show = (visibilityState: 'visible' | 'hidden') => {
  tab.visibilityState = visibilityState;
  tab.dispatchEvent(new Event('visibilitychange'));
};
const fetchMock = vi.fn(async () => Response.json({ items: [], unread: 0 }));

function mount(render: () => unknown): () => void {
  effects.length = 0;
  render();
  const cleanups = effects.map((effect) => effect());
  return () => cleanups.forEach((cleanup) => cleanup?.());
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-27T12:00:00Z'));
  tab.visibilityState = 'visible';
  vi.stubGlobal('document', tab);
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), {
      setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
      clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  refresh.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('notifications bell', () => {
  const start = async () => {
    const { NotificationsBell } = await import('./notifications-bell');
    return mount(() => NotificationsBell());
  };

  it('asks once on load, then every minute while the tab is visible', async () => {
    const unmount = await start();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/notifications');
    vi.advanceTimersByTime(10 * MINUTE);
    expect(fetchMock).toHaveBeenCalledTimes(11);
    unmount();
  });

  it('sends nothing while the tab is hidden and catches up once when it is shown', async () => {
    const unmount = await start();
    show('hidden');
    vi.advanceTimersByTime(60 * MINUTE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    show('visible');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('stops asking after it is removed', async () => {
    const unmount = await start();
    unmount();
    show('visible');
    vi.advanceTimersByTime(10 * MINUTE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe.each(['memory', 'progress'] as const)('%s page', (name) => {
  const start = async () => {
    if (name === 'memory') {
      const { MemoryPageContent } = await import('./memory-page-content');
      // The page only reads lastUpdated itself; the rest goes to the mocked overview.
      const snapshot = { lastUpdated: null } as Parameters<typeof MemoryPageContent>[0]['snapshot'];
      return mount(() => MemoryPageContent({ snapshot }));
    }
    const { ProgressPageContent } = await import('./progress-page-content');
    return mount(() => ProgressPageContent({ snapshot: null, learnerId: 'l' }));
  };

  it('refreshes every 5 minutes while visible', async () => {
    const unmount = await start();
    vi.advanceTimersByTime(5 * MINUTE - 1);
    expect(refresh).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(25 * MINUTE + 1);
    expect(refresh).toHaveBeenCalledTimes(6);
    unmount();
  });

  it('does not refresh while hidden and refreshes at once when shown again', async () => {
    const unmount = await start();
    show('hidden');
    vi.advanceTimersByTime(60 * MINUTE);
    expect(refresh).toHaveBeenCalledTimes(0);
    show('visible');
    expect(refresh).toHaveBeenCalledTimes(1);
    unmount();
  });
});
