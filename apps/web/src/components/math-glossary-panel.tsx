import { MATH_GLOSSARY_TERMS } from '@/lib/math-glossary';

const TITLE_STR = {
  he: 'מילון מונחים במתמטיקה, עברית ואנגלית',
  en: 'Maths glossary, Hebrew and English',
} as const;

export function MathGlossaryPanel({ locale }: { locale: 'en' | 'he' }) {
  const isHe = locale === 'he';
  const title = isHe ? TITLE_STR.he : TITLE_STR.en;

  return (
    <details className="mt-16 border-y border-border py-4">
      <summary className="font-bold">{title}</summary>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[20rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-start text-xs text-muted-foreground">
              <th className="px-3 py-2 font-medium">{isHe ? 'עברית' : 'Hebrew'}</th>
              <th className="px-3 py-2 font-medium">{isHe ? 'אנגלית' : 'English'}</th>
            </tr>
          </thead>
          <tbody>
            {MATH_GLOSSARY_TERMS.map((row) => (
              <tr key={row.he} className="border-b border-border/40 last:border-0">
                <td className="px-3 py-2 font-medium text-foreground" dir="rtl">
                  {row.he}
                </td>
                <td className="px-3 py-2 text-muted-foreground">{row.en}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
