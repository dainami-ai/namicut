import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { connectApp, disconnectApp, listApps, type AppDeps } from "../apps/desktop/agent-apps";
import { AgentSetup } from "../apps/desktop/agent-setup";
import { agentDirectory, installLink } from "../apps/desktop/agent-directory";
import { agentSetupAction, manualSetup } from "../apps/desktop/agent-formats";
import { agentName, connector } from "../apps/desktop/agent-access";

const c = connector("/Applications/NamiCut.app/Contents/MacOS/NamiCut", "/Applications/NamiCut.app/Contents/Resources/mcp.cjs", "/U/mcp-connection.json");

/** A fake Mac: a temporary home folder and fake agent CLIs that record their arguments. */
async function fakeMac(installed: string[]) {
  const home = await mkdtemp(path.join(os.tmpdir(), "namicut-apps-"));
  const calls: string[][] = [];
  const deps: AppDeps = {
    home,
    which: async (cmd) => (installed.includes(cmd) ? `/bin/${cmd}` : ""),
    run: async (cmd, args) => {
      calls.push([cmd, ...args]);
      // Behave like the real CLIs, which were checked against a throwaway home folder.
      if (cmd === "/bin/claude") {
        const file = path.join(home, ".claude.json");
        const v = JSON.parse(await readFile(file, "utf8").catch(() => "{}"));
        v.mcpServers ||= {};
        if (args[1] === "add-json") v.mcpServers.namicut = JSON.parse(args[5]);
        else delete v.mcpServers.namicut;
        await writeFile(file, JSON.stringify(v));
      }
      if (cmd === "/bin/codex") {
        const file = path.join(home, ".codex", "config.toml");
        await mkdir(path.dirname(file), { recursive: true });
        const keep = "[mcp_servers.other]\ncommand = \"x\"\n";
        await writeFile(file, args[1] === "add" ? keep + `\n[mcp_servers.namicut]\ncommand = "${args.at(-4)}"\nargs = ["${args.at(-3)}", "--connection", "${args.at(-1)}"]\n\n[mcp_servers.namicut.env]\nELECTRON_RUN_AS_NODE = "1"\n` : keep);
      }
    },
  };
  return { home, calls, deps };
}

