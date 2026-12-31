/**
 * The two student-facing routes on an in-process Postgres. Replaced: the
 * database connection and who is signed in.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://made-up';
  return { pg: null as unknown as PGlite, user: 'noa' as string | null };
});
vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon:
    () =>
    async (strings: TemplateStringsArray, ...values: unknown[]) =>
      (await h.pg.query(strings.reduce((q, s, i) => `${q}$${i}${s}`), values)).rows,
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: h.user }) }));

import { POST as firstQuestions } from '@/app/api/first-questions/route';
import { POST as lessonAnswer } from '@/app/api/lessons/answer/route';
import { AREA_WAYS, eventsFrom, explanationsFor, type Given } from './first-questions';
import * as shown from './first-questions-text';
import { lessonIndexEntries } from './lesson-index';
import { WAY_NAMES, WAYS } from './student-ways';
import { firstQuestionsDone, loadStudentWays } from './student-ways-load';

const upgradeSql = fs
  .readFileSync(
    path.resolve(__dirname, '../../../../infra/alembic/versions/0027_way_events.py'),
    'utf8',
  )
  .match(/op\.execute\(\s*"""([\s\S]*?)"""/)![1]!;
const post = async (route: (r: Request) => Promise<Response>, body: unknown) => {
  const res = await route(new Request('http://t', { method: 'POST', body: JSON.stringify(body) }));
  return { status: res.status, text: await res.text() };
};
const saved = async () => (await h.pg.query('SELECT * FROM learner_way_events')).rows;

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(upgradeSql);
});
beforeEach(async () => {
  h.user = 'noa';
  h.pg = db;
  await db.exec('TRUNCATE learner_way_events');
});

const good = {
  strong: 1,
  weak: 3,
  ideas: ['198', '25'] as Given[],
  clearer: 'first' as const,
  solve: [1, '12', 1, null, 2] as Given[],
};

describe('the first questions', () => {
  it('compares two different ways, and never uses the one that is hard for them', () => {
    const all = [null, 0, 1, 2, 3, 4];
    for (const strong of all)
      for (const weak of all) {
        const ways = eventsFrom({ ...good, strong, weak })
          .filter((e) => e.kind === 'understand')
          .map((e) => e.way);
        expect(new Set(ways).size).toBe(2);
        if (strong !== null) expect(ways[0]).toBe(AREA_WAYS[strong]);
        if (weak !== null && weak !== strong) expect(ways).not.toContain(AREA_WAYS[weak]);
      }
  });

  it('saves a first guess from what they said and did', async () => {
    expect(await firstQuestionsDone('noa')).toBe(false);
    expect(await post(firstQuestions, good)).toEqual({ status: 200, text: '{"ok":true}' });
    expect(await firstQuestionsDone('noa')).toBe(true);
    const ways = (await loadStudentWays(['noa'])).get('noa')!;
    expect(ways.understand).toMatchObject({
      sure: 'guess',
      main: 'drawing',
      byWay: { drawing: { answers: 1, right: 1 }, life: { answers: 1, right: 0 } },
    });
    expect(ways.solve.byWay).toMatchObject({
      graph: { right: 1 },
      drawing: { right: 1 },
      life: { right: 0 },
      numbers: { right: 0 },
      words: { right: 1 },
    });
  });

  it('tells the student nothing about types', async () => {
    const texts = [JSON.stringify(shown)];
    for (const strong of [0, 1, 2, 3, 4])
      texts.push((await post(firstQuestions, { strong, weak: null })).text);
    for (const text of texts) {
      for (const way of WAYS) {
        expect(text).not.toMatch(new RegExp(`${WAY_NAMES[way].he}(?![א-ת])`));
        expect(text.toLowerCase()).not.toContain(WAY_NAMES[way].en.toLowerCase());
      }
      expect(text).not.toMatch(/"(way|kind|accept|correct|conceptId)"/);
    }
  });

  it('has every explanation in both languages, and a picture where one is needed', () => {
    for (const strong of [0, 1, 2, 3, 4]) {
      const both = explanationsFor({ strong, weak: null });
      for (const e of both) {
        expect(e.body_he).toMatch(/[א-ת]/);
        expect(e.body_en).not.toMatch(/[א-ת]/);
      }
      expect(Boolean(both[0].picture)).toBe(strong < 2);
    }
  });

  it.each([
    ['an area that does not exist', { ...good, strong: 5 }],
    ['a missing answer', { ...good, solve: [1] }],
    ['an unknown choice', { ...good, clearer: 'graph' }],
    ['a long text', { ...good, ideas: ['x'.repeat(61), null] }],
  ])('saves nothing for %s', async (_, body) => {
    expect((await post(firstQuestions, body)).status).toBe(400);
    expect(await saved()).toEqual([]);
  });

  it('needs a signed-in student', async () => {
    h.user = null;
    expect((await post(firstQuestions, good)).status).toBe(401);
    expect((await post(lessonAnswer, {})).status).toBe(401);
  });

  it('says when it was not saved, and is not offered before the table exists', async () => {
    h.pg = new PGlite();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect((await post(firstQuestions, good)).status).toBe(503);
    expect(await firstQuestionsDone('noa')).toBe(true);
  });
});

describe('an answer in a lesson', () => {
  const answer = { lesson_id: 'definite_integrals__5pt', screen: 2, view: 'graph', right: true };

  it('counts for the way the student picked', async () => {
    expect(await post(lessonAnswer, answer)).toEqual({ status: 200, text: '{"ok":true}' });
    const { evidence } = (await loadStudentWays(['noa'])).get('noa')!;
    expect(evidence).toMatchObject([
      { about: 'understand', way: 'graph', right: true, source: 'lesson', conceptId: answer.lesson_id },
    ]);
  });

  it('is accepted from every lesson that has views', () => {
    const dir = path.resolve(__dirname, '../../../../scripts/seed_data/lessons');
    const known = new Set(lessonIndexEntries().map((l) => l.id));
    const withViews = fs
      .readdirSync(dir)
      .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
      .filter((text) => text.includes('"views"'))
      .map((text) => (JSON.parse(text) as { concept_id: string }).concept_id);
    expect(withViews.length).toBeGreaterThan(15);
    expect(withViews.filter((id) => !known.has(id))).toEqual([]);
  });

  it.each([
    ['lesson', { lesson_id: 'nope' }],
    ['view', { view: 'smell' }],
    ['screen', { screen: 1.5 }],
    ['result', { right: 'yes' }],
  ])('is refused with an unknown %s', async (_, over) => {
    expect((await post(lessonAnswer, { ...answer, ...over })).status).toBe(400);
    expect(await saved()).toEqual([]);
  });
});
