const pad = (n, len = 2) => String(n).padStart(len, "0");
// Small self-contained, text-only PDF. All strings are ASCII so offsets are byte lengths.
export function certificate(lines) {
  const text = lines
    .map(
      (l, i) =>
        "BT /F " +
        (i ? 12 : 18) +
        " Tf 48 " +
        (750 - i * 36) +
        " Td (" +
        l.replace(/[^ -~]/g, " ").replace(/[()\\]/g, " ") +
        ") Tj ET",
    )
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + text.length + " >>\nstream\n" + text + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n",
    xref = "xref\n0 6\n0000000000 65535 f \n";
  objects.forEach((o, i) => {
    xref += pad(pdf.length, 10) + " 00000 n \n";
    pdf += i + 1 + " 0 obj\n" + o + "\nendobj\n";
  });
  pdf +=
    xref +
    "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" +
    pdf.length +
    "\n%%EOF\n";
  return { size: pdf.length, data: btoa(pdf), type: "application/pdf" };
}
