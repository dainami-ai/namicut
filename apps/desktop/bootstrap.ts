// Packaged child exports enter the same executable without opening another editor or bridge.
if (process.argv.includes("--namicut-export-worker"))
  require("./export-worker.cjs");
else require("./desktop.cjs");
