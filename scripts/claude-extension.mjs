// Build-time only. Use the ZIP implementation already in the locked desktop build tools.
import AdmZip from "adm-zip";
import { readFile, writeFile, readdir } from "node:fs/promises";
import path from "node:path";

export async function buildClaudeExtension(version, inputs) {
  const archive = new AdmZip();
  const add = (name, data) => {
    archive.addFile(name, Buffer.from(data));
    archive.getEntry(name).header.time = new Date(2020, 0, 1);
  };
  add("manifest.json", JSON.stringify({
    manifest_version: "0.3", name: "namicut", display_name: "NamiCut", version,
    description: "Connect to the local NamiCut editor. While agent access is on, tools can read and edit all videos in the shared workspace.",
    author: { name: "NamiCut" }, icon: "icon.png",
    server: {
      type: "node", entry_point: "server/index.js",
      mcp_config: { command: "node", args: ["${__dirname}/server/index.js", "--claude-desktop"] },
    },
    compatibility: { platforms: ["darwin", "win32"] },
  }, null, 2));
  add("icon.png", await readFile("build/icon.iconset/icon_256x256.png"));
  add("server/index.js", await readFile("dist/mcp.cjs"));
  for (const file of ["LICENSE", "NOTICE"]) add(file, await readFile(file));
  const packages = new Set();
  for (const file of Object.keys(inputs)) {
    const root = file.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
    if (root) packages.add(root);
  }
  for (const dir of packages) {
    const license = (await readdir(dir)).find(n => /^licen[cs]e(\.(md|txt))?$/i.test(n));
    if (!license) throw new Error("Missing extension license for " + dir);
    add("licenses/" + dir.replaceAll("node_modules/", "") + "/LICENSE", await readFile(path.join(dir, license)));
  }
  await writeFile("dist/NamiCut.mcpb", archive.toBuffer());
}
