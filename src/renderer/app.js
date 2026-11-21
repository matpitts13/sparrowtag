// Sparrowtag window: build a list of products (typed, imported from a CSV or
// pasted from a spreadsheet), then print barcode labels on a label sheet or a
// label-printer roll, or save them as a PDF. The product list and settings are
// remembered on this computer; nothing leaves it.
import { KINDS, barsPath, encodeBarcode } from "../shared/barcode.js";
import { cleanValue, decodeBytes, parseCsv, readTable } from "../shared/csv.js";
import { FIELDS, cleanItems, cleanMapping, formatPrice, guessMapping, headerKey, itemsFromPaste, itemsFromTable } from "../shared/items.js";
import { MAX_LABELS, SHEETS, expandCopies, labelsPerPage, parseCopies, placeLabels, spotPosition } from "../shared/sheets.js";

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_ITEMS = 5000;
/** Narrowest bar most scanners read reliably (7.5 thousandths of an inch). */
const MIN_MODULE_IN = 0.0075;
/** Bars never get wider than this, so big labels don't get giant barcodes. */
const MAX_MODULE_IN = 0.02;

const $ = (id) => /** @type {any} */ (document.getElementById(id));
const el = {
  drop: $("drop"),
  dropTitle: $("drop-title"),
  dropSub: $("drop-sub"),
  browse: $("browse"),
  add: $("add"),
  file: $("file"),
  status: $("status"),
  columnsBox: $("columns-box"),
  columnsFile: $("columns-file"),
  fields: $("fields"),
  sheet: $("sheet"),
  start: $("start"),
  startRow: $("start-row"),
  kind: $("kind"),
  showName: $("show-name"),
  showVariant: $("show-variant"),
  showPrice: $("show-price"),
  showDigits: $("show-digits"),
  currency: $("currency"),
  nudgeX: $("nudge-x"),
  nudgeY: $("nudge-y"),
  testPrint: $("test-print"),
  items: $("items"),
  itemsPill: $("items-pill"),
  itemsHint: $("items-hint"),
  clear: $("clear"),
  summary: $("summary"),
  pages: $("pages"),
  preview: $("preview"),
  save: $("save"),
  print: $("print"),
  veil: $("veil"),
  printRoot: $("print-root"),
};

// ---------- Settings and the product list (remembered on this computer) ----------

/**
 * @typedef {import("../shared/items.js").Item & {batch?: number}} ListItem
 */

const saved = loadJson("sparrowtag.prefs");
const settings = {
  sheet: Object.hasOwn(SHEETS, saved.sheet) ? saved.sheet : "avery5160",
  kind: Object.hasOwn(KINDS, saved.kind) ? saved.kind : "auto",
  show: { name: saved.show?.name !== false, variant: saved.show?.variant !== false, price: saved.show?.price !== false, digits: saved.show?.digits !== false },
  currency: typeof saved.currency === "string" ? saved.currency.slice(0, 4) : "$",
  nudge: { x: clampNudge(saved.nudge?.x), y: clampNudge(saved.nudge?.y) },
  /** Column choices per kind of file. @type {Record<string, Record<string, string|null>>} */
  files: saved.files && typeof saved.files === "object" ? saved.files : {},
};

/** @type {ListItem[]} */
let items = cleanItems(loadJson("sparrowtag.items").items);

function loadJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

let saveTimer = 0;
function remember() {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveNow, 300);
}
function saveNow() {
  clearTimeout(saveTimer);
  try {
    localStorage.setItem("sparrowtag.prefs", JSON.stringify(settings));
    localStorage.setItem("sparrowtag.items", JSON.stringify({ items: items.map(({ batch, ...it }) => it) }));
  } catch {
    setStatus("Couldn't remember the list on this computer (storage is full). It still prints.", true);
  }
}
// The last edit is kept even if the window closes within the 300 ms wait.
window.addEventListener("pagehide", saveNow);

/** @param {unknown} v */
function clampNudge(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(-0.5, Math.min(0.5, Math.round(n * 100) / 100)) : 0;
}

const state = {
  /** The last imported file, kept in memory so its columns can be changed. */
  /** @type {{name:string, headers:string[], rows:string[][], key:string, batch:number}|null} */
  file: null,
  /** @type {Record<string, string|null>} */
  mapping: {},
  start: 1,
  busy: false,
  /** While printing the alignment test, pages show outlines only. */
  testPage: false,
};
let nextBatch = 1;

