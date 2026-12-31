/** Reads real files, made here byte by byte: a Word file (stored, not packed) and a PDF. */
import { describe, expect, it } from 'vitest';
import { readFileText } from './read-file-text';

function zip(name: string, text: string): ArrayBuffer {
  const enc = new TextEncoder();
  const [n, d] = [enc.encode(name), enc.encode(text)];
  const local = new DataView(new ArrayBuffer(30));
  local.setUint32(0, 0x04034b50, true);
  local.setUint32(18, d.length, true);
  local.setUint32(22, d.length, true);
  local.setUint16(26, n.length, true);
  const entry = new DataView(new ArrayBuffer(46));
  entry.setUint32(0, 0x02014b50, true);
  entry.setUint32(20, d.length, true);
  entry.setUint32(24, d.length, true);
  entry.setUint16(28, n.length, true);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(10, 1, true);
  end.setUint32(12, 46 + n.length, true);
  end.setUint32(16, 30 + n.length + d.length, true);
  const all = [local, n, d, entry, n, end].map((x) =>
    x instanceof DataView ? new Uint8Array(x.buffer) : x,
  );
  const out = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
  let at = 0;
  for (const x of all) {
    out.set(x, at);
    at += x.length;
  }
  return out.buffer;
}

/** One line of text, in a font whose letter B stands for no character (U+0000). */
function pdf(text: string): string {
  const map =
    '/CIDInit /ProcSet findresource begin begincmap 1 begincodespacerange <00> <FF> endcodespacerange ' +
    '3 beginbfchar <41> <0041> <42> <0000> <43> <0043> endbfchar endcmap end';
  const draw = `BT /F 12 Tf 10 10 Td (${text}) Tj ET`;
  return `%PDF-1.4
1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj
2 0 obj <</Type/Pages/Kids[3 0 R]/Count 1>> endobj
3 0 obj <</Type/Page/Parent 2 0 R/MediaBox[0 0 200 50]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>> endobj
4 0 obj <</Length ${draw.length}>> stream
${draw}
endstream endobj
5 0 obj <</Type/Font/Subtype/Type1/BaseFont/Helvetica/ToUnicode 6 0 R>> endobj
6 0 obj <</Length ${map.length}>> stream
${map}
endstream endobj
trailer <</Root 1 0 R>>`;
}

describe('readFileText', () => {
  it('reads the paragraphs of a Word file', async () => {
    const xml =
      '<w:document><w:p><w:r><w:t>שלום &amp; ברכה</w:t></w:r></w:p><w:p><w:t>x &lt; 3</w:t></w:p></w:document>';
    const file = new File([zip('word/document.xml', xml)], 'Page.DOCX');
    expect(await readFileText(file)).toBe('שלום & ברכה\nx < 3');
  });

  it('reads a PDF without the characters a database refuses', async () => {
    expect(await readFileText(new File([pdf('ABC')], 'a.pdf'))).toBe('AC');
  });

  it('gives nothing for a file it cannot read', async () => {
    expect(await readFileText(new File(['x'], 'photo.png'))).toBe(null);
    expect(await readFileText(new File(['  \n'], 'empty.txt'))).toBe(null);
    expect(await readFileText(new File([zip('other.xml', 'x')], 'a.docx'))).toBe(null);
  });
});
