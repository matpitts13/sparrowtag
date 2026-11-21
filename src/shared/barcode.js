// Barcode encoders: Code 128 (any SKU or text), UPC-A and EAN-13 (retail
// product numbers). Each returns a row of modules (1 = bar, 0 = space),
// quiet zones included, so the drawing code only has to stretch it to the
// label. No DOM or Electron, so the tests load it directly.

/** Code 128 symbols 0–106 as bar/space widths (bar first). 106 is the stop. */
const C128 = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];
const CODE_B = 100;
const CODE_C = 99;
const START_B = 104;
const START_C = 105;
const STOP = 106;

/** Longest Code 128 value accepted; longer ones are too dense for a small label. */
export const MAX_CODE128_LENGTH = 48;

export const KINDS = {
  auto: "Automatic",
  code128: "Code 128 (any SKU)",
  upca: "UPC-A (12 digits)",
  ean13: "EAN-13 (13 digits)",
};

/**
 * @typedef {{ok: true, kind: "code128"|"upca"|"ean13", modules: number[], text: string}} Encoded
 * @typedef {{ok: false, error: string}} Failed
 */

/**
 * @param {string} value what the barcode should say
 * @param {keyof typeof KINDS} [kind]
 * @returns {Encoded|Failed}
 */
export function encodeBarcode(value, kind = "auto") {
  const v = String(value ?? "").trim();
  if (!v) return { ok: false, error: "No barcode value." };
  // Excel shows long numbers like 012345678905 as 1.23457E+11, and saving keeps that.
  if (/^\d(\.\d+)?E\+\d+$/i.test(v)) return { ok: false, error: `“${v}” is a number Excel shortened. Use the original export, or set the column to Text in Excel before saving.` };
  if (kind === "upca") return encodeUpcA(v);
  if (kind === "ean13") return encodeEan13(v);
  if (kind === "auto" && /^\d{12}$/.test(v) && checkDigit(v.slice(0, 11)) === Number(v[11])) return encodeUpcA(v);
  if (kind === "auto" && /^\d{13}$/.test(v) && checkDigit(v.slice(0, 12)) === Number(v[12])) return encodeEan13(v);
  return encodeCode128(v);
}

/**
 * The GS1 check digit for UPC/EAN data digits (without the check digit).
 * @param {string} digits
 */
export function checkDigit(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const fromRight = digits.length - 1 - i;
    sum += Number(digits[i]) * (fromRight % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/** @param {string} v @returns {Encoded|Failed} */
export function encodeCode128(v) {
  for (const ch of v) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 32 || c > 126) return { ok: false, error: `“${ch}” can't go in a Code 128 barcode. Use letters, digits and ordinary symbols.` };
  }
  if (v.length > MAX_CODE128_LENGTH) return { ok: false, error: `Too long for a barcode (${v.length} characters; up to ${MAX_CODE128_LENGTH}).` };

  const digitRun = (i) => {
    let n = 0;
    while (i + n < v.length && v[i + n] >= "0" && v[i + n] <= "9") n++;
    return n;
  };
  /** @type {number[]} */
  const values = [];
  let set = digitRun(0) >= 4 || (digitRun(0) === v.length && v.length >= 2 && v.length % 2 === 0) ? "C" : "B";
  values.push(set === "C" ? START_C : START_B);
  let i = 0;
  while (i < v.length) {
    const run = digitRun(i);
    if (set === "C") {
      if (run >= 2) {
        values.push(Number(v.slice(i, i + 2)));
        i += 2;
        continue;
      }
      values.push(CODE_B);
      set = "B";
    }
    // In set B, a long enough run of digits is cheaper in set C (pairs).
    const atEnd = i + run === v.length;
    if (run >= 6 || (atEnd && run >= 4)) {
      if (run % 2 === 1) {
        values.push(v.charCodeAt(i) - 32);
        i++;
      }
      values.push(CODE_C);
      set = "C";
      continue;
    }
    values.push(v.charCodeAt(i) - 32);
    i++;
  }
  let check = values[0];
  for (let k = 1; k < values.length; k++) check += values[k] * k;
  values.push(check % 103, STOP);

  const modules = quiet(10);
  for (const s of values) widthsToModules(C128[s], modules);
  modules.push(...quiet(10));
  return { ok: true, kind: "code128", modules, text: v };
}

const EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const EAN_G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
const EAN_R = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
const EAN_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

/** @param {string} v 11 digits (check digit added) or 12 @returns {Encoded|Failed} */
export function encodeUpcA(v) {
  const d = v.replace(/[\s-]/g, "");
  if (!/^\d{11,12}$/.test(d)) return { ok: false, error: "A UPC-A barcode needs 12 digits (or 11, and the last is worked out)." };
  const full = d.length === 11 ? d + checkDigit(d) : d;
  const want = checkDigit(full.slice(0, 11));
  if (Number(full[11]) !== want) return { ok: false, error: `The last digit of this UPC should be ${want}. Check the number for a typo.` };
  const r = eanModules("0" + full);
  return { ok: true, kind: "upca", modules: r, text: full };
}

/** @param {string} v 12 digits (check digit added) or 13 @returns {Encoded|Failed} */
export function encodeEan13(v) {
  const d = v.replace(/[\s-]/g, "");
  if (!/^\d{12,13}$/.test(d)) return { ok: false, error: "An EAN-13 barcode needs 13 digits (or 12, and the last is worked out)." };
  const full = d.length === 12 ? d + checkDigit(d) : d;
  const want = checkDigit(full.slice(0, 12));
  if (Number(full[12]) !== want) return { ok: false, error: `The last digit of this EAN should be ${want}. Check the number for a typo.` };
  return { ok: true, kind: "ean13", modules: eanModules(full), text: full };
}

/** @param {string} d 13 digits */
function eanModules(d) {
  const parity = EAN_PARITY[Number(d[0])];
  let bits = "101";
  for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === "L" ? EAN_L : EAN_G)[Number(d[i])];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += EAN_R[Number(d[i])];
  bits += "101";
  return [...quiet(11), ...[...bits].map(Number), ...quiet(7)];
}

/** @param {number} n */
const quiet = (n) => new Array(n).fill(0);

/** @param {string} widths e.g. "212222" @param {number[]} out */
function widthsToModules(widths, out) {
  for (let i = 0; i < widths.length; i++) for (let k = 0; k < Number(widths[i]); k++) out.push(i % 2 === 0 ? 1 : 0);
}

/**
 * SVG path data for the bars, one unit per module, one unit tall
 * (draw with viewBox "0 0 <modules.length> 1" and preserveAspectRatio="none").
 * @param {number[]} modules
 */
export function barsPath(modules) {
  let d = "";
  for (let i = 0; i < modules.length; ) {
    if (!modules[i]) {
      i++;
      continue;
    }
    let w = 0;
    while (modules[i + w]) w++;
    d += `M${i} 0h${w}v1h-${w}z`;
    i += w;
  }
  return d;
}
