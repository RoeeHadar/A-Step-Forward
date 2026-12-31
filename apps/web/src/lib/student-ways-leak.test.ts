/** The student must not find out how the site thinks they learn. */
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '..');
const files = (fs.readdirSync(SRC, { recursive: true }) as string[])
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
  .map((f) => ({ file: f, text: fs.readFileSync(path.join(SRC, f), 'utf8') }));
const importers = (module: string) =>
  files.filter((f) => new RegExp(`from '(@/lib|\\.)/${module}'`).test(f.text)).map((f) => f.file).sort();

// A new reader has to be added here on purpose. It must not be a page, component
// or route that a student can open, unless it only writes or asks "done or not".
it('is read only by the chat prompt, and by routes that send nothing back', () => {
  expect(importers('student-ways-load')).toEqual([
    'app/(app)/app/first-questions/page.tsx',
    'app/(app)/app/page.tsx',
    'app/api/chat/route.ts',
    'app/api/educator/students/[studentId]/way/route.ts',
    'app/api/first-questions/route.ts',
    'app/api/lessons/answer/route.ts',
    'app/educator/students/[studentId]/page.tsx',
    'lib/first-questions.ts',
  ]);
  const readers = files.filter((f) => /\bloadStudentWays\b/.test(f.text)).map((f) => f.file).sort();
  expect(readers).toEqual([
    'app/api/chat/route.ts',
    'app/educator/students/[studentId]/page.tsx',
    'lib/student-ways-load.ts',
  ]);
});

it('is drawn only on the page of the student’s real teacher', () => {
  expect(importers('teacher-ways-view')).toEqual([
    'app/educator/students/[studentId]/page.tsx',
    'components/educator-student-workspace.tsx',
    'components/teacher-ways.tsx',
  ]);
  // Only the types: a value would put the names of the ways in files anyone can open.
  for (const f of files.filter((x) => /^['"]use client['"]/.test(x.text)))
    expect(f.text).not.toMatch(/import (?!type)[^;]*from '@\/lib\/teacher-ways-view'/);
  const uses = (name: string) =>
    files.filter((f) => f.text.includes(`from '@/components/${name}'`)).map((f) => f.file);
  expect(uses('teacher-ways')).toEqual(['components/educator-student-workspace.tsx']);
  expect(uses('educator-student-workspace')).toEqual(['app/educator/students/[studentId]/page.tsx']);
});

it('keeps the answers and what each question stands for out of the browser', () => {
  expect(importers('first-questions')).toEqual(['app/api/first-questions/route.ts']);
  const inBrowser = files.filter((f) => /^['"]use client['"]/.test(f.text)).map((f) => f.file);
  for (const m of ['student-ways', 'student-ways-load', 'student-ways-prompt', 'first-questions'])
    expect(importers(m).filter((f) => inBrowser.includes(f))).toEqual([]);
});
