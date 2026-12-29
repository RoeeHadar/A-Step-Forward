/**
 * What may go to the server logs from a caught error. Logging a database error
 * whole prints `detail` and `where`, where Postgres quotes the row or value it
 * refused, and so what a learner wrote. Some learners are children.
 */
export function loggableError(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) return { name: typeof err };
  const { code, table, column, constraint } = err as Error &
    Partial<Record<'code' | 'table' | 'column' | 'constraint', string>>;
  // Postgres class 22 (bad value) and JSON.parse put the refused text in the message.
  const quotesInput = err instanceof SyntaxError || String(code ?? '').startsWith('22');
  return {
    name: err.name,
    ...(quotesInput ? {} : { message: err.message }),
    ...(code ? { code } : {}),
    ...(table ? { table } : {}),
    ...(column ? { column } : {}),
    ...(constraint ? { constraint } : {}),
    // Call sites only: the stack's first lines repeat the message.
    at: err.stack
      ?.split('\n')
      .filter((line) => /^\s+at /.test(line))
      .slice(0, 5)
      .map((line) => line.trim()),
  };
}