test("NamiCut lists managed agent apps and only offers Connect for installed ones", async () => {
  const { home, deps } = await fakeMac(["claude", "codex"]);
  try {
    await mkdir(path.join(home, ".kimi-code"), { recursive: true });
    const apps = await listApps(deps, c);
    assert.deepEqual(apps.map((a) => [a.name, a.installed, a.connected]), [
      ["Claude Code", true, false],
      ["Codex", true, false],
      ["Antigravity", false, false],
      ["Grok", false, false],
      ["Kimi", true, false],
      ["OpenCode", false, false],
      ["Muse Code", false, false],
    ]);
    assert.equal(apps[0].file, "~" + path.sep + ".claude.json");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("Connect uses each app's own command with the no-Node connector, and Disconnect removes only NamiCut", async () => {
  const { home, calls, deps } = await fakeMac(["claude", "codex", "agy", "grok"]);
  try {
    await connectApp("claude", deps, c);
    assert.deepEqual(calls.at(-1), ["/bin/claude", "mcp", "add-json", "--scope", "user", "namicut", JSON.stringify({ type: "stdio", ...c })]);
    await connectApp("codex", deps, c);
    assert.deepEqual(calls.at(-1), ["/bin/codex", "mcp", "add", "namicut", "--env", "ELECTRON_RUN_AS_NODE=1", "--", c.command, ...c.args]);
    let apps = await listApps(deps, c);
    assert.deepEqual(apps.filter((a) => a.connected).map((a) => [a.id, a.outdated]), [["claude", false], ["codex", false]]);
    // NamiCut moved: the old entry is reported as outdated, and Connect refreshes it.
    const moved = connector("/Apps/NamiCut.app/Contents/MacOS/NamiCut", "/Apps/NamiCut.app/Contents/Resources/mcp.cjs", "/U/mcp-connection.json");
    assert.equal((await listApps(deps, moved)).find((a) => a.id === "claude")!.outdated, true);
    await disconnectApp("codex", deps, c);
    assert.match(await readFile(path.join(home, ".codex", "config.toml"), "utf8"), /mcp_servers\.other/, "other tools stay");
    apps = await listApps(deps, c);
    assert.equal(apps.find((a) => a.id === "codex")!.connected, false);
    // Antigravity and Grok take the flags before the name, as their CLIs require.
    await connectApp("antigravity", deps, c).catch(() => {});
    assert.deepEqual(calls.at(-1), ["/bin/agy", "mcp", "add", "--env", "ELECTRON_RUN_AS_NODE=1", "namicut", "--", c.command, ...c.args]);
    await connectApp("grok", deps, c).catch(() => {});
    assert.deepEqual(calls.at(-1), ["/bin/grok", "mcp", "add", "--scope", "user", "-e", "ELECTRON_RUN_AS_NODE=1", "namicut", "--", c.command, ...c.args]);
    // A command that reports success but saves nothing is reported, not shown as connected.
    await assert.rejects(connectApp("grok", deps, c), /did not save NamiCut/);
    const none = await fakeMac([]);
    await assert.rejects(connectApp("claude", none.deps, c), /not installed/);
    await rm(none.home, { recursive: true, force: true });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("Kimi's settings file gains one entry, keeps everything else without duplicating other credentials", async () => {
  const { home, deps } = await fakeMac([]);
  try {
    const file = path.join(home, ".kimi-code", "mcp.json");
    await mkdir(path.dirname(file), { recursive: true });
    const original = { theme: "dark", mcpServers: { github: { command: "gh-mcp" } } };
    await writeFile(file, JSON.stringify(original));
    await connectApp("kimi", deps, c);
    const after = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(after.mcpServers.github, original.mcpServers.github);
    assert.deepEqual(after.mcpServers.namicut, c);
    assert.equal(after.theme, "dark");
    await assert.rejects(readFile(file + ".before-namicut"), { code: "ENOENT" });
    assert.equal((await listApps(deps, c)).find((a) => a.id === "kimi")!.connected, true);
    await disconnectApp("kimi", deps, c);
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), original);
    await writeFile(file, "[]");
    await assert.rejects(connectApp("kimi", deps, c), /left it unchanged/);
    assert.equal(await readFile(file, "utf8"), "[]");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("repair compares actual arguments and environment, checks the reviewed entry, and keeps unrelated settings", async () => {
  const { home, deps, calls } = await fakeMac(["codex"]);
  try {
    deps.codexHome = path.join(home, "second profile");
    const file = path.join(deps.codexHome, "config.toml");
    await mkdir(deps.codexHome);
    const unrelated = '[mcp_servers.other]\ncommand = "a"\n';
    const settings = '[mcp_servers.namicut]\ncommand = ' + JSON.stringify(c.command)
      + '\nargs = [\n' + c.args.map(v => JSON.stringify(v) + ",").join("\n")
      + '\n]\n[mcp_servers.namicut.env]\nELECTRON_RUN_AS_NODE = "0"\n';
    await writeFile(file, settings + unrelated);
    const row = (await listApps(deps, c))[1];
    assert.equal(row.outdated, true);
    assert.equal(row.available, true);
    const next = { ...c, env: { ...c.env, NAMICUT_SETUP_ID: "31743c49-585a-488b-a344-620ba06571f7" } };
    const changed = settings.replace("NamiCut.app", "Moved.app");
    await writeFile(file, changed);
    await assert.rejects(connectApp("codex", deps, next, row.revision), /changed/);
    assert.equal(await readFile(file, "utf8"), changed);
    await writeFile(file, settings + unrelated.replace('"a"', '"b"'));
    await connectApp("codex", deps, next, row.revision);
    assert.match(await readFile(file, "utf8"), /other\]\ncommand = "b"/);
    assert.equal(calls.length, 0, "repair never removes a working setup before replacement");
    const refreshed = (await listApps(deps, c))[1];
    assert.equal(refreshed.outdated, false);
    assert.equal(refreshed.setupId, next.env.NAMICUT_SETUP_ID);
    await assert.rejects(disconnectApp("codex", deps, c, row.revision), /changed/);
    assert.equal((await listApps(deps, c))[1].connected, true);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("an entry Codex wrote with Windows paths in single quotes is recognised as ours", async () => {
  const { home, deps } = await fakeMac(["codex"]);
  try {
    deps.codexHome = path.join(home, ".codex");
    await mkdir(deps.codexHome, { recursive: true });
    const w = { ...c, command: "C:\\Users\\Sam Lee\\NamiCut\\NamiCut.exe" };
    await writeFile(path.join(deps.codexHome, "config.toml"), `[mcp_servers.namicut]\r\ncommand = '${w.command}'\r\nargs = [${w.args.map(v => `'${v}'`).join(", ")}]\r\n\r\n[mcp_servers.namicut.env]\r\nELECTRON_RUN_AS_NODE = "1"\r\n`);
    const row = (await listApps(deps, w))[1];
    assert.equal(row.problem, undefined);
    assert.equal(row.connected, true);
    assert.equal(row.outdated, false);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("a missing command, an unreadable profile and a custom setup stay distinct", async () => {
  const { home, deps, calls } = await fakeMac([]);
  try {
    deps.claudeDir = path.join(home, "custom");
    await mkdir(deps.claudeDir);
    const file = path.join(deps.claudeDir, ".claude.json");
    await writeFile(file, "{}");
    const row = (await listApps(deps, c))[0];
    assert.ok(row.installed && !row.connected && !row.available);
    await writeFile(file, "{");
    assert.ok((await listApps(deps, c))[0].problem);
    const text = JSON.stringify({ mcpServers: { namicut: { command: "private-wrapper", args: ["private-argument"] } } });
    await writeFile(file, text);
    const app = (await listApps(deps, c))[0];
    assert.ok(app.problem);
    assert.doesNotMatch(JSON.stringify(app), /private-argument/);
    await assert.rejects(connectApp("claude", deps, c), /unchanged/);
    await assert.rejects(disconnectApp("claude", deps, c), /unchanged/);
    assert.equal(await readFile(file, "utf8"), text);
    assert.equal(calls.length, 0);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("known hosts are detected without launching clients or offering the regular Claude extension in a custom profile", async () => {
  const { home, deps, calls } = await fakeMac(["muse", "cursor", "opencode"]);
  try {
    const apps = path.join(home, "Applications");
    for (const name of ["Claude", "Visual Studio Code", "Some Other App"])
      await mkdir(path.join(apps, name + ".app"), { recursive: true });
    const options = { platform: "darwin" as const, appData: home, systemApps: path.join(home, "system") };
    const icon = async (file: string) => path.basename(file);
    const custom = await agentDirectory(deps, icon, options);
    assert.deepEqual(custom.map(h => h.name), ["Claude Desktop", "Cursor", "VS Code", "OpenCode", "Muse Code"]);
    assert.equal(custom[0].icon, "Claude.app");
    assert.ok(!custom[0].installer);
    assert.deepEqual(custom.slice(1, 3).map(h => h.installer), ["cursor", "vscode"]);
    const normal = () => agentDirectory(deps, icon, { ...options, standardProfile: true });
    const [first] = await normal();
    assert.ok(first.installer === "claude" && !first.installedExtension);
    const folder = path.join(home, "Claude", "Claude Extensions", "local.mcpb.namicut.namicut");
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "manifest.json"), "{}");
    assert.ok((await normal())[0].installedExtension);
    await writeFile(path.join(folder, "manifest.json"), JSON.stringify({name:"namicut",version:"0.9.1"}));
    assert.equal((await normal())[0].needsExtensionUpdate,true);
    assert.equal((await agentDirectory(deps, icon, options))[0].needsExtensionUpdate,false);
    await writeFile(path.join(folder, "manifest.json"), JSON.stringify({name:"namicut",version:"0.10.0"}));
    assert.equal((await normal())[0].needsExtensionUpdate,false);
    await rm(folder, { recursive: true });
    assert.equal((await normal())[0].installedExtension, false);
    await mkdir(path.join(home, "Programs", "Cursor"), { recursive: true });
    await writeFile(path.join(home, "Programs", "Cursor", "Cursor.exe"), "");
    const windows = await agentDirectory({home, which: async () => ""}, icon,
      { platform: "win32", local: home, programs: home });
    assert.deepEqual(windows, [{ name: "Cursor", icon: "Cursor.exe", installer: "cursor" }]);
    assert.deepEqual(calls, []);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("manual setup keeps the same connector and activity label in each client's format", () => {
  const entry = { ...c, env: { ...c.env, NAMICUT_SETUP_ID: "example" } };
  const setup = (name: string) => manualSetup(name, entry).text;
  assert.deepEqual(JSON.parse(setup("VS Code")).servers.namicut, { type: "stdio", ...entry });
  assert.deepEqual(JSON.parse(setup("OpenCode")).mcp.namicut, {
    type: "local", command: [entry.command, ...entry.args], environment: entry.env,
  });
  assert.match(setup("Codex"), /\[mcp_servers\.namicut\.env\][^]*NAMICUT_SETUP_ID = "example"/);
  assert.equal(setup("Grok"), setup("Codex"));
  assert.deepEqual(JSON.parse(setup("Muse Code")).mcpServers.namicut, { type: "stdio", ...entry });
  for (const client of ["Cursor", "Antigravity", "Unlisted"])
    assert.deepEqual(JSON.parse(setup(client)).mcpServers.namicut, entry);
  assert.equal(agentName("claude-desktop"), "Claude Desktop");
  assert.equal(agentName("claude-code"), "Claude Code");
  assert.equal(agentName("cursor-vscode"), "Cursor");
  assert.equal(agentName("muse-code"), "Muse Code");
  assert.equal(agentName("Unlisted"), "Unlisted");
});

test("installers encode only the local connector, including spaces and Unicode on Windows", () => {
  const c = connector("C:\\Users\\Ana & 李\\NamiCut.exe", "C:\\Program Files\\NamiCut\\mcp.cjs", "C:\\A+B\\mcp-connection.json");
  c.env.NAMICUT_SETUP_ID = "test-label";
  const cursor = new URL(installLink("cursor", c));
  assert.equal(cursor.protocol, "cursor:");
  assert.equal(cursor.host + cursor.pathname, "anysphere.cursor-deeplink/mcp/install");
  assert.equal(cursor.searchParams.get("name"), "namicut");
  assert.deepEqual(JSON.parse(Buffer.from(cursor.searchParams.get("config")!, "base64").toString()), c);
  const code = installLink("vscode", c);
  assert.ok(code.startsWith("vscode:mcp/install?"));
  assert.deepEqual(JSON.parse(decodeURIComponent(code.split("?")[1])), { name: "namicut", type: "stdio", ...c });
  assert.throws(() => installLink("https://example.com", c));
});

test("OpenCode and Muse Code support fresh setup, repair and removal without touching other settings", async () => {
  const { home, deps, calls } = await fakeMac(["opencode", "muse"]);
  try {
    deps.configHome = path.join(home, "My settings");
    for (const id of ["opencode", "muse"] as const) {
      const key = id === "opencode" ? "mcp" : "mcpServers";
      const file = path.join(deps.configHome, id, id === "opencode" ? "opencode.json" : "settings.json");
      const row = async () => (await listApps(deps, c)).find(x => x.id === id)!;
      const fresh = await row();
      assert.ok(fresh.available && !fresh.connected);
      await connectApp(id, deps, c, fresh.revision);
      const config = JSON.parse(await readFile(file, "utf8"));
      if (id === "muse") assert.equal(config.schema_version, 1);
      assert.deepEqual(config[key], JSON.parse(manualSetup(fresh.name, c).text)[key]);
      const other = '"other" : {"id":9007199254740993, "secret":"fixture-only","nested":[{}, "}, {"]}';
      await writeFile(file, '{"theme": "light", "' + key + '": {' + other + '}}');
      const original = await readFile(file, "utf8");
      await connectApp(id, deps, c, (await row()).revision);
      const current = await row();
      assert.ok(current.connected && !current.outdated);
      assert.doesNotMatch(JSON.stringify(current), /fixture-only/);
      const moved = connector("/Apps/NamiCut.app/Contents/MacOS/NamiCut", "/Apps/NamiCut.app/Contents/Resources/mcp.cjs", c.args[2]);
      await connectApp(id, deps, moved, current.revision);
      assert.ok((await row()).outdated);
      await assert.rejects(disconnectApp(id, deps, c, current.revision), /changed/);
      await disconnectApp(id, deps, c, (await row()).revision);
      assert.equal(await readFile(file, "utf8"), original);
      for (const text of ['{"' + key + '":{},"' + key + '":{}}', '{"' + key + '":{"namicut":{"custom":true}}}', "{"]) {
        await writeFile(file, text);
        await assert.rejects(connectApp(id, deps, c), /unchanged/);
        assert.equal(await readFile(file, "utf8"), text);
      }
      if (id === "opencode") {
        await writeFile(file, "{}");
        await writeFile(file + "c", "// original");
        await assert.rejects(connectApp(id, deps, c), /custom/);
        assert.equal(await readFile(file, "utf8"), "{}");
      }
    }
    assert.deepEqual(calls, []);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("Antigravity and Grok can write their active defaults but disabled entries stay protected", async () => {
  const { home, deps, calls } = await fakeMac(["agy", "grok"]);
  try {
    const agy = path.join(home, ".gemini", "config", "mcp_config.json");
    const grok = path.join(home, ".grok", "config.toml");
    await mkdir(path.dirname(agy), { recursive: true });
    await mkdir(path.dirname(grok), { recursive: true });
    const setup = "31743c49-585a-488b-a344-620ba06571f7";
    const entry = { ...c, env: { ...c.env, NAMICUT_SETUP_ID: setup } };
    for (const enabled of [true, false]) {
      await writeFile(agy, JSON.stringify({ mcpServers: { namicut: { ...entry, disabled: !enabled } } }));
      await writeFile(grok, [
        "[mcp_servers.namicut]", "command = " + JSON.stringify(c.command), "args = [",
        ...c.args.map(value => "  " + JSON.stringify(value) + ","), "]", "enabled = " + enabled,
        "[mcp_servers.namicut.env]", 'ELECTRON_RUN_AS_NODE = "1"', 'NAMICUT_SETUP_ID = "' + setup + '"',
      ].join("\n"));
      const rows = await listApps(deps, c);
      for (const id of ["antigravity", "grok"] as const) {
        const row = rows.find(candidate => candidate.id === id)!;
        assert.equal(row.outdated, false);
        assert.equal(row.setupId, enabled ? setup : undefined, id);
        assert.equal(!!row.problem, !enabled);
        if (!enabled) {
          await assert.rejects(connectApp(id, deps, c), /left it unchanged/);
          await assert.rejects(disconnectApp(id, deps, c), /left it unchanged/);
        }
      }
    }
    assert.equal(calls.length, 0);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("pending approvals survive relaunch and only matching discovery advances setup", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "agent-progress-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, "agent-setup.json");
  const setup = new AgentSetup(file);
  const first = "31743c49-585a-488b-a344-620ba06571f7";
  const second = "870b9069-503f-4e0e-865b-14973a9b4af0";
  await setup.begin("video", "VS Code", first);
  await setup.begin("video", "Kimi", second);
  const next = new AgentSetup(file);
  await next.restore();
  assert.deepEqual(next.list("different"), []);
  await next.loaded("video", "Kimi", first);
  await next.loaded("video", "VS Code", second);
  await next.loaded("different", "VS Code", first);
  await next.dismiss("different", first);
  assert.deepEqual(next.list("video").map(h => h.step), ["approval", "restart"]);
  await Promise.all([next.loaded("video", "VS Code", first), next.loaded("video", "Kimi", second)]);
  const saved = new AgentSetup(file);
  await saved.restore();
  assert.deepEqual(saved.list("video"), [{ name: "VS Code", id: first, step: "ready" }]);
  await saved.begin("video", "VS Code", second);
  await saved.dismiss("video", first);
  assert.equal(saved.list("video")[0].step, "approval");
  await saved.dismiss("video", second);
  assert.deepEqual(saved.list("video"), []);
});

test("a damaged setup hint cannot invent an app, active connection or access grant", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "agent-hints-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, "agent-setup.json");
  const progress = new AgentSetup(file);
  await writeFile(file, "{");
  await progress.restore();
  const id = "31743c49-585a-488b-a344-620ba06571f7";
  await writeFile(file, JSON.stringify({ workspace: "sample", enabled: true, hints: [
    { name: "VS Code", id, step: "connected" }, { name: "Cursor", id: "", step: "ready" },
    { name: "Unknown", id, step: "approval" },
  ] }));
  await progress.restore();
  assert.deepEqual(progress.list("sample"), []);
});

test("setup never repairs or removes a custom wrapper, script or different editor profile", async t => {
  const { home, deps, calls } = await fakeMac(["claude"]);
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, ".claude.json");
  for (const entry of [
    { ...c, command: "/custom/wrapper" },
    { ...c, command: "/other/NamiCut" },
    { ...c, args: ["/custom/mcp.cjs", "--connection", c.args[2]] },
    { ...c, args: [c.args[0], "--connection", "/other/mcp-connection.json"] },
  ]) {
    const text = JSON.stringify({ mcpServers: { namicut: entry } });
    await writeFile(file, text);
    const row = (await listApps(deps, c))[0];
    assert.ok(row.problem, "custom setup must not offer repair");
    await assert.rejects(connectApp("claude", deps, c, row.revision), /unchanged/);
    await assert.rejects(disconnectApp("claude", deps, c, row.revision), /unchanged/);
    assert.equal(await readFile(file, "utf8"), text);
    assert.deepEqual(calls, []);
  }
});

test("inline and dotted TOML servers never reach the add or remove command", async t => {
  const { home, deps, calls } = await fakeMac(["codex", "grok"]);
  t.after(() => rm(home, { recursive: true, force: true }));
  for (const id of ["codex", "grok"] as const) {
    const file = path.join(home, "." + id, "config.toml");
    await mkdir(path.dirname(file));
    for (const text of [
      '[mcp_servers]\nnamicut = { command = "mine" }',
      '["mcp_servers"] # custom\n"namicut".command = "mine"',
      "[mcp_servers]\n'namicut' = { command = 'mine' }",
      'mcp_servers = { namicut = { command = "mine" } }',
      '"mcp_servers"."namicut".command = "mine"',
      '[mcp_servers]\n"nami\\u0063ut" = { command = "mine" }',
    ]) {
      await writeFile(file, text);
      const row = (await listApps(deps, c)).find(a => a.id === id)!;
      assert.ok(row.problem, "reserved name in " + text);
      await assert.rejects(connectApp(id, deps, c, row.revision), /unchanged/);
      await assert.rejects(disconnectApp(id, deps, c, row.revision), /unchanged/);
      assert.equal(await readFile(file, "utf8"), text);
      assert.deepEqual(calls, []);
    }
  }
});

test("Codex can reconnect a pre-pairing entry beside an unrelated multiline command", async t => {
  const { home, deps, calls } = await fakeMac(["codex"]);
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, ".codex/config.toml");
  await mkdir(path.dirname(file));
  const script = '[other]\nargs = ["-c", """\n[mcp_servers.namicut]\ncommand = "example"\n"""]\n';
  const older = manualSetup("Codex", c).text;
  const next = { ...c, env: { ...c.env, NAMICUT_SETUP_ID: "31743c49-585a-488b-a344-620ba06571f7" } };
  await writeFile(file, older + "\n" + script);
  const row = (await listApps(deps, c))[1];
  assert.equal(row.problem, undefined);
  assert.ok(row.connected && !row.setupId);
  await connectApp("codex", deps, next, row.revision);
  assert.equal(await readFile(file, "utf8"), manualSetup("Codex", next).text + "\n" + script);
  assert.equal((await listApps(deps, c))[1].setupId, next.env.NAMICUT_SETUP_ID);
  for (const ambiguous of [script.split('"""]')[0], script.replace('"""]', '""" trailing'), '[mcp_servers.namicut]\ncommand = """\nabc\n"""']) {
    await writeFile(file, ambiguous);
    assert.ok((await listApps(deps, c))[1].problem);
    await assert.rejects(connectApp("codex", deps, next), /unchanged/);
    assert.equal(await readFile(file, "utf8"), ambiguous);
  }
  assert.deepEqual(calls, []);
});

test("OpenCode edits its lone strict JSON .jsonc file in place and rejects ambiguous settings", async t => {
  const { home, deps } = await fakeMac(["opencode"]);
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, ".config/opencode/opencode.jsonc");
  await mkdir(path.dirname(file), { recursive: true });
  const original = '{"$schema":"https://example.org/schema"}';
  await writeFile(file, original);
  const row = async () => (await listApps(deps, c)).find(a => a.id === "opencode")!;
  const initial = await row();
  assert.equal(initial.problem, undefined);
  assert.match(initial.file, /jsonc$/);
  await connectApp("opencode", deps, c, initial.revision);
  assert.ok((await row()).connected);
  await disconnectApp("opencode", deps, c, (await row()).revision);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { ...JSON.parse(original), mcp: {} });
  await assert.rejects(readFile(file.slice(0, -1)), /ENOENT/);
  await writeFile(file, "// custom\n" + original);
  assert.ok((await row()).problem);
  await assert.rejects(connectApp("opencode", deps, c), /unchanged/);
  assert.equal(await readFile(file, "utf8"), "// custom\n" + original);
});

test("a relocated Windows installation needs its paired resource and the same profile", async t => {
  const { home, deps } = await fakeMac(["codex"]);
  t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(path.join(home, ".codex"));
  const file = path.join(home, ".codex/config.toml");
  const windows = (dir: string) => connector(dir + "\\NamiCut.exe", dir + "\\resources\\mcp.cjs", "C:\\User\\mcp-connection.json");
  const from = windows("C:\\Old"), to = windows("D:\\Apps");
  const other = "[projects.'C:\\Users\\User']\ntrust_level = 'trusted'\n";
  await writeFile(file, other + manualSetup("Codex", from).text);
  const row = (await listApps(deps, to))[1];
  assert.ok(row.outdated && !row.problem);
  await connectApp("codex", deps, to, row.revision);
  assert.equal(await readFile(file, "utf8"), other + manualSetup("Codex", to).text);
  await writeFile(file, manualSetup("Codex", { ...from, args: to.args }).text);
  assert.ok((await listApps(deps, to))[1].problem);
});

test("Fix rescans offer only safe actions for each setup", () => {
  const old = { connected: true, available: false, tracked: false, outdated: true };
  assert.equal(agentSetupAction(old, true, false), "Fix");
  const installed = { ...old, available: true };
  assert.equal(agentSetupAction(installed, true, false), "Reconnect");
  assert.equal(agentSetupAction({ ...installed, problem: "custom" }, true, false), "Fix");
  assert.equal(agentSetupAction({ ...installed, connected: false }, true, false), "Connect");
  const current = { ...installed, outdated: false };
  assert.equal(agentSetupAction(current, false, false), undefined);
  assert.equal(agentSetupAction(current, true, false), "Reconnect");
  assert.equal(agentSetupAction({ ...current, tracked: true }, true, true), undefined);
  assert.equal(agentSetupAction({ ...current, available: false, tracked: true }, true, true), undefined);
});