// ---------- Barcodes (cached: the same value draws the same bars) ----------

const encodeCache = new Map();
/** @param {string} code */
function encoded(code) {
  const key = `${settings.kind}|${code}`;
  let r = encodeCache.get(key);
  if (!r) {
    r = encodeBarcode(code, settings.kind);
    if (r.ok) r.path = barsPath(r.modules);
    encodeCache.set(key, r);
    if (encodeCache.size > 20000) encodeCache.clear();
  }
  return r;
}

const sheet = () => SHEETS[settings.sheet];
const goodItems = () => items.filter((it) => it.copies > 0 && encoded(it.code).ok);

function layoutPages() {
  const { labels, truncated } = expandCopies(goodItems());
  return { pages: placeLabels(labels, sheet(), state.start), labels: labels.length, truncated };
}

/** Width of a label's barcode area in inches (labels have side padding). */
function barsWidthIn(s) {
  return s.lw - 2 * Math.max(0.06, s.lw * 0.05);
}

// ---------- Import ----------

/** Excel workbooks are ZIP (xlsx) or OLE (xls) files, not text. @param {Uint8Array} b */
function looksLikeSpreadsheet(b) {
  return (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) || (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0);
}

/** @param {{name:string, bytes:Uint8Array}} f @returns {number} items added */
function importFile(f) {
  if (f.bytes.length > MAX_FILE_BYTES) throw new Error(`${f.name} is larger than 50 MB.`);
  if (looksLikeSpreadsheet(f.bytes)) throw new Error(`${f.name} is an Excel file. In Excel, use File > Save As and choose CSV, then import that.`);
  const text = decodeBytes(f.bytes);
  const table = readTable(text);
  const guess = guessMapping(table.headers, table.rows);
  if (guess.code) return loadTable(f.name, table, guess);
  // A first line with a number in it (a price, a UPC) is data, not headings:
  // a plain list, one product per line as barcode, name, price.
  const rows = rowsOf(text);
  // A lone column whose first line is words with a space ("Item Number") is a heading.
  const loneHeading = rows.length > 1 && rows[0].length < 2 && /^[A-Za-z][A-Za-z ]* [A-Za-z ]+$/.test(rows[0][0] ?? "");
  if (loneHeading) rows.shift();
  const firstIsData = loneHeading || !rows.length || rows[0].some((v) => /^\d+([.,]\d+)?$/.test(v)) || rows[0].length < 2;
  if (!firstIsData && table.rows.length) return loadTable(f.name, table, guess); // headings we don't know: the user picks
  const r = itemsFromPaste(rows);
  if (!r.items.length) throw new Error(`${f.name} has no column Sparrowtag recognises as a barcode or SKU.`);
  state.file = null;
  renderColumns();
  return addItems(r.items, `${f.name}: `);
}

/** @param {string} name @param {{headers:string[], rows:string[][]}} table @param {Record<string,string|null>} guess */
function loadTable(name, table, guess) {
  const key = headerKey(table.headers);
  state.file = { name, headers: table.headers, rows: table.rows, key, batch: nextBatch++ };
  state.mapping = cleanMapping(settings.files[key], table.headers, guess);
  renderColumns();
  if (!state.mapping.code) {
    el.columnsBox.open = true;
    setStatus(`Pick the column with the barcode or SKU under “Columns in ${name}”.`, true);
    return 0;
  }
  const r = itemsFromTable(table, state.mapping);
  return addItems(r.items, `${name}: `, state.file.batch, r.skipped);
}

/** @param {string} text */
function rowsOf(text) {
  return parseCsv(text).map((r) => r.map(cleanValue));
}

/**
 * @param {import("../shared/items.js").Item[]} add
 * @param {string} prefix for the status line
 * @param {number} [batch]
 * @param {number} [skipped] rows that described a product but had no barcode value
 */
