/** A positioned text run from pdf.js: x = transform[4], y = transform[5] (PDF y grows upward). */
export type PdfTextItem = { str: string; x: number; y: number; width: number };

type Line = { y: number; items: PdfTextItem[] };

// Items whose baselines round to the same 2pt bucket are on one visual line.
function groupLines(items: PdfTextItem[]): Line[] {
  const byY = new Map<number, PdfTextItem[]>();
  for (const item of items) {
    const y = Math.round(item.y / 2) * 2;
    const line = byY.get(y);
    if (line) line.push(item);
    else byY.set(y, [item]);
  }
  return [...byY.entries()].sort((a, b) => b[0] - a[0]).map(([y, lineItems]) => ({ y, items: lineItems }));
}

function joinLine(items: PdfTextItem[]): string {
  return [...items]
    .sort((a, b) => a.x - b.x)
    .map((item) => item.str)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Orders a page's text in reading order. Each line is sorted left to right. When the page has a
 * clear two-column gutter, the left column is read before the right one, so lines that share a
 * baseline across columns are not interleaved. Full-width lines (title, abstract, wide figures)
 * end the current column block and are emitted where they appear.
 */
export function layoutPageText(items: PdfTextItem[], pageWidth: number): string {
  const usable = items.filter((item) => item.str.trim());
  if (usable.length === 0) return "";

  const mid = pageWidth / 2;
  const crossesGutter = (item: PdfTextItem) => item.x < mid - 2 && item.x + item.width > mid + 2;
  const inLeftColumn = (item: PdfTextItem) => item.x + item.width / 2 < mid;

  let crossing = 0;
  let left = 0;
  let right = 0;
  for (const item of usable) {
    if (crossesGutter(item)) crossing += 1;
    else if (inLeftColumn(item)) left += 1;
    else right += 1;
  }
  const total = usable.length;
  const twoColumn = pageWidth > 0 && left >= total * 0.25 && right >= total * 0.25 && crossing <= total * 0.15;

  const lines = groupLines(usable);
  if (!twoColumn) return lines.map((line) => joinLine(line.items)).filter(Boolean).join("\n");

  const out: string[] = [];
  let leftBlock: string[] = [];
  let rightBlock: string[] = [];
  const flush = () => {
    out.push(...leftBlock, ...rightBlock);
    leftBlock = [];
    rightBlock = [];
  };

  for (const line of lines) {
    if (line.items.some(crossesGutter)) {
      flush();
      out.push(joinLine(line.items));
      continue;
    }
    const leftItems = line.items.filter(inLeftColumn);
    const rightItems = line.items.filter((item) => !inLeftColumn(item));
    if (leftItems.length) leftBlock.push(joinLine(leftItems));
    if (rightItems.length) rightBlock.push(joinLine(rightItems));
  }
  flush();
  return out.filter(Boolean).join("\n");
}
