'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { mathComponents } from '@/components/katex-html';
import { cn } from '@/lib/utils';
import { convertBracketMath } from '@/lib/bracket-math';
import { normalizeLatexInMarkdown } from '@/lib/normalize-latex';
import { protectMath } from '@/lib/protect-math';

type MarkdownMathProps = {
  children: string;
  className?: string;
  dir?: 'ltr' | 'rtl';
};

/** Markdown + GFM + LaTeX (KaTeX), with seed-data escape normalization. */
export function MarkdownMath({ children, className, dir }: MarkdownMathProps) {
  const content = protectMath(convertBracketMath(normalizeLatexInMarkdown(children)));
  return (
    <div
      className={cn(
        'prose prose-sm dark:prose-invert max-w-none prose-headings:font-display prose-pre:bg-muted/40',
        className,
      )}
      dir={dir}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} components={mathComponents}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