function addItems(add, prefix = "", batch, skipped = 0) {
  const room = MAX_ITEMS - items.length;
  const taken = add.slice(0, Math.max(0, room));
  items.push(...taken.map((it) => ({ ...it, batch })));
  const bad = taken.filter((it) => !encoded(it.code).ok).length;
  const parts = [`${prefix}added ${taken.length} ${taken.length === 1 ? "item" : "items"}`];
  if (skipped) parts.push(`${skipped} ${skipped === 1 ? "row had" : "rows had"} no barcode value and ${skipped === 1 ? "was" : "were"} skipped (check the Barcode column)`);
  if (add.length > taken.length) parts.push(`the list is full at ${MAX_ITEMS} items`);
  if (bad) parts.push(`${bad} need${bad === 1 ? "s" : ""} a fix (marked in red)`);
  setStatus(parts.join(" · ") + ".", skipped > 0 && !taken.length);
  renderItems();
  render();
  remember();
  return taken.length;
}

function renderColumns() {
  const f = state.file;
  el.columnsBox.hidden = !f;
  if (!f) return;
  el.columnsFile.textContent = f.name;
  el.fields.replaceChildren(
    ...FIELDS.map((field) => {
      const row = document.createElement("label");
      row.className = "row";
      row.classList.toggle("is-missing", field.id === "code" && !state.mapping.code);
      const label = document.createElement("span");
      label.className = "row-label";
      label.textContent = field.label;
      const select = document.createElement("select");
      select.add(new Option("(none)", ""));
      for (const h of f.headers) select.add(new Option(h, h));
      select.value = state.mapping[field.id] ?? "";
      select.addEventListener("change", () => {
        state.mapping = { ...state.mapping, [field.id]: select.value || null };
        reimport();
      });
      row.append(label, select);
      return row;
    }),
  );
}

/** Reads the last file again with the new column choices, replacing its items. */
function reimport() {
  const f = state.file;
  if (!f) return;
  // Headings that look like data (no heading row) are never stored.
  if (!f.headers.some((h) => h.length > 60 || /@|\d{6,}/.test(h))) {
    settings.files = { ...settings.files, [f.key]: state.mapping };
    const keys = Object.keys(settings.files);
    if (keys.length > 30) for (const k of keys.slice(0, keys.length - 30)) delete settings.files[k];
  }
  items = items.filter((it) => it.batch !== f.batch);
  renderColumns();
  if (!state.mapping.code) {
    setStatus("Pick the column with the barcode or SKU.", true);
    renderItems();
    render();
    remember();
    return;
  }
  const r = itemsFromTable(f, state.mapping);
  addItems(r.items, `${f.name}: `, f.batch, r.skipped);
}

// ---------- The item list ----------

function renderItems() {
  el.itemsPill.textContent = String(items.length);
  el.clear.hidden = !items.length;
  el.itemsHint.hidden = items.length > 0;
  // Very long lists show the first 500 for editing; all of them print.
  const shown = items.slice(0, 500);
  el.items.replaceChildren(...shown.map((it, i) => buildItemRow(it, i)));
  if (items.length > shown.length) {
    const li = document.createElement("li");
    li.className = "hint";
    li.textContent = `…and ${items.length - shown.length} more. They all print; edit them in your spreadsheet and import again.`;
    el.items.append(li);
  }
}

