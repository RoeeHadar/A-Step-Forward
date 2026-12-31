/**
 * Classes and tasks through the real routes and queries, on an in-process
 * Postgres with the tables exactly as migration 0026 makes them. Replaced: the
 * database connection, who is signed in, and choosing a practice question.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://made-up';
  return {
    pg: null as unknown as PGlite,
    user: null as string | null,
    hasPractice: true,
  };
});
vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon:
    () =>
    async (strings: TemplateStringsArray, ...values: unknown[]) =>
      (
        await h.pg.query(
          strings.reduce((q, s, i) => `${q}$${i}${s}`),
          values,
        )
      ).rows,
}));
vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: h.user }),
}));
vi.mock('@/lib/practice-queue', () => ({
  topicHasPractice: async () => h.hasPractice,
  loadPracticeHome: async () => ({ needsCheck: false, offers: null }),
  servePracticeItem: async (_: string, session: object) => session,
}));

import { POST as completeLesson } from '@/app/api/lessons/complete/route';
import { PUT as putClass, DELETE as removeClass } from '@/app/api/educator/classes/[classId]/route';
import { POST as postClass } from '@/app/api/educator/classes/route';
import { DELETE as removeTask, POST as postReply } from '@/app/api/educator/tasks/[taskId]/route';
import { POST as postTask } from '@/app/api/educator/tasks/route';
import { POST as postAnswer } from '@/app/api/learner/tasks/[taskId]/route';
import { POST as startPractice } from '@/app/api/practice/start/route';
import { classTopics } from './class-overview';
import { disconnectTeacherStudent, ensureSocialTables } from './social-db';
import { loadClassPictures, loadStudentPicture } from './student-picture-load';
import { ensureTestAttemptsTable } from './test-attempts';
import { listClasses, tasksOfStudent, tasksOfTeacher } from './teacher-tools';

const MIGRATION = path.resolve(
  __dirname,
  '../../../../infra/alembic/versions/0026_teacher_tools.py',
);
const upgradeSql = () =>
  [
    ...fs
      .readFileSync(MIGRATION, 'utf8')
      .split('def downgrade')[0]!
      .matchAll(/op\.execute\(\s*("""|")([\s\S]*?)\1\s*\)/g),
  ]
    .map((m) => m[2]!)
    .join(';\n');

const as = (user: string | null) => void (h.user = user);
const json = (body: unknown, method = 'POST') =>
  new Request('http://test', { method, body: JSON.stringify(body) });
const params = <K extends string>(key: K, value: string) => ({
  params: Promise.resolve({ [key]: value } as Record<K, string>),
});

const LINKED = ['noa', 'dan'];
let practiceId = '';
async function give(task: object, student_ids = LINKED) {
  as('teacher');
  const res = await postTask(json({ student_ids, ...task }));
  return {
    status: res.status,
    body: (await res.json()) as { id: string; students: number },
  };
}
const answers = (...right: Array<boolean | 'repair' | 'unchecked'>) =>
  JSON.stringify(
    right.map((r) => ({
      concept_id: 'logarithms',
      correct: r === true,
      ...(r === 'repair' ? { step: 'repair' } : {}),
      ...(r === 'unchecked' ? { ungraded: true } : {}),
    })),
  );
async function practise(student: string, task_id: string, log: string) {
  as(student);
  const res = await startPractice(json({ task_id }));
  const session = (await res.json()) as {
    session_id: string;
    goal_items: number;
  };
  await h.pg.query(
    `UPDATE practice_sessions SET attempt_log = $1::jsonb, attempted = 1 WHERE id = $2::uuid`,
    [log, session.session_id],
  );
  return { status: res.status, ...session };
}

beforeAll(async () => {
  h.pg = new PGlite();
  await h.pg.exec(`
    CREATE TABLE concept_mastery (learner_id text, concept_id text, score float, data_points int,
      last_activity timestamptz, created_at timestamptz, updated_at timestamptz,
      UNIQUE (learner_id, concept_id));
    CREATE TABLE learner_profiles (learner_id text PRIMARY KEY, points_group text, subjects text[],
      personality_profile jsonb, lessons_completed_count int, updated_at timestamptz);
  `);
  await ensureSocialTables();
  await ensureTestAttemptsTable();
  for (const [id, role] of [
    ['teacher', 'educator'],
    ['other-teacher', 'educator'],
    ['noa', 'learner'],
    ['dan', 'learner'],
    ['pending', 'learner'],
    ['stranger', 'learner'],
  ]) {
    await h.pg.query(
      `INSERT INTO app_users (clerk_user_id, role, username, real_name, profile_complete)
       VALUES ($1, $2, $1, $1, true)`,
      [id, role],
    );
  }
});

beforeEach(async () => {
  h.hasPractice = true;
  await h.pg.exec(`DROP TABLE IF EXISTS teacher_task_students, teacher_tasks,
    teacher_class_members, teacher_classes; ${upgradeSql()};
    DELETE FROM notifications; DELETE FROM teacher_student_links;
    INSERT INTO teacher_student_links (teacher_id, student_id, status, initiated_by) VALUES
      ('teacher', 'noa', 'accepted', 'teacher'), ('teacher', 'dan', 'accepted', 'teacher'),
      ('teacher', 'pending', 'pending', 'teacher'),
      ('other-teacher', 'stranger', 'accepted', 'other-teacher');`);
});

describe('classes', () => {
  it('holds only students who accepted this teacher, and can be changed', async () => {
    as('teacher');
    const res = await postClass(
      json({ name: 'A', student_ids: ['noa', 'dan', 'pending', 'stranger'] }),
    );
    const { id } = (await res.json()) as { id: string };
    expect((await listClasses('teacher'))[0]!.studentIds.sort()).toEqual(['dan', 'noa']);

    await putClass(json({ name: 'B', student_ids: ['dan'] }, 'PUT'), params('classId', id));
    expect(await listClasses('teacher')).toEqual([{ id, name: 'B', studentIds: ['dan'] }]);
  });

  it('is out of reach for another teacher and for a student', async () => {
    as('teacher');
    const { id } = (await (await postClass(json({ name: 'A', student_ids: ['noa'] }))).json()) as {
      id: string;
    };
    as('other-teacher');
    const change = json({ name: 'mine', student_ids: ['stranger'] }, 'PUT');
    expect((await putClass(change, params('classId', id))).status).toBe(404);
    expect((await removeClass(json({}), params('classId', id))).status).toBe(404);
    expect(await listClasses('teacher')).toEqual([{ id, name: 'A', studentIds: ['noa'] }]);
    as('noa');
    expect((await postClass(json({ name: 'A', student_ids: [] }))).status).toBe(403);
  });
});

describe('giving a task', () => {
  it('reaches and notifies only connected students', async () => {
    const { body } = await give({ kind: 'own', title: 'page 12' }, ['noa', 'pending', 'stranger']);
    expect(body.students).toBe(1);
    expect((await tasksOfStudent('noa')).map((t) => t.title)).toEqual(['page 12']);
    expect(await tasksOfStudent('stranger')).toEqual([]);
    const { rows } = await h.pg.query('SELECT user_id, href FROM notifications');
    expect(rows).toEqual([{ user_id: 'noa', href: `/app/tasks/${body.id}` }]);
  });

  it('is refused for strangers only, an unknown topic, or a topic without questions', async () => {
    expect((await give({ kind: 'own', title: 'x' }, ['stranger'])).status).toBe(403);
    expect((await give({ kind: 'lesson', concept_id: 'no-such-topic' })).status).toBe(400);
    h.hasPractice = false;
    expect((await give({ kind: 'practice', concept_id: 'logarithms', items: 6 })).status).toBe(409);
    expect(await tasksOfTeacher('teacher')).toEqual([]);
  });

  it("is given once when the form is sent twice, and never under another teacher's id", async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const twice = [
      await give({ kind: 'own', title: 'x', id }),
      await give({ kind: 'own', title: 'x', id }),
    ];
    expect(twice.map((r) => r.body)).toEqual([
      { id, students: 2 },
      { id, students: 2 },
    ]);
    expect(await tasksOfTeacher('teacher')).toHaveLength(2);
    expect((await h.pg.query('SELECT 1 FROM notifications')).rows).toHaveLength(2);
    as('other-teacher');
    const res = await postTask(json({ student_ids: ['stranger'], kind: 'own', title: 'y', id }));
    expect(res.status).toBe(403);
  });

  it('disappears for both when the student disconnects, and for all when taken back', async () => {
    const { body } = await give({ kind: 'own', title: 'x' });
    await disconnectTeacherStudent({
      actorId: 'noa',
      teacherId: 'teacher',
      studentId: 'noa',
    });
    expect(await tasksOfStudent('noa')).toEqual([]);
    expect((await tasksOfTeacher('teacher')).map((t) => t.studentId)).toEqual(['dan']);
    as('other-teacher');
    expect((await removeTask(json({}), params('taskId', body.id))).status).toBe(404);
    as('teacher');
    expect((await removeTask(json({}), params('taskId', body.id))).status).toBe(200);
    expect(await tasksOfStudent('dan')).toEqual([]);
  });
});

describe('practice as a task', () => {
  beforeEach(async () => {
    practiceId = (await give({ kind: 'practice', concept_id: 'logarithms', items: 6 })).body.id;
  });
  const of = async (student: string) => (await tasksOfStudent(student, practiceId))[0]!.progress;

  it('goes on where the student stopped and counts all sittings', async () => {
    const first = await practise('noa', practiceId, answers(true, false, 'repair'));
    expect(first.goal_items).toBe(6);
    expect(await of('noa')).toMatchObject({
      state: 'started',
      answered: 2,
      checked: 3,
      right: 1,
    });

    const second = await practise('noa', practiceId, answers(true, true, 'unchecked', true));
    expect(second.goal_items).toBe(4);
    expect(await of('noa')).toMatchObject({
      state: 'done',
      answered: 6,
      checked: 6,
      right: 4,
    });
    expect(await of('dan')).toMatchObject({ state: 'new', answered: 0 });
  });

  it('asks only for the one question that is left', async () => {
    await practise('noa', practiceId, answers(true, true, true, false, true));
    expect((await practise('noa', practiceId, answers(true))).goal_items).toBe(1);
    expect((await of('noa')).state).toBe('done');
  });

  it('cannot be started by someone it was not given to', async () => {
    as('stranger');
    expect((await startPractice(json({ task_id: practiceId }))).status).toBe(404);
  });
});

it("finishes a lesson task when that lesson is marked as read, also the level's own lesson", async () => {
  const { body } = await give({
    kind: 'lesson',
    concept_id: 'limits_at_infinity',
  });
  const state = async (s: string) => (await tasksOfStudent(s, body.id))[0]!.progress.state;
  as('noa');
  await completeLesson(json({ concept_id: 'logarithms' }));
  expect(await state('noa')).toBe('new');
  await completeLesson(json({ concept_id: 'limits_at_infinity__5pt' }));
  expect(await state('noa')).toBe('done');
  expect(await state('dan')).toBe('new');
});

it("finishes the task on limits with the catalogue's own lesson of it", async () => {
  await give({ kind: 'lesson', concept_id: 'limits' });
  as('noa');
  await completeLesson(json({ concept_id: 'limits_5pt' }));
  expect((await tasksOfStudent('noa'))[0]!.progress.state).toBe('done');
});

it('passes an own-words answer to the teacher and the reply back, then locks the answer', async () => {
  const { body } = await give({ kind: 'own', title: 'page 12' });
  const send = (text: string) => postAnswer(json({ text }), params('taskId', body.id));
  const reply = (student_id: string, seen = 'x=4') =>
    postReply(json({ student_id, text: 'nice', answer: seen }), params('taskId', body.id));
  as('stranger');
  expect((await send('hi')).status).toBe(404);
  as('teacher');
  expect((await reply('noa')).status).toBe(404); // Nothing was sent yet.
  as('noa');
  await send('x=3');
  await send('x=4');
  expect(
    (await tasksOfTeacher('teacher', body.id)).find((t) => t.studentId === 'noa'),
  ).toMatchObject({ answer: 'x=4', progress: { state: 'sent' } });
  as('other-teacher');
  expect((await reply('noa')).status).toBe(404);
  as('teacher');
  expect((await reply('noa', 'x=3')).status).toBe(404); // Corrected since the teacher read it.
  expect((await reply('noa')).status).toBe(200);
  as('noa');
  expect((await send('x=5')).status).toBe(404);
  expect((await tasksOfStudent('noa'))[0]).toMatchObject({
    answer: 'x=4',
    reply: 'nice',
    progress: { state: 'answered' },
  });
});

it('reads as empty, not as an error, before the migration has run', async () => {
  await h.pg.exec(
    'DROP TABLE teacher_task_students, teacher_tasks, teacher_class_members, teacher_classes',
  );
  expect(await listClasses('teacher')).toEqual([]);
  expect(await tasksOfTeacher('teacher')).toEqual([]);
  expect(await tasksOfStudent('noa')).toEqual([]);
});

it('shows the class what each student sees about themselves', async () => {
  await h.pg.exec(`
    DELETE FROM practice_sessions; DELETE FROM concept_mastery;
    INSERT INTO learner_profiles (learner_id, points_group, subjects, personality_profile)
    SELECT id, '5pt', '{math}', '{"goal_key":"bagrut_math_5"}' FROM unnest('{noa,dan}'::text[]) id;
    INSERT INTO test_attempts (learner_id, questions, item_scores, grading_status) VALUES
      ('dan', '[{"id":"a","topic":"logarithms"}]', '{"a":1}', 'complete'),
      ('dan', '[{"id":"b","topic":"sequences_geometric"}]', '{"b":0}', 'needs_human');
  `);
  await h.pg.query(
    `INSERT INTO practice_sessions (user_id, attempted, attempt_log) VALUES ('noa', 3, $1::jsonb)`,
    [answers(false, false, true)],
  );
  const pictures = await loadClassPictures(['noa', 'dan']);
  for (const id of LINKED) {
    expect(pictures.get(id)!.picture.concepts).toEqual(
      (await loadStudentPicture(id, { plan: null })).concepts,
    );
  }
  // A test that waits for its check, or an answer to a task, is activity too.
  const today = (iso: string | null) => Date.now() - Date.parse(iso ?? '') < 60_000;
  await h.pg.exec(`UPDATE practice_sessions SET created_at = NOW() - INTERVAL '9 days';
    UPDATE test_attempts SET created_at = NOW() - INTERVAL '9 days' WHERE grading_status = 'complete'`);
  const { body } = await give({ kind: 'own', title: 'x' }, ['noa']);
  expect(today((await loadClassPictures(['noa'])).get('noa')!.lastActive)).toBe(false);
  as('noa');
  await postAnswer(json({ text: 'x=1' }), params('taskId', body.id));
  const after = await loadClassPictures(LINKED);
  expect(LINKED.map((s) => today(after.get(s)!.lastActive))).toEqual([true, true]);
  const topics = classTopics(new Map([...pictures].map(([id, p]) => [id, p.picture])));
  // One answer is too few to call Dan strong, and a sealed result stays sealed.
  expect(topics).toMatchObject([
    {
      conceptId: 'logarithms',
      cells: { noa: 'weak', dan: 'few' },
      weak: ['noa'],
    },
  ]);
});
