/**
 * Text that Postgres can keep in a jsonb column. PDFs give invisible characters,
 * and cutting a text can split a character such as 𝑥 in two; one of either makes
 * the whole save fail.
 */
export const storable = (text: string) =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');

/** The same for every text inside a JSON value. */
export const storableJson = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value), (_, v: unknown) =>
    typeof v === 'string' ? storable(v) : v,
  ) as T;
