import { describe, expect, it } from "vitest";
import { layoutPageText, type PdfTextItem } from "./pdf-layout";

const item = (str: string, x: number, y: number, width = 200): PdfTextItem => ({ str, x, y, width });

describe("layoutPageText", () => {
  it("orders items on a line by x even when pdf.js emits them out of order", () => {
    const text = layoutPageText([item("world", 120, 700, 40), item("Hello", 72, 700, 40)], 612);
    expect(text).toBe("Hello world");
  });

  it("reads a two-column page column by column instead of interleaving", () => {
    const items = [
      item("Title spanning the page", 100, 760, 400),
      item("L1", 50, 700), item("R1", 320, 700),
      item("L2", 50, 686), item("R2", 320, 686),
      item("L3", 50, 672), item("R3", 320, 672),
      item("L4", 50, 658), item("R4", 320, 658),
    ];
    expect(layoutPageText(items, 612).split("\n")).toEqual([
      "Title spanning the page",
      "L1", "L2", "L3", "L4",
      "R1", "R2", "R3", "R4",
    ]);
  });

  it("keeps single-column pages in top-to-bottom order", () => {
    const items = [item("Second line", 72, 680, 450), item("First line", 72, 700, 450)];
    expect(layoutPageText(items, 612)).toBe("First line\nSecond line");
  });

  it("ignores empty runs", () => {
    expect(layoutPageText([item("  ", 72, 700)], 612)).toBe("");
  });
});
