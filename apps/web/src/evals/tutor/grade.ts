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
