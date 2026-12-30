/**
 * Social identity + connections + notifications (Teacher / Friends platform).
 *
 * Same Neon DB as the rest of the free-tier app. Tables are created lazily
 * (house style) and also tracked in Alembic 0021.
 */
import 'server-only';
import { neon, neonConfig } from '@neondatabase/serverless';
import { logger } from '@/lib/logger';
import type { AppRole } from '@/lib/auth';
import { ensureTestAttemptsTable } from '@/lib/test-attempts';
import {
  normalizeUsername,
  validateRealName,
  validateUsername,
} from '@/lib/social-identity';
import {
  normalizeNotifPayload,
  payloadLinkId,
} from '@/lib/social-notif-payload';

export {
  normalizeUsername,
  suggestUsernameFromRealName,
  validateRealName,
  validateUsername,
} from '@/lib/social-identity';

export {
  normalizeNotifPayload,
  payloadFriendshipId,
  payloadLinkId,
} from '@/lib/social-notif-payload';

neonConfig.fetchConnectionCache = true;

const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '';
const sql = url ? neon(url) : null;

export type SocialRole = 'learner' | 'educator';

export interface AppUser {
  clerk_user_id: string;
  role: SocialRole;
  username: string;
  real_name: string;
  nickname: string | null;
  about_me: string | null;
  profile_complete: boolean;
  created_at: string;
  updated_at: string;
}

export interface NotificationRow {
  id: string;
  user_id: string;
  kind: string;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  href: string | null;
  read_at: string | null;
  created_at: string;
}

export type ConnectionStatus = 'pending' | 'accepted' | 'declined' | 'revoked';

export interface TeacherStudentLink {
  id: string;
  teacher_id: string;
  student_id: string;
  status: ConnectionStatus;
  initiated_by: string;
  message: string | null;
  created_at: string;
  updated_at: string;
  responded_at: string | null;
}

let ensured = false;

