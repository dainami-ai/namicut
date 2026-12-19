// Developer tooling only. There is deliberately no "clean this path" API.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");

async function withScratch(work) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "namicut-"));
  console.error("Temporary run folder:", root);
  // Hold the directory open so even a removed folder cannot have its inode reused.
  const fd = fs.openSync(root, fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  const original = fs.fstatSync(fd);
  function owned() {
    const current = fs.lstatSync(root, { throwIfNoEntry: false });
    return current?.isDirectory() && current.dev === original.dev &&
      current.ino === original.ino && fs.realpathSync(root) === root;
  }
  try {
    await work(root);
    if (!owned()) throw Error("Temporary folder changed during the run");
    fs.rmSync(root, { recursive: true, maxRetries: 3 });
  } catch (error) {
    try {
      if (!owned()) throw Error("Unknown folder");
      const size = spawnSync("/usr/bin/du", ["-sk", root], { encoding: "utf8" });
      const usage = size.status === 0 ? size.stdout.split(/\s/)[0] + " KiB" : "size unknown";
      console.error(`Retained for investigation (${usage}):`, root);
    } catch {
      console.error("Cannot verify temporary folder. Check manually:", root);
    }
    throw error;
  } finally {
    fs.closeSync(fd);
  }
}

// An interrupted run may have surviving workers. Only a successful exit permits cleanup.
async function runTest(args, { electron = false } = {}) {
  await withScratch(async root => {
    const profile = path.join(root, "profile");
    const command = electron ? require("electron") : process.execPath;
    const child = spawn(command, electron ? [...args, "--user-data-dir=" + profile] : args, {
      stdio: "inherit",
      env: { ...process.env, TMPDIR: root, NAMI_USER_DATA: profile, NAMI_AGENT_HOME: path.join(root, "agent") },
    });
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
    let interrupted;
    function forward(signal) {
      interrupted = signal;
      child.kill(signal);
    }
    for (const signal of signals) process.on(signal, forward);
    try {
      const [code, signal] = await once(child, "close");
      const stopped = interrupted || signal;
      if (stopped || code !== 0) {
        process.exitCode = stopped ? 128 + os.constants.signals[stopped] : code ?? 1;
        throw Error("Test worker stopped with " + (stopped || code));
      }
    } finally {
      for (const signal of signals) process.off(signal, forward);
    }
  }).catch(error => {
    console.error(error.message);
    process.exitCode ||= 1;
  });
}

module.exports = { withScratch, runTest };

// Opt in a one-off Node QA script. Arguments always go to Node, never to cleanup.
if (require.main === module) {
  if (!process.argv[2]) throw Error("Expected a disposable QA script");
  void runTest(process.argv.slice(2));
}
