'use client';

import { useEffect, useState } from 'react';
import { Share2 } from 'lucide-react';
import type { LearnerProgress } from '@asf/schemas/progress';
import { Button } from '@asf/ui/button';
import { cn } from '@asf/ui';
import { useI18n } from '@/providers/i18n-provider';
import { ActivityHeatmap } from '@/components/activity-heatmap';
import { LearnerStreakCard } from '@/components/learner-streak-card';
import type { ProgressSnapshot } from '@/lib/neon-db';

type GradeEstimate = {
  estimatedGrade: number;
  masteryAvg: number;
  subject?: string;
};

function trackLabelForSubject(subject: string | undefined, isHe: boolean): string {
  const s = subject ?? 'math_5';
  if (s === 'hs_physics') return isHe ? 'פיזיקה' : 'Physics';
  const units = s.match(/math_(\d)/)?.[1];
  if (units) return isHe ? `${units} יחידות` : `${units}pt math`;
  return isHe ? '5 יחידות' : '5pt math';
}

function GradeEstimateRow({
  estimate,
  isHe,
  practiceMoreLabel,
  withTrackLabel,
}: {
  estimate: GradeEstimate;
  isHe: boolean;
  practiceMoreLabel: string;
  withTrackLabel: (track: string, grade: string) => string;
}) {
  const track = trackLabelForSubject(estimate.subject, isHe);
  if (estimate.masteryAvg < 0.3) {
    return <p className="text-sm text-muted-foreground">{practiceMoreLabel}</p>;
  }
  return (
    <p className="text-sm text-muted-foreground">
      {withTrackLabel(track, String(estimate.estimatedGrade))}
    </p>
  );
}

