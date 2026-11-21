// Turning a product or inventory export (any CSV) into label items. The
// column names below only pre-select the dropdowns; any heading can be
// picked for any field. No DOM or Electron.
import { parseCopies } from "./sheets.js";

/**
 * @typedef {{code: string, name: string, variant: string, price: string, copies: number}} Item
 * @typedef {{headers: string[], rows: string[][]}} Table
 */

/** @type {{id: keyof Item, label: string, names: string[]}[]} */
export const FIELDS = [
  { id: "code", label: "Barcode (SKU, UPC…)", names: ["Barcode", "Variant Barcode", "UPC", "EAN", "GTIN", "ISBN", "SKU", "Variant SKU", "Seller SKU", "Custom Label", "Custom label (SKU)", "Item SKU", "Product Code", "Item Code", "Code"] },
  { id: "name", label: "Product name", names: ["Title", "Product Name", "Item Title", "Item Name", "Name", "Product", "Listing Title", "Description"] },
  { id: "variant", label: "Option (size, colour…)", names: ["Option1 Value", "Variation", "Variant", "Variation Details", "Variations", "Size", "Color", "Colour", "Option"] },
  { id: "price", label: "Price", names: ["Price", "Variant Price", "Current price", "Retail Price", "Sale Price", "Start price"] },
  { id: "copies", label: "How many labels", names: ["Copies", "Labels", "Label Count", "Print Quantity", "Print Qty"] },
];

/** @param {string} s */
export const normalise = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Pre-selects a column for each field from its known names; each column is
 * used for at most one field. For the barcode, the known column with the
 * most values wins (a Barcode column that's mostly empty loses to SKU).
 * @param {string[]} headers
 * @param {string[][]} [rows]
 * @returns {Record<string, string|null>}
 */
export function guessMapping(headers, rows = []) {
  const byNorm = new Map(headers.map((h) => [normalise(h), h]));
  const filled = (h) => {
    const i = headers.indexOf(h);
    return rows.reduce((n, r) => n + (String(r[i] ?? "").trim() ? 1 : 0), 0);
  };
  const used = new Set();
  /** @type {Record<string, string|null>} */
  const out = {};
  for (const f of FIELDS) {
    out[f.id] = null;
    const found = /** @type {string[]} */ (f.names.map((n) => byNorm.get(normalise(n))).filter((h) => h && !used.has(h)));
    let best = found[0];
    if (f.id === "code" && rows.length) for (const h of found) if (filled(h) > filled(best)) best = h;
    if (best) {
      out[f.id] = best;
      used.add(best);
    }
  }
  return out;
}

/**
 * Keeps a saved mapping to headings that exist in this file.
 * @param {unknown} m
 * @param {string[]} headers
 * @param {Record<string, string|null>} fallback
 */
export function cleanMapping(m, headers, fallback) {
  const src = /** @type {any} */ (m && typeof m === "object" ? m : {});
  /** @type {Record<string, string|null>} */
  const out = {};
  for (const f of FIELDS) {
    const v = src[f.id];
    out[f.id] = v === null ? null : typeof v === "string" && headers.includes(v) ? v : fallback[f.id];
  }
  return out;
}

/** A short key for "files with these headings". @param {string[]} headers */
export function headerKey(headers) {
  let h = 2166136261;
  for (const c of headers.map(normalise).join("|")) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h.toString(36);
}

/**
 * One item per row that has a barcode value. Rows without one (Shopify's
 * extra image rows, blank lines) are skipped.
 * @param {Table} table
 * @param {Record<string, string|null>} mapping
 * @returns {{items: Item[], skipped: number}}
 */
export function itemsFromTable(table, mapping) {
  const col = (id) => (mapping[id] ? table.headers.indexOf(/** @type {string} */ (mapping[id])) : -1);
  const idx = Object.fromEntries(FIELDS.map((f) => [f.id, col(f.id)]));
  const get = (row, id) => (idx[id] >= 0 ? String(row[idx[id]] ?? "").trim() : "");
  // Shopify puts the product name only on a product's first row; its other
  // sizes and colours share the Handle, so they borrow the name from there.
  const handle = table.headers.findIndex((h) => normalise(h) === "handle");
  const names = new Map();
  /** @type {Item[]} */
  const items = [];
  let skipped = 0;
  for (let row of table.rows) {
    if (handle >= 0 && idx.name >= 0) {
      const key = String(row[handle] ?? "").trim();
      if (key && get(row, "name")) names.set(key, get(row, "name"));
      else if (key && names.has(key) && (get(row, "code") || get(row, "variant"))) {
        row = [...row];
        row[idx.name] = names.get(key);
      }
    }
    const code = get(row, "code");
    if (!code) {
      // Count rows that describe a product but have no code; Shopify's extra
      // image rows and blank lines aren't products.
      if (get(row, "name") || get(row, "variant") || get(row, "price")) skipped++;
      continue;
    }
    items.push({
      code: code.slice(0, 80),
      name: get(row, "name").replace(/\s+/g, " ").slice(0, 120),
      // Shopify's placeholder for "this product has no options".
      variant: get(row, "variant").replace(/\s+/g, " ").replace(/^Default Title$/i, "").slice(0, 60),
      price: get(row, "price").slice(0, 20),
      copies: idx.copies >= 0 ? parseCopies(get(row, "copies")) : 1,
    });
  }
  return { items, skipped };
}

/**
 * Pasted text: a table with headings when they're recognised, otherwise one
 * item per line as "barcode, name, price" (tab- or comma-separated).
 * @param {string[][]} rows every line, already split into cells
 * @returns {{items: Item[], skipped: number, withHeadings: boolean}}
 */
export function itemsFromPaste(rows) {
  if (!rows.length) return { items: [], skipped: 0, withHeadings: false };
  const guess = guessMapping(rows[0], rows.slice(1));
  if (guess.code) return { ...itemsFromTable({ headers: rows[0], rows: rows.slice(1) }, guess), withHeadings: true };
  const plain = { headers: ["code", "name", "price"], rows: rows.map((r) => [r[0] ?? "", r[1] ?? "", r[2] ?? ""]) };
  return { ...itemsFromTable(plain, { code: "code", name: "name", variant: null, price: "price", copies: null }), withHeadings: false };
}

/**
 * How a price is shown: plain numbers get the currency sign and two decimals;
 * anything else is shown as typed.
 * @param {string} price
 * @param {string} symbol
 */
export function formatPrice(price, symbol) {
  const p = price.trim();
  if (!p) return "";
  if (/^\d+(\.\d+)?$/.test(p)) return `${symbol}${Number(p).toFixed(2)}`;
  return p;
}

/**
 * Keeps a saved item list to sane values.
 * @param {unknown} list
 * @returns {Item[]}
 */
export function cleanItems(list) {
  if (!Array.isArray(list)) return [];
  const s = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
  return list.slice(0, 5000).map((it) => ({
    code: s(it?.code, 80),
    name: s(it?.name, 120),
    variant: s(it?.variant, 60),
    price: s(it?.price, 20),
    copies: parseCopies(it?.copies),
  }));
}