export async function ensureSocialTables(): Promise<boolean> {
  if (!sql) return false;
  if (ensured) return true;
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS app_users (
        clerk_user_id   TEXT PRIMARY KEY,
        role            TEXT NOT NULL CHECK (role IN ('learner', 'educator')),
        username        TEXT NOT NULL,
        real_name       TEXT NOT NULL,
        nickname        TEXT,
        about_me        TEXT,
        profile_complete BOOLEAN NOT NULL DEFAULT FALSE,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS ux_app_users_username_lower ON app_users (lower(username))`;
    await sql`CREATE INDEX IF NOT EXISTS ix_app_users_real_name ON app_users (lower(real_name))`;
    await sql`CREATE INDEX IF NOT EXISTS ix_app_users_role ON app_users (role)`;

    await sql`
      CREATE TABLE IF NOT EXISTS notifications (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     TEXT NOT NULL,
        kind        TEXT NOT NULL,
        title       TEXT NOT NULL,
        body        TEXT NOT NULL DEFAULT '',
        payload     JSONB NOT NULL DEFAULT '{}'::jsonb,
        href        TEXT,
        read_at     TIMESTAMPTZ,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS ix_notifications_user ON notifications (user_id, created_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS ix_notifications_unread ON notifications (user_id) WHERE read_at IS NULL`;

    await sql`
      CREATE TABLE IF NOT EXISTS teacher_student_links (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        teacher_id    TEXT NOT NULL REFERENCES app_users(clerk_user_id),
        student_id    TEXT NOT NULL REFERENCES app_users(clerk_user_id),
        status        TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'accepted', 'declined', 'revoked')),
        initiated_by  TEXT NOT NULL,
        message       TEXT,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        responded_at  TIMESTAMPTZ
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS ix_ts_links_teacher ON teacher_student_links (teacher_id, status)`;
    await sql`CREATE INDEX IF NOT EXISTS ix_ts_links_student ON teacher_student_links (student_id, status)`;
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS ux_ts_one_active_teacher
      ON teacher_student_links (student_id)
      WHERE status IN ('pending', 'accepted')
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS friendships (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        requester_id  TEXT NOT NULL REFERENCES app_users(clerk_user_id),
        addressee_id  TEXT NOT NULL REFERENCES app_users(clerk_user_id),
        status        TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'accepted', 'declined', 'revoked')),
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        responded_at  TIMESTAMPTZ,
        CHECK (requester_id <> addressee_id)
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS ix_friendships_requester ON friendships (requester_id, status)`;
    await sql`CREATE INDEX IF NOT EXISTS ix_friendships_addressee ON friendships (addressee_id, status)`;

    await sql`
      CREATE TABLE IF NOT EXISTS teacher_notes (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        teacher_id    TEXT NOT NULL,
        student_id    TEXT NOT NULL,
        kind          TEXT NOT NULL DEFAULT 'note',
        content       TEXT NOT NULL,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS ix_teacher_notes_student ON teacher_notes (student_id, created_at DESC)`;

    await sql`
      CREATE TABLE IF NOT EXISTS teacher_audit_log (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        teacher_id    TEXT NOT NULL,
        student_id    TEXT NOT NULL,
        action        TEXT NOT NULL,
        reason        TEXT,
        payload       JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS ix_teacher_audit_student ON teacher_audit_log (student_id, created_at DESC)`;

    ensured = true;
    return true;
  } catch (err) {
    logger.error('[social-db] ensureSocialTables failed', { err: String(err) });
    return false;
  }
}

function requireSql() {
  if (!sql) throw new Error('DATABASE_URL is not configured');
  return sql;
}

export async function getAppUser(clerkUserId: string): Promise<AppUser | null> {
  if (!sql) return null;
  await ensureSocialTables();
  const rows = (await sql`
    SELECT clerk_user_id, role, username, real_name, nickname, about_me,
           profile_complete, created_at::text, updated_at::text
    FROM app_users WHERE clerk_user_id = ${clerkUserId} LIMIT 1
  `) as AppUser[];
  return rows[0] ?? null;
}

export async function getAppUserByUsername(username: string): Promise<AppUser | null> {
  if (!sql) return null;
  await ensureSocialTables();
  const rows = (await sql`
    SELECT clerk_user_id, role, username, real_name, nickname, about_me,
           profile_complete, created_at::text, updated_at::text
    FROM app_users WHERE lower(username) = lower(${username.trim()}) LIMIT 1
  `) as AppUser[];
  return rows[0] ?? null;
}

export async function upsertAppUser(input: {
  clerkUserId: string;
  role: SocialRole;
  username: string;
  realName: string;
  nickname?: string | null;
  aboutMe?: string | null;
  profileComplete?: boolean;
}): Promise<AppUser> {
  const s = requireSql();
  await ensureSocialTables();
  const err = validateUsername(input.username);
  if (err) throw new Error(err);
  const username = normalizeUsername(input.username);
  const realName = input.realName.trim().replace(/\s+/g, ' ');
  const realErr = validateRealName(realName);
  if (realErr) throw new Error(realErr);

  const rows = (await s`
    INSERT INTO app_users (
      clerk_user_id, role, username, real_name, nickname, about_me, profile_complete, created_at, updated_at
    )
    VALUES (
      ${input.clerkUserId},
      ${input.role},
      ${username},
      ${realName},
      ${input.nickname?.trim() || null},
      ${input.aboutMe?.trim() || null},
      ${input.profileComplete ?? true},
      NOW(), NOW()
    )
    ON CONFLICT (clerk_user_id) DO UPDATE SET
      role = EXCLUDED.role,
      username = EXCLUDED.username,
      real_name = EXCLUDED.real_name,
      nickname = EXCLUDED.nickname,
      about_me = COALESCE(EXCLUDED.about_me, app_users.about_me),
      profile_complete = EXCLUDED.profile_complete,
      updated_at = NOW()
    RETURNING clerk_user_id, role, username, real_name, nickname, about_me,
              profile_complete, created_at::text, updated_at::text
  `) as AppUser[];
  return rows[0]!;
}

export async function updateTeacherAboutMe(teacherId: string, aboutMe: string): Promise<void> {
  const s = requireSql();
  await ensureSocialTables();
  await s`
    UPDATE app_users
    SET about_me = ${aboutMe.trim().slice(0, 2000)}, updated_at = NOW()
    WHERE clerk_user_id = ${teacherId} AND role = 'educator'
  `;
}

export async function searchLearnersForInvite(query: string, limit = 12): Promise<AppUser[]> {
  if (!sql) return [];
  await ensureSocialTables();
  const q = query.trim();
  if (q.length < 2) return [];
  const like = `%${q.toLowerCase()}%`;
  return (await sql`
    SELECT clerk_user_id, role, username, real_name, nickname, about_me,
           profile_complete, created_at::text, updated_at::text
    FROM app_users
    WHERE role = 'learner'
      AND profile_complete = TRUE
      AND (lower(username) LIKE ${like} OR lower(real_name) LIKE ${like})
    ORDER BY username ASC
    LIMIT ${limit}
  `) as AppUser[];
}

export async function searchLearnersForFriends(
  query: string,
  excludeUserId: string,
  limit = 12,
): Promise<AppUser[]> {
  if (!sql) return [];
  await ensureSocialTables();
  const q = query.trim();
  if (q.length < 2) return [];
  const like = `%${q.toLowerCase()}%`;
  return (await sql`
    SELECT clerk_user_id, role, username, real_name, nickname, about_me,
           profile_complete, created_at::text, updated_at::text
    FROM app_users
    WHERE role = 'learner'
      AND profile_complete = TRUE
      AND clerk_user_id <> ${excludeUserId}
      AND (lower(username) LIKE ${like} OR lower(real_name) LIKE ${like})
    ORDER BY username ASC
    LIMIT ${limit}
  `) as AppUser[];
}

export async function createNotification(input: {
  userId: string;
  kind: string;
  title: string;
  body?: string;
  payload?: Record<string, unknown>;
  href?: string | null;
}): Promise<string | null> {
  if (!sql) return null;
  await ensureSocialTables();
  try {
    const payloadJson = JSON.stringify(input.payload ?? {});
    const rows = (await sql`
      INSERT INTO notifications (user_id, kind, title, body, payload, href)
      VALUES (
        ${input.userId},
        ${input.kind},
        ${input.title},
        ${input.body ?? ''},
        ${payloadJson}::jsonb,
        ${input.href ?? null}
      )
      RETURNING id::text
    `) as Array<{ id: string }>;
    return rows[0]?.id ?? null;
  } catch (err) {
    logger.error('[social-db] createNotification failed', { err: String(err) });
    return null;
  }
}

export async function listNotifications(userId: string, limit = 40): Promise<NotificationRow[]> {
  if (!sql) return [];
  await ensureSocialTables();
  await purgeStaleTeacherInviteNotifications(userId);
  const rows = (await sql`
    SELECT id::text, user_id, kind, title, body, payload, href,
           read_at::text, created_at::text
    FROM notifications
    WHERE user_id = ${userId}
      AND kind NOT LIKE '%_ack'
    ORDER BY created_at DESC
    LIMIT ${limit}
  `) as Array<Omit<NotificationRow, 'payload'> & { payload: unknown }>;
  return rows.map((r) => ({
    ...r,
    payload: normalizeNotifPayload(r.payload),
  }));
}

export async function countUnreadNotifications(userId: string): Promise<number> {
  if (!sql) return 0;
  await ensureSocialTables();
  await purgeStaleTeacherInviteNotifications(userId);
  const rows = (await sql`
    SELECT COUNT(*)::int AS n FROM notifications
    WHERE user_id = ${userId}
      AND read_at IS NULL
      AND kind NOT LIKE '%_ack'
  `) as Array<{ n: number }>;
  return Number(rows[0]?.n ?? 0);
}

export async function markNotificationRead(userId: string, notificationId: string): Promise<boolean> {
  if (!sql) return false;
  await ensureSocialTables();
  // Guard against invalid UUID casts (bad client ids).
  if (!/^[0-9a-f-]{36}$/i.test(notificationId.trim())) return false;
  try {
    const rows = (await sql`
      UPDATE notifications SET read_at = NOW()
      WHERE id = ${notificationId}::uuid AND user_id = ${userId} AND read_at IS NULL
      RETURNING id
    `) as unknown[];
    return rows.length > 0;
  } catch (err) {
    logger.error('[social-db] markNotificationRead failed', { err: String(err) });
    return false;
  }
}

export async function markAllNotificationsRead(userId: string): Promise<number> {
  if (!sql) return 0;
  await ensureSocialTables();
  const rows = (await sql`
    UPDATE notifications SET read_at = NOW()
    WHERE user_id = ${userId} AND read_at IS NULL
    RETURNING id
  `) as unknown[];
  return rows.length;
}

export async function getAcceptedTeacherForStudent(studentId: string): Promise<AppUser | null> {
  if (!sql) return null;
  await ensureSocialTables();
  const rows = (await sql`
    SELECT u.clerk_user_id, u.role, u.username, u.real_name, u.nickname, u.about_me,
           u.profile_complete, u.created_at::text, u.updated_at::text
    FROM teacher_student_links l
    JOIN app_users u ON u.clerk_user_id = l.teacher_id
    WHERE l.student_id = ${studentId} AND l.status = 'accepted'
    LIMIT 1
  `) as AppUser[];
  return rows[0] ?? null;
}

export async function assertTeacherOfStudent(teacherId: string, studentId: string): Promise<boolean> {
  if (!sql) return false;
  await ensureSocialTables();
  const rows = (await sql`
    SELECT 1 FROM teacher_student_links
    WHERE teacher_id = ${teacherId}
      AND student_id = ${studentId}
      AND status = 'accepted'
    LIMIT 1
  `) as unknown[];
  return rows.length > 0;
}

export async function listTeacherStudents(
  teacherId: string,
): Promise<Array<AppUser & { linked_at: string }>> {
  if (!sql) return [];
  await ensureSocialTables();
  return (await sql`
    SELECT u.clerk_user_id, u.role, u.username, u.real_name, u.nickname, u.about_me,
           u.profile_complete, u.created_at::text, u.updated_at::text,
           l.updated_at::text AS linked_at
    FROM teacher_student_links l
    JOIN app_users u ON u.clerk_user_id = l.student_id
    WHERE l.teacher_id = ${teacherId} AND l.status = 'accepted'
    ORDER BY u.real_name ASC
  `) as Array<AppUser & { linked_at: string }>;
}

/** Accepted links for cron sweeps (weekly-gate-due, etc.). */
export async function listAcceptedTeacherStudentPairs(
  limit = 200,
): Promise<Array<{ teacher_id: string; student_id: string }>> {
  if (!sql) return [];
  await ensureSocialTables();
  return (await sql`
    SELECT teacher_id, student_id
    FROM teacher_student_links
    WHERE status = 'accepted'
    ORDER BY updated_at DESC
    LIMIT ${limit}
  `) as Array<{ teacher_id: string; student_id: string }>;
}

export async function countTeacherStudents(teacherId: string): Promise<number> {
  if (!sql) return 0;
  await ensureSocialTables();
  const rows = (await sql`
    SELECT COUNT(*)::int AS n FROM teacher_student_links
    WHERE teacher_id = ${teacherId} AND status = 'accepted'
  `) as Array<{ n: number }>;
  return Number(rows[0]?.n ?? 0);
}

export async function sendTeacherInvite(input: {
  teacherId: string;
  studentId: string;
  message?: string | null;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const s = requireSql();
  await ensureSocialTables();
  if (input.teacherId === input.studentId) {
    return { ok: false, error: 'Cannot invite yourself.' };
  }
  const teacher = await getAppUser(input.teacherId);
  const student = await getAppUser(input.studentId);
  if (!teacher || teacher.role !== 'educator') {
    return { ok: false, error: 'Only teachers can send invites.' };
  }
  if (!student || student.role !== 'learner') {
    return { ok: false, error: 'Invitee must be a student.' };
  }

  const blocking = (await s`
    SELECT status FROM teacher_student_links
    WHERE student_id = ${input.studentId}
      AND status IN ('pending', 'accepted')
    LIMIT 1
  `) as Array<{ status: string }>;
  if (blocking[0]?.status === 'accepted') {
    return { ok: false, error: 'Student already has a teacher.' };
  }
  if (blocking[0]?.status === 'pending') {
    return { ok: false, error: 'Student already has a pending invite.' };
  }

  try {
    const rows = (await s`
      INSERT INTO teacher_student_links (teacher_id, student_id, status, initiated_by, message)
      VALUES (${input.teacherId}, ${input.studentId}, 'pending', ${input.teacherId}, ${input.message?.trim() || null})
      RETURNING id::text
    `) as Array<{ id: string }>;
    const id = rows[0]?.id;
    if (!id) return { ok: false, error: 'Insert failed.' };

    await createNotification({
      userId: input.studentId,
      kind: 'teacher_invite',
      title: 'בקשת חיבור ממורה / Teacher connection request',
      body: `${teacher.real_name} (@${teacher.username}) רוצה להיות המורה שלך.`,
      payload: { link_id: id, teacher_id: input.teacherId },
      href: '/app/notifications',
    });
    return { ok: true, id };
  } catch (err) {
    logger.error('[social-db] sendTeacherInvite failed', { err: String(err) });
    return { ok: false, error: 'Could not send invite.' };
  }
}

export async function dismissTeacherInviteNotifications(input: {
  studentId: string;
  linkId?: string | null;
  teacherId?: string | null;
  notificationId?: string | null;
}): Promise<void> {
  if (!sql) return;
  await ensureSocialTables();
  try {
    if (input.notificationId) {
      await sql`
        DELETE FROM notifications
        WHERE user_id = ${input.studentId}
          AND id::text = ${input.notificationId}
      `;
    }
    // Only the actionable student invite kind — never teacher-side accepted/declined rows.
    if (input.linkId) {
      await sql`
        DELETE FROM notifications
        WHERE user_id = ${input.studentId}
          AND kind = 'teacher_invite'
          AND payload->>'link_id' = ${input.linkId}
      `;
    }
    if (input.teacherId) {
      await sql`
        DELETE FROM notifications
        WHERE user_id = ${input.studentId}
          AND kind = 'teacher_invite'
          AND payload->>'teacher_id' = ${input.teacherId}
      `;
    }
    if (!input.linkId && !input.teacherId && !input.notificationId) {
      await sql`
        DELETE FROM notifications
        WHERE user_id = ${input.studentId}
          AND kind = 'teacher_invite'
      `;
    }
  } catch (err) {
    logger.error('[social-db] dismissTeacherInviteNotifications failed', { err: String(err) });
  }
}

/** Drop stale invite rows whose link is no longer pending (self-heal inbox). */
export async function purgeStaleTeacherInviteNotifications(userId: string): Promise<void> {
  if (!sql) return;
  await ensureSocialTables();
  try {
    await sql`
      DELETE FROM notifications n
      WHERE n.user_id = ${userId}
        AND n.kind = 'teacher_invite'
        AND (
          NOT EXISTS (
            SELECT 1
            FROM teacher_student_links l
            WHERE l.student_id = ${userId}
              AND l.status = 'pending'
          )
          OR (
            COALESCE(n.payload->>'link_id', '') <> ''
            AND NOT EXISTS (
              SELECT 1
              FROM teacher_student_links l
              WHERE l.student_id = ${userId}
                AND l.status = 'pending'
                AND l.id::text = n.payload->>'link_id'
            )
          )
          OR (
            COALESCE(n.payload->>'link_id', '') = ''
            AND COALESCE(n.payload->>'teacher_id', '') <> ''
            AND NOT EXISTS (
              SELECT 1
              FROM teacher_student_links l
              WHERE l.student_id = ${userId}
                AND l.status = 'pending'
                AND l.teacher_id = n.payload->>'teacher_id'
            )
          )
        )
    `;
  } catch (err) {
    logger.error('[social-db] purgeStaleTeacherInviteNotifications failed', {
      err: String(err),
    });
  }
}

type TeacherInviteRespondOk = {
  ok: true;
  status: 'accepted' | 'declined' | 'already_accepted' | 'already_declined' | 'cleared';
};

export async function respondTeacherInvite(input: {
  studentId: string;
  linkId: string;
  accept: boolean;
  notificationId?: string | null;
}): Promise<TeacherInviteRespondOk | { ok: false; error: string; code: 'not_found' | 'internal' }> {
  const s = requireSql();
  await ensureSocialTables();

  let linkId = input.linkId.trim();
  let teacherIdHint: string | null = null;

  if (input.notificationId) {
    const notifRows = (await s`
      SELECT payload
      FROM notifications
      WHERE id::text = ${input.notificationId}
        AND user_id = ${input.studentId}
      LIMIT 1
    `) as Array<{ payload: unknown }>;
    const payload = normalizeNotifPayload(notifRows[0]?.payload);
    const fromPayload = payloadLinkId(payload);
    if (!linkId && fromPayload) linkId = fromPayload;
    if (typeof payload.teacher_id === 'string' && payload.teacher_id.trim()) {
      teacherIdHint = payload.teacher_id.trim();
    }
  }

  type LinkRow = { id: string; teacher_id: string; student_id: string; status: string };

  async function findPending(): Promise<LinkRow | null> {
    const pending = (await s`
      SELECT id::text, teacher_id, student_id, status
      FROM teacher_student_links
      WHERE student_id = ${input.studentId} AND status = 'pending'
      ORDER BY created_at DESC
      LIMIT 1
    `) as LinkRow[];
    return pending[0] ?? null;
  }

  let rows: LinkRow[] = linkId
    ? ((await s`
        SELECT id::text, teacher_id, student_id, status
        FROM teacher_student_links
        WHERE id::text = ${linkId} AND student_id = ${input.studentId}
        LIMIT 1
      `) as LinkRow[])
    : [];

  if (!rows[0] && teacherIdHint) {
    rows = (await s`
      SELECT id::text, teacher_id, student_id, status
      FROM teacher_student_links
      WHERE student_id = ${input.studentId}
        AND teacher_id = ${teacherIdHint}
      ORDER BY
        CASE status WHEN 'pending' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END,
        updated_at DESC
      LIMIT 1
    `) as LinkRow[];
  }

  if (!rows[0]) {
    const pending = await findPending();
    if (pending) rows = [pending];
  }

  let link = rows[0];
  if (!link) {
    // Stale notification with no DB row — clear inbox quietly.
    await dismissTeacherInviteNotifications({
      studentId: input.studentId,
      linkId: linkId || null,
      teacherId: teacherIdHint,
      notificationId: input.notificationId,
    });
    return { ok: true, status: 'cleared' };
  }

  // Stale link_id must not block a different live pending invite.
  if (link.status !== 'pending') {
    const pending = await findPending();
    if (pending && pending.id !== link.id) {
      link = pending;
    } else if (link.status === 'accepted' || link.status === 'declined') {
      await dismissTeacherInviteNotifications({
        studentId: input.studentId,
        linkId: link.id,
        teacherId: link.teacher_id,
        notificationId: input.notificationId,
      });
      return {
        ok: true,
        status: link.status === 'accepted' ? 'already_accepted' : 'already_declined',
      };
    } else {
      await dismissTeacherInviteNotifications({
        studentId: input.studentId,
        linkId: link.id,
        teacherId: link.teacher_id,
        notificationId: input.notificationId,
      });
      return { ok: true, status: 'cleared' };
    }
  }

  const next = input.accept ? 'accepted' : 'declined';
  let updated: LinkRow[];
  try {
    updated = (await s`
      UPDATE teacher_student_links
      SET status = ${next}, responded_at = NOW(), updated_at = NOW()
      WHERE id::text = ${link.id} AND status = 'pending'
      RETURNING id::text, teacher_id, student_id, status
    `) as LinkRow[];
  } catch (err) {
    logger.error('[social-db] respondTeacherInvite update failed', { err: String(err) });
    return { ok: false, error: 'Internal error.', code: 'internal' };
  }

  // Race: another request won — clear inbox using the actual DB status.
  if (!updated[0]) {
    const again = (await s`
      SELECT id::text, teacher_id, student_id, status
      FROM teacher_student_links
      WHERE id::text = ${link.id} AND student_id = ${input.studentId}
      LIMIT 1
    `) as LinkRow[];
    const actual = again[0];
    await dismissTeacherInviteNotifications({
      studentId: input.studentId,
      linkId: link.id,
      teacherId: link.teacher_id,
      notificationId: input.notificationId,
    });
    if (actual?.status === 'accepted') return { ok: true, status: 'already_accepted' };
    if (actual?.status === 'declined') return { ok: true, status: 'already_declined' };
    return { ok: true, status: 'cleared' };
  }

  await dismissTeacherInviteNotifications({
    studentId: input.studentId,
    linkId: link.id,
    teacherId: link.teacher_id,
    notificationId: input.notificationId,
  });

  const student = await getAppUser(input.studentId);
  await createNotification({
    userId: link.teacher_id,
    kind: input.accept ? 'teacher_invite_accepted' : 'teacher_invite_declined',
    title: input.accept ? 'התלמיד אישר חיבור' : 'התלמיד דחה חיבור',
    body: student
      ? `${student.real_name} (@${student.username}) ${input.accept ? 'אישר/ה' : 'דחה/תה'} את הבקשה.`
      : '',
    payload: { link_id: link.id, student_id: input.studentId },
    href: input.accept ? `/educator/students/${input.studentId}` : '/educator',
  });
  return { ok: true, status: next };
}

export async function disconnectTeacherStudent(input: {
  actorId: string;
  teacherId: string;
  studentId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const s = requireSql();
  await ensureSocialTables();
  if (input.actorId !== input.teacherId && input.actorId !== input.studentId) {
    return { ok: false, error: 'Forbidden.' };
  }
  const updated = (await s`
    UPDATE teacher_student_links
    SET status = 'revoked', updated_at = NOW(), responded_at = NOW()
    WHERE teacher_id = ${input.teacherId}
      AND student_id = ${input.studentId}
      AND status = 'accepted'
    RETURNING id::text
  `) as Array<{ id: string }>;
  if (!updated[0]) return { ok: false, error: 'No active link.' };

  const otherId = input.actorId === input.teacherId ? input.studentId : input.teacherId;
  const otherIsTeacher = otherId === input.teacherId;
  await createNotification({
    userId: otherId,
    kind: 'teacher_disconnected',
    title: 'החיבור למורה בוטל / Teacher link ended',
    body: 'החיבור בין מורה לתלמיד בוטל.',
    payload: { teacher_id: input.teacherId, student_id: input.studentId },
    href: otherIsTeacher ? '/educator' : '/app/notifications',
  });
  return { ok: true };
}

export async function sendFriendRequest(input: {
  requesterId: string;
  addresseeId: string;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const s = requireSql();
  await ensureSocialTables();
  if (input.requesterId === input.addresseeId) {
    return { ok: false, error: 'Cannot friend yourself.' };
  }
  const a = await getAppUser(input.requesterId);
  const b = await getAppUser(input.addresseeId);
  if (!a || !b || a.role !== 'learner' || b.role !== 'learner') {
    return { ok: false, error: 'Friends are for students only.' };
  }

  const existing = (await s`
    SELECT id::text, status FROM friendships
    WHERE (requester_id = ${input.requesterId} AND addressee_id = ${input.addresseeId})
       OR (requester_id = ${input.addresseeId} AND addressee_id = ${input.requesterId})
    LIMIT 1
  `) as Array<{ id: string; status: string }>;
  if (existing[0]?.status === 'accepted') {
    return { ok: false, error: 'Already friends.' };
  }
  if (existing[0]?.status === 'pending') {
    return { ok: false, error: 'Request already pending.' };
  }

  try {
    const rows = (await s`
      INSERT INTO friendships (requester_id, addressee_id, status)
      VALUES (${input.requesterId}, ${input.addresseeId}, 'pending')
      RETURNING id::text
    `) as Array<{ id: string }>;
    const id = rows[0]?.id;
    if (!id) return { ok: false, error: 'Insert failed.' };
    await createNotification({
      userId: input.addresseeId,
      kind: 'friend_request',
      title: 'בקשת חברות / Friend request',
      body: `${a.real_name} (@${a.username}) רוצה להיות חבר/ה.`,
      payload: { friendship_id: id, requester_id: input.requesterId },
      href: '/app/friends',
    });
    return { ok: true, id };
  } catch (err) {
    logger.error('[social-db] sendFriendRequest failed', { err: String(err) });
    return { ok: false, error: 'Could not send request.' };
  }
}

export async function respondFriendRequest(input: {
  userId: string;
  friendshipId: string;
  accept: boolean;
  notificationId?: string | null;
}): Promise<
  | { ok: true; status: 'accepted' | 'declined' | 'already_accepted' | 'already_declined' | 'cleared' }
  | { ok: false; error: string; code: 'not_found' | 'internal' }
> {
  const s = requireSql();
  await ensureSocialTables();
  const friendshipId = input.friendshipId.trim();

  const rows = (await s`
    SELECT id::text, requester_id, addressee_id, status
    FROM friendships WHERE id::text = ${friendshipId} LIMIT 1
  `) as Array<{ id: string; requester_id: string; addressee_id: string; status: string }>;
  const f = rows[0];

  async function dismissFriendRequestNotifs(fid: string) {
    try {
      if (input.notificationId) {
        await s`
          DELETE FROM notifications
          WHERE user_id = ${input.userId}
            AND id::text = ${input.notificationId}
        `;
      }
      await s`
        DELETE FROM notifications
        WHERE user_id = ${input.userId}
          AND kind = 'friend_request'
          AND payload->>'friendship_id' = ${fid}
      `;
    } catch (err) {
      logger.error('[social-db] dismissFriendRequestNotifs failed', { err: String(err) });
    }
  }

  if (!f || f.addressee_id !== input.userId) {
    await dismissFriendRequestNotifs(friendshipId);
    return { ok: true, status: 'cleared' };
  }

  if (f.status === 'accepted' || f.status === 'declined') {
    await dismissFriendRequestNotifs(f.id);
    return {
      ok: true,
      status: f.status === 'accepted' ? 'already_accepted' : 'already_declined',
    };
  }

  if (f.status !== 'pending') {
    await dismissFriendRequestNotifs(f.id);
    return { ok: true, status: 'cleared' };
  }

  const next = input.accept ? 'accepted' : 'declined';
  let updated: Array<{ id: string }>;
  try {
    updated = (await s`
      UPDATE friendships
      SET status = ${next}, responded_at = NOW(), updated_at = NOW()
      WHERE id::text = ${f.id} AND status = 'pending'
      RETURNING id::text
    `) as Array<{ id: string }>;
  } catch (err) {
    logger.error('[social-db] respondFriendRequest update failed', { err: String(err) });
    return { ok: false, error: 'Internal error.', code: 'internal' };
  }

  if (!updated[0]) {
    await dismissFriendRequestNotifs(f.id);
    return {
      ok: true,
      status: input.accept ? 'already_accepted' : 'already_declined',
    };
  }

  await dismissFriendRequestNotifs(f.id);

  const me = await getAppUser(input.userId);
  await createNotification({
    userId: f.requester_id,
    kind: input.accept ? 'friend_accepted' : 'friend_declined',
    title: input.accept ? 'בקשת החברות אושרה' : 'בקשת החברות נדחתה',
    body: me ? `${me.real_name} (@${me.username})` : '',
    payload: { friendship_id: f.id },
    href: '/app/friends',
  });
  return { ok: true, status: next };
}

export async function listFriends(userId: string): Promise<AppUser[]> {
  if (!sql) return [];
  await ensureSocialTables();
  return (await sql`
    SELECT u.clerk_user_id, u.role, u.username, u.real_name, u.nickname, u.about_me,
           u.profile_complete, u.created_at::text, u.updated_at::text
    FROM friendships f
    JOIN app_users u ON u.clerk_user_id = CASE
      WHEN f.requester_id = ${userId} THEN f.addressee_id
      ELSE f.requester_id
    END
    WHERE f.status = 'accepted'
      AND (f.requester_id = ${userId} OR f.addressee_id = ${userId})
    ORDER BY u.real_name ASC
  `) as AppUser[];
}

export async function listPendingFriendRequests(
  userId: string,
): Promise<Array<{ id: string; from: AppUser }>> {
  if (!sql) return [];
  await ensureSocialTables();
  const rows = (await sql`
    SELECT f.id::text AS friendship_id,
           u.clerk_user_id, u.role, u.username, u.real_name, u.nickname, u.about_me,
           u.profile_complete, u.created_at::text, u.updated_at::text
    FROM friendships f
    JOIN app_users u ON u.clerk_user_id = f.requester_id
    WHERE f.addressee_id = ${userId} AND f.status = 'pending'
    ORDER BY f.created_at DESC
  `) as Array<AppUser & { friendship_id: string }>;
  return rows.map((r) => ({
    id: r.friendship_id,
    from: {
      clerk_user_id: r.clerk_user_id,
      role: r.role,
      username: r.username,
      real_name: r.real_name,
      nickname: r.nickname,
      about_me: r.about_me,
      profile_complete: r.profile_complete,
      created_at: r.created_at,
      updated_at: r.updated_at,
    },
  }));
}

export async function areFriends(a: string, b: string): Promise<boolean> {
  if (!sql) return false;
  await ensureSocialTables();
  const rows = (await sql`
    SELECT 1 FROM friendships
    WHERE status = 'accepted'
      AND (
        (requester_id = ${a} AND addressee_id = ${b})
        OR (requester_id = ${b} AND addressee_id = ${a})
      )
    LIMIT 1
  `) as unknown[];
  return rows.length > 0;
}

export async function addTeacherNote(input: {
  teacherId: string;
  studentId: string;
  content: string;
  kind?: 'note' | 'concern';
}): Promise<string | null> {
  if (!sql) return null;
  await ensureSocialTables();
  const ok = await assertTeacherOfStudent(input.teacherId, input.studentId);
  if (!ok) return null;
  const kind = input.kind ?? 'note';
  const rows = (await sql`
    INSERT INTO teacher_notes (teacher_id, student_id, kind, content)
    VALUES (${input.teacherId}, ${input.studentId}, ${kind}, ${input.content.trim().slice(0, 4000)})
    RETURNING id::text
  `) as Array<{ id: string }>;
  await createNotification({
    userId: input.studentId,
    kind: kind === 'concern' ? 'teacher_concern' : 'teacher_note',
    title: kind === 'concern' ? 'המורה סימן משהו לבדיקה' : 'הודעה מהמורה',
    body: input.content.trim().slice(0, 200),
    payload: { teacher_id: input.teacherId, note_id: rows[0]?.id },
    href: '/app/notifications',
  });
  return rows[0]?.id ?? null;
}

export async function listTeacherNotes(
  studentId: string,
  limit = 30,
): Promise<Array<{ id: string; teacher_id: string; kind: string; content: string; created_at: string }>> {
  if (!sql) return [];
  await ensureSocialTables();
  return (await sql`
    SELECT id::text, teacher_id, kind, content, created_at::text
    FROM teacher_notes
    WHERE student_id = ${studentId}
    ORDER BY created_at DESC
    LIMIT ${limit}
  `) as Array<{ id: string; teacher_id: string; kind: string; content: string; created_at: string }>;
}

export async function writeTeacherAudit(input: {
  teacherId: string;
  studentId: string;
  action: string;
  reason?: string | null;
  payload?: Record<string, unknown>;
}): Promise<void> {
  if (!sql) return;
  await ensureSocialTables();
  await sql`
    INSERT INTO teacher_audit_log (teacher_id, student_id, action, reason, payload)
    VALUES (
      ${input.teacherId},
      ${input.studentId},
      ${input.action},
      ${input.reason ?? null},
      ${JSON.stringify(input.payload ?? {})}::jsonb
    )
  `;
}

export function toSocialRole(role: AppRole | string | undefined): SocialRole {
  return role === 'educator' ? 'educator' : 'learner';
}

export type EducatorAttentionItem = {
  id: string;
  type: 'needs_human' | 'concern' | 'overdue_gate';
  student_id: string;
  student_name: string;
  username: string;
  created_at: string;
  href: string;
  label: string;
  preview?: string;
};

/** Queue for /educator home: needs_human attempts, concern notes, overdue gates. */
export async function listEducatorNeedsAttention(
  teacherId: string,
  limit = 40,
): Promise<EducatorAttentionItem[]> {
  if (!sql) return [];
  await ensureSocialTables();
  const items: EducatorAttentionItem[] = [];

  try {
    const attemptRows = (await sql`
      SELECT ta.id::text AS id, ta.learner_id AS student_id, ta.kind,
             ta.created_at::text AS created_at,
             u.real_name AS student_name, u.username
      FROM test_attempts ta
      JOIN teacher_student_links l
        ON l.student_id = ta.learner_id AND l.status = 'accepted'
      JOIN app_users u ON u.clerk_user_id = ta.learner_id
      WHERE l.teacher_id = ${teacherId}
        AND COALESCE(ta.grading_status, 'complete') = 'needs_human'
      ORDER BY ta.created_at DESC
      LIMIT ${limit}
    `) as Array<{
      id: string;
      student_id: string;
      kind: string;
      created_at: string;
      student_name: string;
      username: string;
    }>;
    for (const row of attemptRows) {
      items.push({
        id: `attempt:${row.id}`,
        type: 'needs_human',
        student_id: row.student_id,
        student_name: row.student_name,
        username: row.username,
        created_at: row.created_at,
        href: `/educator/students/${row.student_id}?tab=tests&attempt=${row.id}`,
        label: row.kind,
        preview: undefined,
      });
    }
  } catch {
    /* test_attempts may be missing before migration */
  }

  try {
    const concernRows = (await sql`
      SELECT n.id::text AS id, n.student_id, n.content,
             n.created_at::text AS created_at,
             u.real_name AS student_name, u.username
      FROM teacher_notes n
      JOIN teacher_student_links l
        ON l.student_id = n.student_id
       AND l.teacher_id = n.teacher_id
       AND l.status = 'accepted'
      JOIN app_users u ON u.clerk_user_id = n.student_id
      WHERE n.teacher_id = ${teacherId}
        AND n.kind = 'concern'
      ORDER BY n.created_at DESC
      LIMIT ${Math.min(20, limit)}
    `) as Array<{
      id: string;
      student_id: string;
      content: string;
      created_at: string;
      student_name: string;
      username: string;
    }>;
    for (const row of concernRows) {
      items.push({
        id: `concern:${row.id}`,
        type: 'concern',
        student_id: row.student_id,
        student_name: row.student_name,
        username: row.username,
        created_at: row.created_at,
        href: `/educator/students/${row.student_id}?tab=memory`,
        label: 'concern',
        preview: row.content.slice(0, 160),
      });
    }
  } catch {
    /* ignore */
  }

  try {
    const gateRows = (await sql`
      SELECT pw.id::text AS id, pw.week_number, pw.quiz_due_at::text AS created_at,
             lp.learner_id AS student_id,
             u.real_name AS student_name, u.username
      FROM plan_weeks pw
      JOIN learning_plans lp ON lp.id = pw.plan_id
      JOIN teacher_student_links l
        ON l.student_id = lp.learner_id AND l.status = 'accepted'
      JOIN app_users u ON u.clerk_user_id = lp.learner_id
      WHERE l.teacher_id = ${teacherId}
        AND pw.status = 'active'
        AND pw.quiz_due_at IS NOT NULL
        AND pw.quiz_due_at < NOW()
      ORDER BY pw.quiz_due_at ASC
      LIMIT ${Math.min(20, limit)}
    `) as Array<{
      id: string;
      week_number: number;
      created_at: string;
      student_id: string;
      student_name: string;
      username: string;
    }>;
    for (const row of gateRows) {
      items.push({
        id: `gate:${row.id}`,
        type: 'overdue_gate',
        student_id: row.student_id,
        student_name: row.student_name,
        username: row.username,
        created_at: row.created_at,
        href: `/educator/students/${row.student_id}?tab=overview`,
        label: `week ${row.week_number}`,
        preview: undefined,
      });
    }
  } catch {
    /* ignore */
  }

  items.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  return items.slice(0, limit);
}

/**
 * Remind learners WITHOUT an accepted teacher that their weekly test is due.
 * In-app notification only. One statement, so the daily sweep stays cheap.
 *
 * At most one reminder per learner in any 7 days, and none while the last
 * reminder for the same week is still unread, so an absent learner does not
 * come back to a pile of them. Skipped when the test was passed or is waiting
 * for a grade, and when the plan's end date has passed.
 *
 * Returns how many reminders were created. Throws when the database fails.
 */
export async function remindLearnersWithoutTeacher(
  opts: { learnerId?: string; limit?: number } = {},
): Promise<number> {
  if (!sql) return 0;
  if (!(await ensureSocialTables()) || !(await ensureTestAttemptsTable())) {
    throw new Error('reminder tables unavailable');
  }
  const learnerId = opts.learnerId ?? null;
  const rows = (await sql`
    INSERT INTO notifications (user_id, kind, title, body, payload, href)
    SELECT lp.learner_id,
           'weekly_gate_due',
           'הגיע הזמן למבחן השבועי / Time for your weekly test',
           'המבחן של שבוע ' || pw.week_number || ' מחכה לך. / Your week '
             || pw.week_number || ' test is waiting.',
           jsonb_build_object('week_id', pw.id::text, 'week_number', pw.week_number),
           '/quiz/' || pw.id || '?plan_id=' || lp.id || '&week_num=' || pw.week_number
    FROM learning_plans lp
    JOIN LATERAL (
      SELECT id, week_number, quiz_due_at
      FROM plan_weeks
      WHERE plan_id = lp.id AND status = 'active'
      ORDER BY week_number
      LIMIT 1
    ) pw ON pw.quiz_due_at <= NOW()
    WHERE lp.status = 'active'
      AND (${learnerId}::text IS NULL OR lp.learner_id = ${learnerId}::text)
      AND (lp.end_date IS NULL OR lp.end_date >= CURRENT_DATE)
      AND NOT EXISTS (
        SELECT 1 FROM teacher_student_links l
        WHERE l.student_id = lp.learner_id AND l.status = 'accepted'
      )
      AND NOT EXISTS (
        SELECT 1 FROM app_users u
        WHERE u.clerk_user_id = lp.learner_id AND u.role = 'educator'
      )
      AND NOT EXISTS (
        SELECT 1 FROM test_attempts ta
        WHERE ta.learner_id = lp.learner_id
          AND ta.plan_id = lp.id::text
          AND ta.week_num = pw.week_number
          AND ta.kind = 'weekly_gate'
          AND (ta.passed OR ta.grading_status <> 'complete')
      )
      AND NOT EXISTS (
        SELECT 1 FROM notifications n
        WHERE n.user_id = lp.learner_id
          AND n.kind = 'weekly_gate_due'
          AND (
            n.created_at > NOW() - INTERVAL '7 days'
            OR (n.read_at IS NULL AND n.payload->>'week_id' = pw.id::text)
          )
      )
    ORDER BY pw.quiz_due_at
    LIMIT ${opts.limit ?? 1}
    RETURNING 1 AS ok
  `) as unknown[];
  return rows.length;
}

/**
 * Notify linked teacher (and student) when the active weekly gate is overdue.
 * Dedupes per (learner, week) for 7 days. A learner without a teacher gets
 * their own reminder instead.
 */
export async function maybeNotifyWeeklyGateDue(input: {
  learnerId: string;
  weekId: string;
  weekNumber: number;
  quizDueAt: string;
}): Promise<void> {
  if (!sql) return;
  const dueMs = new Date(input.quizDueAt).getTime();
  if (Number.isNaN(dueMs) || Date.now() < dueMs) return;

  await ensureSocialTables();
  const teacher = await getAcceptedTeacherForStudent(input.learnerId);
  if (!teacher) {
    await remindLearnersWithoutTeacher({ learnerId: input.learnerId });
    return;
  }

  const existing = (await sql`
    SELECT 1 FROM notifications
    WHERE user_id = ${teacher.clerk_user_id}
      AND kind = 'weekly_gate_due'
      AND payload->>'week_id' = ${input.weekId}
      AND created_at > NOW() - INTERVAL '7 days'
    LIMIT 1
  `) as unknown[];
  if (existing.length > 0) return;

  const student = await getAppUser(input.learnerId);
  const name = student
    ? `${student.real_name} (@${student.username})`
    : input.learnerId;

  await createNotification({
    userId: teacher.clerk_user_id,
    kind: 'weekly_gate_due',
    title: 'שער שבועי באיחור / Weekly gate overdue',
    body: `${name} — שבוע ${input.weekNumber}`,
    payload: {
      student_id: input.learnerId,
      week_id: input.weekId,
      week_number: input.weekNumber,
    },
    href: `/educator/students/${input.learnerId}`,
  });

  await createNotification({
    userId: input.learnerId,
    kind: 'weekly_gate_due',
    title: 'השער השבועי באיחור / Weekly gate overdue',
    body: `שבוע ${input.weekNumber} — הגיע הזמן לבצע את המבחן השבועי.`,
    payload: {
      week_id: input.weekId,
      week_number: input.weekNumber,
    },
    href: '/app/quiz',
  });
}