/** @param {ListItem} it @param {number} i */
function buildItemRow(it, i) {
  const li = document.createElement("li");
  li.className = "item";
  const input = (cls, value, label, attrs = {}) => {
    const n = document.createElement("input");
    n.className = cls;
    n.value = value;
    n.setAttribute("aria-label", `${label}, item ${i + 1}`);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const code = input("item-code", it.code, "Barcode value", { type: "text", placeholder: "SKU or UPC", maxlength: "80", spellcheck: "false" });
  const copies = input("item-copies-input", String(it.copies), "How many labels", { type: "number", min: "0", max: "1000" });
  const copiesBox = document.createElement("label");
  copiesBox.className = "item-copies";
  copiesBox.append("Labels", copies);
  const name = input("item-name-input", it.name, "Name", { type: "text", placeholder: "Product name", maxlength: "120" });
  const variant = input("item-variant", it.variant, "Option", { type: "text", placeholder: "Option", maxlength: "60" });
  const price = input("item-price", it.price, "Price", { type: "text", placeholder: "Price", maxlength: "20" });
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "item-remove";
  remove.setAttribute("aria-label", `Remove item ${i + 1}`);
  remove.innerHTML = '<svg aria-hidden="true"><use href="#i-x" /></svg>';
  const error = document.createElement("p");
  error.className = "item-error";
  li.append(code, copiesBox, remove, name, variant, price, error);

  const showError = () => {
    const r = it.code.trim() ? encoded(it.code) : { ok: false, error: "Type a barcode value (a SKU or a UPC)." };
    li.classList.toggle("is-bad", !r.ok);
    error.hidden = r.ok;
    error.textContent = r.ok ? "" : r.error;
  };
  showError();
  const changed = () => {
    renderSoon();
    remember();
  };
  code.addEventListener("input", () => {
    it.code = code.value;
    showError();
    changed();
  });
  copies.addEventListener("input", () => {
    it.copies = parseCopies(copies.value);
    changed();
  });
  name.addEventListener("input", () => ((it.name = name.value), changed()));
  variant.addEventListener("input", () => ((it.variant = variant.value), changed()));
  price.addEventListener("input", () => ((it.price = price.value), changed()));
  remove.addEventListener("click", () => {
    items.splice(items.indexOf(it), 1);
    renderItems();
    render();
    remember();
    el.items.querySelectorAll(".item-remove")[Math.min(i, items.length - 1)]?.focus();
  });
  return li;
}

// ---------- Preview ----------

let renderTimer = 0;
function renderSoon() {
  clearTimeout(renderTimer);
  renderTimer = window.setTimeout(render, 150);
}

function render() {
  const s = sheet();
  el.startRow.hidden = !!s.roll;
  el.start.max = String(labelsPerPage(s));
  const { pages, labels, truncated } = layoutPages();
  el.save.disabled = el.print.disabled = !pages.length || state.busy;
  el.testPrint.disabled = state.busy || !!s.roll;
  el.summary.classList.remove("is-warn");
  const bad = items.filter((it) => !encoded(it.code).ok).length;
  if (!items.length) {
    el.summary.textContent = "Add products to see your labels here.";
    el.pages.replaceChildren();
    return;
  }
  const sheetWord = s.roll ? "label" : "sheet";
  const parts = [`${labels} ${labels === 1 ? "label" : "labels"}`];
  if (!s.roll) parts.push(`${pages.length} ${pages.length === 1 ? sheetWord : `${sheetWord}s`}`);
  if (bad) parts.push(`${bad} ${bad === 1 ? "item has" : "items have"} a barcode problem and won't print (marked in red in the list)`);
  if (truncated) parts.push(`only the first ${MAX_LABELS} labels print at once`);
  const thin = thinCodes();
  if (thin) parts.push(`${thin} ${thin === 1 ? "barcode is" : "barcodes are"} too dense to scan reliably at this size: use a bigger label or a shorter code`);
  el.summary.textContent = parts.join(" · ");
  if (bad || thin || truncated || !labels) el.summary.classList.add("is-warn");
  el.pages.style.setProperty("--zoom", String(previewZoom(s)));
  // The preview shows the first 20 pages; printing always includes every page.
  el.pages.replaceChildren(...pages.slice(0, 20).map((p, i) => buildPage(p, s, { preview: true, first: i === 0 })));
  if (pages.length > 20) {
    const more = document.createElement("p");
    more.className = "summary";
    more.textContent = `…and ${pages.length - 20} more. All of them print.`;
    el.pages.append(more);
  }
}

/** How many distinct barcodes have bars thinner than scanners like at this label width. */
function thinCodes() {
  const w = barsWidthIn(sheet());
  let n = 0;
  for (const it of new Set(goodItems().map((x) => x.code))) if (w / encoded(it).modules.length < MIN_MODULE_IN) n++;
  return n;
}

/** @param {import("../shared/sheets.js").Sheet} s */
function previewZoom(s) {
  const avail = Math.max(300, el.preview.clientWidth - 64);
  const pagePx = s.w * 96;
  if (s.roll) return Math.min(1.5, Math.max(0.5, (avail - 48) / 4 / pagePx));
  return Math.min(0.75, Math.max(0.3, (avail - 48) / 2 / pagePx));
}

/**
 * One page at true size (the same markup for the preview, printing and the PDF).
 * @param {(ListItem|null)[]} spots
 * @param {import("../shared/sheets.js").Sheet} s
 * @param {{preview?: boolean, first?: boolean, test?: boolean}} opts
 */
function buildPage(spots, s, opts = {}) {
  const page = document.createElement("div");
  page.className = "page is-labels";
  page.classList.toggle("is-preview", !!opts.preview);
  page.classList.toggle("is-test", !!opts.test);
  page.style.setProperty("--page-w", `${s.w}in`);
  page.style.setProperty("--page-h", `${s.h}in`);
  const nudge = opts.preview ? { x: 0, y: 0 } : settings.nudge;
  spots.forEach((it, i) => {
    if (!it && !opts.preview && !opts.test) return;
    const pos = spotPosition(s, i, nudge);
    const spot = document.createElement("div");
    spot.className = "spot";
    spot.classList.toggle("is-short", s.lh < 0.75);
    spot.style.setProperty("--x", `${pos.x}in`);
    spot.style.setProperty("--y", `${pos.y}in`);
    spot.style.setProperty("--lw", `${s.lw}in`);
    spot.style.setProperty("--lh", `${s.lh}in`);
    if (it) spot.append(buildLabel(it, s));
    if (opts.preview && opts.first && !s.roll) {
      spot.classList.toggle("is-used", i < state.start - 1);
      spot.title = `Start at label ${i + 1}`;
      spot.addEventListener("click", () => setStart(i + 1));
    }
    page.append(spot);
  });
  return page;
}

/** @param {ListItem} it @param {import("../shared/sheets.js").Sheet} s */
function buildLabel(it, s) {
  const t = (tag, cls, text) => {
    const n = document.createElement(tag);
    n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const label = t("div", "label");
  const r = encoded(it.code);
  if (!r.ok) {
    label.append(t("p", "label-problem", r.error));
    return label;
  }
  // Name and price share the top line; the option goes under them.
  const name = settings.show.name ? it.name : "";
  const variant = settings.show.variant ? it.variant : "";
  const price = settings.show.price ? formatPrice(it.price, settings.currency) : "";
  if (name || price) {
    const top = t("div", "label-top");
    top.append(t("p", "label-name", name), t("p", "label-price", price));
    label.append(top);
  }
  if (variant) label.append(t("p", "label-variant", variant));
  const code = t("div", "label-code");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "label-bars");
  svg.setAttribute("viewBox", `0 0 ${r.modules.length} 1`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Barcode ${r.text}`);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", r.path);
  path.setAttribute("fill", "#000");
  svg.append(path);
  svg.style.setProperty("--bars-max", `${r.modules.length * MAX_MODULE_IN}in`);
  code.append(svg);
  if (settings.show.digits) code.append(t("p", "label-digits", r.text));
  label.append(code);
  return label;
}

/** @param {number} n */
function setStart(n) {
  const per = labelsPerPage(sheet());
  state.start = Math.max(1, Math.min(per, Math.floor(n) || 1));
  el.start.value = String(state.start);
  render();
}

// ---------- Print and save ----------

const pageRule = new CSSStyleSheet();
document.adoptedStyleSheets = [...document.adoptedStyleSheets, pageRule];

/** Builds every page at true size for printing or the PDF. */
async function preparePrint() {
  const s = sheet();
  pageRule.replaceSync(`@page { size: ${s.w}in ${s.h}in; margin: 0; }`);
  if (state.testPage) {
    el.printRoot.replaceChildren(buildPage(new Array(labelsPerPage(s)).fill(null), s, { test: true }));
  } else {
    el.printRoot.replaceChildren(...layoutPages().pages.map((p) => buildPage(p, s)));
  }
  await document.fonts.ready;
  return s;
}

let queue = Promise.resolve();
/** Runs print/save one at a time. @param {() => Promise<void>} fn */
function enqueue(fn) {
  const run = queue.then(async () => {
    state.busy = true;
    render();
    try {
      await fn();
    } catch (err) {
      setStatus(`Something went wrong: ${err instanceof Error ? err.message : err}`, true);
    } finally {
      el.printRoot.replaceChildren();
      state.busy = false;
      state.testPage = false;
      render();
    }
  });
  queue = run;
  return run;
}

const canOutput = () => !state.busy && layoutPages().pages.length > 0;

function printLabels() {
  if (!canOutput()) return;
  return enqueue(async () => {
    const s = await preparePrint();
    setStatus(`Opening the print dialog… Choose your printer and keep the scale at 100% (Actual size)${s.roll ? ` with ${s.lw} × ${s.lh} in labels` : ""}.`);
    const r = await window.api.print(s.paper);
    setStatus(r.printed ? "Sent to the printer." : r.reason === "cancelled" ? "" : `Didn't print: ${r.reason}`, !r.printed && r.reason !== "cancelled");
  });
}

