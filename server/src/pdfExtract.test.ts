import { describe, expect, it, vi } from "vitest";
import { choosePdfText, isPdfBuffer, limitExtractedText, MAX_PDF_TEXT_CHARS, PDF_NO_TEXT_MESSAGE, uploadText } from "./pdfExtract";

describe("pdf extract helpers", () => {
  it("recognizes a PDF header", () => {
    expect(isPdfBuffer(new TextEncoder().encode("%PDF-1.7"))).toBe(true);
    expect(isPdfBuffer(new TextEncoder().encode("not a pdf"))).toBe(false);
  });

  it("keeps the longer PDF read when the server extract is too short", () => {
    const client = "A".repeat(180);
    expect(choosePdfText("", client)).toBe(client);
    expect(choosePdfText("short", client)).toBe(client);
    expect(choosePdfText("B".repeat(240), client)).toBe("B".repeat(240));
  });

  it("tells the reader to paste an abstract when the PDF has no selectable text", () => {
    expect(PDF_NO_TEXT_MESSAGE).toContain("scan");
    expect(PDF_NO_TEXT_MESSAGE).toContain("Paste the abstract");
  });

  it("truncates extracted text at the analysis cap", () => {
    const limited = limitExtractedText("a".repeat(MAX_PDF_TEXT_CHARS + 20));
    expect(limited.endsWith("[Text truncated for analysis.]")).toBe(true);
    expect(limited.length).toBeLessThan(MAX_PDF_TEXT_CHARS + 80);
  });
});
describe("upload text selection", () => {
  const bytes = new TextEncoder().encode("%PDF-1.7");

  it("uses the browser text without re-extracting on the server", async () => {
    const extract = vi.fn(async () => "server text");
    const browserText = "Browser extracted text. ".repeat(10);
    expect(await uploadText(bytes, browserText, extract)).toBe(browserText.trim());
    expect(extract).not.toHaveBeenCalled();
  });

  it("extracts on the server when the browser text is too short", async () => {
    const extract = vi.fn(async () => "Server extracted text. ".repeat(10));
    const text = await uploadText(bytes, "tiny", extract);
    expect(extract).toHaveBeenCalledTimes(1);
    expect(text.startsWith("Server extracted text.")).toBe(true);
  });

  it("falls back to the browser text if server extraction throws", async () => {
    const extract = vi.fn(async () => {
      throw new Error("bad pdf");
    });
    expect(await uploadText(bytes, "short", extract)).toBe("short");
  });
});
