// Packaged child exports enter the same executable without opening another editor or bridge.
if (process.argv.includes("--namicut-export-worker")) {
  // Workers are background processes: never a Dock icon or app-switcher entry, from the first line.
  const { app } = require("electron");
  if (process.platform === "darwin") {
    app.setActivationPolicy?.("prohibited");
    app.dock?.hide();
  }
  require("./export-worker.cjs");
}
else require("./desktop.cjs");