function printTest() {
  if (state.busy || sheet().roll) return;
  return enqueue(async () => {
    state.testPage = true;
    const s = await preparePrint();
    setStatus("Print the test on plain paper at 100% scale, then hold it over a label sheet.");
    const r = await window.api.print(s.paper);
    setStatus(r.printed ? "Test sent to the printer." : r.reason === "cancelled" ? "" : `Didn't print: ${r.reason}`, !r.printed && r.reason !== "cancelled");
  });
}

function saveLabels() {
  if (!canOutput()) return;
  return enqueue(async () => {
    const s = await preparePrint();
    const today = new Date().toISOString().slice(0, 10);
    const r = await window.api.savePdf(s.paper, `labels-${today}`);
    setStatus(r.saved ? `Saved to ${r.path}` : "");
  });
}

function setStatus(text, isError = false) {
  el.status.textContent = text;
  el.status.classList.toggle("is-error", isError);
}

// ---------- Settings controls ----------

for (const [id, s] of Object.entries(SHEETS)) el.sheet.add(new Option(s.name, id));
for (const [id, name] of Object.entries(KINDS)) el.kind.add(new Option(name, id));
el.sheet.value = settings.sheet;
el.kind.value = settings.kind;
el.showName.checked = settings.show.name;
el.showVariant.checked = settings.show.variant;
el.showPrice.checked = settings.show.price;
el.showDigits.checked = settings.show.digits;
el.currency.value = settings.currency;
el.nudgeX.value = String(settings.nudge.x);
el.nudgeY.value = String(settings.nudge.y);

