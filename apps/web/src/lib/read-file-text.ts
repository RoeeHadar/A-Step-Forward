/**
 * Reads the text of a teacher's file in the browser, so the file itself is never
 * uploaded. Word files are zip archives with the text in one XML file.
 */

import { storable } from '@/lib/storable';

/** One file out of a zip archive. */
async function unzip(data: ArrayBuffer, name: string): Promise<string | null> {
  const view = new DataView(data);
  let end = data.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) return null;
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n -= 1) {
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const entry = new TextDecoder().decode(new Uint8Array(data, at + 46, nameLength));
    if (entry === name) {
      const local = view.getUint32(at + 42, true);
      const start =
        local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const bytes = data.slice(start, start + size);
      if (view.getUint16(at + 10, true) === 0) return new TextDecoder().decode(bytes);
      const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream('deflate-raw'));
      return new Response(stream).text();
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function wordText(xml: string): string {
  return xml
    .replace(/<w:(tab|br)\b[^>]*>/g, ' ')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(\w+);/g, (all, e: string) => ENTITIES[e] ?? all)
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)));
}

/** The file's text, or null when it has none we can read (a scan, or another kind of file). */
export async function readFileText(file: File): Promise<string | null> {
  const name = file.name.toLowerCase();
  let text: string | null = null;
  if (name.endsWith('.docx')) {
    const xml = await unzip(await file.arrayBuffer(), 'word/document.xml');
    text = xml && wordText(xml);
  } else if (name.endsWith('.pdf')) {
    const { extractText } = await import('unpdf');
    text = (await extractText(new Uint8Array(await file.arrayBuffer()), { mergePages: true })).text;
  } else if (/\.(txt|md)$/.test(name)) {
    text = await file.text();
  }
  const clean = storable(text ?? '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clean || null;
}
