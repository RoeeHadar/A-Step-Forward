/**
 * Drive the real POST /api/chat handler from a test and read back what the
 * learner would see. The calling test file must vi.mock the Next/Clerk request
 * APIs; nothing about prompts, model choice or quality checks is replaced.
 */
export interface LogLine {
  message?: string;
  [key: string]: unknown;
}

/** Join the text parts (`0:"…"`) of the Vercel AI data stream. */
export function visibleText(body: string): string {
  return body
    .split('\n')
    .filter((line) => line.startsWith('0:'))
    .map((line) => JSON.parse(line.slice(2)) as string)
    .join('');
}

export async function runChatTurn(
  post: (req: Request) => Promise<Response>,
  body: { message: string; topic?: string; agent?: string; practiceContext?: object },
): Promise<string> {
  const res = await post(
    new Request('http://test.local/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agent: body.agent ?? 'tutor',
        topic: body.topic,
        practiceContext: body.practiceContext,
        messages: [{ role: 'user', content: body.message }],
      }),
    }),
  );
  if (res.status !== 200) throw new Error(`chat route answered ${res.status}`);
  return visibleText(await res.text());
}

/** Structured log lines the server logger wrote to a spied stdout. */
export function parseLogLines(calls: unknown[][]): LogLine[] {
  const out: LogLine[] = [];
  for (const [chunk] of calls) {
    try {
      out.push(JSON.parse(String(chunk)) as LogLine);
    } catch {
      // not a structured line
    }
  }
  return out;
}