el.sheet.addEventListener("change", () => {
  settings.sheet = el.sheet.value;
  setStart(1);
  remember();
});
el.kind.addEventListener("change", () => {
  settings.kind = el.kind.value;
  renderItems();
  render();
  remember();
});
el.start.addEventListener("change", () => setStart(Number(el.start.value)));
for (const [box, key] of [
  [el.showName, "name"],
  [el.showVariant, "variant"],
  [el.showPrice, "price"],
  [el.showDigits, "digits"],
]) {
  box.addEventListener("change", () => {
    settings.show[key] = box.checked;
    render();
    remember();
  });
}
el.currency.addEventListener("input", () => {
  settings.currency = el.currency.value.slice(0, 4);
  renderSoon();
  remember();
});
for (const [input, axis] of [
  [el.nudgeX, "x"],
  [el.nudgeY, "y"],
]) {
  input.addEventListener("change", () => {
    settings.nudge[axis] = clampNudge(input.value);
    input.value = String(settings.nudge[axis]);
    remember();
  });
}

// ---------- Adding items ----------

/** @param {File|undefined} file */
async function openFile(file) {
  if (!file) return;
  if (file.size > MAX_FILE_BYTES) {
    setStatus(`${file.name} is larger than 50 MB.`, true);
    return;
  }
  try {
    importFile({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), true);
  }
}

el.browse.addEventListener("click", () => el.file.click());
el.file.addEventListener("change", () => {
  const f = el.file.files?.[0];
  el.file.value = "";
  openFile(f);
});
el.add.addEventListener("click", () => {
  if (items.length >= MAX_ITEMS) return setStatus(`The list is full at ${MAX_ITEMS} items.`, true);
  items.unshift({ code: "", name: "", variant: "", price: "", copies: 1 });
  renderItems();
  render();
  remember();
  el.items.querySelector(".item-code")?.focus();
});

// "Clear list" asks for a second click instead of a dialog.
let clearArmed = 0;
el.clear.addEventListener("click", () => {
  if (!clearArmed) {
    el.clear.textContent = `Click again to remove all ${items.length}`;
    clearArmed = window.setTimeout(() => {
      clearArmed = 0;
      el.clear.textContent = "Clear list";
    }, 4000);
    return;
  }
  clearTimeout(clearArmed);
  clearArmed = 0;
  el.clear.textContent = "Clear list";
  items = [];
  state.file = null;
  renderColumns();
  renderItems();
  render();
  remember();
  setStatus("List cleared.");
});

