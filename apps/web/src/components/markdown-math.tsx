'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { cn } from '@/lib/utils';
import { normalizeLatexInMarkdown } from '@/lib/normalize-latex';

type MarkdownMathProps = {
  children: string;
  className?: string;
  dir?: 'ltr' | 'rtl';
};

/** Markdown + GFM + LaTeX (KaTeX), with seed-data escape normalization. */
export function MarkdownMath({ children, className, dir }: MarkdownMathProps) {
  const content = normalizeLatexInMarkdown(children);
  return (
    <div
      className={cn(
        'prose prose-sm dark:prose-invert max-w-none prose-headings:font-display prose-pre:bg-muted/40',
        // Mobile (<640px): wide GFM tables and paragraphs with long inline KaTeX scroll horizontally
        // instead of being clipped by an overflow-hidden card (M8 / AS-173). Desktop is unchanged.
        'max-sm:[&_table]:block max-sm:[&_table]:overflow-x-auto max-sm:[&_table]:overflow-y-hidden max-sm:[&_p:has(.katex)]:overflow-x-auto max-sm:[&_p:has(.katex)]:overflow-y-hidden',
        // ...and padding keeps the KaTeX glyph boxes that overhang the line box inside that clip (AS-174):
        // 6px for ordinary inline math, 16px on top for stacked delimiters (cases / matrices).
        'max-sm:[&_p:has(.katex)]:py-1.5 max-sm:[&_p:has(.katex_.mtable)]:pt-4',
        // ...and code blocks (e.g. ASCII flowcharts) scroll instead of being cut off by the card (AS-191).
        'max-sm:[&_pre]:overflow-x-auto',
        className,
      )}
      dir={dir}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false }]]}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
