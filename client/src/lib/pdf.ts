import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { ANALYSIS_CANCELLED } from "./api";
import { layoutPageText, type PdfTextItem } from "./pdf-layout";

function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error(ANALYSIS_CANCELLED);
}

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MAX_PDF_PAGES = 48;
const MAX_PDF_TEXT_CHARS = 48_000;

export async function extractPdfText(file: File, signal?: AbortSignal): Promise<string> {
  throwIfCancelled(signal);
  if (file.size > 30 * 1024 * 1024) throw new Error("PDFs are limited to 30 MB.");
  const buffer = await file.arrayBuffer();
  throwIfCancelled(signal);
  const pdf = await pdfjsLib.getDocument({
    data: buffer,
    disableFontFace: true,
    isEvalSupported: false,
  }).promise;
  const pages: string[] = [];
  const pageLimit = Math.min(pdf.numPages, MAX_PDF_PAGES);

  for (let pageNumber = 1; pageNumber <= pageLimit; pageNumber += 1) {
    throwIfCancelled(signal);
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const items: PdfTextItem[] = [];
    for (const item of content.items) {
      if (!("str" in item) || !item.str) continue;
      items.push({
        str: item.str,
        x: item.transform[4] as number,
        y: item.transform[5] as number,
        width: item.width,
      });
    }
    const pageWidth = page.getViewport({ scale: 1 }).width;
    pages.push(layoutPageText(items, pageWidth));
  }

  // A form feed marks each page boundary so the server can show quotes on the right page.
  let text = pages.join("\n\f\n");
  if (pdf.numPages > pageLimit) {
    text += `\n\n[First ${pageLimit} of ${pdf.numPages} pages extracted for analysis.]`;
  }
  if (text.length > MAX_PDF_TEXT_CHARS) {
    text = `${text.slice(0, MAX_PDF_TEXT_CHARS)}\n\n[Text truncated for analysis.]`;
  }
  return text;
}