export function ProgressDashboard({
  progress,
  snapshot,
  userId,
  hasPhysicsEnrollment = false,
}: {
  progress: LearnerProgress;
  snapshot: ProgressSnapshot;
  userId?: string;
  hasPhysicsEnrollment?: boolean;
}) {
  const { messages, locale } = useI18n();
  const t = messages.progress;
  const isHe = locale === 'he';

  const [gradeEstimate, setGradeEstimate] = useState<GradeEstimate | null>(null);
  const [physicsGradeEstimate, setPhysicsGradeEstimate] = useState<GradeEstimate | null>(null);
  const [shareToastVisible, setShareToastVisible] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/progress/estimated-grade')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && typeof data.estimatedGrade === 'number') {
          setGradeEstimate({
            estimatedGrade: data.estimatedGrade,
            masteryAvg: Number(data.masteryAvg ?? 0),
            subject: typeof data.subject === 'string' ? data.subject : undefined,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hasPhysicsEnrollment) return;
    let cancelled = false;
    void fetch('/api/progress/estimated-grade?subject=hs_physics')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && typeof data.estimatedGrade === 'number') {
          setPhysicsGradeEstimate({
            estimatedGrade: data.estimatedGrade,
            masteryAvg: Number(data.masteryAvg ?? 0),
            subject: 'hs_physics',
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [hasPhysicsEnrollment]);

  const readinessRows = [
    gradeEstimate && gradeEstimate.subject !== 'hs_physics' ? gradeEstimate : null,
    hasPhysicsEnrollment ? physicsGradeEstimate : null,
  ].filter(Boolean) as GradeEstimate[];

  const showReadinessBlock = readinessRows.length > 0;

  async function handleShareProgress() {
    if (!userId) return;
    const url = `${window.location.origin}/progress/share/${userId}`;
    try {
      await navigator.clipboard.writeText(url);
      setShareToastVisible(true);
      window.setTimeout(() => setShareToastVisible(false), 4000);
    } catch {
      // Clipboard may be unavailable in some contexts.
    }
  }

  const masteryData = progress.concepts.map((c) => {
    const row = c as typeof c & { concept_name_he?: string | null };
    const name =
      isHe && row.concept_name_he ? row.concept_name_he : c.concept_name;
    return {
      id: c.concept_id,
      name,
      score: Math.round(c.current_score * 100),
    };
  });


  const avgMasteryPct = Math.round(snapshot.avg_mastery * 100);

  const withTrackLabel = (track: string, grade: string) =>
    t.estimatedGradeWithTrack.replace('{track}', track).replace('{grade}', grade);

  return (
    <div className="space-y-12">
      {userId ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" className="gap-2" onClick={() => void handleShareProgress()}>
            <Share2 className="h-4 w-4" aria-hidden />
            {isHe ? 'שתף התקדמות' : 'Share progress'}
          </Button>
        </div>
      ) : null}

      {shareToastVisible ? (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            'fixed inset-x-4 bottom-24 z-50 mx-auto w-fit rounded-md bg-foreground px-5 py-3 font-medium text-background md:bottom-6',
          )}
          dir={isHe ? 'rtl' : 'ltr'}
        >
          {isHe
            ? 'הקישור הועתק! שתף עם הורה או מורה'
            : 'Link copied! Share with a parent or teacher'}
        </div>
      ) : null}

      <dl className="flex flex-wrap gap-x-14 gap-y-6">
        <Figure label={t.streak} value={progress.streak_days} unit={t.days} />
        <Figure label={t.lessonsDone} value={progress.lessons_completed} />
        <Figure
          label={t.xp}
          value={snapshot.total_xp}
          unit={t.xpLevel.replace('{level}', String(snapshot.level))}
          note={t.xpHintBody}
        />
      </dl>

      <div className="grid gap-x-12 gap-y-10 lg:grid-cols-2">
        <ActivityHeatmap daily={snapshot.daily_activity} weekly={snapshot.weekly_recap} />
        <LearnerStreakCard streak={snapshot.streak} activity={snapshot.recent_activity} />
      </div>

      <section className="border-t border-border pt-6">
        <h2 className="font-display text-2xl font-bold">{t.masteryByConcept}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t.masteryByConceptDesc}</p>

        {showReadinessBlock ? (
          <div className="mt-3 space-y-1">
            <p className="text-sm font-semibold text-foreground">
              {isHe ? 'מוכנות ליעד' : 'Goal readiness'}
            </p>
            {readinessRows.map((estimate) => {
              const isPhysics = estimate.subject === 'hs_physics';
              if (isPhysics) {
                return estimate.masteryAvg < 0.3 ? (
                  <p key="physics" className="text-sm text-muted-foreground">
                    {t.practiceMoreForEstimate}
                  </p>
                ) : (
                  <p key="physics" className="text-sm text-muted-foreground">
                    {isHe
                      ? `ציון משוער (פיזיקה): ~${estimate.estimatedGrade}`
                      : `Estimated grade (Physics): ~${estimate.estimatedGrade}`}
                  </p>
                );
              }
              return (
                <GradeEstimateRow
                  key={estimate.subject ?? 'math'}
                  estimate={estimate}
                  isHe={isHe}
                  practiceMoreLabel={t.practiceMoreForEstimate}
                  withTrackLabel={withTrackLabel}
                />
              );
            })}
          </div>
        ) : null}

        {masteryData.length === 0 ? (
          <p className="mt-4 text-muted-foreground">{t.noMasteryYet}</p>
        ) : (
          <>
            {avgMasteryPct > 0 ? (
              <p className="mt-4 text-muted-foreground">
                {isHe
                  ? `ממוצע שליטה: ${avgMasteryPct}%, ${snapshot.atoms_practiced} מיומנויות שתורגלו`
                  : `Average mastery: ${avgMasteryPct}%, ${snapshot.atoms_practiced} skills practised`}
              </p>
            ) : null}
            <ul className="mt-4 grid gap-x-12 gap-y-4 sm:grid-cols-2">
              {masteryData.map((c) => (
                <li key={c.id}>
                  <div className="flex items-baseline justify-between gap-4">
                    <span dir="auto">{c.name}</span>
                    <span className="tabular-nums text-muted-foreground">{c.score}%</span>
                  </div>
                  <div className="mt-1 h-1.5 bg-surface-2" aria-hidden>
                    <div className="h-full bg-primary" style={{ width: `${c.score}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

function Figure({
  label,
  value,
  unit,
  note,
}: {
  label: string;
  value: number;
  unit?: string;
  note?: string;
}) {
  return (
    <div className="max-w-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-1">
        <span className="font-display text-4xl font-bold tabular-nums">{value.toLocaleString('en-US')}</span>
        {unit ? <span className="ms-2 text-muted-foreground">{unit}</span> : null}
        {note ? <p className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
      </dd>
    </div>
  );
}
