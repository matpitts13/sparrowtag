import { BarcodeFormat, BinaryBitmap, DecodeHintType, GlobalHistogramBinarizer, MultiFormatReader, RGBLuminanceSource } from "@zxing/library";
import { describe, expect, it } from "vitest";
import { barsPath, checkDigit, encodeBarcode } from "../src/shared/barcode.js";

/** Draws the modules as a grey-scale picture and scans it with ZXing, a real barcode reader. */
function scan(modules, px = 3) {
  const w = modules.length * px;
  const h = 60;
  const lum = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) lum[y * w + x] = modules[Math.floor(x / px)] ? 0 : 255;
  const reader = new MultiFormatReader();
  const hints = new Map([
    [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.UPC_A, BarcodeFormat.EAN_13]],
    [DecodeHintType.TRY_HARDER, true],
  ]);
  reader.setHints(hints);
  const r = reader.decode(new BinaryBitmap(new GlobalHistogramBinarizer(new RGBLuminanceSource(lum, w, h))));
  return { text: r.getText(), format: BarcodeFormat[r.getBarcodeFormat()] };
}

describe("Code 128", () => {
  const samples = ["ABC-123", "SKU0001", "12345678", "1234567", "hello world", "MUG-BLUE-12oz", "A1234567890B", "00", "X", "abc123456789xyz", "~!@#$%^&*()_+{}|:<>?"];
  for (const s of samples) {
    it(`scans back as ${JSON.stringify(s)}`, () => {
      const r = encodeBarcode(s, "code128");
      expect(r.ok).toBe(true);
      expect(scan(r.modules)).toEqual({ text: s, format: "CODE_128" });
    });
  }

  it("uses digit pairs for long numbers (shorter barcode)", () => {
    const digits = encodeBarcode("123456789012", "code128");
    const letters = encodeBarcode("ABCDEFGHIJKL", "code128");
    expect(digits.modules.length).toBeLessThan(letters.modules.length);
  });

  it("starts and ends with a quiet zone and a bar after it", () => {
    const r = encodeBarcode("ABC", "code128");
    expect(r.modules.slice(0, 10).every((m) => m === 0)).toBe(true);
    expect(r.modules[10]).toBe(1);
    expect(r.modules.slice(-10).every((m) => m === 0)).toBe(true);
  });

  it("refuses characters a Code 128 can't hold", () => {
    expect(encodeBarcode("café", "code128").ok).toBe(false);
    expect(encodeBarcode("tab\there", "code128").ok).toBe(false);
    expect(encodeBarcode("x".repeat(49), "code128").ok).toBe(false);
    expect(encodeBarcode("  ", "code128").ok).toBe(false);
  });

  it("explains numbers Excel shortened", () => {
    const r = encodeBarcode("1.23457E+11");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Excel/);
  });
});

describe("UPC-A and EAN-13", () => {
  it("works out check digits", () => {
    expect(checkDigit("03600029145")).toBe(2);
    expect(checkDigit("400638133393")).toBe(1);
  });

  it("scans a UPC-A back", () => {
    const r = encodeBarcode("036000291452", "upca");
    expect(r.ok).toBe(true);
    expect(scan(r.modules)).toEqual({ text: "036000291452", format: "UPC_A" });
    expect(r.modules.length).toBe(11 + 95 + 7);
  });

  it("adds the check digit to an 11-digit UPC", () => {
    const r = encodeBarcode("03600029145", "upca");
    expect(r.ok && r.text).toBe("036000291452");
  });

  it("scans an EAN-13 back", () => {
    const r = encodeBarcode("4006381333931", "ean13");
    expect(r.ok).toBe(true);
    expect(scan(r.modules)).toEqual({ text: "4006381333931", format: "EAN_13" });
  });

  it("names the right check digit when one is mistyped", () => {
    const r = encodeBarcode("036000291453", "upca");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/should be 2/);
  });

  it("automatic picks UPC/EAN only for valid retail numbers", () => {
    expect(encodeBarcode("036000291452").kind).toBe("upca");
    expect(encodeBarcode("4006381333931").kind).toBe("ean13");
    expect(encodeBarcode("036000291453").kind).toBe("code128"); // bad check digit: just a number
    expect(encodeBarcode("SKU-1").kind).toBe("code128");
  });
});

describe("barsPath", () => {
  it("draws one rectangle per run of bars", () => {
    expect(barsPath([0, 1, 1, 0, 1, 0])).toBe("M1 0h2v1h-2zM4 0h1v1h-1z");
  });
});
