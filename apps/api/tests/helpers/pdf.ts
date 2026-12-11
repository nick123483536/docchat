// Builds small PDFs in code, so test fixtures are readable in review instead of
// opaque binary files. Each piece of text is drawn at an x/y position, the way
// real PDFs store text (including table cells drawn one by one).

export type PdfText = { x: number; y: number; text: string; size?: number };

const escape = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);

export function buildPdf(pages: PdfText[][]): Buffer {
  const objects: string[] = [];
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  const kids: string[] = [];
  pages.forEach((texts, i) => {
    const pageId = 4 + i * 2;
    const contentId = pageId + 1;
    const stream = texts
      .map((t) => `BT /F1 ${t.size ?? 11} Tf ${t.x} ${t.y} Td (${escape(t.text)}) Tj ET`)
      .join("\n");
    kids.push(`${pageId} 0 R`);
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
  });
  objects[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = Buffer.byteLength(out);
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  out += offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** A page of plain lines, top to bottom. */
export function textPage(lines: string[], size = 11): PdfText[] {
  return lines.map((text, i) => ({ x: 72, y: 740 - i * (size + 5), text, size }));
}
