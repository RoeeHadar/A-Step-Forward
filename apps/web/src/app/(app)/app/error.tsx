'use client';

import { Button } from '@asf/ui/button';
import { apiErrorCopy } from '@/i18n/api-errors';
import { defaultLocale } from '@/i18n/config';
import { useOptionalI18n } from '@/providers/i18n-provider';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // AS-159: error.message (a server/runtime message, English) is never shown; localized copy only.
  void error;
  const locale = useOptionalI18n()?.locale ?? defaultLocale;
  const friendly = apiErrorCopy(locale, 'pageLoadFailed');
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 p-6 text-center">
      <h2 className="text-xl font-semibold">{apiErrorCopy(locale, 'pageErrorTitle')}</h2>
      <p className="max-w-md text-muted-foreground">{friendly}</p>
      <Button onClick={reset}>{apiErrorCopy(locale, 'tryAgain')}</Button>
    </div>
  );
}
