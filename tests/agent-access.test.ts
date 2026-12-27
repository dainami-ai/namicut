import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import {
  connector,
  readAccess,
  setupText,
  shouldRestore,
  writeAccess,
} from "../apps/desktop/agent-access";
import { NOT_RUNNING, callEditor } from "../packages/mcp/client";

async function temp() {
  return mkdtemp(path.join(os.tmpdir(), "namicut-access-"));
}

test("agent access is off until the user turns it on, and is remembered per workspace", async () => {
  const dir = await temp();
  try {
    const file = path.join(dir, "agent-access.json");
    assert.equal(await readAccess(file), null);
    assert.equal(shouldRestore(await readAccess(file), "/w"), false);
    await writeFile(file, "{not json");
    assert.equal(await readAccess(file), null);
    await writeAccess(file, true, "/w");
    const on = await readAccess(file);
    assert.equal(on?.enabled, true);
    assert.equal(shouldRestore(on, "/w"), true);
    assert.equal(shouldRestore(on, "/other"), false, "access never follows into another workspace");
    assert.equal(shouldRestore(on, ""), false);
    await writeAccess(file, false, "/w");
    assert.equal(shouldRestore(await readAccess(file), "/w"), false, "turned off stays off");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("setup runs the NamiCut binary as Node, so agents need no separate Node install", () => {
  const c = connector("/Applications/NamiCut.app/Contents/MacOS/NamiCut", "/R/mcp.cjs", "/U/mcp-connection.json");
  assert.deepEqual(c, {
    command: "/Applications/NamiCut.app/Contents/MacOS/NamiCut",
    args: ["/R/mcp.cjs", "--connection", "/U/mcp-connection.json"],
    env: { ELECTRON_RUN_AS_NODE: "1" },
  });
  const claude = setupText("claude", c, false);
  assert.match(claude, /^claude mcp add-json --scope user namicut '/);
  assert.deepEqual(JSON.parse(claude.slice(claude.indexOf("'") + 1, -1)), { type: "stdio", ...c });
  assert.equal(
    setupText("codex", c, false),
    "codex mcp add namicut --env ELECTRON_RUN_AS_NODE=1 -- '/Applications/NamiCut.app/Contents/MacOS/NamiCut' '/R/mcp.cjs' '--connection' '/U/mcp-connection.json'",
  );
  assert.deepEqual(JSON.parse(setupText("json", c)), { mcpServers: { namicut: c } });
  const spaced = connector("/Apps/It's NamiCut/NamiCut", "/R/mcp.cjs", "/U/c.json");
  const win = connector("C:\\Users\\A B\\NamiCut.exe", "C:\\R\\mcp.cjs", "C:\\U\\c.json");
  for (const client of ["claude", "codex"]) {
    const line = setupText(client, win, true);
    assert.doesNotMatch(line, /'/);
    assert.ok(line.endsWith('--env ELECTRON_RUN_AS_NODE=1 -- "C:\\Users\\A B\\NamiCut.exe" "C:\\R\\mcp.cjs" "--connection" "C:\\U\\c.json"'), line);
  }
  assert.match(setupText("codex", spaced, false), /'\/Apps\/It'\\''s NamiCut\/NamiCut'/);
});

test("the connector explains a closed NamiCut instead of a raw network error", async () => {
  const dir = await temp();
  try {
    const file = path.join(dir, "mcp-connection.json");
    await assert.rejects(callEditor(file, "editor_state", {}), { message: NOT_RUNNING });
    const port = await new Promise<number>((resolve) => {
      const s = createServer();
      s.listen(0, "127.0.0.1", () => {
        const p = (s.address() as any).port;
        s.close(() => resolve(p));
      });
    });
    await writeFile(file, JSON.stringify({ url: `http://127.0.0.1:${port}/tools`, token: "t" }));
    await assert.rejects(callEditor(file, "editor_state", {}), { message: NOT_RUNNING });
    await writeFile(file, JSON.stringify({ url: "http://example.com/tools", token: "t" }));
    await assert.rejects(callEditor(file, "editor_state", {}), /must be local/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the connector picks up a restarted NamiCut's new key without new setup", async () => {
  const dir = await temp();
  try {
    const file = path.join(dir, "mcp-connection.json");
    await writeFile(file, JSON.stringify({ url: "http://127.0.0.1:1/tools", token: "old" }));
    const seen: string[] = [];
    const fake = (async (_url: string, init: any) => {
      seen.push(init.headers.authorization);
      if (init.headers.authorization === "Bearer old") {
        // NamiCut restarted between reading the file and sending the request.
        await writeFile(file, JSON.stringify({ url: "http://127.0.0.1:1/tools", token: "new" }));
        return new Response("", { status: 401 });
      }
      return Response.json({ ok: true, session: init.headers["x-namicut-session"] });
    }) as typeof fetch;
    assert.deepEqual(await callEditor(file, "editor_state", {}, { "x-namicut-session": "s1" }, fake), { ok: true, session: "s1" });
    assert.deepEqual(seen, ["Bearer old", "Bearer new"]);
    const failing = (async () => Response.json({ error: "Project changed" }, { status: 400 })) as typeof fetch;
    await assert.rejects(callEditor(file, "editor_edit", {}, {}, failing), { message: "Project changed" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
