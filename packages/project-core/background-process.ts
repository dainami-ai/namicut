import { spawn, type ChildProcess } from "node:child_process";

// Keep the owner pipe responsive even when FFmpeg is paused. A killed editor
// closes the pipe automatically. Only the supervisor's own child is signalled.
// Arguments (including media paths) are passed verbatim, never through a shell.
const supervisor = `
  const child = require("node:child_process").spawn(process.argv[2], process.argv.slice(3), {
    windowsHide: true, stdio: ["ignore", "inherit", "inherit"]
  });
  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    if (process.platform !== "win32") child.kill("SIGCONT");
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 1500).unref();
  }
  process.on("SIGTERM", stop);
  process.stdin.on("end", stop).on("error", stop).on("data", chunk => {
    if (!stopping && process.platform !== "win32") child.kill(chunk.at(-1) === 1 ? "SIGSTOP" : "SIGCONT");
  });
  child.on("error", e => { console.error(e.message); process.exit(1); });
  child.on("close", code => {
    // Publication happens in the owner, only after a successful exit.
    if (stopping && process.argv[1]) {
      try { require("node:fs").rmSync(process.argv[1], { recursive: true, force: true }); } catch {}
    }
    process.exit(stopping ? 1 : code ?? 1);
  });
`;

export function backgroundProcess(binary: string, args: string[], partial = "") {
  const child = spawn(process.execPath, ["-e", supervisor, "--", partial, binary, ...args], {
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  child.stdin.on("error", () => {}); // The job may already have exited.
  return child;
}

export function pauseBackground(child: ChildProcess | undefined, paused: boolean) {
  // Windows has no POSIX process suspension. Let the active job finish.
  if (process.platform === "win32") return;
  if (child?.stdin?.writable) child.stdin.write(Buffer.from([paused ? 1 : 0]));
  else if (child && !child.stdin) child.kill(paused ? "SIGSTOP" : "SIGCONT");
}
