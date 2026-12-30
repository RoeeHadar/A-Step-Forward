'use client';

import Link from 'next/link';
import { useI18n } from '@/providers/i18n-provider';

// ---------------------------------------------------------------------------
// Types (client-safe — no import from server-only modules)
// ---------------------------------------------------------------------------

type TrainingActionKind = 'drill' | 'review' | 'quiz_gate' | 'custom_quiz';

interface TrainingAction {
  kind: TrainingActionKind;
  label_he: string;
  label_en: string;
  href: string;
  reason_he: string;
  reason_en: string;
}

export interface ClientWeekTrainingSpec {
  week_id: string;
  plan_id: string;
  week_number: number;
  drills: Array<{ atom: string; mastery: number; concept_name: string; concept_name_he: string | null }>;
  due_reviews: { count: number };
  gate: { due_at: string | null; passed: boolean };
  recommended: TrainingAction[];
}

const STR = {
  he: {
    sectionTitle: 'כדאי גם השבוע',
  },
  en: {
    sectionTitle: 'Also worth doing this week',
  },
} as const;

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function ActionRow({
  action,
  isHe,
}: {
  action: TrainingAction;
  isHe: boolean;
}) {
  const label = isHe ? action.label_he : action.label_en;
  const reason = isHe ? action.reason_he : action.reason_en;

  return (
    <li>
      <Link href={action.href} className="group block border-t border-border py-3.5">
        <strong
          className="block text-lg leading-snug group-hover:text-primary group-hover:underline group-hover:underline-offset-4"
          dir="auto"
        >
          {label}
        </strong>
        <span className="block text-muted-foreground" dir="auto">
          {reason}
        </span>
      </Link>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Main card
// ---------------------------------------------------------------------------

/**
 * Bilingual "also worth doing this week" list.
 * Renders 1–4 recommended training actions derived from the active plan week.
 */
export function WeekTrainingCard({
  spec,
}: {
  spec: ClientWeekTrainingSpec;
}) {
  const { locale } = useI18n();
  const isHe = locale === 'he';
  const t = STR[isHe ? 'he' : 'en'];

  if (!spec.recommended.length) return null;

  return (
    <section dir={isHe ? 'rtl' : 'ltr'}>
      <h2 className="mb-3 text-2xl font-bold">{t.sectionTitle}</h2>
      <ul className="rows">
        {spec.recommended.map((action, idx) => (
          <ActionRow key={`${action.kind}-${idx}`} action={action} isHe={isHe} />
        ))}
      </ul>
    </section>
  );
}
