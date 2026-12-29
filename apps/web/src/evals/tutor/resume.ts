/** Lets an eval that hit a free limit carry on later, on exactly the same setup. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { EvalReport, EvalRun } from './run';

/**
 * Prompts depend on most of src/lib and the lesson data, so any new commit
 * starts over. Null when there are uncommitted changes: then never resume.
 */
export function fingerprint(setup: {
  commit: string | null;
  baseUrl: string;
  chain: string[];
  models: string[];
}): string | null {
  if (!setup.commit) return null;
  return createHash('sha256')
    .update(JSON.stringify([setup.commit, setup.baseUrl, setup.chain, setup.models]))
    .digest('hex');
}

export function saveReport(file: string, print: string | null, report: EvalReport): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const partial = `${file}.partial`;
  fs.writeFileSync(partial, JSON.stringify({ fingerprint: print, ...report }, null, 2));
  fs.renameSync(partial, file);
}

export function earlierRuns(file: string, print: string | null): EvalRun[] {
  if (!print || !fs.existsSync(file)) return [];
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as EvalReport & {
      fingerprint?: string | null;
    };
    return saved.fingerprint === print && saved.summary.status === 'not_finished' ? saved.runs : [];
  } catch {
    return [];
  }
}
