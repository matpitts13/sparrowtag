// Sparrowtag: main process. Serves the window's files from app://sparrowtag/ (ES
// modules under a strict Content Security Policy) and registers the IPC calls
// in ipc.js. Nothing in the window touches the disk directly.
import { app, BrowserWindow, net, protocol } from "electron";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerIpc } from "./ipc.js";
import { resolveAppUrl, servedFolders } from "./serve.js";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.join(SRC, "..");
const SERVED = servedFolders(SRC, ROOT);

if (process.env.SPARROWTAG_USER_DATA) app.setPath("userData", process.env.SPARROWTAG_USER_DATA);

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

function serveApp() {
  protocol.handle("app", (request) => {
    const file = resolveAppUrl(request.url, SERVED);
    if (!file) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 820,
    minHeight: 560,
    title: "Sparrowtag",
    icon: path.join(ROOT, "build", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(SRC, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  // The window never opens popups or navigates away (a stray drop would otherwise open the file).
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadURL("app://sparrowtag/renderer/index.html");
  if (process.env.SPARROWTAG_SMOKE) smokeTest(win, process.env.SPARROWTAG_SMOKE, process.env.SPARROWTAG_SMOKE_FILES);
}

/**
 * `npm run smoke`: imports each file as if dropped, prints every sheet, reports
 * console errors, and saves a screenshot and the print-path PDF for each.
 * @param {BrowserWindow} win
 * @param {string} outFile screenshot path (smoke.png)
 * @param {string|undefined} files paths separated by "|"
 */
function smokeTest(win, outFile, files) {
  const problems = [];
  win.webContents.on("console-message", (e) => {
    const level = e.level ?? "info";
    if (level === "error" || level === "warning") problems.push(`${level}: ${e.message}`);
  });
  win.webContents.on("render-process-gone", (_e, d) => problems.push(`renderer gone: ${d.reason}`));
  win.webContents.once("did-finish-load", async () => {
    const fs = await import("node:fs");
    const js = (code) => win.webContents.executeJavaScript(code);
    const out = (suffix) => outFile.replace(/\.png$/, suffix);
    try {
      await js("window.__smokeReady");
      await new Promise((r) => setTimeout(r, 800)); // the first frame must be painted before it can be captured
      fs.writeFileSync(out("-empty.png"), (await win.webContents.capturePage()).toPNG());
      // Each file is imported on top of the last (the list grows), then every
      // sheet is printed to PDF with the whole list.
      for (const [i, f] of (files || "").split("|").filter(Boolean).entries()) {
        const data = [...fs.readFileSync(f)];
        const r = await js(`window.__smokeLoad(${JSON.stringify(path.basename(f))}, ${JSON.stringify(data)})`);
        console.log(`${path.basename(f)}: +${r.added} items (${r.items} in the list, ${r.labels} labels), bad codes: ${r.bad.join(", ") || "none"}`);
        if (r.error) problems.push(`${path.basename(f)}: ${r.error}`);
        if (!r.added) problems.push(`${path.basename(f)}: no items found`);
        fs.writeFileSync(out(`-file${i}.png`), (await win.webContents.capturePage()).toPNG());
      }
      const sheets = await js("window.__smokeSheets()");
      for (const [i, sheet] of sheets.entries()) {
        const r = await js(`window.__smokeSheet(${JSON.stringify(sheet)}, ${i === 0 ? 4 : 1})`);
        console.log(`${sheet}: ${r.labels} labels on ${r.pages} pages, thin barcodes: ${r.thin}`);
        if (!r.pages) problems.push(`${sheet}: nothing to print`);
        await new Promise((res) => setTimeout(res, 400)); // capturePage can return the previous frame
        fs.writeFileSync(out(`-${sheet}.png`), (await win.webContents.capturePage()).toPNG());
        await js("window.__smokePreparePrint()");
        const pdf = await win.webContents.printToPDF({ printBackground: true, margins: { marginType: "none" }, preferCSSPageSize: true });
        fs.writeFileSync(out(`-${sheet}-print.pdf`), pdf);
        await js("window.__smokeEndPrint()");
      }
      await js(`document.querySelector(".side").scrollTop = 520`);
      await new Promise((res) => setTimeout(res, 400));
      fs.writeFileSync(out("-items.png"), (await win.webContents.capturePage()).toPNG());
      await scanLabels(js, win, problems, out);
      await js(`document.getElementById("feedback-menu").showPopover()`);
      await new Promise((r) => setTimeout(r, 200));
      fs.writeFileSync(out("-feedback.png"), (await win.webContents.capturePage()).toPNG());
      await js(`document.getElementById("feedback-menu").hidePopover()`);
    } catch (err) {
      problems.push(`smoke crashed: ${err instanceof Error ? err.message : err}`);
    }
    console.log(problems.length ? `SMOKE problems:\n${problems.join("\n")}` : "SMOKE ok: no console errors");
    app.exit(problems.length ? 1 : 0);
  });
}

/**
 * Photographs every label, enlarged as a 300 dpi printer would draw it, and
 * reads it with ZXing (a real barcode reader, installed for tests only).
 * @param {(code: string) => Promise<any>} js
 * @param {BrowserWindow} win
 * @param {string[]} problems
 * @param {(suffix: string) => string} out
 */
async function scanLabels(js, win, problems, out) {
  let zx;
  try {
    zx = await import("@zxing/library");
  } catch {
    console.log("scan: skipped (@zxing/library isn't installed here)");
    return;
  }
  const fs = await import("node:fs");
  const reader = new zx.MultiFormatReader();
  reader.setHints(new Map([[zx.DecodeHintType.TRY_HARDER, true]]));
  // 300 dpi ÷ 96 css px per inch: roughly what a 300 dpi printer puts on paper.
  for (const [sheet, zoom] of [["avery5160", 3.125], ["l7651", 3.125], ["avery5167", 3.125], ["roll2x1", 3.125]]) {
    await js(`window.__smokeSheet(${JSON.stringify(sheet)}, 1)`);
    let ok = 0;
    for (let i = 0; ; i++) {
      const rect = await js(`window.__smokeCloseup(${i}, ${zoom})`);
      if (!rect) break;
      const img = await win.webContents.capturePage({ x: rect.x, y: rect.y, width: rect.w, height: rect.h });
      const { width, height } = img.getSize();
      const bgra = img.toBitmap();
      const lum = new Uint8ClampedArray(width * height);
      for (let p = 0; p < width * height; p++) lum[p] = (bgra[p * 4] + bgra[p * 4 + 1] + bgra[p * 4 + 2]) / 3;
      let text = "";
      try {
        text = reader.decode(new zx.BinaryBitmap(new zx.HybridBinarizer(new zx.RGBLuminanceSource(lum, width, height)))).getText();
      } catch {
        text = "(unreadable)";
      }
      if (text === rect.text) ok++;
      else {
        problems.push(`scan ${sheet} label ${i + 1}: expected ${rect.text}, read ${text}`);
        fs.writeFileSync(out(`-scan-${sheet}-${i + 1}.png`), img.toPNG());
      }
      if (i === 0) fs.writeFileSync(out(`-closeup-${sheet}.png`), img.toPNG());
    }
    console.log(`scan ${sheet}: ${ok} labels read correctly`);
  }
  await js("window.__smokeEndCloseup()");
}

app.setAppUserModelId("app.flockton.sparrowtag");

if (!process.env.SPARROWTAG_SMOKE && !app.requestSingleInstanceLock()) app.exit(0);
app.on("second-instance", () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});
// The app never asks for camera, microphone, location or notifications.
app.on("web-contents-created", (_e, contents) => {
  contents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
});

app.whenReady().then(() => {
  serveApp();
  registerIpc();
  createWindow();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
