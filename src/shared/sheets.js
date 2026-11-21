// Label sheets and rolls, in inches, and placing labels onto pages.
// Sheet measurements follow the published Avery templates (5160 and so on
// are the standard sizes most label brands copy). No DOM or Electron.

/**
 * @typedef {object} Sheet
 * @property {string} name
 * @property {"letter"|"a4"|"label225x125"|"label2x1"|"label4x6"} paper page size id (see main/validate.js)
 * @property {number} w page width
 * @property {number} h page height
 * @property {number} cols
 * @property {number} rows
 * @property {number} lw label width
 * @property {number} lh label height
 * @property {number} top distance from the top of the page to the first row
 * @property {number} left distance from the left of the page to the first column
 * @property {number} hp horizontal pitch (left edge to next left edge)
 * @property {number} vp vertical pitch (top edge to next top edge)
 * @property {boolean} [roll] one label per page (thermal label printers)
 */

const mm = (n) => n / 25.4;

/** @type {Record<string, Sheet>} */
export const SHEETS = {
  avery5160: { name: "Letter sheet, 30 labels 1 × 2⅝ in (Avery 5160, 8160)", paper: "letter", w: 8.5, h: 11, cols: 3, rows: 10, lw: 2.625, lh: 1, top: 0.5, left: 0.1875, hp: 2.75, vp: 1 },
  avery5161: { name: "Letter sheet, 20 labels 1 × 4 in (Avery 5161, 8161)", paper: "letter", w: 8.5, h: 11, cols: 2, rows: 10, lw: 4, lh: 1, top: 0.5, left: 0.15625, hp: 4.1875, vp: 1 },
  avery5163: { name: "Letter sheet, 10 labels 2 × 4 in (Avery 5163, 8163)", paper: "letter", w: 8.5, h: 11, cols: 2, rows: 5, lw: 4, lh: 2, top: 0.5, left: 0.15625, hp: 4.1875, vp: 2 },
  avery5167: { name: "Letter sheet, 80 labels ½ × 1¾ in (Avery 5167, 8167)", paper: "letter", w: 8.5, h: 11, cols: 4, rows: 20, lw: 1.75, lh: 0.5, top: 0.5, left: 0.28125, hp: 2.0625, vp: 0.5 },
  l7160: { name: "A4 sheet, 21 labels 63.5 × 38.1 mm (Avery L7160)", paper: "a4", w: mm(210), h: mm(297), cols: 3, rows: 7, lw: mm(63.5), lh: mm(38.1), top: mm(15.15), left: mm(7.25), hp: mm(66.04), vp: mm(38.1) },
  l7651: { name: "A4 sheet, 65 labels 38.1 × 21.2 mm (Avery L7651)", paper: "a4", w: mm(210), h: mm(297), cols: 5, rows: 13, lw: mm(38.1), lh: mm(21.2), top: mm(10.7), left: mm(4.75), hp: mm(40.64), vp: mm(21.2) },
  roll225x125: { name: "Label printer roll, 2¼ × 1¼ in", paper: "label225x125", w: 2.25, h: 1.25, cols: 1, rows: 1, lw: 2.25, lh: 1.25, top: 0, left: 0, hp: 2.25, vp: 1.25, roll: true },
  roll2x1: { name: "Label printer roll, 2 × 1 in", paper: "label2x1", w: 2, h: 1, cols: 1, rows: 1, lw: 2, lh: 1, top: 0, left: 0, hp: 2, vp: 1, roll: true },
  roll4x6: { name: "Label printer roll, 4 × 6 in", paper: "label4x6", w: 4, h: 6, cols: 1, rows: 1, lw: 4, lh: 6, top: 0, left: 0, hp: 4, vp: 6, roll: true },
};

/** Most labels one print job will make. */
export const MAX_LABELS = 5000;
/** Most copies of one item. */
export const MAX_COPIES = 1000;

/** @param {Sheet} s */
export const labelsPerPage = (s) => s.cols * s.rows;

/**
 * Reads a copies count: whole numbers 0–1000; anything else is 1.
 * @param {unknown} v
 */
export function parseCopies(v) {
  const s = String(v ?? "").trim().replace(/,(?=\d{3}\b)/g, "");
  if (s === "") return 1;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return 1;
  return Math.min(MAX_COPIES, Math.floor(n));
}

/**
 * Repeats each item by its copies, up to MAX_LABELS in all.
 * @template {{copies: number}} T
 * @param {T[]} items
 * @returns {{labels: T[], truncated: boolean}}
 */
export function expandCopies(items) {
  /** @type {T[]} */
  const labels = [];
  for (const it of items) {
    for (let k = 0; k < it.copies; k++) {
      if (labels.length >= MAX_LABELS) return { labels, truncated: true };
      labels.push(it);
    }
  }
  return { labels, truncated: false };
}

/**
 * Lays labels onto pages, skipping the first (start − 1) spots of the first
 * page so a partly used sheet can go back through the printer.
 * @template T
 * @param {T[]} labels
 * @param {Sheet} sheet
 * @param {number} start 1-based spot of the first label (sheets only)
 * @returns {(T|null)[][]} one array per page, one entry per spot (null = left blank)
 */
export function placeLabels(labels, sheet, start = 1) {
  const per = labelsPerPage(sheet);
  if (!labels.length) return [];
  const skip = sheet.roll ? 0 : Math.max(0, Math.min(per - 1, Math.floor(start) - 1 || 0));
  /** @type {(T|null)[]} */
  const spots = [...new Array(skip).fill(null), ...labels];
  /** @type {(T|null)[][]} */
  const pages = [];
  for (let i = 0; i < spots.length; i += per) {
    const page = spots.slice(i, i + per);
    while (page.length < per) page.push(null);
    pages.push(page);
  }
  return pages;
}

/**
 * Where spot i sits on the page, in inches, after the user's nudge.
 * @param {Sheet} s
 * @param {number} i
 * @param {{x: number, y: number}} nudge inches (right and down are positive)
 */
export function spotPosition(s, i, nudge = { x: 0, y: 0 }) {
  const col = i % s.cols;
  const row = Math.floor(i / s.cols);
  return { x: s.left + col * s.hp + nudge.x, y: s.top + row * s.vp + nudge.y };
}
