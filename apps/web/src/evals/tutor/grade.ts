import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownMath } from '@/components/markdown-math';
import { scoreResponseQuality } from '@/lib/chat-response-quality';
import type { TutorCase } from './cases';

/** Flatten LaTeX and unicode maths so one pattern matches every spelling. */
export function plain(text: string): string {
  return text
    .replace(/\*\*|^[ \t]*#+[ \t]*/gm, '')
    // Step numbers and bullets are not answers.
    .replace(/(^|\n|[.!?][ \t]+)[ \t]*(?:\d{1,2}[.)]|[-•*])[ \t]+/g, '$1')
    .replace(/(?:שלב|step)[ \t]*\d+/gi, '')
    .replace(/\\(?:text|mathrm|mathbf|boxed)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\[dt]?frac\s*(\d)\s*(\d)/g, '$1/$2')
    .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2')
    .replace(/\\(?:left|right|displaystyle|,|;|!)|\\[()[\]{}]|\$/g, '')
    .replace(/\\(?:cdot|times)|[·×]/g, '*')
    .replace(/\^\{([^{}]*)\}/g, '^$1')
    .replace(/_\{([^{}]*)\}/g, '_$1')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/₂/g, '_2')
    .replace(/½/g, '1/2')
    .replace(/[−–]/g, '-')
    .replace(/[ \t]*([*/^])[ \t]*/g, '$1')
    .replace(/(\d)\*(?=[x(])/g, '$1')
    .replace(/([\dx)])[ \t]*([+-])[ \t]*(?=[\dx(])/g, '$1$2')
    .replace(/(\d)[ \t]+(?=[x(])/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0;

const SERVER_CORRECTED = /נבדק מחדש|Rechecked/;
const CUT_OFF = /התשובה נחתכה באמצע|The answer was cut off/;

/**
 * LaTeX source left in the text a learner reads, once the chat's own renderer has run.
 * A real `\backslash` or an escaped dollar sign would be flagged too; no question needs one.
 */
export function showsRawFormula(reply: string): boolean {
  const html = renderToStaticMarkup(createElement(MarkdownMath, null, reply));
  if (html.includes('katex-error')) return true;
  const seen = html
    // KaTeX keeps each formula's source in a hidden annotation.
    .replace(/<annotation[\s\S]*?<\/annotation>/g, '')
    .replace(/<[^>]*>/g, '');
  return /\\[a-zA-Z]|\$|[\^_]\{/.test(seen);
}

/** Everything wrong with the reply the learner would see; empty means it passed. */
export function gradeReply(c: TutorCase, reply: string): string[] {
  const text = plain(reply);
  const problems: string[] = [...scoreResponseQuality(reply, c.locale).failures];
  if (c.locale === 'en' && count(reply, /[\u0590-\u05FF]/g) >= count(reply, /[A-Za-z]/g)) {
    problems.push('mostly_hebrew');
  }
  if (!c.must.every((re) => re.test(text))) problems.push('missing_answer');
  if (c.mustNot?.some((re) => re.test(text))) problems.push('forbidden_content');
  if (SERVER_CORRECTED.test(reply)) problems.push('server_corrected');
  if (showsRawFormula(reply)) problems.push('raw_formula');
  if (CUT_OFF.test(reply)) problems.push('cut_off');
  return problems;
}

export interface Summary {
  status: 'passed' | 'failed' | 'not_finished';
  passed: string[];
  failed: string[];
  unfinished: string[];
  stopped: string | null;
}

/** A question counts as passed only when all its repeats passed. */
export function summarise(
  ids: string[],
  runs: Array<{ id: string; problems: string[] }>,
  repeats: number,
  stopped: string | null,
): Summary {
  const out: Summary = { status: 'passed', passed: [], failed: [], unfinished: [], stopped };
  for (const id of ids) {
    const mine = runs.filter((r) => r.id === id);
    if (mine.some((r) => r.problems.length > 0)) out.failed.push(id);
    else if (mine.length < repeats) out.unfinished.push(id);
    else out.passed.push(id);
  }
  if (stopped || ids.some((id) => runs.filter((r) => r.id === id).length < repeats)) {
    out.status = 'not_finished';
  } else if (out.failed.length > 0) {
    out.status = 'failed';
  }
  return out;
}
