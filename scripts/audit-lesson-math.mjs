#!/usr/bin/env node
/**
 * Audit math notation (KaTeX + remark-math) across lessons so nothing renders
 * unreadable on the site. Scans questions AND section bodies.
 *
 * Usage:
 *   node scripts/audit-lesson-math.mjs --pilot=scripts/seed_data/pilot-strict-allowlist.json --strict
 *   node scripts/audit-lesson-math.mjs --only=derivatives_rules
 *   node scripts/audit-lesson-math.mjs            # all lessons (report only)
 */
import fs from 'node:fs';
import path from 'node:path';
import { findMathErrors, findPlainTextErrors, findUnclosedBold, questionMathFields } from './lib/katex-check.mjs';

const args = new Map();
for (const a of process.argv.slice(2)) {
  if (!a.startsWith('--')) continue;
  const [k, v] = a.slice(2).split('=');
  args.set(k, v ?? 'true');
}
const dir = args.get('dir') ?? 'scripts/seed_data/lessons';
const strict = args.get('strict') === 'true';

function resolveTargets() {
  const only = args.get('only');
  if (only && only !== 'true') return new Set(only.split(',').filter(Boolean));
  const pilot = args.get('pilot');
  if (pilot && pilot !== 'true') {
    const parsed = JSON.parse(fs.readFileSync(pilot, 'utf8'));
    return new Set(Array.isArray(parsed) ? parsed : parsed.concept_ids ?? []);
  }
  return null;
}

const targets = resolveTargets();
const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .filter((f) => !targets || targets.has(f.replace(/\.json$/, '')))
  .sort();

const SECTION_FIELDS = [
  'title_en', 'title_he', 'body_en_md', 'body_he_md', 'checkpoint_solution_en', 'checkpoint_solution_he',
];

let total = 0;
let filesWith = 0;
for (const file of files) {
  const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const errs = [];
  const check = (text, label) => errs.push(...findMathErrors(text, label), ...findUnclosedBold(text, label));
  for (const f of ['title_en', 'title_he']) errs.push(...findPlainTextErrors(raw[f], f));
  for (const f of ['summary_en', 'summary_he']) {
    errs.push(...findMathErrors(raw[f], f));
    // Summaries show formulas but no bold.
    if (raw[f]?.includes('**')) errs.push(`${f}: '**' is shown as it is in a summary`);
  }
  (raw.sections ?? []).forEach((s, i) => {
    for (const f of SECTION_FIELDS) check(s[f], `section[${i}].${f}`);
    (s.exercises ?? []).forEach((ex, j) => {
      for (const f of ['body_en', 'body_he', 'solution_en', 'solution_he']) {
        check(ex[f], `section[${i}].exercises[${j}].${f}`);
      }
    });
  });
  (raw.questions ?? []).forEach((q, i) => {
    for (const [text, label] of questionMathFields(q, i)) check(text, label);
  });
  if (errs.length) {
    filesWith += 1;
    total += errs.length;
    console.log(`\n[${file}] ${errs.length} math issue(s):`);
    for (const e of errs.slice(0, 40)) console.log(`  - ${e}`);
    if (errs.length > 40) console.log(`  ... and ${errs.length - 40} more`);
  }
}

console.log('\n' + '='.repeat(60));
console.log(`Files with math issues: ${filesWith}/${files.length}`);
console.log(`Total issues: ${total}`);
if (strict && total > 0) {
  console.error('\n[audit-lesson-math] STRICT: math issues present');
  process.exit(1);
}
console.log('\n[audit-lesson-math] OK');
