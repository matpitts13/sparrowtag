// The bridge between the window and the main process: three named calls,
// nothing else. (CommonJS, because sandboxed preloads can't be ES modules.)
const { contextBridge, ipcRenderer } = require("electron");

async function call(channel, payload) {
  const r = await ipcRenderer.invoke(channel, payload);
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

contextBridge.exposeInMainWorld("api", {
  savePdf: (paper, name) => call("sparrowtag:save-pdf", { paper, name }),
  print: (paper) => call("sparrowtag:print", { paper }),
  feedback: (kind) => call("sparrowtag:feedback", { kind }),
});
