/** Reads the student's own earlier messages for `buildChatMemory`. */
import 'server-only';
import { neon, neonConfig } from '@neondatabase/serverless';
import { buildChatMemory, type ChatMemory, type PastMessage } from '@/lib/chat-memory';
import { logger } from '@/lib/logger';
import { loggableError } from '@/lib/loggable-error';

neonConfig.fetchConnectionCache = true;
const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '';
const sql = url ? neon(url) : null;

const MESSAGES = 80;

/** Null when it could not be read. Leaves out the chat that is open now. */
export async function loadChatMemory(
  learnerId: string,
  opts: { currentSessionId?: string | null; subjects?: string[] } = {},
): Promise<ChatMemory | null> {
  if (!sql) return null;
  try {
    const rows = (await sql`
      SELECT left(content, 400) AS content, session_id AS "sessionId", created_at::text AS at
      FROM chat_turns
      WHERE learner_id = ${learnerId} AND role = 'user'
        AND session_id IS DISTINCT FROM ${opts.currentSessionId ?? null}::text
      ORDER BY created_at DESC LIMIT ${MESSAGES}
    `) as PastMessage[];
    return buildChatMemory(rows, opts.subjects ?? []);
  } catch (err) {
    logger.warn('[chat-memory] earlier chats not read', { err: loggableError(err) });
    return null;
  }
}
