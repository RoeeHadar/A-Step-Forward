'use client';

import { Button } from '@asf/ui/button';
import { apiErrorCopy } from '@/i18n/api-errors';
import { defaultLocale } from '@/i18n/config';
import { useOptionalI18n } from '@/providers/i18n-provider';
import { MessageCircleWarning } from 'lucide-react';

export default function ChatError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // AS-159: error.message (a server/runtime message, English) is never shown; localized copy only.
  void error;
  const locale = useOptionalI18n()?.locale ?? defaultLocale;
  const friendly = apiErrorCopy(locale, 'chatLoadFailed');

  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 p-6 text-center">
      <MessageCircleWarning className="h-10 w-10 text-muted-foreground" aria-hidden />
      <h2 className="text-xl font-semibold">{apiErrorCopy(locale, 'chatErrorTitle')}</h2>
      <p className="max-w-md text-muted-foreground">{friendly}</p>
      <Button onClick={reset}>{apiErrorCopy(locale, 'tryAgain')}</Button>
    </div>
  );
}