// Rows copied from a spreadsheet can be pasted anywhere outside a text box.
document.addEventListener("paste", (e) => {
  const target = /** @type {HTMLElement} */ (e.target);
  if (target.closest("input, textarea, select")) return;
  const text = e.clipboardData?.getData("text/plain") ?? "";
  if (!text.trim()) return;
  e.preventDefault();
  const r = itemsFromPaste(rowsOf(text));
  if (!r.items.length) return setStatus("Nothing to add from what you pasted.", true);
  addItems(r.items, "Pasted: ");
});

// Feedback menu: the main process opens a ready-made email in the user's mail app.
const feedbackMenu = $("feedback-menu");
feedbackMenu.addEventListener("click", async (e) => {
  const kind = e.target.closest("[data-feedback]")?.dataset.feedback;
  if (!kind) return;
  feedbackMenu.hidePopover();
  try {
    await window.api.feedback(kind);
    setStatus("Opening your email app… If nothing opens, write to support@ravenburst.com.");
  } catch (err) {
    setStatus(`Couldn't open your email app. Write to support@ravenburst.com. (${err instanceof Error ? err.message : err})`, true);
  }
});

el.print.addEventListener("click", printLabels);
el.save.addEventListener("click", saveLabels);
el.testPrint.addEventListener("click", printTest);

document.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || e.altKey || e.shiftKey) return;
  const k = e.key.toLowerCase();
  if (k === "p") {
    e.preventDefault();
    printLabels();
  } else if (k === "s") {
    e.preventDefault();
    saveLabels();
  } else if (k === "o") {
    e.preventDefault();
    el.file.click();
  }
});

// A file can be dropped anywhere in the window.
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
window.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  if (dragDepth++ === 0) {
    el.veil.hidden = false;
    el.drop.classList.add("is-over");
  }
});
window.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
});
const endDrag = () => {
  dragDepth = 0;
  el.veil.hidden = true;
  el.drop.classList.remove("is-over");
};
window.addEventListener("dragleave", (e) => {
  if (!hasFiles(e)) return;
  if (--dragDepth <= 0) endDrag();
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  endDrag();
  openFile(e.dataTransfer?.files?.[0]);
});
let resizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(render, 150);
});

renderItems();
render();

// Test hooks for `npm run smoke`.
// @ts-ignore
window.__smokeReady = document.fonts.ready.then(() => true);
// @ts-ignore
window.__smokeLoad = async (name, data) => {
  try {
    const before = items.length;
    const added = importFile({ name, bytes: new Uint8Array(data) });
    await document.fonts.ready;
    return {
      added,
      items: items.length,
      labels: layoutPages().labels,
      bad: items.slice(before).filter((it) => !encoded(it.code).ok).map((it) => it.code),
      error: el.status.classList.contains("is-error") ? el.status.textContent : "",
    };
  } catch (err) {
    return { added: 0, items: items.length, labels: 0, bad: [], error: err instanceof Error ? err.message : String(err) };
  }
};
// @ts-ignore
window.__smokeSheets = () => Object.keys(SHEETS);
// @ts-ignore
window.__smokeSheet = async (id, start) => {
  settings.sheet = id;
  el.sheet.value = id;
  setStart(start);
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // painted before the screenshot
  const r = layoutPages();
  return { labels: r.labels, pages: r.pages.length, thin: thinCodes() };
};
// Shows item i's label alone, enlarged, so the smoke test can photograph and scan it.
// @ts-ignore
window.__smokeCloseup = async (i, zoom) => {
  const s = sheet();
  const list = goodItems();
  document.getElementById("closeup")?.remove();
  if (i >= list.length) return null;
  const box = document.createElement("div");
  box.id = "closeup";
  box.style.cssText = `position:fixed;left:0;top:0;z-index:99;background:#fff;zoom:${zoom}`;
  const page = buildPage([list[i]], { ...s, cols: 1, rows: 1, w: s.lw, h: s.lh, top: 0, left: 0 });
  box.append(page);
  document.body.append(box);
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const r = page.getBoundingClientRect();
  return { x: Math.floor(r.left), y: Math.floor(r.top), w: Math.ceil(r.width), h: Math.ceil(r.height), text: encoded(list[i].code).text };
};
// @ts-ignore
window.__smokeEndCloseup = () => document.getElementById("closeup")?.remove();
// @ts-ignore
window.__smokePreparePrint = () => preparePrint().then(() => true);
// @ts-ignore
window.__smokeEndPrint = () => el.printRoot.replaceChildren();
