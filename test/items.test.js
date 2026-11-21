import { describe, expect, it } from "vitest";
import { readTable } from "../src/shared/csv.js";
import { cleanItems, formatPrice, guessMapping, itemsFromPaste, itemsFromTable } from "../src/shared/items.js";
import { MAX_LABELS, SHEETS, expandCopies, labelsPerPage, parseCopies, placeLabels, spotPosition } from "../src/shared/sheets.js";

describe("sheets", () => {
  it("every sheet's labels fit on its page", () => {
    for (const [id, s] of Object.entries(SHEETS)) {
      const last = spotPosition(s, labelsPerPage(s) - 1);
      expect(last.x + s.lw, id).toBeLessThanOrEqual(s.w + 1e-6);
      expect(last.y + s.lh, id).toBeLessThanOrEqual(s.h + 1e-6);
      expect(s.hp, id).toBeGreaterThanOrEqual(s.lw - 1e-6);
      expect(s.vp, id).toBeGreaterThanOrEqual(s.lh - 1e-6);
    }
  });

  it("Avery 5160 is 30 labels with even side margins", () => {
    const s = SHEETS.avery5160;
    expect(labelsPerPage(s)).toBe(30);
    const right = s.w - (spotPosition(s, 2).x + s.lw);
    expect(right).toBeCloseTo(s.left, 5);
  });

  it("skips used spots on the first page only", () => {
    const pages = placeLabels(["a", "b", "c", "d"], SHEETS.avery5163, 9);
    expect(pages).toHaveLength(2);
    expect(pages[0].slice(0, 8).every((x) => x === null)).toBe(true);
    expect(pages[0].slice(8)).toEqual(["a", "b"]);
    expect(pages[1].slice(0, 2)).toEqual(["c", "d"]);
    expect(pages[1]).toHaveLength(10);
  });

  it("ignores a start spot on rolls and out-of-range starts", () => {
    expect(placeLabels(["a"], SHEETS.roll2x1, 5)).toEqual([["a"]]);
    expect(placeLabels(["a"], SHEETS.avery5163, 99)[0][9]).toBe("a");
    expect(placeLabels(["a"], SHEETS.avery5163, -3)[0][0]).toBe("a");
    expect(placeLabels([], SHEETS.avery5163, 1)).toEqual([]);
  });

  it("repeats items by copies, with a ceiling", () => {
    expect(expandCopies([{ copies: 2, n: 1 }, { copies: 0, n: 2 }, { copies: 1, n: 3 }]).labels.map((x) => x.n)).toEqual([1, 1, 3]);
    const big = expandCopies([{ copies: 1000 }, ...new Array(10).fill({ copies: 1000 })]);
    expect(big.labels).toHaveLength(MAX_LABELS);
    expect(big.truncated).toBe(true);
  });

  it("reads copies counts", () => {
    expect(parseCopies("3")).toBe(3);
    expect(parseCopies("")).toBe(1);
    expect(parseCopies("abc")).toBe(1);
    expect(parseCopies("-2")).toBe(1);
    expect(parseCopies("0")).toBe(0);
    expect(parseCopies("2.7")).toBe(2);
    expect(parseCopies("1,500")).toBe(1000);
  });
});

describe("items from a CSV", () => {
  it("reads a Shopify product export, skipping image-only rows", () => {
    const csv = "Handle,Title,Option1 Value,Variant SKU,Variant Price,Variant Barcode\nmug,Blue Mug,12 oz,MUG-B-12,14.5,036000291452\nmug,,,,,\nmug,,16 oz,MUG-B-16,16,\n";
    const t = readTable(csv);
    const m = guessMapping(t.headers);
    expect(m).toMatchObject({ code: "Variant Barcode", name: "Title", variant: "Option1 Value", price: "Variant Price", copies: null });
    const r = itemsFromTable(t, m);
    expect(r.items).toEqual([{ code: "036000291452", name: "Blue Mug", variant: "12 oz", price: "14.5", copies: 1 }]);
    expect(r.skipped).toBe(1); // the 16 oz row has no barcode (the image row is blank)
  });

  it("gives Shopify's extra variant rows their product's name, and drops Default Title", () => {
    const t = readTable("Handle,Title,Option1 Value,Variant SKU\nmug,Blue Mug,12 oz,M12\nmug,,16 oz,M16\nsoap,Soap,Default Title,S1\n");
    const r = itemsFromTable(t, guessMapping(t.headers, t.rows));
    expect(r.items.map((i) => [i.name, i.variant])).toEqual([
      ["Blue Mug", "12 oz"],
      ["Blue Mug", "16 oz"],
      ["Soap", ""],
    ]);
  });

  it("borrows the name even when a row is shorter than the name column", () => {
    const r = itemsFromTable({ headers: ["Handle", "SKU", "Title"], rows: [["mug", "M12", "Blue Mug"], ["mug", "M16"]] }, { code: "SKU", name: "Title", variant: null, price: null, copies: null });
    expect(r.items.map((i) => i.name)).toEqual(["Blue Mug", "Blue Mug"]);
  });

  it("prefers SKU when the Barcode column is mostly empty", () => {
    const t = readTable("Title,Variant SKU,Variant Barcode\nA,S1,\nB,S2,\nC,S3,036000291452\n");
    expect(guessMapping(t.headers, t.rows).code).toBe("Variant SKU");
    expect(guessMapping(t.headers).code).toBe("Variant Barcode");
  });

  it("uses SKU when there's no barcode column (Etsy listings)", () => {
    const t = readTable("TITLE,DESCRIPTION,PRICE,CURRENCY_CODE,QUANTITY,SKU\nSoap bar,Lavender,6.00,USD,40,SOAP-LAV\n");
    const m = guessMapping(t.headers);
    expect(m.code).toBe("SKU");
    expect(m.copies).toBeNull(); // stock quantity is not a label count
    expect(itemsFromTable(t, m).items[0]).toMatchObject({ code: "SOAP-LAV", name: "Soap bar", price: "6.00", copies: 1 });
  });

  it("takes copies from a Copies column", () => {
    const t = readTable("SKU,Name,Copies\nA1,Thing,3\nA2,Other,\n");
    expect(itemsFromTable(t, guessMapping(t.headers)).items.map((i) => i.copies)).toEqual([3, 1]);
  });

  it("pasted lines without headings become barcode, name, price", () => {
    const r = itemsFromPaste([["ABC-1", "Red hat", "9.99"], ["ABC-2"]]);
    expect(r.withHeadings).toBe(false);
    expect(r.items).toEqual([
      { code: "ABC-1", name: "Red hat", variant: "", price: "9.99", copies: 1 },
      { code: "ABC-2", name: "", variant: "", price: "", copies: 1 },
    ]);
  });

  it("pasted cells with headings use them", () => {
    const r = itemsFromPaste([["Name", "SKU"], ["Red hat", "ABC-1"]]);
    expect(r.withHeadings).toBe(true);
    expect(r.items[0]).toMatchObject({ code: "ABC-1", name: "Red hat" });
  });

  it("formats prices", () => {
    expect(formatPrice("14.5", "$")).toBe("$14.50");
    expect(formatPrice("£3", "$")).toBe("£3");
    expect(formatPrice("", "$")).toBe("");
  });

  it("cleans a saved list", () => {
    expect(cleanItems("nope")).toEqual([]);
    expect(cleanItems([{ code: 5, name: "x".repeat(500), copies: "2" }])).toEqual([{ code: "", name: "x".repeat(120), variant: "", price: "", copies: 2 }]);
  });
});
