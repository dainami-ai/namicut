// Run from the product checkout with node_modules/.bin/electron tests/agent-light-scroll.electron.cjs.
const { app, BrowserWindow } = require("electron");
const { build } = require("esbuild");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "namicut-agent-light-"));
app.setPath("userData", path.join(dir, "profile"));
app.on("window-all-closed", () => {});
async function check() {
  await build({ entryPoints: [path.join(__dirname, "fixtures/agent-light-scroll.jsx")], bundle: true,
    outfile: path.join(dir, "ui.js"), define: { "process.env.NODE_ENV": '"production"' } });
  const page = path.join(dir, "index.html");
  fs.writeFileSync(page, '<link rel="stylesheet" href="ui.css"><main style="position:relative"></main><script src="ui.js"></script>');
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  try {
    await win.loadFile(page);
    const { before, after, scroll } = await win.webContents.executeJavaScript("window.checkScroll()");
    assert.deepEqual(scroll, [65, 17]);
    assert.ok(Math.abs(before[0] - before[2]) <= 3 && Math.abs(before[1] - 14) <= 2, "arrow tip rides the clip's right edge");
    assert.deepEqual(after, before, "the clip edge and visible arrow tip move together in the scroll frame");
    const { jumped, disabled, calls, delivered, removed } = await win.webContents.executeJavaScript("window.checkLight()");
    assert.equal(jumped, 16000000, "the off-screen marker jumps to the edited span");
    assert.equal(disabled, true, "turning off Agent light removes pointers and suppresses new effects");
    assert.deepEqual([calls, delivered, removed], [1, 3, 1], "one subscription serves the window until the final listener leaves");
    console.log("Passed: the agent cursor rides the clip edge and follows scrolling in the same frame.");
  } finally { win.destroy(); }
}
app.whenReady().then(check).then(() => app.exit(0), e => { console.error(e); app.exit(1); });
app.on("quit", () => fs.rmSync(dir, { recursive: true, force: true }));
