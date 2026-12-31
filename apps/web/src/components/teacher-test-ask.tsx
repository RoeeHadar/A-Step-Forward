'use client';

import {
  hasParts,
  KIND_DEFAULTS,
  QUESTION_KINDS,
  type QuestionAsk,
  type QuestionKind,
  type TestLevel,
} from '@/lib/teacher-test';
import type { TopicChoice } from '@/lib/teacher-test-students';

export const KIND_NAMES: Record<QuestionKind, { he: string; en: string }> = {
  long: { he: 'שאלה ארוכה כמו בבגרות, 5 או 6 סעיפים', en: 'Long exam question, 5 or 6 parts' },
  full: { he: 'שאלה עם 2 עד 5 סעיפים', en: 'Question with 2 to 5 parts' },
  short: { he: 'שאלה קצרה לחישוב', en: 'Short calculation' },
  explain: { he: 'שאלת הסבר במילים', en: 'Explain in words' },
  choice: { he: 'אמריקאית', en: 'Multiple choice' },
  truefalse: { he: 'נכון או לא נכון', en: 'True or false' },
};

export const LEVEL_NAMES: Record<TestLevel, { he: string; en: string }> = {
  easy: { he: 'קל', en: 'Easy' },
  exam: { he: 'כמו בבחינה', en: 'Like the exam' },
  hard: { he: 'מאתגר', en: 'Challenging' },
};

const field =
  'mt-1 block min-h-11 w-full rounded-md border border-border-bright bg-card px-3 py-2 font-normal';

type Fields = Omit<QuestionAsk, 'slot'>;

/** What a teacher decides about a question. Students never see any of this. */
export function AskFields({
  he,
  value,
  onChange,
  topics,
  mixed,
  withLevel,
  children,
}: {
  he: boolean;
  value: Fields;
  onChange: (patch: Partial<Fields>) => void;
  /** Empty for the teacher's own material. */
  topics: TopicChoice[];
  /** Offers "all the chosen topics in turn". */
  mixed: boolean;
  withLevel: boolean;
  children?: React.ReactNode;
}) {
  const l = he ? 'he' : 'en';
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <label className="col-span-2 font-bold">
        {he ? 'סוג' : 'Type'}
        <select
          value={value.kind}
          onChange={(e) => {
            const kind = e.target.value as QuestionKind;
            const own = value.points !== KIND_DEFAULTS[value.kind].points;
            onChange({
              kind,
              ...(hasParts(kind) ? {} : { also: null }),
              ...(own ? {} : { points: KIND_DEFAULTS[kind].points }),
            });
          }}
          className={field}
        >
          {QUESTION_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_NAMES[k][l]}
            </option>
          ))}
        </select>
      </label>
      {children}
      <label className="font-bold">
        {he ? 'נקודות לשאלה' : 'Points each'}
        <input
          type="number"
          min={1}
          max={100}
          value={value.points || ''}
          onChange={(e) =>
            onChange({ points: Math.min(100, Math.max(0, Math.round(Number(e.target.value)))) })
          }
          className={field}
        />
      </label>
      {withLevel ? (
        <label className={topics.length > 0 ? 'col-span-2 font-bold sm:col-span-1' : 'font-bold'}>
          {he ? 'רמה' : 'Difficulty'}
          <select
            value={value.level}
            onChange={(e) => onChange({ level: e.target.value as TestLevel })}
            className={field}
          >
            {(['easy', 'exam', 'hard'] as const).map((v) => (
              <option key={v} value={v}>
                {LEVEL_NAMES[v][l]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {topics.length > 0 ? (
        <label className={`col-span-2 font-bold ${withLevel ? 'sm:col-span-3' : 'sm:col-span-4'}`}>
          {he ? 'נושא' : 'Topic'}
          <select
            value={value.topic ?? ''}
            onChange={(e) => onChange({ topic: e.target.value || null, also: null })}
            className={field}
          >
            {mixed ? (
              <option value="">
                {he ? 'כל הנושאים שבחרתי, לפי התור' : 'All the topics I chose, in turn'}
              </option>
            ) : null}
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name[l]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {hasParts(value.kind) && value.topic && topics.length > 1 ? (
        <label className="col-span-2 font-bold sm:col-span-4">
          {he ? 'נושא נוסף באותה שאלה (לא חובה)' : 'A second topic in the same question (optional)'}
          <select
            value={value.also ?? ''}
            onChange={(e) => onChange({ also: e.target.value || null })}
            className={field}
          >
            <option value="">{he ? 'בלי נושא נוסף' : 'None'}</option>
            {topics
              .filter((t) => t.id !== value.topic)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name[l]}
                </option>
              ))}
          </select>
          <span className="mt-1 block font-normal text-muted-foreground">
            {he
              ? 'התוצאה של תלמיד בשאלה נזקפת לנושא הראשון.'
              : 'A student’s result in the question counts for the first topic.'}
          </span>
        </label>
      ) : null}
      <label className="col-span-2 font-bold sm:col-span-4">
        {he ? 'על מה בדיוק (לא חובה)' : 'About what exactly (optional)'}
        <input
          dir="auto"
          maxLength={300}
          value={value.focus}
          placeholder={
            he
              ? 'למשל: שני גופים קשורים בחוט, עם חיכוך'
              : 'For example: two blocks and a string, with friction'
          }
          onChange={(e) => onChange({ focus: e.target.value })}
          className={field}
        />
      </label>
    </div>
  );
}
