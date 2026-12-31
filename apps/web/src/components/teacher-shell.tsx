import { SiteHeader } from '@/components/site-header';

export function TeacherShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader signedIn />
      <main className="min-w-0 flex-1 overflow-x-clip">
        <div className="mx-auto w-full max-w-[75rem] px-5 py-8 lg:py-12">{children}</div>
      </main>
    </div>
  );
}
